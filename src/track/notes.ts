import { wrap, type Track } from './track';

export interface Corner {
  /** Ascissa d'ingresso e d'uscita; `end` può superare la lunghezza del giro. */
  start: number;
  end: number;
  /** +1 sinistra, -1 destra. */
  side: 1 | -1;
  /** Angolo totale in gradi. */
  angle: number;
  /** Velocità minima consigliata, km/h. */
  speed: number;
  name: string;
}

/** Ricava le curve dal tracciato: se cambia il layout, le indicazioni si aggiornano da sole. */
export function findCorners(track: Track): Corner[] {
  const out: Corner[] = [];
  const sign = (i: number): number => (Math.abs(track.k[i]!) > 1 / 450 ? Math.sign(track.k[i]!) : 0);
  for (let i = 0; i < track.n; i++) {
    const side = sign(i);
    if (side === 0 || sign(wrap(i - 1, track.n)) === side) continue;
    let j = i;
    let turn = 0;
    let slowest = Infinity;
    while (sign(wrap(j, track.n)) === side) {
      turn += Math.abs(track.k[wrap(j, track.n)]!) * track.step;
      slowest = Math.min(slowest, track.target[wrap(j, track.n)]!);
      j++;
    }
    const angle = (turn * 180) / Math.PI;
    if (angle < 12) continue;
    const speed = Math.round((slowest * 3.6 * 0.94) / 10) * 10;
    const where = side > 0 ? 'Sinistra' : 'Destra';
    const kind = speed < 170 ? 'stretta' : speed < 250 ? 'media' : 'veloce';
    out.push({ start: i * track.step, end: j * track.step, side: side as 1 | -1, angle, speed, name: `${where} ${kind}` });
  }
  return out;
}
