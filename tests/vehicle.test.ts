import { describe, expect, it } from 'vitest';
import { autopilot } from '../src/physics/autopilot';
import { VehicleState, placeOnTrack, stepVehicle } from '../src/physics/vehicle';
import { advance, buildTrack } from '../src/track/track';

const track = buildTrack();
const DT = 1 / 240;
const spawn = (s = 0, v = 0): VehicleState => {
  const car = new VehicleState();
  placeOnTrack(car, track, s);
  car.vx = v;
  return car;
};
const run = (car: VehicleState, seconds: number, input: { steer?: number; throttle?: number; brake?: number }, assists = true, each?: () => void): void => {
  for (let t = 0; t < seconds; t += DT) {
    stepVehicle(car, { steer: 0, throttle: 0, brake: 0, ...input }, track, assists, DT);
    each?.();
  }
};

describe('fisica', () => {
  it('sta ferma se nessuno tocca nulla', () => {
    const car = spawn();
    run(car, 3, {});
    expect(Math.abs(car.vx)).toBeLessThan(0.6);
  });

  it('0-100 km/h da Formula 1', () => {
    const car = spawn();
    let t = 0;
    while (car.vx < 27.8 && t < 10) {
      stepVehicle(car, { steer: 0, throttle: 1, brake: 0 }, track, true, DT);
      t += DT;
    }
    expect(t).toBeGreaterThan(2);
    expect(t).toBeLessThan(3.6);
  });

  it('in frenata sposta il carico davanti, in curva sul lato esterno', () => {
    const car = spawn(0, 60);
    run(car, 0.4, { brake: 1 });
    const [fl, fr, rl, rr] = car.wheels.map((w) => w.load) as [number, number, number, number];
    expect(car.ax).toBeLessThan(-25);
    expect(fl + fr).toBeGreaterThan(rl + rr);
    const turn = spawn(0, 40);
    run(turn, 0.5, { steer: 1 });
    expect(turn.yawRate).toBeLessThan(0); // destra
    expect(turn.wheels[0]!.load).toBeGreaterThan(turn.wheels[1]!.load * 1.2);
  });

  it('sull’erba frena molto meno', () => {
    const road = spawn(0, 40);
    const grass = spawn(0, 40);
    grass.x += track.tz[0]! * 12;
    grass.z -= track.tx[0]! * 12;
    run(road, 0.6, { brake: 1 });
    run(grass, 0.6, { brake: 1 });
    expect(road.vx).toBeLessThan(grass.vx - 5);
  });

  it('le barriere trattengono la vettura anche a gas e sterzo a fondo', () => {
    for (const assists of [true, false]) {
      const car = spawn(0, 70);
      run(car, 25, { steer: 1, throttle: 1 }, assists, () => {
        expect(Number.isFinite(car.x + car.z + car.vx + car.yawRate)).toBe(true);
        expect(Math.abs(car.at.d)).toBeLessThan(20);
      });
    }
  });

  it('completa il giro intero restando in pista', () => {
    const car = spawn(0);
    const input = { steer: 0, throttle: 0, brake: 0 };
    let t = 0;
    let travelled = 0;
    let prev = car.at.s;
    let off = 0;
    let top = 0;
    let worst = 0;
    while (travelled < track.length && t < 600) {
      autopilot(car, track, input);
      stepVehicle(car, input, track, true, DT);
      travelled += advance(track, prev, car.at.s);
      prev = car.at.s;
      t += DT;
      top = Math.max(top, car.vx);
      worst = Math.max(worst, Math.abs(car.at.d));
      if (Math.abs(car.at.d) > 7.9) off += DT;
    }
    console.log(`scostamento max ${worst.toFixed(2)} giro ${t.toFixed(1)} s, punta ${(top * 3.6).toFixed(0)} km/h, fuori ${off.toFixed(1)} s, ${track.length.toFixed(0)} m`);
    expect(travelled).toBeGreaterThan(track.length - 1);
    expect(off).toBeLessThan(1);
    expect(t).toBeGreaterThan(150);
    expect(t).toBeLessThan(330);
  });
});
