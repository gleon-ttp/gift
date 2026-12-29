import { wrap, type Track } from '../track/track';
import { CAR } from './config';
import type { DriverControls, VehicleState } from './vehicle';

/** Pilota automatico sulla traiettoria ideale: collauda il giro intero (test e `?auto`). */
export function autopilot(car: VehicleState, track: Track, out: DriverControls, pace = 0.94): void {
  const ahead = Math.round((7 + car.vx * 0.32) / track.step);
  const i = wrap(car.at.index + ahead, track.n);
  const gx = track.x[i]! + track.tz[i]! * track.line[i]! - car.x;
  const gz = track.z[i]! - track.tx[i]! * track.line[i]! - car.z;
  const angle = Math.atan2(gx, gz) - car.yaw;
  const err = Math.atan2(Math.sin(angle), Math.cos(angle));
  const v = Math.max(5, car.vx);
  const k = (2 * Math.sin(err)) / Math.hypot(gx, gz);
  const kMax = Math.min(0.095, (16.3 + 0.0062 * v * v) / (v * v));
  const cmd = Math.max(-1, Math.min(1, k / kMax));
  out.steer = -Math.sign(cmd) * Math.abs(cmd) ** (1 / CAR.steerCurve);
  const want = track.target[wrap(car.at.index + Math.round((car.vx * 0.12) / track.step), track.n)]! * pace;
  out.throttle = Math.max(0, Math.min(1, (want - car.vx) * 0.5));
  out.brake = Math.max(0, Math.min(1, (car.vx - want - 0.5) * 0.3));
}
