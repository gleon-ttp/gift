import type { System, World } from '../ecs/world';
import { isDriving, type RaceState } from '../game/state';
import { CAR } from '../physics/config';
import { VehicleState } from '../physics/vehicle';

/** Motore, vento e gomme sintetizzati: nessun file audio da scaricare. */
export class AudioSystem implements System {
  readonly stage = 'frame';
  readonly priority = 60;
  muted = false;
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private oscs: { osc: OscillatorNode; ratio: number }[] = [];
  private tone!: BiquadFilterNode;
  private noise!: AudioBuffer;
  private engine!: GainNode;
  private wind!: GainNode;
  private tyres!: GainNode;

  constructor(private readonly race: RaceState) {}

  /** Da chiamare dentro un tocco: iOS sblocca l'audio solo così. */
  unlock(): void {
    if (!this.ctx) {
      try {
        this.build();
      } catch {
        return;
      }
    }
    void this.ctx?.resume();
  }

  suspend(): void {
    void this.ctx?.suspend();
  }

  private build(): void {
    const ctx = (this.ctx = new AudioContext());
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    this.master.connect(ctx.destination);
    this.engine = ctx.createGain();
    this.tone = ctx.createBiquadFilter();
    this.tone.type = 'lowpass';
    this.tone.Q.value = 1.2;
    const drive = ctx.createWaveShaper();
    drive.curve = Float32Array.from({ length: 257 }, (_, i) => Math.tanh(((i - 128) / 128) * 2.6));
    this.engine.connect(drive).connect(this.tone).connect(this.master);
    for (const [ratio, type, level] of [[1, 'sawtooth', 0.34], [0.5, 'square', 0.2], [1.505, 'sawtooth', 0.14], [2.01, 'triangle', 0.16]] as const) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      g.gain.value = level;
      osc.connect(g).connect(this.engine);
      osc.start();
      this.oscs.push({ osc, ratio });
    }
    const buffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    this.noise = buffer;
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const noise = (type: BiquadFilterType, freq: number, q: number): GainNode => {
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = q;
      const g = ctx.createGain();
      g.gain.value = 0;
      src.connect(f).connect(g).connect(this.master);
      src.start();
      return g;
    };
    this.wind = noise('bandpass', 620, 0.5);
    this.tyres = noise('bandpass', 1500, 2.4);
  }

  blip(freq: number, time = 0.14, level = 0.22): void {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.frequency.value = freq;
    g.gain.setValueAtTime(level, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + time);
    o.connect(g).connect(this.ctx.destination);
    o.start(t);
    o.stop(t + time);
  }

  chime(): void {
    [659, 880, 1175].forEach((f, i) => setTimeout(() => this.blip(f, 0.5, 0.14), i * 110));
  }

  /** Scoppio lontano di un fuoco d'artificio. */
  boom(): void {
    if (this.ctx?.state !== 'running' || this.muted) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    const f = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    src.buffer = this.noise;
    f.type = 'lowpass';
    f.frequency.setValueAtTime(1100 + Math.random() * 700, t);
    f.frequency.exponentialRampToValueAtTime(110, t + 0.7);
    g.gain.setValueAtTime(0.16 + Math.random() * 0.12, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 1);
    src.connect(f).connect(g).connect(this.ctx.destination);
    src.start(t, Math.random(), 1);
  }

  thud(speed: number): void {
    this.blip(70, 0.25, Math.min(0.6, speed * 0.05));
  }

  update(world: World): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const p = this.race.phase;
    const on = !this.muted && (isDriving(p) || p === 'lights' || p === 'resuming');
    const now = ctx.currentTime;
    this.master.gain.setTargetAtTime(on ? 0.3 * Math.max(0.25, this.race.timeScale) : 0, now, 0.08);
    for (const [, car] of world.each(VehicleState)) {
      const rev = car.rpm / CAR.redline;
      const base = 48 + rev * 330;
      for (const { osc, ratio } of this.oscs) osc.frequency.setTargetAtTime(base * ratio, now, 0.018);
      this.tone.frequency.setTargetAtTime(420 + rev * 2300 + car.throttle * 1500, now, 0.04);
      this.engine.gain.setTargetAtTime(car.shiftTimer > 0 ? 0.25 : 0.42 + car.throttle * 0.55, now, 0.02);
      this.wind.gain.setTargetAtTime(Math.min(0.7, (car.vx / 90) ** 2 * 0.7), now, 0.1);
      let slide = 0;
      for (const w of car.wheels) if (w.surface === 'asphalt') slide = Math.max(slide, w.usage - 1.5);
      const loose = car.wheels.some((w) => w.surface !== 'asphalt') ? 0.35 : 0;
      this.tyres.gain.setTargetAtTime(car.vx > 4 ? Math.min(0.5, slide * 0.5 + loose) : 0, now, 0.05);
    }
  }
}
