import { surfaceAt, type Surface, type Track, type TrackPoint, locate } from '../track/track';
import { WALL_AT } from '../track/layout';
import { CAR, SURFACES, WHEELBASE } from './config';

const G = 9.81;

export interface WheelState {
  load: number;
  /** Aderenza usata, 0..1+ (oltre 1 lo pneumatico scivola). */
  usage: number;
  surface: Surface;
}

/** Riferimento vettura: x avanti, y a sinistra, imbardata positiva a sinistra. Ruote: AS, AD, PS, PD. */
export class VehicleState {
  x = 0;
  z = 0;
  yaw = 0;
  vx = 0;
  vy = 0;
  yawRate = 0;
  steer = 0;
  /** Accelerazioni filtrate: il ritardo delle sospensioni nel trasferimento di carico. */
  ax = 0;
  ay = 0;
  gear = 1;
  rpm = 4000;
  shiftTimer = 0;
  /** Cambio manuale e marcia richiesta (-1, 0, +1), consumata al passo successivo. */
  manual = false;
  shiftRequest = 0;
  throttle = 0;
  brake = 0;
  /** Velocità dell'ultimo urto, azzerata da chi la consuma. */
  impact = 0;
  readonly wheels: WheelState[] = [0, 1, 2, 3].map(() => ({ load: 1960, usage: 0, surface: 'asphalt' }));
  readonly at: TrackPoint = { index: 0, s: 0, d: 0 };
}

export interface DriverControls {
  /** -1 sinistra … +1 destra. */
  steer: number;
  throttle: number;
  brake: number;
}

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

const tyreCurve = (slip: number): number => Math.sin(CAR.tyreC * Math.atan(CAR.tyreB * slip));

export function placeOnTrack(car: VehicleState, track: Track, s: number, d = 0): void {
  const i = Math.round((((s % track.length) + track.length) % track.length) / track.step) % track.n;
  car.x = track.x[i]! + track.tz[i]! * d;
  car.z = track.z[i]! - track.tx[i]! * d;
  car.yaw = Math.atan2(track.tx[i]!, track.tz[i]!);
  car.vx = car.vy = car.yawRate = car.steer = car.ax = car.ay = 0;
  car.gear = 1;
  car.rpm = 4000;
  car.shiftRequest = car.shiftTimer = car.impact = car.throttle = car.brake = 0;
  locate(track, car.x, car.z, i, car.at);
}

function updateSteering(car: VehicleState, input: DriverControls, track: Track, assists: boolean, dt: number): void {
  const v = Math.max(4, Math.abs(car.vx));
  const wet = Math.min(SURFACES[car.wheels[0]!.surface].grip, SURFACES[car.wheels[1]!.surface].grip);
  const lateral = 0.95 * CAR.mu * wet * (G + (CAR.downforce * v * v) / CAR.mass);
  const kMax = Math.min(Math.tan(CAR.maxSteer) / WHEELBASE, lateral / (v * v));
  // Curva progressiva: precisione vicino al centro, piena sterzata a fondo corsa.
  const cmd = -Math.sign(input.steer) * Math.abs(input.steer) ** CAR.steerCurve;
  let target: number;
  if (assists) {
    const ahead = track.k[(car.at.index + Math.round((v * 0.12) / track.step)) % track.n]!;
    const guide = Math.abs(car.at.d) < 8 ? clamp(ahead, -kMax, kMax) * 0.45 * (1 - Math.abs(cmd)) : 0;
    const k = clamp(cmd * kMax + guide, -kMax, kMax);
    // Anello chiuso sull'imbardata: controsterza da solo se il retrotreno parte.
    const wanted = WHEELBASE * k + 0.16 * (k * car.vx - car.yawRate);
    const heading = Math.atan2(car.vy + CAR.front * car.yawRate, v);
    target = car.vx > 5 ? clamp(wanted, heading - CAR.slipPeak, heading + CAR.slipPeak) : wanted;
  } else {
    target = cmd * (WHEELBASE * kMax + 0.06);
  }
  target = clamp(target, -CAR.maxSteer, CAR.maxSteer);
  const rate = 3.2 * dt;
  car.steer += clamp(target - car.steer, -rate, rate);
}

/** Cambio e motore; restituisce la forza motrice richiesta (N). */
function updateDrivetrain(car: VehicleState, dt: number): number {
  const v = Math.max(0, car.vx);
  car.shiftTimer = Math.max(0, car.shiftTimer - dt);
  const rpmIn = (gear: number): number => (v / CAR.gearTop[gear - 1]!) * CAR.redline;
  if (car.manual) {
    const gear = car.gear + car.shiftRequest;
    // Come sulle vere: niente scalate che manderebbero il motore fuori giri.
    if (car.shiftRequest !== 0 && gear >= 1 && gear <= 8 && rpmIn(gear) < CAR.redline * 1.04) {
      car.gear = gear;
      car.shiftTimer = CAR.shiftTime;
    }
  } else if (car.shiftTimer === 0) {
    if (car.gear < 8 && rpmIn(car.gear) > CAR.redline * 0.975) {
      car.gear++;
      car.shiftTimer = CAR.shiftTime;
    } else if (car.gear > 1 && rpmIn(car.gear - 1) < CAR.redline * 0.88) {
      car.gear--;
      car.shiftTimer = CAR.shiftTime;
    }
  }
  car.shiftRequest = 0;
  const wanted = clamp(rpmIn(car.gear), 3800 + car.throttle * 2600, CAR.redline);
  car.rpm += (wanted - car.rpm) * Math.min(1, dt * 28);
  if (car.shiftTimer > 0 || rpmIn(car.gear) > CAR.redline * 1.01) return 0; // cambiata o limitatore
  const band = clamp(1 - ((car.rpm - 10_800) / 9000) ** 2, 0.3, 1);
  const torque = (1.25 * CAR.power) / CAR.gearTop[car.gear - 1]!;
  return car.throttle * Math.min(CAR.maxDrive, Math.min(torque, CAR.power / Math.max(v, 5)) * band);
}

function hitBarrier(car: VehicleState, track: Track): void {
  const { index: i, d } = car.at;
  const limit = WALL_AT - 1;
  if (Math.abs(d) <= limit) return;
  const side = Math.sign(d);
  const nx = track.tz[i]! * side;
  const nz = -track.tx[i]! * side;
  car.x -= nx * (Math.abs(d) - limit);
  car.z -= nz * (Math.abs(d) - limit);
  const sin = Math.sin(car.yaw);
  const cos = Math.cos(car.yaw);
  let wx = sin * car.vx + cos * car.vy;
  let wz = cos * car.vx - sin * car.vy;
  const out = wx * nx + wz * nz;
  if (out > 0) {
    const scrub = Math.max(0.45, 1 - out * 0.035);
    wx = (wx - nx * out * 1.25) * scrub;
    wz = (wz - nz * out * 1.25) * scrub;
    if (out > 1.5) car.impact = Math.max(car.impact, out);
    // La barriera raddrizza il muso lungo la pista.
    const dir = Math.atan2(track.tx[i]!, track.tz[i]!);
    const rel = Math.atan2(Math.sin(dir - car.yaw), Math.cos(dir - car.yaw));
    car.yaw += rel * 0.08;
    car.yawRate *= 0.4;
    car.vx = wx * Math.sin(car.yaw) + wz * Math.cos(car.yaw);
    car.vy = wx * Math.cos(car.yaw) - wz * Math.sin(car.yaw);
  }
  locate(track, car.x, car.z, i, car.at, 3);
}

export function stepVehicle(car: VehicleState, input: DriverControls, track: Track, assists: boolean, dt: number): void {
  const pedal = (now: number, want: number, up: number, down: number): number =>
    now + clamp(want - now, -down * dt, up * dt);
  car.throttle = pedal(car.throttle, input.brake > 0.05 ? 0 : input.throttle, 6, 12);
  car.brake = pedal(car.brake, input.brake, 9, 14);
  updateSteering(car, input, track, assists, dt);

  const i = car.at.index;
  const sin = Math.sin(car.yaw);
  const cos = Math.cos(car.yaw);
  const speed2 = car.vx * car.vx + car.vy * car.vy;
  const reversing = car.vx < 0.8 && car.brake > 0.3 && car.throttle < 0.1;
  const drive = reversing ? (car.vx > -6 ? -3500 : 0) : updateDrivetrain(car, dt);
  const braking = reversing ? 0 : car.brake * CAR.maxBrake;

  // Carichi verticali: statico + dossi/avvallamenti + aerodinamica + trasferimenti.
  const down = CAR.downforce * speed2;
  const weight = CAR.mass * Math.max(2, G + track.kv[i]! * speed2);
  const frontAxle = (weight * CAR.rear) / WHEELBASE + down * CAR.aeroFront - (CAR.mass * car.ax * CAR.cgHeight) / WHEELBASE;
  const rearAxle = (weight * CAR.front) / WHEELBASE + down * (1 - CAR.aeroFront) + (CAR.mass * car.ax * CAR.cgHeight) / WHEELBASE;
  const roll = (CAR.mass * car.ay * CAR.cgHeight) / (2 * CAR.halfTrack);

  let fx = 0;
  let fy = 0;
  let mz = 0;
  for (let w = 0; w < 4; w++) {
    const wheel = car.wheels[w]!;
    const isFront = w < 2;
    const lx = isFront ? CAR.front : -CAR.rear;
    const ly = w % 2 === 0 ? CAR.halfTrack : -CAR.halfTrack;
    // Curvando a sinistra (ay > 0) si carica il lato destro.
    const transfer = roll * (isFront ? CAR.rollFront : 1 - CAR.rollFront) * -Math.sign(ly);
    wheel.load = Math.max(60, (isFront ? frontAxle : rearAxle) / 2 + transfer);

    const offX = sin * lx + cos * ly;
    const offZ = cos * lx - sin * ly;
    wheel.surface = surfaceAt(track, i, car.at.d + offX * track.tz[i]! - offZ * track.tx[i]!);
    const ground = SURFACES[wheel.surface];

    const mu = CAR.mu * ground.grip * clamp(1 - CAR.loadSensitivity * (wheel.load / CAR.refLoad - 1), 0.75, 1.08);
    const fMax = mu * wheel.load;
    const steer = isFront ? car.steer : 0;
    const wvx = car.vx - car.yawRate * ly;
    const wvy = car.vy + car.yawRate * lx;
    const slip = Math.atan2(wvy, Math.max(8, Math.abs(wvx))) - (car.vx < 0 ? -steer : steer);
    const side = tyreCurve(slip);

    let long = isFront ? 0 : drive / 2;
    if (braking > 0) {
      long -= ((isFront ? CAR.brakeFront : 1 - CAR.brakeFront) / 2) * braking * clamp(car.vx / 1.5, -1, 1);
    }
    const spare = Math.sqrt(Math.max(0, 1 - (0.92 * side) ** 2));
    let sideShare: number;
    if (assists) {
      const cap = fMax * (long > 0 ? 0.95 * spare : Math.max(0.35, 0.95 * spare));
      long = clamp(long, -cap, cap);
      sideShare = Math.sqrt(Math.max(0, 1 - (long / fMax) ** 2));
    } else if (Math.abs(long) > fMax) {
      long = 0.86 * Math.sign(long) * fMax; // pattinamento o bloccaggio
      sideShare = 0.3;
    } else {
      sideShare = Math.sqrt(1 - (long / fMax) ** 2);
    }
    const lat = -side * fMax * sideShare;
    wheel.usage = Math.max(Math.hypot(long, lat) / fMax, Math.abs(slip) / CAR.slipPeak * Math.min(1, Math.abs(car.vx) / 12));

    const rolling = ground.drag * wheel.load * clamp(car.vx, -1, 1);
    const cs = Math.cos(steer);
    const sn = Math.sin(steer);
    const wfx = long * cs - lat * sn - rolling;
    const wfy = long * sn + lat * cs;
    fx += wfx;
    fy += wfy;
    mz += lx * wfy - ly * wfx;
  }

  fx -= CAR.drag * car.vx * Math.abs(car.vx);
  // Salite e discese: componente della gravità lungo la pista.
  const grade = CAR.mass * G * track.slope[i]!;
  fx -= grade * (sin * track.tx[i]! + cos * track.tz[i]!);
  fy -= grade * (cos * track.tx[i]! - sin * track.tz[i]!);
  if (assists) mz -= 2600 * car.yawRate * Math.min(1, Math.abs(car.vy) / 6);

  const ax = fx / CAR.mass;
  const ay = fy / CAR.mass;
  const lag = Math.min(1, dt / 0.06);
  car.ax += (ax - car.ax) * lag;
  car.ay += (ay - car.ay) * lag;
  const vx = car.vx;
  car.vx += (ax + car.yawRate * car.vy) * dt;
  car.vy += (ay - car.yawRate * vx) * dt;
  car.yawRate += (mz / CAR.inertia) * dt;
  if (Math.abs(car.vx) < 0.4 && car.throttle < 0.02 && !reversing) {
    car.vx *= 0.9;
    car.vy *= 0.9;
    car.yawRate *= 0.9;
  }
  car.yaw += car.yawRate * dt;
  const s2 = Math.sin(car.yaw);
  const c2 = Math.cos(car.yaw);
  car.x += (s2 * car.vx + c2 * car.vy) * dt;
  car.z += (c2 * car.vx - s2 * car.vy) * dt;
  locate(track, car.x, car.z, i, car.at, 4);
  hitBarrier(car, track);
}
