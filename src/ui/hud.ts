import type { System, World } from '../ecs/world';
import { Rival } from '../game/rivals';
import { Checkpoint, DriverInput, LapProgress, RaceState } from '../game/state';
import { CAR } from '../physics/config';
import { VehicleState } from '../physics/vehicle';
import { wrap, type Track } from '../track/track';
import { formatTime } from './format';

export const $ = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Manca #${id}`);
  return el as T;
};

/** Minimappa: tracciato disegnato una volta sola, sopra si aggiornano percorso e vettura. */
class Minimap {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly base = document.createElement('canvas');
  private readonly w = 128;
  private readonly h = 82;
  private readonly dpr = Math.min(3, window.devicePixelRatio || 1);
  private readonly scale: number;
  private readonly ox: number;
  private readonly oz: number;

  constructor(canvas: HTMLCanvasElement, private readonly track: Track) {
    for (const c of [canvas, this.base]) {
      c.width = this.w * this.dpr;
      c.height = this.h * this.dpr;
    }
    this.ctx = canvas.getContext('2d')!;
    let [x0, x1, z0, z1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (let i = 0; i < track.n; i++) {
      x0 = Math.min(x0, track.x[i]!);
      x1 = Math.max(x1, track.x[i]!);
      z0 = Math.min(z0, track.z[i]!);
      z1 = Math.max(z1, track.z[i]!);
    }
    this.scale = Math.min((this.w - 18) / (x1 - x0), (this.h - 18) / (z1 - z0));
    this.ox = this.w / 2 - ((x0 + x1) / 2) * this.scale;
    this.oz = this.h / 2 - ((z0 + z1) / 2) * this.scale;
    const c = this.base.getContext('2d')!;
    c.scale(this.dpr, this.dpr);
    c.lineJoin = 'round';
    this.trace(c, 0, track.n);
    c.closePath();
    c.strokeStyle = 'rgba(246,243,234,.55)';
    c.lineWidth = 2.5;
    c.stroke();
  }

  private trace(c: CanvasRenderingContext2D, from: number, to: number): void {
    c.beginPath();
    for (let i = from; i < to; i += 8) c.lineTo(this.track.x[i]! * this.scale + this.ox, this.track.z[i]! * this.scale + this.oz);
  }

  draw(car: VehicleState, done: number, checkpoints: Iterable<[unknown, Checkpoint]>, rivals: Iterable<[unknown, Rival]>): void {
    const c = this.ctx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, c.canvas.width, c.canvas.height);
    c.drawImage(this.base, 0, 0);
    c.scale(this.dpr, this.dpr);
    c.lineJoin = 'round';
    this.trace(c, 0, Math.floor(Math.max(0, Math.min(1, done)) * this.track.n));
    c.strokeStyle = '#f6f3ea';
    c.lineWidth = 3;
    c.stroke();
    for (const [, cp] of checkpoints) {
      const i = Math.round(cp.at * this.track.n) % this.track.n;
      const x = this.track.x[i]! * this.scale + this.ox;
      const y = this.track.z[i]! * this.scale + this.oz;
      c.fillStyle = cp.passed ? '#f2c417' : '#15171c';
      c.strokeStyle = '#f2c417';
      c.lineWidth = 1.5;
      c.beginPath();
      c.rect(x - 3.5, y - 2.75, 7, 5.5);
      c.fill();
      c.stroke();
    }
    for (const [, r] of rivals) {
      const i = wrap(Math.round(r.travelled / this.track.step), this.track.n);
      c.fillStyle = r.color;
      c.beginPath();
      c.arc(this.track.x[i]! * this.scale + this.ox, this.track.z[i]! * this.scale + this.oz, 2.6, 0, Math.PI * 2);
      c.fill();
    }
    c.fillStyle = '#ff3b30';
    c.strokeStyle = '#fff';
    c.lineWidth = 1.5;
    c.beginPath();
    c.arc(car.x * this.scale + this.ox, car.z * this.scale + this.oz, 4, 0, Math.PI * 2);
    c.fill();
    c.stroke();
  }
}

export class HudSystem implements System {
  readonly stage = 'frame';
  readonly priority = 50;
  private readonly time = $('time');
  private readonly distance = $('distance');
  private readonly rank = $('rank');
  private readonly gap = $('gap');
  private readonly speed = $('speed');
  private readonly gear = $('gear');
  private readonly revs: HTMLElement[];
  private readonly tyres = [...$('tyres').children] as HTMLElement[];
  private readonly steer = $('steer-mark');
  private readonly bars = [$('bar-brake'), $('bar-gas')] as const;
  private readonly map: Minimap;
  private readonly cache = new Map<HTMLElement, string>();
  private lit = -1;
  private tick = 0;

  constructor(private readonly track: Track, private readonly race: RaceState) {
    this.map = new Minimap($<HTMLCanvasElement>('map'), track);
    this.revs = Array.from({ length: 12 }, () => $('revs').appendChild(document.createElement('i')));
  }

  /** Tocca il DOM solo quando il testo cambia davvero. */
  private text(el: HTMLElement, value: string): void {
    if (this.cache.get(el) === value) return;
    this.cache.set(el, value);
    el.textContent = value;
  }

  /** Posizione e distacco da chi precede (o da chi insegue, se si è primi). */
  private ranking(world: World, travelled: number, speed: number): void {
    if (this.race.phase === 'finished') return;
    let place = 1;
    let total = 1;
    let ahead: Rival | null = null;
    let behind: Rival | null = null;
    for (const [, r] of world.each(Rival)) {
      total++;
      if (r.travelled > travelled) {
        place++;
        if (!ahead || r.travelled < ahead.travelled) ahead = r;
      } else if (!behind || r.travelled > behind.travelled) behind = r;
    }
    this.text(this.rank, `${place}°/${total}`);
    const near = ahead ?? behind;
    if (!near) return;
    const seconds = Math.abs(near.travelled - travelled) / Math.max(15, speed);
    this.text(this.gap, `${near.name} ${ahead ? 'a' : 'dietro di'} ${seconds.toFixed(1).replace('.', ',')} s`);
  }

  update(world: World): void {
    if (this.race.phase === 'menu' || this.race.phase === 'memory') return;
    for (const [id, car] of world.each(VehicleState)) {
      const lap = world.get(id, LapProgress);
      this.text(this.time, formatTime(this.race.lapTime));
      this.text(this.speed, String(Math.round(Math.abs(car.vx) * 3.6)));
      this.text(this.gear, car.vx < -0.5 ? 'R' : this.race.phase === 'lights' ? 'N' : String(car.gear));
      const lit = Math.round(Math.max(0, Math.min(1, (car.rpm / CAR.redline - 0.62) / 0.36)) * 12);
      if (lit !== this.lit) {
        this.lit = lit;
        this.revs.forEach((r, i) => r.classList.toggle('on', i < lit));
      }
      this.bars[0].style.setProperty('--v', car.brake.toFixed(2));
      this.bars[1].style.setProperty('--v', car.throttle.toFixed(2));
      this.steer.style.transform = `translateX(${(world.get(id, DriverInput).steer * 97).toFixed(1)}px)`;
      if (++this.tick % 5) return; // gomme e mappa bastano a 12 Hz
      this.text(this.distance, `${(Math.max(0, this.track.length - lap.travelled) / 1000).toFixed(1)} km al traguardo`);
      car.wheels.forEach((w, i) => {
        const el = this.tyres[i]!;
        // Dimensione = carico verticale, colore = quanta aderenza sta usando.
        el.style.transform = `scale(${Math.min(1.35, 0.55 + w.load / 9000).toFixed(2)})`;
        el.style.background = `hsl(${Math.round(145 * (1 - Math.min(1, Math.max(0, (w.usage - 0.45) / 0.8))))} 72% 52%)`;
      });
      const racing = this.race.mode === 'race';
      if (racing) this.ranking(world, lap.travelled, car.vx);
      this.map.draw(car, lap.travelled / this.track.length, racing ? [] : world.each(Checkpoint), racing ? world.each(Rival) : []);
    }
  }
}
