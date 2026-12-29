/** Vettura di Formula 1 semplificata, unità SI. */
export const CAR = {
  mass: 800,
  inertia: 1150,
  /** Distanza del baricentro dagli assi e altezza dal suolo. */
  front: 1.92,
  rear: 1.58,
  cgHeight: 0.3,
  halfTrack: 0.8,
  /** Quota del trasferimento laterale assorbita dall'avantreno: > 0.5 = sottosterzo di sicurezza. */
  rollFront: 0.56,
  /** Aderenza di base, calo con il carico, carico di riferimento per ruota (N). */
  mu: 1.75,
  loadSensitivity: 0.055,
  refLoad: 4000,
  /** Curva dello pneumatico e angolo di deriva di picco (rad). */
  tyreB: 14.5,
  tyreC: 1.45,
  slipPeak: 0.13,
  /** Coefficienti aerodinamici: F = c · v². */
  downforce: 3.0,
  aeroFront: 0.44,
  drag: 0.88,
  power: 735_000,
  maxDrive: 14_000,
  maxBrake: 44_000,
  brakeFront: 0.57,
  maxSteer: 0.33,
  /** Progressività dello sterzo: 1 = lineare, più alto = più dolce al centro. */
  steerCurve: 1.35,
  gearTop: [27, 39, 50, 60, 69, 78, 87, 97],
  redline: 12_000,
  shiftTime: 0.05,
} as const;

export const WHEELBASE = CAR.front + CAR.rear;

export const SURFACES = {
  asphalt: { grip: 1, drag: 0.012 },
  kerb: { grip: 0.9, drag: 0.02 },
  grass: { grip: 0.52, drag: 0.1 },
  gravel: { grip: 0.42, drag: 0.42 },
} as const;
