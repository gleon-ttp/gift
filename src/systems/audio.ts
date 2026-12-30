import type { System, World } from '../ecs/world';
import { isDriving, type RaceState } from '../game/state';
import { CAR } from '../physics/config';
import { Rival } from '../game/rivals';
import { LapProgress } from '../game/state';
import { VehicleState } from '../physics/vehicle';
import { BIRTHDAY, memoryTune, playTune } from './music';

/** Regime a cui sono "registrati" i cicli del motore. */
const REF_RPM = 7000;

interface Sounds {
  noise: AudioBuffer;
  crackle: AudioBuffer;
  pull: AudioBuffer;
  coast: AudioBuffer;
  kerb: AudioBuffer;
}

function makeSounds(): Sounds {
  const buffer = (seconds: number, fill: (d: Float32Array, rate: number) => void): AudioBuffer => {
    const b = new AudioBuffer({ length: Math.round(48000 * seconds), sampleRate: 48000 });
    fill(b.getChannelData(0), 48000);
    return b;
  };
  const noise = buffer(2, (d) => d.forEach((_, i) => (d[i] = Math.random() * 2 - 1)));
  const crackle = buffer(1.6, (d, rate) => {
    for (let k = 0; k < 90; k++) {
      const at = Math.floor(Math.random() ** 0.8 * (d.length - 900));
      const level = Math.random() * (1 - at / d.length);
      for (let i = 0; i < 700; i++) d[at + i]! += (Math.random() * 2 - 1) * level * Math.exp(-i / (rate * 0.0018));
    }
  });

  const revs = 48;
  const seconds = (revs * 60) / REF_RPM;
  const engine = (sharp: boolean): AudioBuffer =>
    buffer(seconds, (d, rate) => {
      const bangs = revs * 3;
      // Ogni cilindro ha la sua voce: è questa irregolarità che toglie l'effetto "ronzio".
      const cylinder = [1, 0.86, 1.08, 0.92, 1.12, 0.8];
      const span = Math.floor(rate * 0.03);
      for (let k = 0; k < bangs; k++) {
        const from = (k / bangs + (Math.random() - 0.5) * (sharp ? 0.0002 : 0.0007)) * d.length + d.length;
        const level = cylinder[k % 6]! * (sharp ? 0.93 + Math.random() * 0.14 : 0.45 + Math.random() * 0.75);
        for (let i = 0; i < span; i++) {
          const t = i / rate;
          const body = Math.sin(2 * Math.PI * 175 * t) * Math.exp(-t * 95) + 0.75 * Math.sin(2 * Math.PI * 395 * t + 0.4) * Math.exp(-t * 170);
          const edge = sharp ? 0.95 * Math.sin(2 * Math.PI * 930 * t) * Math.exp(-t * 420) + (Math.random() - 0.5) * 0.7 * Math.exp(-t * 900) : (Math.random() - 0.5) * 0.25 * Math.exp(-t * 300);
          d[Math.floor(from + i) % d.length]! += (body + edge) * level;
        }
      }
      let peak = 0;
      for (const v of d) peak = Math.max(peak, Math.abs(v));
      d.forEach((v, i) => (d[i] = Math.tanh((v / peak) * (sharp ? 2.6 : 1.5)) * 0.8));
    });
  // Denti del cordolo: colpi sordi ma con abbastanza medi da uscire anche dalle casse di un iPad
  const kerb = buffer(0.4, (d, rate) => {
    for (let k = 0; k < 8; k++) {
      const level = 0.75 + Math.random() * 0.5;
      for (let i = 0; i < rate * 0.05; i++) {
        const t = i / rate;
        d[Math.floor((k / 8) * d.length + i) % d.length]! += level * (Math.sin(2 * Math.PI * 145 * t) * Math.exp(-t * 60) + 0.6 * Math.sin(2 * Math.PI * 310 * t) * Math.exp(-t * 110) + (Math.random() - 0.5) * 0.5 * Math.exp(-t * 240));
      }
    }
  });
  return { noise, crackle, pull: engine(true), coast: engine(false), kerb };
}

/**
 * Motore, freni, cordoli, vento e fuochi generati al volo: nessun file audio da scaricare.
 * Il motore è un V6 simulato scoppio per scoppio, in due versioni (gas aperto e in rilascio) che si incrociano.
 */
export class AudioSystem implements System {
  readonly stage = 'frame';
  readonly priority = 60;
  private ctx: AudioContext | null = null;
  /** Suoni della guida (seguono il rallentatore) ed effetti singoli. */
  private drive!: GainNode;
  private effects!: GainNode;
  private tune: GainNode | null = null;
  private sounds: Sounds | null = null;
  private noise!: AudioBuffer;
  private crackle!: AudioBuffer;
  private pull!: { src: AudioBufferSourceNode; gain: GainNode };
  private coast!: { src: AudioBufferSourceNode; gain: GainNode };
  private tone!: BiquadFilterNode;
  private turbo!: { osc: OscillatorNode; gain: GainNode };
  private intake!: GainNode;
  private wind!: GainNode;
  private tyres!: GainNode;
  private brakes!: GainNode;
  private grit!: GainNode;
  private kerb!: { src: AudioBufferSourceNode; gain: GainNode };
  /** Motore dell'avversario più vicino. */
  private other!: { src: AudioBufferSourceNode; gain: GainNode; pan: StereoPannerNode };
  private lastGear = 1;
  private silent = false;

  constructor(private readonly race: RaceState) {}

  get muted(): boolean {
    return this.silent;
  }

  set muted(v: boolean) {
    this.silent = v;
    if (this.ctx) this.effects.gain.setTargetAtTime(v ? 0 : 1, this.ctx.currentTime, 0.03);
  }

  /** Da chiamare dentro un tocco: iOS sblocca l'audio solo così. */
  unlock(): void {
    // Come un video: si sente anche con il telefono o l'iPad in modalità silenziosa.
    const session = (navigator as { audioSession?: { type: string } }).audioSession;
    try {
      if (session) session.type = 'playback';
      if (!this.ctx) this.build();
    } catch {
      return;
    }
    if (this.ctx?.state !== 'running') void this.ctx?.resume();
  }

  suspend(): void {
    void this.ctx?.suspend();
  }

  /** Calcola i suoni durante il caricamento: farlo al tocco ruberebbe tempo alla partenza. */
  prepare(): void {
    if (typeof AudioBuffer === 'undefined') return;
    this.sounds ??= makeSounds();
  }

  private build(): void {
    this.prepare();
    const sounds = this.sounds!;
    const ctx = new AudioContext();
    const out = ctx.createDynamicsCompressor();
    out.threshold.value = -16;
    out.ratio.value = 5;
    out.attack.value = 0.004;
    out.release.value = 0.18;
    out.connect(ctx.destination);
    this.drive = ctx.createGain();
    this.drive.gain.value = 0;
    this.drive.connect(out);
    this.effects = ctx.createGain();
    this.effects.gain.value = this.silent ? 0 : 1;
    this.effects.connect(out);

    const loop = (b: AudioBuffer, to: AudioNode): { src: AudioBufferSourceNode; gain: GainNode } => {
      const src = ctx.createBufferSource();
      const gain = ctx.createGain();
      src.buffer = b;
      src.loop = true;
      gain.gain.value = 0;
      src.connect(gain).connect(to);
      src.start();
      return { src, gain };
    };
    this.noise = sounds.noise;
    this.crackle = sounds.crackle;

    // ---------- Motore ----------
    this.tone = ctx.createBiquadFilter();
    this.tone.type = 'lowpass';
    this.tone.Q.value = 0.8;
    this.tone.connect(this.drive);
    this.pull = loop(sounds.pull, this.tone);
    this.coast = loop(sounds.coast, this.tone);
    const muffle = ctx.createBiquadFilter();
    muffle.type = 'lowpass';
    muffle.frequency.value = 2600;
    const pan = ctx.createStereoPanner();
    muffle.connect(pan).connect(this.drive);
    this.other = { ...loop(sounds.pull, muffle), pan };
    const osc = ctx.createOscillator();
    const whistle = ctx.createGain();
    whistle.gain.value = 0;
    osc.connect(whistle).connect(this.drive);
    osc.start();
    this.turbo = { osc, gain: whistle };

    // ---------- Aria, gomme, freni ----------
    const hiss = (type: BiquadFilterType, freq: number, q: number): GainNode => {
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = q;
      f.connect(this.drive);
      return loop(this.noise, f).gain;
    };
    this.wind = hiss('bandpass', 620, 0.5);
    this.intake = hiss('bandpass', 1900, 0.9);
    this.tyres = hiss('bandpass', 1150, 5);
    this.brakes = hiss('bandpass', 3100, 4);
    this.grit = hiss('lowpass', 900, 0.4);
    this.kerb = loop(
      sounds.kerb,
      this.drive,
    );
    this.ctx = ctx;
  }

  blip(freq: number, time = 0.14, level = 0.22): void {
    if (!this.ctx || this.silent) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.frequency.value = freq;
    g.gain.setValueAtTime(level, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + time);
    o.connect(g).connect(this.effects);
    o.start(t);
    o.stop(t + time);
  }

  chime(): void {
    [659, 880, 1175].forEach((f, i) => setTimeout(() => this.blip(f, 0.5, 0.14), i * 110));
  }

  /** Motivetto di un ricordo (0, 1, 2…) oppure "Tanti auguri" al traguardo. */
  playMusic(what: number | 'auguri'): void {
    this.stopMusic();
    if (this.ctx?.state !== 'running') return;
    this.tune = this.ctx.createGain();
    this.tune.gain.value = what === 'auguri' ? 1 : 0.7;
    this.tune.connect(this.effects);
    const start = this.ctx.currentTime + 0.05;
    if (what !== 'auguri') return void playTune(this.ctx, this.tune, memoryTune(what), start);
    // Due volte di fila, con un battito di respiro in mezzo
    const once = playTune(this.ctx, this.tune, BIRTHDAY, start);
    playTune(this.ctx, this.tune, BIRTHDAY, start + once + 60 / BIRTHDAY.bpm);
  }

  stopMusic(): void {
    const old = this.tune;
    this.tune = null;
    if (!old || !this.ctx) return;
    old.gain.setTargetAtTime(0, this.ctx.currentTime, 0.12);
    setTimeout(() => old.disconnect(), 900);
  }

  private burst(b: AudioBuffer, type: BiquadFilterType, from: number, to: number, time: number, level: number, pan = 0, delay = 0): void {
    if (this.ctx?.state !== 'running' || this.silent) return;
    const t = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource();
    const f = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    const p = this.ctx.createStereoPanner();
    src.buffer = b;
    f.type = type;
    f.frequency.setValueAtTime(from, t);
    f.frequency.exponentialRampToValueAtTime(to, t + time);
    g.gain.setValueAtTime(level, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + time);
    p.pan.value = pan;
    src.connect(f).connect(g).connect(p).connect(this.effects);
    src.start(t, b === this.noise ? Math.random() : 0, time);
  }

  /** Scoppio di un fuoco d'artificio: botto, coda grave e scintille che crepitano. `pan` da -1 a 1. */
  boom(pan = 0): void {
    const near = 0.75 + Math.random() * 0.4;
    this.burst(this.noise, 'lowpass', 3200, 260, 0.2, 1.1 * near, pan);
    this.burst(this.noise, 'lowpass', 700, 150, 1, 1.5 * near, pan);
    this.burst(this.crackle, 'highpass', 2200, 3600, 1.5, 0.75 * near, pan, 0.28);
  }

  thud(speed: number): void {
    this.burst(this.noise, 'lowpass', 900, 120, 0.3, Math.min(0.9, speed * 0.08));
    this.blip(90, 0.25, Math.min(0.5, speed * 0.05));
  }

  private traffic(world: World, travelled: number, car: VehicleState, set: (p: AudioParam, v: number, glide: number) => void): void {
    let near: Rival | null = null;
    let best = 90;
    if (this.race.mode === 'race')
      for (const [, r] of world.each(Rival)) {
        const dist = Math.hypot(r.travelled - travelled, r.d - car.at.d);
        if (dist < best) {
          best = dist;
          near = r;
        }
      }
    set(this.other.gain.gain, near ? 0.62 / (1 + (best / 11) ** 1.6) : 0, 0.08);
    if (!near) return;
    const gear = CAR.gearTop.find((top) => near!.v < top * 0.97) ?? CAR.gearTop[7];
    // Effetto Doppler: più acuto mentre si avvicina, più grave quando se ne va.
    const away = Math.sign(near.travelled - travelled) * (near.v - car.vx);
    set(this.other.src.playbackRate, Math.max(0.5, ((near.v / gear) * CAR.redline) / REF_RPM) * (1 - Math.max(-0.12, Math.min(0.12, away / 340))), 0.04);
    set(this.other.pan.pan, Math.max(-0.9, Math.min(0.9, (car.at.d - near.d) / 4)), 0.08);
  }

  update(world: World): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const p = this.race.phase;
    const on = !this.silent && (isDriving(p) || p === 'lights' || p === 'resuming');
    const now = ctx.currentTime;
    const set = (param: AudioParam, v: number, glide: number): void => void param.setTargetAtTime(v, now, glide);
    // Al traguardo il motore lascia spazio agli auguri.
    const mix = p === 'finished' ? Math.max(0, 1 - this.race.phaseTime / 2.2) : Math.max(0.25, this.race.timeScale);
    set(this.drive.gain, on ? 0.56 * mix : 0, 0.08);
    for (const [id, car] of world.each(VehicleState)) {
      this.traffic(world, world.get(id, LapProgress).travelled, car, set);
      const rev = Math.min(1.05, car.rpm / CAR.redline);
      const gas = car.throttle;
      const speed = Math.max(0, car.vx);
      const rate = Math.max(0.45, car.rpm / REF_RPM);
      set(this.pull.src.playbackRate, rate, 0.018);
      set(this.coast.src.playbackRate, rate, 0.018);
      const cut = car.shiftTimer > 0 ? 0.25 : 1;
      set(this.pull.gain.gain, (0.1 + gas * 0.62) * cut, 0.025);
      set(this.coast.gain.gain, (1 - gas) * (0.34 + rev * 0.2) * cut, 0.05);
      set(this.tone.frequency, 900 + rev * 3400 + gas * 3600, 0.05);
      set(this.turbo.osc.frequency, 1500 + rev * 5200 + gas * 900, 0.12);
      set(this.turbo.gain.gain, 0.008 + gas * rev * 0.022, 0.15);
      set(this.intake.gain, gas * rev * 0.1, 0.05);
      set(this.wind.gain, Math.min(0.5, (speed / 90) ** 2 * 0.5), 0.1);

      // In scalata: colpo di gas e scoppiettio allo scarico
      if (car.gear !== this.lastGear) {
        if (on && p === 'racing') {
          const down = car.gear < this.lastGear;
          this.burst(this.noise, 'lowpass', down ? 1500 : 2400, 220, down ? 0.13 : 0.06, down ? 0.3 : 0.16);
          if (down && Math.random() < 0.6) this.burst(this.crackle, 'bandpass', 900, 700, 0.35, 0.5, 0, 0.05);
        }
        this.lastGear = car.gear;
      }

      let slide = 0;
      let kerbs = 0;
      let loose = 0;
      for (const w of car.wheels) {
        if (w.surface === 'asphalt') slide = Math.max(slide, w.usage - 1.35);
        else if (w.surface === 'kerb') kerbs++;
        else loose++;
      }
      set(this.tyres.gain, speed > 4 ? Math.min(0.9, slide * 0.9) : 0, 0.04);
      set(this.brakes.gain, car.brake * Math.min(1, speed / 35) * 0.95, car.brake > 0.1 ? 0.05 : 0.12);
      set(this.grit.gain, loose ? Math.min(1, speed / 22) * (0.4 + loose * 0.14) : 0, 0.05);
      set(this.kerb.src.playbackRate, Math.min(1.7, Math.max(0.35, speed / 42)), 0.03);
      set(this.kerb.gain.gain, kerbs && speed > 3 ? 0.34 + kerbs * 0.11 : 0, 0.02);
    }
  }
}
