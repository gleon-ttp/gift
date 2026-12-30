import type { System, World } from '../ecs/world';
import { LapProgress, type RaceState } from '../game/state';
import { CAR_LENGTH, CAR_WIDTH, LEVELS, Rival, separate, type Body } from '../game/rivals';
import { VehicleState } from '../physics/vehicle';
import type { Track } from '../track/track';

/** Muove gli avversari e risolve i contatti col giocatore. */
export class RivalSystem implements System {
  readonly stage = 'fixed';
  readonly priority = 15;
  private readonly me: Body = { travelled: 0, d: 0, v: 0 };
  private bodies: Body[] = [];
  private pack: Rival[] = [];

  constructor(private readonly track: Track, private readonly race: RaceState) {}

  update(world: World, dt: number): void {
    if (this.race.mode !== 'race') return;
    if (this.pack.length === 0) {
      for (const [, r] of world.each(Rival)) this.pack.push(r);
      this.bodies = [...this.pack, this.me];
    }
    for (const [id, car] of world.each(VehicleState)) {
      const lap = world.get(id, LapProgress);
      Object.assign(this.me, { travelled: lap.travelled, d: car.at.d, v: car.vx });
      const pace = LEVELS[this.race.level];
      for (const r of this.pack) {
        r.step(this.track, this.bodies, this.me, pace, dt);
        if (r.finish === null && r.travelled >= this.track.length) r.finish = this.race.lapTime;
      }
      for (let a = 0; a < this.pack.length; a++) {
        for (let b = a + 1; b < this.pack.length; b++) separate(this.pack[a]!, this.pack[b]!, dt);
        this.touch(car, this.pack[a]!);
      }
    }
  }

  private touch(car: VehicleState, r: Rival): void {
    const gap = r.travelled - this.me.travelled;
    const side = r.d - car.at.d;
    const { index: i } = car.at;
    const tx = this.track.tx[i]!;
    const tz = this.track.tz[i]!;
    // Di traverso si occupa più pista.
    const skew = Math.abs(Math.sin(car.yaw) * tz - Math.cos(car.yaw) * tx);
    const along = CAR_LENGTH - Math.abs(gap);
    const across = CAR_WIDTH + skew * 1.4 - Math.abs(side);
    if (along <= 0 || across <= 0) return;
    if (across < along * 0.8) {
      // Ruota a ruota: ci si allarga a vicenda.
      const dir = side >= 0 ? 1 : -1;
      const mine = Math.cos(car.yaw) * tz + Math.sin(car.yaw) * tx; // ~1 quando si è dritti
      const lateral = car.vy * mine + car.vx * (Math.sin(car.yaw) * tz - Math.cos(car.yaw) * tx);
      const closing = (lateral - r.vd) * dir;
      car.x -= tz * dir * across * 0.5;
      car.z += tx * dir * across * 0.5;
      r.d = Math.max(-6.4, Math.min(6.4, r.d + dir * across * 0.5));
      if (closing > 0) {
        car.vy -= dir * closing * 0.6;
        r.vd += dir * closing * 0.6;
        car.vx *= 1 - Math.min(0.03, closing * 0.008);
        if (closing > 0.8) car.impact = Math.max(car.impact, closing * 1.4);
      }
      return;
    }
    // Tamponamento: chi sta dietro perde velocità, chi sta davanti prende una spinta.
    const dir = gap >= 0 ? 1 : -1;
    const closing = (car.vx - r.v) * dir;
    car.x -= tx * dir * along * 0.5;
    car.z -= tz * dir * along * 0.5;
    r.travelled += dir * along * 0.5;
    if (closing <= 0) return;
    car.vx -= dir * closing * 0.62;
    r.v = Math.max(0, r.v + dir * closing * 0.62);
    if (closing > 1.2) car.impact = Math.max(car.impact, closing * 0.7);
  }
}
