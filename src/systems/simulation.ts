import type { EventBus } from '../ecs/events';
import type { EntityId, System, World } from '../ecs/world';
import { Rival, gridSlot } from '../game/rivals';
import { Checkpoint, DriverInput, LapProgress, PreviousPose, RaceState, isDriving, type GameEvents, type Phase } from '../game/state';
import { autopilot } from '../physics/autopilot';
import { VehicleState, placeOnTrack, stepVehicle } from '../physics/vehicle';
import { advance, type Track } from '../track/track';

export const FIXED_DT = 1 / 240;

/** Fisica della vettura e avanzamento sul giro, a passo fisso. */
export class VehicleSystem implements System {
  readonly stage = 'fixed';
  readonly priority = 10;
  constructor(
    private readonly track: Track,
    private readonly race: RaceState,
    private readonly events: EventBus<GameEvents>,
  ) {}

  update(world: World, dt: number): void {
    for (const [id, car] of world.each(VehicleState)) {
      const input = world.get(id, DriverInput);
      const prev = world.get(id, PreviousPose);
      const lap = world.get(id, LapProgress);
      prev.x = car.x;
      prev.z = car.z;
      prev.yaw = car.yaw;
      prev.s = car.at.s;
      prev.d = car.at.d;
      if (this.race.autopilot) autopilot(car, this.track, input);
      else if (this.race.phase === 'finished') autopilot(car, this.track, input, 0.45);
      stepVehicle(car, input, this.track, this.race.assists || this.race.phase === 'finished', dt);
      lap.travelled += advance(this.track, lap.lastS, car.at.s);
      lap.lastS = car.at.s;
      if (car.impact > 0) {
        this.events.emit('impact', { speed: car.impact });
        car.impact = 0;
      }
    }
  }
}

/** Checkpoint fotografici, cronometro e traguardo. */
export class RaceRulesSystem implements System {
  readonly stage = 'fixed';
  readonly priority = 20;
  constructor(
    private readonly track: Track,
    private readonly race: RaceState,
    private readonly events: EventBus<GameEvents>,
    private readonly director: RaceDirector,
  ) {}

  update(world: World, dt: number): void {
    if (this.race.phase === 'finished') return;
    this.race.lapTime += dt;
    for (const [, lap] of world.each(LapProgress)) {
      if (this.race.phase === 'racing' && this.race.mode === 'lap') {
        for (const [, cp] of world.each(Checkpoint)) {
          if (cp.passed || lap.travelled < cp.at * this.track.length) continue;
          cp.passed = true;
          this.director.openMemory(cp);
          break;
        }
      }
      if (this.race.phase === 'racing' && lap.travelled >= this.track.length) {
        this.director.setPhase('finished');
        this.events.emit('finish', { time: this.race.lapTime });
      }
    }
  }
}

/** Regia: semafori, rallentatore verso il ricordo, ripartenza. Lavora in tempo reale. */
export class RaceDirector implements System {
  readonly stage = 'frame';
  readonly priority = 0;
  private lights = 0;
  private count = 0;
  private hold = 0;
  private current: Checkpoint | null = null;
  private beforePause: Phase = 'racing';

  constructor(
    private readonly world: World,
    private readonly carId: EntityId,
    private readonly track: Track,
    private readonly race: RaceState,
    private readonly events: EventBus<GameEvents>,
  ) {}

  private total(): number {
    let n = 0;
    for (const _ of this.world.each(Checkpoint)) n++;
    return n;
  }

  setPhase(to: Phase): void {
    const from = this.race.phase;
    this.race.phase = to;
    this.race.phaseTime = 0;
    this.events.emit('phase', { from, to });
  }

  toGrid(): void {
    const car = this.world.get(this.carId, VehicleState);
    // In gara si parte dal fondo: c'è tutto il gruppo da rimontare.
    let slot = 0;
    if (this.race.mode === 'race') for (const [, r] of this.world.each(Rival)) r.place(slot++);
    const grid = gridSlot(slot);
    placeOnTrack(car, this.track, this.track.length - grid.back, grid.d);
    const lap = this.world.get(this.carId, LapProgress);
    lap.lastS = car.at.s;
    lap.travelled = car.at.s - this.track.length;
    this.syncPose();
    for (const [, cp] of this.world.each(Checkpoint)) cp.passed = false;
    this.race.lapTime = 0;
    this.race.timeScale = 1;
  }

  start(): void {
    this.toGrid();
    this.lights = 0;
    this.hold = 0.4 + Math.random() * 0.7;
    this.setPhase('lights');
    this.events.emit('light', { on: 0 });
  }

  openMemory(checkpoint: Checkpoint): void {
    this.current = checkpoint;
    this.setPhase('memory-in');
    this.events.emit('checkpoint', { checkpoint, total: this.total() });
  }

  resume(): void {
    if (this.race.phase === 'memory' || this.race.phase === 'paused') {
      if (this.race.phase === 'paused' && this.beforePause !== 'racing') return this.setPhase(this.beforePause);
      this.count = 4;
      this.setPhase('resuming');
    }
  }

  pause(): void {
    const p = this.race.phase;
    if (p !== 'racing' && p !== 'lights' && p !== 'resuming') return;
    if (p === 'lights') {
      this.lights = 0;
      this.events.emit('light', { on: 0 });
    }
    this.beforePause = p === 'lights' ? 'lights' : 'racing';
    this.setPhase('paused');
  }

  /** Rimette la vettura ferma al centro pista, senza perdere né guadagnare strada. */
  recover(): void {
    if (this.race.phase !== 'racing') return;
    placeOnTrack(this.world.get(this.carId, VehicleState), this.track, this.world.get(this.carId, LapProgress).lastS);
    this.syncPose();
  }

  private syncPose(): void {
    const car = this.world.get(this.carId, VehicleState);
    Object.assign(this.world.get(this.carId, PreviousPose), { x: car.x, z: car.z, yaw: car.yaw, s: car.at.s, d: car.at.d });
  }

  update(_world: World, dt: number): void {
    const race = this.race;
    race.phaseTime += dt;
    const t = race.phaseTime;
    switch (race.phase) {
      case 'lights': {
        const on = Math.min(5, Math.floor((t + 0.25) / 0.5));
        if (on !== this.lights) {
          this.lights = on;
          this.events.emit('light', { on });
        }
        if (t > 2.25 + this.hold) {
          this.setPhase('racing');
          this.events.emit('go', null);
        }
        break;
      }
      case 'memory-in':
        race.timeScale = Math.max(0.05, 1 - t / 0.95);
        if (t > 1 && this.current) {
          this.setPhase('memory');
          this.events.emit('memory', { checkpoint: this.current, total: this.total() });
        }
        break;
      case 'resuming': {
        const left = 3 - Math.floor(t / 0.6);
        if (left !== this.count) {
          this.count = left;
          this.events.emit('countdown', { left });
        }
        if (left <= 0) {
          race.timeScale = 0.35;
          this.setPhase('racing');
        }
        break;
      }
      case 'racing':
        race.timeScale = Math.min(1, race.timeScale + dt * 0.9);
        break;
      default:
        if (race.phase === 'finished') race.timeScale = 1;
    }
  }

  get simulating(): boolean {
    return isDriving(this.race.phase);
  }
}
