import type { System, World } from '../ecs/world';
import { DriverInput, type RaceState } from '../game/state';
import { VehicleState } from '../physics/vehicle';

/** Inclinazione del telefono (gradi) per sterzare a fondo. */
export const TILT_RANGE = { morbido: 40, normale: 30, pronto: 22 } as const;
export type TiltFeel = keyof typeof TILT_RANGE;
const TILT_DEAD = 0.8;

/** Corsa del pollice per sterzare a fondo, in px CSS. */
const STEER_TRAVEL = 58;

/**
 * Angolo del telefono tenuto come un volante, in gradi: positivo = destra (senso orario), 0 = in piano.
 * Lavora sul vettore verticale visto dal telefono, quindi non salta quando `beta` passa per 90°.
 */
export function wheelAngle(beta: number, gamma: number, screenAngle: number): number {
  const rad = Math.PI / 180;
  const ux = -Math.cos(beta * rad) * Math.sin(gamma * rad);
  const uy = Math.sin(beta * rad);
  // Dagli assi del telefono a quelli dello schermo, che può essere ruotato in orizzontale.
  const a = screenAngle * rad;
  const sx = ux * Math.cos(a) - uy * Math.sin(a);
  const sy = ux * Math.sin(a) + uy * Math.cos(a);
  // Il minimo sul denominatore tiene stabile lo sterzo anche col telefono quasi sdraiato.
  return Math.atan2(-sx, Math.max(sy, 0.6)) / rad;
}

/** Errore (multiplo di 90°) tra l'orientamento dichiarato e quello che si legge dalla gravità. */
export function quarterTurnError(beta: number, gamma: number, declared: number): number {
  const rad = Math.PI / 180;
  const ux = -Math.cos(beta * rad) * Math.sin(gamma * rad);
  const uy = Math.sin(beta * rad);
  if (Math.hypot(ux, uy) < 0.35) return 0; // quasi sdraiato: la gravità non basta per decidere
  const real = Math.atan2(ux, uy) / rad;
  const off = ((((real - declared) % 360) + 540) % 360) - 180;
  return Math.abs(off) < 60 ? 0 : Math.round(off / 90) * 90;
}

export interface ControlElements {
  steerZone: HTMLElement;
  steerKnob: HTMLElement;
  pedalZone: HTMLElement;
  brake: HTMLElement;
  gas: HTMLElement;
}

/**
 * Volante = il telefono stesso (sensore di orientamento); in alternativa pollice o tastiera.
 * Pedali multi-dito con Pointer Events: metà sinistra della zona è il freno, metà destra il gas.
 */
export class InputSystem implements System {
  readonly stage = 'frame';
  readonly priority = 5;
  private readonly keys = new Set<string>();
  private readonly pedals = new Map<number, 'gas' | 'brake'>();
  private steerPointer = -1;
  private steerOrigin = 0;
  private touchSteer = 0;
  private keySteer = 0;
  private tiltTarget = 0;
  private tiltSteer = 0;
  private listening = false;
  /** true = si sterza inclinando il telefono. */
  tilt = false;
  feel: TiltFeel = 'normale';
  /** Diventa true al primo dato valido del sensore. */
  sensorAlive = false;

  constructor(
    private readonly race: RaceState,
    private readonly ui: ControlElements,
  ) {
    const { steerZone, pedalZone } = ui;
    steerZone.addEventListener('pointerdown', (e) => {
      if (this.steerPointer !== -1) return;
      e.preventDefault();
      steerZone.setPointerCapture(e.pointerId);
      this.steerPointer = e.pointerId;
      this.steerOrigin = e.clientX;
      this.setTouchSteer(0);
      steerZone.classList.add('on');
    });
    steerZone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.steerPointer) return;
      let dx = e.clientX - this.steerOrigin;
      // Oltre il fondo corsa l'origine segue il dito: invertire lo sterzo è immediato.
      if (Math.abs(dx) > STEER_TRAVEL) {
        this.steerOrigin = e.clientX - Math.sign(dx) * STEER_TRAVEL;
        dx = Math.sign(dx) * STEER_TRAVEL;
      }
      this.setTouchSteer(dx / STEER_TRAVEL);
    });
    const endSteer = (e: PointerEvent): void => {
      if (e.pointerId === this.steerPointer) this.releaseSteer();
    };
    pedalZone.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      pedalZone.setPointerCapture(e.pointerId);
      this.pedals.set(e.pointerId, this.pedalAt(e.clientX));
      this.paintPedals();
    });
    pedalZone.addEventListener('pointermove', (e) => {
      if (!this.pedals.has(e.pointerId)) return;
      this.pedals.set(e.pointerId, this.pedalAt(e.clientX));
      this.paintPedals();
    });
    const endPedal = (e: PointerEvent): void => {
      if (this.pedals.delete(e.pointerId)) this.paintPedals();
    };
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
      steerZone.addEventListener(type, endSteer);
      pedalZone.addEventListener(type, endPedal);
    }
    window.addEventListener('keydown', (e) => {
      if (!e.repeat && (e.code === 'KeyE' || e.code === 'KeyQ')) this.pendingShift = e.code === 'KeyE' ? 1 : -1;
      if (e.code.startsWith('Arrow') || (e.code === 'Space' && !(e.target instanceof HTMLButtonElement))) e.preventDefault();
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.reset());
  }

  /**
   * Va chiamata dentro un tocco: iOS concede il sensore solo così.
   * Restituisce false se il telefono non ha il sensore o il permesso è negato.
   */
  async enableTilt(): Promise<boolean> {
    if (typeof DeviceOrientationEvent === 'undefined') return false;
    const gate = DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> };
    if (gate.requestPermission) {
      // Un rifiuto non basta per arrendersi: conta solo se i dati arrivano davvero (vedi sotto).
      await gate.requestPermission().catch(() => 'denied');
    }
    if (!this.listening) {
      this.listening = true;
      window.addEventListener('deviceorientation', this.onOrientation);
    }
    for (let i = 0; i < 12 && !this.sensorAlive; i++) await new Promise((r) => setTimeout(r, 100));
    return this.sensorAlive;
  }

  private readonly onOrientation = (e: DeviceOrientationEvent): void => {
    if (e.beta === null || e.gamma === null) return;
    this.sensorAlive = true;
    this.beta = e.beta;
    this.gamma = e.gamma;
    const degrees = wheelAngle(e.beta, e.gamma, this.screenAngle());
    const live = Math.max(0, Math.abs(degrees) - TILT_DEAD) / (TILT_RANGE[this.feel] - TILT_DEAD);
    this.tiltTarget = Math.sign(degrees) * Math.min(1, live);
  };

  private beta = 0;
  private gamma = 0;
  private correction = 0;

  private screenAngle(): number {
    return (window.orientation ?? screen.orientation?.angle ?? 0) + this.correction;
  }

  /**
   * Alla partenza il telefono è circa dritto: se la gravità dice che lo schermo è ruotato di un quarto
   * di giro rispetto a quanto dichiara il browser, vince la gravità.
   */
  checkOrientation(): void {
    this.correction = quarterTurnError(this.beta, this.gamma, this.screenAngle() - this.correction);
  }

  private pendingShift = 0;
  shift(by: 1 | -1): void {
    this.pendingShift = by;
  }

  reset(): void {
    this.keys.clear();
    this.pedals.clear();
    this.paintPedals();
    this.releaseSteer();
    this.keySteer = 0;
  }

  private pedalAt(x: number): 'gas' | 'brake' {
    const b = this.ui.brake.getBoundingClientRect();
    const g = this.ui.gas.getBoundingClientRect();
    return x < (b.right + g.left) / 2 ? 'brake' : 'gas';
  }

  private setTouchSteer(v: number): void {
    this.touchSteer = v;
    this.ui.steerKnob.style.transform = `translateX(${(v * STEER_TRAVEL).toFixed(1)}px)`;
  }

  private releaseSteer(): void {
    this.steerPointer = -1;
    this.setTouchSteer(0);
    this.ui.steerZone.classList.remove('on');
  }

  private paintPedals(): void {
    const held = [...this.pedals.values()];
    this.ui.gas.classList.toggle('on', held.includes('gas'));
    this.ui.brake.classList.toggle('on', held.includes('brake'));
  }

  private key(...codes: string[]): boolean {
    return codes.some((c) => this.keys.has(c));
  }

  update(world: World, dt: number): void {
    const want = Number(this.key('ArrowRight', 'KeyD')) - Number(this.key('ArrowLeft', 'KeyA'));
    const rate = (want === 0 || want * this.keySteer < 0 ? 7 : 3.2) * dt;
    this.keySteer += Math.max(-rate, Math.min(rate, want - this.keySteer));
    if (this.race.autopilot || this.race.phase === 'finished') return;
    const held = [...this.pedals.values()];
    const brake = held.includes('brake') || this.key('ArrowDown', 'KeyS', 'Space');
    const gas = held.includes('gas') || this.key('ArrowUp', 'KeyW');
    // Filtro leggerissimo: toglie il tremolio del sensore senza ritardo percepibile.
    this.tiltSteer += (this.tiltTarget - this.tiltSteer) * (1 - Math.exp(-26 * dt));
    for (const [id, input] of world.each(DriverInput)) {
      if (this.pendingShift) world.get(id, VehicleState).shiftRequest = this.pendingShift;
      input.steer = Math.max(-1, Math.min(1, (this.tilt ? this.tiltSteer : this.touchSteer) + this.keySteer));
      input.brake = brake ? 1 : 0;
      input.throttle = gas && !brake ? 1 : 0;
    }
    this.pendingShift = 0;
  }
}
