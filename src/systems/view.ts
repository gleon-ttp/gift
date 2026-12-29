import * as THREE from 'three';
import type { System, World } from '../ecs/world';
import { DriverInput, LapProgress, PreviousPose, RaceState } from '../game/state';
import { CAR } from '../physics/config';
import { VehicleState } from '../physics/vehicle';
import type { CarModel } from '../render/car';
import type { Sky } from '../render/sky';
import type { TrackMesh } from '../render/trackMesh';
import { advance, surfaceHeight, wrap, type Track } from '../track/track';

/** Posa interpolata e pronta per il rendering, condivisa tra i sistemi grafici. */
export class RenderPose {
  readonly position = new THREE.Vector3();
  yaw = 0;
  speed = 0;
  s = 0;
  /** Scuotimento da cordolo, 0..1. */
  rattle = 0;
}

const damp = (now: number, want: number, rate: number, dt: number): number => want + (now - want) * Math.exp(-rate * dt);

export class CarViewSystem implements System {
  readonly stage = 'frame';
  readonly priority = 30;
  private pitch = 0;
  private roll = 0;
  private spin = 0;
  private time = 0;
  private readonly euler = new THREE.Euler(0, 0, 0, 'YXZ');

  constructor(
    private readonly track: Track,
    private readonly race: RaceState,
    private readonly model: CarModel,
    private readonly sky: Sky,
    private readonly trackMesh: TrackMesh,
  ) {}

  update(world: World, dt: number): void {
    for (const [id, car] of world.each(VehicleState)) {
      const prev = world.get(id, PreviousPose);
      const pose = world.get(id, RenderPose);
      const a = this.race.alpha;
      const { track, model } = this;
      const s = wrap(prev.s + advance(track, prev.s, car.at.s) * a, track.length);
      const d = prev.d + (car.at.d - prev.d) * a;
      pose.s = s;
      pose.yaw = prev.yaw + (car.yaw - prev.yaw) * a;
      pose.speed = Math.hypot(car.vx, car.vy);
      pose.position.set(prev.x + (car.x - prev.x) * a, surfaceHeight(track, s, d), prev.z + (car.z - prev.z) * a);

      const move = this.race.alpha >= 0 ? pose.speed * this.race.timeScale : 0;
      this.time += dt * this.race.timeScale;
      const i = car.at.index;
      const dir = Math.sin(car.yaw) * track.tx[i]! + Math.cos(car.yaw) * track.tz[i]!;
      const across = Math.sin(car.yaw) * track.tz[i]! - Math.cos(car.yaw) * track.tx[i]!;
      const lean = (surfaceHeight(track, s, d + 1) - surfaceHeight(track, s, d - 1)) / 2;
      model.root.position.copy(pose.position);
      this.euler.set(-Math.atan(track.slope[i]! * dir + lean * across), pose.yaw, Math.atan(lean * dir));
      model.root.quaternion.setFromEuler(this.euler);

      this.pitch = damp(this.pitch, -car.ax * 0.00055, 11, dt);
      this.roll = damp(this.roll, car.ay * 0.0011, 11, dt);
      let shake = 0;
      for (const w of car.wheels) shake += { asphalt: 0.04, kerb: 1, grass: 0.8, gravel: 1.2 }[w.surface];
      shake *= Math.min(1, move / 30) * 0.004;
      model.body.rotation.set(this.pitch + shake * Math.sin(this.time * 71), 0, -this.roll + shake * Math.sin(this.time * 53));
      model.body.position.y = shake * 1.6 * Math.sin(this.time * 89) - Math.min(0.022, pose.speed * 0.00025);

      this.spin = (this.spin + (car.vx * this.race.timeScale * dt) / 0.36) % (Math.PI * 2);
      model.wheels.forEach((w, k) => {
        if (k < 2) w.steer.rotation.y = car.steer;
        w.spin.rotation.x = this.spin;
        w.steer.position.y = 0.36 + (car.wheels[k]!.surface === 'asphalt' ? 0 : shake * 2 * Math.sin(this.time * 83 + k * 2));
      });
      // Sul cordolo il volante batte nelle mani e la testa sobbalza
      const kerbs = car.wheels.filter((w) => w.surface === 'kerb').length;
      pose.rattle = damp(pose.rattle, Math.min(1, kerbs / 2) * Math.min(1, move / 25), kerbs ? 30 : 9, dt);
      const shudder = pose.rattle * 0.035 * Math.sin(this.time * 97);
      model.steering.update(world.get(id, DriverInput).steer * 0.85 + shudder, {
        gear: this.race.phase === 'lights' ? 'N' : car.vx < -0.5 ? 'R' : String(car.gear),
        speed: Math.round(Math.abs(car.vx) * 3.6),
        rpm: car.rpm / CAR.redline,
        time: this.race.lapTime,
        km: Math.max(0, track.length - world.get(id, LapProgress).travelled) / 1000,
        brake: car.brake,
        throttle: car.throttle,
      });
      model.brakeLight.color.set(world.get(id, DriverInput).brake > 0.1 ? '#ff2a1a' : '#3a0505');

      this.sky.setProgress(Math.max(0, world.get(id, LapProgress).travelled) / track.length);
      this.trackMesh.update(car.vx, this.race.assists && this.race.phase !== 'menu' && this.race.phase !== 'finished');
    }
  }
}

export type CameraMode = 'cockpit' | 'chase' | 'onboard';
export const CAMERA_MODES: readonly CameraMode[] = ['cockpit', 'chase', 'onboard'];

export class CameraSystem implements System {
  readonly stage = 'frame';
  readonly priority = 40;
  mode: CameraMode = 'cockpit';
  private heading = 0;
  private lift = 0;
  private orbit = 0.6;
  private snap = true;
  private shake = 0;
  private gaze = 0;
  /** Metri in più o in meno dietro l'auto, secondo la spinta. */
  private surge = 0;
  private readonly eye = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  private readonly calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    private readonly track: Track,
    private readonly race: RaceState,
    private readonly sky: Sky,
    private readonly model: CarModel,
  ) {}

  jolt(speed: number): void {
    if (!this.calm) this.shake = Math.min(0.35, speed * 0.03);
  }

  reset(): void {
    this.snap = true;
  }

  resize(w: number, h: number): void {
    const cam = this.camera;
    cam.aspect = w / h;
    // In verticale la vettura sale sopra la fascia dei comandi.
    // Nel menu l'auto sta nello spazio lasciato libero dal pannello.
    const menu = this.race.phase === 'menu';
    if (h > w) cam.setViewOffset(w, h, 0, h * (menu ? 0.02 : 0.13), w, h);
    else cam.setViewOffset(w, h, menu ? w * 0.24 : 0, h * (menu ? -0.2 : 0.04), w, h);
    cam.updateProjectionMatrix();
  }

  update(world: World, dt: number): void {
    const cam = this.camera;
    const portrait = cam.aspect < 1;
    for (const [id, pose] of world.each(RenderPose)) {
      const car = world.get(id, VehicleState);
      const p = pose.position;
      const menu = this.race.phase === 'menu';
      if (menu || (this.race.phase === 'finished' && this.race.phaseTime > 0.6)) {
        this.orbit += dt * (this.calm ? 0 : 0.14);
        const r = portrait ? 8.8 : 7.4;
        cam.position.set(p.x + Math.sin(this.orbit) * r, p.y + 1.9, p.z + Math.cos(this.orbit) * r);
        cam.lookAt(p.x, p.y + 0.35, p.z);
        this.setFov(portrait ? 58 : 44);
        this.snap = true;
        this.showDriver(true, 0.5);
        this.sky.follow(p, cam.position);
        continue;
      }
      // La camera anticipa un poco la curva: in verticale il campo orizzontale è stretto.
      const ahead = wrap(car.at.index + Math.round((12 + pose.speed * 0.4) / this.track.step), this.track.n);
      const road = Math.atan2(this.track.tx[ahead]!, this.track.tz[ahead]!) - pose.yaw;
      const bend = Math.max(-0.5, Math.min(0.5, Math.atan2(Math.sin(road), Math.cos(road))));
      const sideways = Math.abs(bend) < 0.5 ? bend : 0;
      const drift = pose.speed > 5 ? Math.atan2(car.vy, Math.max(3, car.vx)) : 0;
      const want = pose.yaw + drift * 0.5 + sideways * (portrait ? 0.34 : 0.22);
      if (this.snap) this.heading = want;
      const diff = Math.atan2(Math.sin(want - this.heading), Math.cos(want - this.heading));
      this.heading += diff * (1 - Math.exp(-7.5 * dt));
      const grade = this.track.slope[car.at.index]!;
      this.lift = this.snap ? grade : damp(this.lift, grade, 5, dt);
      const fx = Math.sin(this.heading);
      const fz = Math.cos(this.heading);
      this.shake = damp(this.shake, 0, 6, dt);
      const jx = (Math.random() - 0.5) * this.shake;
      const jy = (Math.random() - 0.5) * this.shake;

      this.showDriver(this.mode !== 'cockpit', this.mode === 'cockpit' ? 0.09 : 0.4);
      if (this.mode === 'cockpit') {
        // Occhi del pilota: solidali al telaio, lo sguardo cerca l'uscita della curva.
        this.eye.set(0, portrait ? 0.9 : 0.905, -0.12).applyQuaternion(this.model.root.quaternion).add(p);
        cam.position.set(this.eye.x + jx * 0.15, this.eye.y + jy * 0.15 + this.model.body.position.y * 0.5 + (this.calm ? 0 : pose.rattle * 0.0045 * Math.sin(performance.now() * 0.083)), this.eye.z);
        const gaze = pose.yaw + sideways * (portrait ? 0.42 : 0.3);
        this.gaze = this.snap ? gaze : this.gaze + Math.atan2(Math.sin(gaze - this.gaze), Math.cos(gaze - this.gaze)) * (1 - Math.exp(-14 * dt));
        this.look.set(cam.position.x + Math.sin(this.gaze) * 20, cam.position.y - (portrait ? 1.6 : 2.6) + this.lift * 20, cam.position.z + Math.cos(this.gaze) * 20);
        this.setFov((portrait ? 76 : 60) + pose.speed * 0.08);
      } else if (this.mode === 'onboard') {
        const sx = Math.sin(pose.yaw);
        const sz = Math.cos(pose.yaw);
        cam.position.set(p.x - sx * 0.62 + jx, p.y + 1.26 + jy, p.z - sz * 0.62);
        this.look.set(p.x + fx * 20, p.y + 0.1 + this.lift * 20, p.z + fz * 20);
        this.setFov((portrait ? 76 : 58) + pose.speed * 0.06);
      } else {
        // Durante la cambiata la spinta manca per un attimo: la camera non deve rincorrerla.
        const surge = Math.min(0.7, Math.max(-0.6, car.ax * 0.022));
        if (this.snap) this.surge = surge;
        else if (car.shiftTimer <= 0) this.surge = damp(this.surge, surge, 1.8, dt);
        const back = (portrait ? 6.9 : 6.1) + this.surge;
        cam.position.set(p.x - fx * back + jx, p.y + (portrait ? 2.55 : 2.0) - this.lift * back + jy, p.z - fz * back);
        this.look.set(p.x + fx * 9, p.y + 0.75 + this.lift * 9, p.z + fz * 9);
        this.setFov((portrait ? 64 : 50) + pose.speed * 0.13);
      }
      cam.lookAt(this.look);
      this.snap = false;
      this.sky.follow(p, cam.position);
    }
  }

  private showDriver(visible: boolean, near: number): void {
    for (const o of this.model.hiddenInCockpit) o.visible = visible;
    if (this.camera.near !== near) {
      this.camera.near = near;
      this.camera.updateProjectionMatrix();
    }
  }

  private setFov(fov: number): void {
    if (Math.abs(this.camera.fov - fov) < 0.05) return;
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
  }
}

/** Fumo, polvere e zolle: un solo Points a dimensione fissa. */
export class ParticleSystem implements System {
  readonly stage = 'frame';
  readonly priority = 35;
  readonly points: THREE.Points;
  private readonly max = 110;
  private readonly pos = new Float32Array(this.max * 3);
  private readonly col = new Float32Array(this.max * 4);
  private readonly size = new Float32Array(this.max);
  private readonly vel = new Float32Array(this.max * 3);
  private readonly life = new Float32Array(this.max);
  private next = 0;
  private debt = 0;

  constructor(private readonly race: RaceState) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('tint', new THREE.BufferAttribute(this.col, 4));
    g.setAttribute('size', new THREE.BufferAttribute(this.size, 1));
    this.points = new THREE.Points(
      g,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        vertexShader: `attribute vec4 tint; attribute float size; varying vec4 vC;
          void main(){ vC = tint; vec4 p = modelViewMatrix * vec4(position,1.); gl_PointSize = min(size * 420. / max(.5,-p.z), 220.); gl_Position = projectionMatrix * p; }`,
        fragmentShader: `varying vec4 vC; void main(){ float r = length(gl_PointCoord - .5); float a = vC.a * smoothstep(.5, .08, r); if (a < .01) discard; gl_FragColor = vec4(vC.rgb, a);
          #include <colorspace_fragment>
        }`,
      }),
    );
    this.points.frustumCulled = false;
  }

  update(world: World, dt: number): void {
    const t = dt * this.race.timeScale;
    for (const [id, car] of world.each(VehicleState)) {
      const pose = world.get(id, RenderPose);
      const speed = pose.speed;
      this.debt = Math.min(6, this.debt + t * 60);
      while (this.debt >= 1) {
        this.debt -= 1;
        const w = Math.floor(Math.random() * 4);
        const wheel = car.wheels[w]!;
        const loose = wheel.surface === 'grass' || wheel.surface === 'gravel';
        const slide = wheel.usage > 1.7 && speed > 8;
        if (speed < 4 || !(loose || slide)) continue;
        const lx = w < 2 ? CAR.front : -CAR.rear;
        const ly = w % 2 === 0 ? CAR.halfTrack : -CAR.halfTrack;
        const sin = Math.sin(pose.yaw);
        const cos = Math.cos(pose.yaw);
        const rgb = wheel.surface === 'gravel' ? [0.6, 0.48, 0.3] : loose ? [0.27, 0.27, 0.12] : [0.8, 0.8, 0.82];
        const i = this.next;
        this.next = (this.next + 1) % this.max;
        this.pos.set([pose.position.x + sin * lx + cos * ly, pose.position.y + 0.15, pose.position.z + cos * lx - sin * ly], i * 3);
        this.vel.set([sin * speed * 0.25 + (Math.random() - 0.5) * 2, 0.8 + Math.random() * 1.6, cos * speed * 0.25 + (Math.random() - 0.5) * 2], i * 3);
        this.col.set([...rgb, 0.5] as number[], i * 4);
        this.size[i] = 0.5;
        this.life[i] = 1;
      }
    }
    for (let i = 0; i < this.max; i++) {
      if (this.life[i]! <= 0) continue;
      this.life[i]! -= t * 1.3;
      for (let k = 0; k < 3; k++) this.pos[i * 3 + k]! += this.vel[i * 3 + k]! * t;
      this.size[i]! += t * 2.6;
      this.col[i * 4 + 3] = Math.max(0, this.life[i]!) * 0.42;
    }
    const attrs = this.points.geometry.attributes;
    attrs.position!.needsUpdate = attrs.tint!.needsUpdate = attrs.size!.needsUpdate = true;
  }
}
