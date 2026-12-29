import { KERB_WIDTH, LAYOUT, ROAD_HALF, VERGE_END, WALL_AT, groundHeight } from './layout';

export type Surface = 'asphalt' | 'kerb' | 'grass' | 'gravel';

export interface TrackPoint {
  /** Indice del campione più vicino. */
  index: number;
  /** Ascissa curvilinea 0..length. */
  s: number;
  /** Scostamento laterale, positivo a sinistra. */
  d: number;
}

export interface Track {
  readonly n: number;
  readonly step: number;
  readonly length: number;
  readonly x: Float64Array;
  readonly z: Float64Array;
  readonly y: Float64Array;
  /** Tangente unitaria. */
  readonly tx: Float64Array;
  readonly tz: Float64Array;
  /** Curvatura con segno, positiva a sinistra. */
  readonly k: Float64Array;
  /** Pendenza dy/ds e curvatura verticale. */
  readonly slope: Float64Array;
  readonly kv: Float64Array;
  /** Bit 1 = cordolo a sinistra, bit 2 = a destra. */
  readonly kerb: Uint8Array;
  /** +1 ghiaia a sinistra, -1 a destra, 0 nessuna. */
  readonly gravel: Int8Array;
  /** Traiettoria ideale (scostamento) e velocità obiettivo in m/s. */
  readonly line: Float64Array;
  readonly target: Float64Array;
}

const STEP = 3;
type P2 = [number, number];

/** Poligono → rettilinei + archi tangenti. Fallisce subito se due curve non ci stanno sullo stesso lato. */
function filletPolygon(): P2[] {
  const out: P2[] = [];
  const n = LAYOUT.length;
  const corners = LAYOUT.map(([x, z, r], i) => {
    const [px, pz] = LAYOUT[(i + n - 1) % n]!;
    const [nx, nz] = LAYOUT[(i + 1) % n]!;
    const inLen = Math.hypot(x - px, z - pz);
    const outLen = Math.hypot(nx - x, nz - z);
    const u: P2 = [(x - px) / inLen, (z - pz) / inLen];
    const w: P2 = [(nx - x) / outLen, (nz - z) / outLen];
    const turn = Math.atan2(u[0] * w[1] - u[1] * w[0], u[0] * w[0] + u[1] * w[1]);
    return { x, z, r, u, w, turn, outLen, tangent: r * Math.tan(Math.abs(turn) / 2) };
  });
  corners.forEach((c, i) => {
    const next = corners[(i + 1) % n]!;
    if (c.tangent + next.tangent > c.outLen) throw new Error(`Curve ${i} e ${(i + 1) % n} sovrapposte`);
    const sx = c.x - c.u[0] * c.tangent;
    const sz = c.z - c.u[1] * c.tangent;
    const side = Math.sign(c.turn);
    const cx = sx - c.u[1] * side * c.r;
    const cz = sz + c.u[0] * side * c.r;
    const steps = Math.max(2, Math.ceil((Math.abs(c.turn) * c.r) / 2));
    for (let j = 0; j <= steps; j++) {
      const a = (c.turn * j) / steps;
      const rx = sx - cx;
      const rz = sz - cz;
      out.push([cx + rx * Math.cos(a) - rz * Math.sin(a), cz + rx * Math.sin(a) + rz * Math.cos(a)]);
    }
  });
  return out;
}

function resample(points: P2[], step: number): P2[] {
  const n = points.length;
  const cum = [0];
  for (let i = 0; i < n; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % n]!;
    cum.push(cum[i]! + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const total = cum[n]!;
  const count = Math.round(total / step);
  const out: P2[] = [];
  let j = 0;
  for (let i = 0; i < count; i++) {
    const s = (i * total) / count;
    while (cum[j + 1]! < s) j++;
    const a = points[j]!;
    const b = points[(j + 1) % n]!;
    const f = (s - cum[j]!) / Math.max(1e-9, cum[j + 1]! - cum[j]!);
    out.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
  }
  return out;
}

function smoothRing(src: Float64Array, radius: number, passes: number): Float64Array {
  const n = src.length;
  let a = src;
  for (let p = 0; p < passes; p++) {
    const b = new Float64Array(n);
    let sum = 0;
    for (let i = -radius; i <= radius; i++) sum += a[(i + n) % n]!;
    for (let i = 0; i < n; i++) {
      b[i] = sum / (2 * radius + 1);
      sum += a[(i + radius + 1) % n]! - a[(i - radius + n) % n]!;
    }
    a = b;
  }
  return a;
}

function ringCurvature(x: Float64Array, z: Float64Array): Float64Array {
  const n = x.length;
  const k = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = (i + n - 2) % n;
    const c = (i + 2) % n;
    const ux = x[i]! - x[a]!;
    const uz = z[i]! - z[a]!;
    const wx = x[c]! - x[i]!;
    const wz = z[c]! - z[i]!;
    const turn = Math.atan2(uz * wx - ux * wz, ux * wx + uz * wz);
    k[i] = turn / ((Math.hypot(ux, uz) + Math.hypot(wx, wz)) / 2);
  }
  return k;
}

/** Traiettoria a curvatura minima: rilassamento multiscala dello scostamento, entro i bordi pista. */
function idealLine(x: Float64Array, z: Float64Array, tx: Float64Array, tz: Float64Array): Float64Array {
  const n = x.length;
  const d = new Float64Array(n);
  const limit = ROAD_HALF - 1.4;
  for (const stride of [48, 32, 20, 12, 8, 5, 3, 2]) {
    for (let it = 0; it < 80; it++) {
      for (let i = 0; i < n; i++) {
        const a = (i + n - stride) % n;
        const b = (i + stride) % n;
        const mx = (x[a]! + tz[a]! * d[a]! + x[b]! + tz[b]! * d[b]!) / 2;
        const mz = (z[a]! - tx[a]! * d[a]! + z[b]! - tx[b]! * d[b]!) / 2;
        const want = (mx - x[i]!) * tz[i]! - (mz - z[i]!) * tx[i]!;
        d[i] = Math.max(-limit, Math.min(limit, d[i]! + 0.6 * (want - d[i]!)));
      }
    }
  }
  return smoothRing(d, 4, 2);
}

function speedProfile(curv: Float64Array, step: number): Float64Array {
  const n = curv.length;
  const v = new Float64Array(n);
  const mu = 1.5;
  const aero = 3 / 800;
  const top = 92;
  for (let i = 0; i < n; i++) {
    const denom = Math.abs(curv[i]!) - mu * aero;
    v[i] = denom <= 0 ? top : Math.min(top, Math.sqrt((mu * 9.81) / denom));
  }
  for (let i = 2 * n; i >= 0; i--) {
    const a = i % n;
    const b = (i + 1) % n;
    const brake = 1.05 * (9.81 + aero * v[b]! * v[b]!);
    v[a] = Math.min(v[a]!, Math.sqrt(v[b]! * v[b]! + 2 * brake * step));
  }
  return v;
}

export function buildTrack(): Track {
  let pts = resample(filletPolygon(), STEP);
  // Smussa l'ingresso delle curve: la curvatura cresce gradualmente, come in un raccordo a clotoide.
  const sx = smoothRing(Float64Array.from(pts, (p) => p[0]), 4, 3);
  const sz = smoothRing(Float64Array.from(pts, (p) => p[1]), 4, 3);
  pts = resample(Array.from(sx, (v, i) => [v, sz[i]!] as P2), STEP);
  // Il traguardo (s = 0) sta sul rettilineo principale, vicino all'origine.
  let zero = 0;
  pts.forEach((p, i) => {
    if (Math.hypot(p[0], p[1]) < Math.hypot(pts[zero]![0], pts[zero]![1])) zero = i;
  });
  pts = [...pts.slice(zero), ...pts.slice(0, zero)];

  const n = pts.length;
  const x = Float64Array.from(pts, (p) => p[0]);
  const z = Float64Array.from(pts, (p) => p[1]);
  const tx = new Float64Array(n);
  const tz = new Float64Array(n);
  let length = 0;
  for (let i = 0; i < n; i++) {
    const a = (i + n - 1) % n;
    const b = (i + 1) % n;
    const dx = x[b]! - x[a]!;
    const dz = z[b]! - z[a]!;
    const l = Math.hypot(dx, dz);
    tx[i] = dx / l;
    tz[i] = dz / l;
    length += Math.hypot(x[b]! - x[i]!, z[b]! - z[i]!);
  }
  const step = length / n;
  const k = smoothRing(ringCurvature(x, z), 2, 2);
  const y = smoothRing(Float64Array.from(pts, (p) => groundHeight(p[0], p[1])), 3, 2);
  const slope = new Float64Array(n);
  const kv = new Float64Array(n);
  for (let i = 0; i < n; i++) slope[i] = (y[(i + 1) % n]! - y[(i + n - 1) % n]!) / (2 * step);
  for (let i = 0; i < n; i++) kv[i] = (slope[(i + 1) % n]! - slope[(i + n - 1) % n]!) / (2 * step);

  const kerb = new Uint8Array(n);
  const gravel = new Int8Array(n);
  const reach = Math.round(24 / step);
  for (let i = 0; i < n; i++) {
    let peak = 0;
    for (let j = -reach; j <= reach; j++) {
      const c = k[(i + j + n) % n]!;
      if (Math.abs(c) > Math.abs(peak)) peak = c;
    }
    if (Math.abs(peak) > 1 / 260) kerb[i] = 3;
    if (Math.abs(peak) > 1 / 170) gravel[i] = peak > 0 ? -1 : 1;
  }

  const line = idealLine(x, z, tx, tz);
  const lx = Float64Array.from(line, (d, i) => x[i]! + tz[i]! * d);
  const lz = Float64Array.from(line, (d, i) => z[i]! - tx[i]! * d);
  const target = speedProfile(smoothRing(ringCurvature(lx, lz), 3, 2), step);

  return { n, step, length, x, z, y, tx, tz, k, slope, kv, kerb, gravel, line, target };
}

export const wrap = (i: number, n: number): number => ((i % n) + n) % n;

/** Proietta una posizione sulla pista cercando solo attorno all'ultimo campione noto. */
export function locate(track: Track, px: number, pz: number, near: number, out: TrackPoint, window = 10): TrackPoint {
  let best = near;
  let bestDist = Infinity;
  for (let j = -window; j <= window; j++) {
    const i = wrap(near + j, track.n);
    const dist = (px - track.x[i]!) ** 2 + (pz - track.z[i]!) ** 2;
    if (dist < bestDist) {
      bestDist = dist;
      best = i;
    }
  }
  const dx = px - track.x[best]!;
  const dz = pz - track.z[best]!;
  out.index = best;
  out.s = wrap(best * track.step + dx * track.tx[best]! + dz * track.tz[best]!, track.length);
  out.d = dx * track.tz[best]! - dz * track.tx[best]!;
  return out;
}

export function surfaceAt(track: Track, index: number, d: number): Surface {
  const a = Math.abs(d);
  if (a <= ROAD_HALF + 0.1) return 'asphalt';
  if (a <= ROAD_HALF + KERB_WIDTH && track.kerb[index]! & (d > 0 ? 1 : 2)) return 'kerb';
  if (a > 9.2 && a < WALL_AT && track.gravel[index] === Math.sign(d)) return 'gravel';
  return 'grass';
}

/** Quota del suolo: piana sulla pista, poi si raccorda al terreno naturale. */
export function surfaceHeight(track: Track, s: number, d: number): number {
  const f = s / track.step;
  const i = wrap(Math.floor(f), track.n);
  const j = (i + 1) % track.n;
  const t = f - Math.floor(f);
  const road = track.y[i]! + (track.y[j]! - track.y[i]!) * t;
  const u = Math.min(1, Math.max(0, (Math.abs(d) - 8) / (VERGE_END - 10)));
  if (u === 0) return road;
  const natural = groundHeight(track.x[i]! + track.tz[i]! * d, track.z[i]! - track.tx[i]! * d);
  return road + (natural - road) * u * u * (3 - 2 * u);
}

/** Avanzamento con segno tra due ascisse, corretto a cavallo del traguardo. */
export function advance(track: Track, from: number, to: number): number {
  const ds = to - from;
  if (ds > track.length / 2) return ds - track.length;
  if (ds < -track.length / 2) return ds + track.length;
  return ds;
}
