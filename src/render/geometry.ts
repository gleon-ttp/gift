import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export type V3 = [number, number, number];

export function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  return mergeGeometries(
    parts.map((g) => {
      const flat = g.index ? g.toNonIndexed() : g;
      for (const name of Object.keys(flat.attributes)) if (name !== 'position' && name !== 'normal') flat.deleteAttribute(name);
      return flat;
    }),
  );
}

export function box(w: number, h: number, d: number, x: number, y: number, z: number, pitch = 0): THREE.BufferGeometry {
  return new THREE.BoxGeometry(w, h, d).rotateX(pitch).translate(x, y, z);
}

/** Asta tra due punti; `flat` > 1 la allunga lungo z come i bracci sospensione carenati. */
export function rod(a: V3, b: V3, r: number, flat = 1, sides = 12): THREE.BufferGeometry {
  const from = new THREE.Vector3(...a);
  const to = new THREE.Vector3(...b);
  const g = new THREE.CylinderGeometry(r, r, from.distanceTo(to), sides).scale(1, 1, flat);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.clone().sub(from).normalize()));
  return g.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
}

export interface AirfoilSection {
  x: number;
  /** Bordo d'attacco. */
  y: number;
  z: number;
  chord: number;
  /** Incidenza: positiva = bordo d'uscita in alto. */
  pitch: number;
}

/** Ala simmetrica con vero profilo alare (rovesciato: spinge in basso). Sezioni da x = 0 verso la punta. */
export function wing(half: AirfoilSection[], thickness = 0.1): THREE.BufferGeometry {
  const span = half[0]!.x === 0 ? [...half.slice(1).reverse().map((s) => ({ ...s, x: -s.x })), ...half] : half;
  const profile: [number, number][] = [];
  const m = 9;
  for (let i = 0; i <= m; i++) profile.push([(1 - Math.cos((Math.PI * i) / m)) / 2, 1]);
  for (let i = m - 1; i > 0; i--) profile.push([(1 - Math.cos((Math.PI * i) / m)) / 2, -1]);
  const pos: number[] = [];
  const idx: number[] = [];
  const n = profile.length;
  for (const s of span) {
    const c = Math.cos(s.pitch);
    const q = Math.sin(s.pitch);
    for (const [t, side] of profile) {
      const th = thickness * 5 * (0.2969 * Math.sqrt(t) - 0.126 * t - 0.3516 * t * t + 0.2843 * t ** 3 - 0.1015 * t ** 4);
      const camber = -0.07 * 4 * t * (1 - t);
      const u = t * s.chord;
      const v = (camber + side * th * (side > 0 ? 0.7 : 1)) * s.chord;
      pos.push(s.x, s.y + u * q + v * c, s.z - u * c + v * q);
    }
  }
  for (let r = 0; r < span.length - 1; r++)
    for (let i = 0; i < n; i++) {
      const a = r * n + i;
      const b = r * n + ((i + 1) % n);
      idx.push(a, a + n, b, b, a + n, b + n);
    }
  for (const [r, flip] of [[0, false], [span.length - 1, true]] as const)
    for (let i = 1; i < n - 1; i++) {
      const o = r * n;
      if (flip) idx.push(o, o + i + 1, o + i);
      else idx.push(o, o + i, o + i + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Lastra verticale (piano z-y) dai bordi morbidi, spessa `t`, centrata in x. */
export function plate(outline: [number, number][], x: number, t: number): THREE.BufferGeometry {
  const pts = outline.map(([z, y]) => new THREE.Vector2(-z, y));
  const shape = new THREE.Shape();
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const p = pts[i]!;
    const a = pts[(i + n - 1) % n]!;
    const b = pts[(i + 1) % n]!;
    const r = Math.min(0.05, a.distanceTo(p) / 2.2, b.distanceTo(p) / 2.2);
    const from = p.clone().add(a.clone().sub(p).setLength(r));
    const to = p.clone().add(b.clone().sub(p).setLength(r));
    if (i === 0) shape.moveTo(from.x, from.y);
    else shape.lineTo(from.x, from.y);
    shape.quadraticCurveTo(p.x, p.y, to.x, to.y);
  }
  shape.closePath();
  const g = new THREE.ExtrudeGeometry(shape, { depth: t, bevelEnabled: false, curveSegments: 5 });
  return g.translate(0, 0, -t / 2).rotateY(Math.PI / 2).translate(x, 0, 0);
}
