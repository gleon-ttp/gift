import type { System, World } from '../ecs/world';
import type { RaceState } from '../game/state';
import { VehicleState } from '../physics/vehicle';

/** Vibrazione leggera sul cordolo, dove il browser la concede (Android: Safari non la offre). */
export class HapticSystem implements System {
  readonly stage = 'frame';
  readonly priority = 58;
  private wait = 0;

  constructor(private readonly race: RaceState) {}

  update(world: World, dt: number): void {
    this.wait -= dt;
    if (this.wait > 0 || this.race.phase !== 'racing' || !navigator.vibrate) return;
    for (const [, car] of world.each(VehicleState)) {
      if (car.vx < 5 || !car.wheels.some((w) => w.surface === 'kerb')) continue;
      this.wait = 0.09;
      navigator.vibrate(14);
    }
  }
}
