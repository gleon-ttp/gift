import { wrap, type Track } from '../track/track';
import { CAR } from '../physics/config';

export type Level = 'facili' | 'medi' | 'forti';
/** Quota della velocità ideale tenuta dagli avversari. */
export const LEVELS: Record<Level, number> = { facili: 0.71, medi: 0.79, forti: 0.88 };

export const DRIVERS = [
  ['Moretti', '#1267c9'], ['Ferri', '#f07d12'], ['Conti', '#0f9f8c'], ['Greco', '#e9e6de'], ['Galli', '#e8c012'], ['Riva', '#7a3cc2'], ['Bianchi', '#3fae35'],
] as const;

/** Ingombro in pista: sotto queste distanze due vetture si toccano. */
export const CAR_LENGTH = 5.4;
export const CAR_WIDTH = 1.95;
const EDGE = 5.4;

/** Avversario: corre in coordinate pista (metri percorsi, scostamento), niente fisica delle gomme. */
export class Rival {
  travelled = 0;
  d = 0;
  v = 0;
  /** Velocità laterale, positiva a sinistra. */
  vd = 0;
  prevTravelled = 0;
  prevD = 0;
  /** Tempo di gara all'arrivo, null finché corre. */
  finish: number | null = null;
  delay = 0;
  private start = 0;
  private lane = 0;

  constructor(
    readonly name: string,
    readonly color: string,
    /** Bravura relativa agli altri, attorno a 1. */
    readonly skill: number,
    /** Preferenza di traiettoria, così non corrono in fila indiana. */
    readonly bias: number,
  ) {}

  place(slot: number): void {
    const p = gridSlot(slot);
    this.travelled = this.prevTravelled = this.start = -p.back;
    this.d = this.prevD = this.lane = p.d;
    this.v = this.vd = 0;
    this.finish = null;
    this.delay = 0.12 + Math.random() * 0.3;
  }

  /** `others` comprende il giocatore; `player` serve a tenere compatto il gruppo. */
  step(track: Track, others: readonly Body[], player: Body, pace: number, dt: number): void {
    this.prevTravelled = this.travelled;
    this.prevD = this.d;
    this.delay -= dt;
    if (this.delay > 0) return;
    const i = wrap(Math.floor(this.travelled / track.step), track.n);
    const next = wrap(i + 1, track.n);

    // Chi è lontano dal giocatore rallenta o spinge un poco: la gara resta viva.
    const chase = Math.max(-0.05, Math.min(0.035, (player.travelled - this.travelled) / 900));
    let want = track.target[wrap(i + Math.round((this.v * 0.1) / track.step), track.n)]! * pace * this.skill * (1 + chase);

    const off = Math.min(1, Math.max(0, (this.travelled - this.start - 25) / 150));
    const line = (k: number): number => Math.max(-EDGE, Math.min(EDGE, track.line[k]! * 0.9 + this.bias));
    let goal = this.lane + (line(i) - this.lane) * off;
    let follow = ((line(next) - line(i)) / track.step) * this.v * off;
    for (const o of others) {
      if (o === this) continue;
      const gap = o.travelled - this.travelled;
      const closing = Math.max(0, this.v - o.v);
      if (gap < -CAR_LENGTH - 0.6 || gap > 14 + closing * 1.6 + (closing * closing) / 45) continue;
      if (Math.abs(o.d - goal) < 2.35) {
        // Passa dal lato più vicino in cui c'è posto.
        const left = o.d + 2.6;
        const right = o.d - 2.6;
        const fits = (d: number): boolean => Math.abs(d) <= EDGE + 0.3;
        const nearer = Math.abs(left - this.d) < Math.abs(right - this.d);
        goal = fits(left) && (nearer || !fits(right)) ? left : right;
        follow = 0;
      }
      if (gap > 0 && Math.abs(o.d - this.d) < 2.1) want = Math.min(want, Math.max(0, o.v) + Math.sqrt(36 * Math.max(0, gap - CAR_LENGTH - 0.8)));
    }
    goal = Math.max(-EDGE - 0.3, Math.min(EDGE + 0.3, goal));
    const reach = Math.min(3.4, this.v * 0.12);
    const vd = follow + Math.max(-reach, Math.min(reach, (goal - this.d) * 1.8));
    this.vd += Math.max(-16 * dt, Math.min(16 * dt, vd - this.vd));
    if (this.v < 1) this.vd = 0;
    this.d += this.vd * dt;

    if (this.v < want) {
      const push = Math.min(CAR.maxDrive, CAR.power / Math.max(8, this.v)) * 0.92 - CAR.drag * this.v * this.v;
      this.v = Math.min(want, this.v + Math.max(0, push / CAR.mass) * dt);
    } else this.v = Math.max(want, this.v - (10.5 + 0.004 * this.v * this.v) * dt);
    this.travelled += this.v * dt;
  }
}

/** Quel che serve sapere di una vettura per evitarla. */
export interface Body {
  travelled: number;
  d: number;
  v: number;
}

/** Piazzola della griglia: 0 = pole. */
export const gridSlot = (slot: number): { back: number; d: number } => ({ back: 16 + slot * 8, d: slot % 2 ? -2.4 : 2.4 });

export function createRivals(): Rival[] {
  return DRIVERS.map(([name, color], i) => new Rival(name, color, 1.03 - i * 0.015, [0.5, -0.6, 0.9, -0.2, -1, 0.7, 0][i]!));
}

/** Due vetture che si sovrappongono si spostano di lato, metà ciascuna. */
export function separate(a: Rival, b: Rival, dt: number): void {
  const along = Math.abs(a.travelled - b.travelled);
  const pen = CAR_WIDTH + 0.1 - Math.abs(a.d - b.d);
  if (along > CAR_LENGTH || pen <= 0) return;
  const side = a.d >= b.d ? 1 : -1;
  const move = Math.min(pen / 2, 2.5 * dt);
  a.d = Math.min(6.2, a.d + side * move);
  b.d = Math.max(-6.2, Math.min(6.2, b.d - side * move));
}

export interface Standing {
  name: string;
  you: boolean;
  time: number;
}

/** Classifica quando taglia il traguardo il giocatore: chi è ancora in pista ha il tempo stimato dal suo passo. */
export function standings(rivals: Iterable<Rival>, time: number, length: number): Standing[] {
  const out: Standing[] = [{ name: 'Tu', you: true, time }];
  for (const r of rivals) {
    const left = Math.max(0, length - r.travelled);
    const est = time + Math.max(0.05, left / Math.max(20, (Math.max(1, r.travelled) / Math.max(1, time)) * 0.98));
    out.push({ name: r.name, you: false, time: r.finish ?? est });
  }
  return out.sort((a, b) => a.time - b.time);
}
