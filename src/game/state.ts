import type { Memory } from './memories';
import type { Level } from './rivals';

/** Comandi del pilota, scritti da InputSystem (o dall'autopilota) e letti dalla fisica. */
export class DriverInput {
  steer = 0;
  throttle = 0;
  brake = 0;
}

/** Posa al passo di fisica precedente, per interpolare il rendering. */
export class PreviousPose {
  x = 0;
  z = 0;
  yaw = 0;
  s = 0;
  d = 0;
}

/** Metri percorsi dal traguardo: negativi sulla griglia, `length` a fine giro. */
export class LapProgress {
  travelled = 0;
  lastS = 0;
}

export class Checkpoint {
  passed = false;
  constructor(
    readonly order: number,
    readonly at: number,
    readonly memory: Memory,
  ) {}
}

export type Phase = 'menu' | 'lights' | 'racing' | 'memory-in' | 'memory' | 'resuming' | 'paused' | 'finished';

/** `lap` = giro singolo con i ricordi, `race` = gara contro gli avversari. */
export type Mode = 'lap' | 'race';

/** Stato di gara, un'unica istanza. */
export class RaceState {
  phase: Phase = 'menu';
  mode: Mode = 'lap';
  level: Level = 'medi';
  phaseTime = 0;
  /** Tempo simulato: si ferma mentre si guardano i ricordi. */
  lapTime = 0;
  timeScale = 1;
  assists = true;
  autopilot = false;
  /** Frazione tra due passi di fisica, per l'interpolazione. */
  alpha = 0;
}

export interface GameEvents {
  phase: { from: Phase; to: Phase };
  light: { on: number };
  go: null;
  checkpoint: { checkpoint: Checkpoint; total: number };
  memory: { checkpoint: Checkpoint; total: number };
  countdown: { left: number };
  finish: { time: number };
  impact: { speed: number };
}

export const isDriving = (p: Phase): boolean => p === 'racing' || p === 'memory-in' || p === 'finished';
