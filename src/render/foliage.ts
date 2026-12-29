import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { canvasTexture, random } from './textures';

/** Ciuffo di foglie con trasparenza; l'angolo in alto a destra è pieno e serve a tronchi e anime scure. */
function leafTexture(): THREE.CanvasTexture {
  const t = canvasTexture(256, 256, (c) => {
    const rnd = random(77);
    c.clearRect(0, 0, 256, 256);
    for (let i = 0; i < 420; i++) {
      const a = rnd() * Math.PI * 2;
      const r = Math.sqrt(rnd()) * 108 * (0.72 + 0.28 * Math.sin(a * 5 + 1));
      const light = 95 + (i / 420) * 105 + rnd() * 45;
      c.save();
      c.translate(122 + Math.cos(a) * r, 134 + Math.sin(a) * r);
      c.rotate(rnd() * Math.PI * 2);
      c.fillStyle = `rgb(${light * 0.96},${light},${light * 0.8})`;
      c.beginPath();
      c.ellipse(0, 0, 5 + rnd() * 6, 2.2 + rnd() * 2.6, 0, 0, Math.PI * 2);
      c.fill();
      c.restore();
    }
    c.fillStyle = '#c8c8c0';
    c.fillRect(236, 0, 20, 20);
  }, false);
  t.anisotropy = 4;
  return t;
}

/** Le foglie si illuminano come una chioma tonda, non come cartoncini. */
export function foliageMaterial(): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial({ map: leafTexture(), vertexColors: true, alphaTest: 0.42, alphaToCoverage: true, side: THREE.DoubleSide });
  mat.onBeforeCompile = (s) => {
    // Un po' di luce attraversa le foglie: in controluce la chioma non diventa una sagoma nera.
    s.fragmentShader = s.fragmentShader.replace('#include <opaque_fragment>', 'outgoingLight += diffuseColor.rgb * (ambientLightColor + .22);\n#include <opaque_fragment>').replace('#include <normal_fragment_begin>', 'float faceDirection = 1.;\nvec3 normal = normalize(normalize(vNormal) + (viewMatrix * vec4(0., .55, 0., 0.)).xyz);\nvec3 nonPerturbedNormal = normal;');
  };
  return mat;
}

const SOLID = [0.965, 0.965] as const;

function solid(g: THREE.BufferGeometry, color: string, low = 1): THREE.BufferGeometry {
  const flat = g.index ? g.toNonIndexed() : g;
  const n = flat.attributes.position!.count;
  flat.computeBoundingBox();
  const { min, max } = flat.boundingBox!;
  const c = new THREE.Color(color);
  const col = new Float32Array(n * 3);
  const uv = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const f = low + (1 - low) * ((flat.attributes.position!.getY(i) - min.y) / Math.max(0.01, max.y - min.y));
    col.set([c.r * f, c.g * f, c.b * f], i * 3);
    uv.set(SOLID, i * 2);
  }
  flat.setAttribute('color', new THREE.BufferAttribute(col, 3));
  flat.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return flat;
}

interface Crown {
  at: [number, number, number];
  size: [number, number, number];
  cards: number;
  card: number;
  color: string;
}

/** Chioma: guscio di ciuffi attorno a un'anima scura che chiude i buchi in lontananza. */
function crown({ at, size, cards, card, color }: Crown, rnd: () => number, coarse: boolean): THREE.BufferGeometry[] {
  const pos: number[] = [];
  const nrm: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const base = new THREE.Color(color);
  const out = new THREE.Vector3();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  for (let i = 0; i < cards; i++) {
    const y = 1 - (2 * (i + 0.5)) / cards;
    const phi = i * 2.39996 + rnd() * 0.5;
    const r = Math.sqrt(1 - y * y);
    out.set(Math.cos(phi) * r, y, Math.sin(phi) * r);
    const depth = 0.74 + rnd() * 0.3;
    // Il ciuffo guarda in fuori, storto a caso
    a.set(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).addScaledVector(out, 0.25).cross(out).normalize();
    b.crossVectors(out, a).addScaledVector(out, (rnd() - 0.5) * 1.1).normalize();
    const w = card * (0.75 + rnd() * 0.5);
    const shade = (0.5 + 0.5 * ((y + 1) / 2)) * (0.82 + rnd() * 0.36);
    for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]] as const) {
      const px = out.x * size[0] * depth + (a.x * u + b.x * v) * w;
      const py = out.y * size[1] * depth + (a.y * u + b.y * v) * w;
      const pz = out.z * size[2] * depth + (a.z * u + b.z * v) * w;
      pos.push(at[0] + px, at[1] + py, at[2] + pz);
      const n = new THREE.Vector3(px / size[0], py / size[1] + 0.25, pz / size[2]).normalize();
      nrm.push(n.x, n.y, n.z);
      uv.push(0.02 + ((u + 1) / 2) * 0.9, 0.02 + ((v + 1) / 2) * 0.9);
      col.push(base.r * shade, base.g * shade, base.b * shade);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const core = solid(new THREE.IcosahedronGeometry(1, coarse ? 0 : 1).scale(size[0] * 0.8, size[1] * 0.8, size[2] * 0.8).translate(...at), `#${base.clone().multiplyScalar(0.42).getHexString()}`, 0.6);
  return [g, core];
}

/** Cipresso, pino domestico, quercia: origine alla base del tronco. `far` = versione leggera per la distanza. */
export function plants(far = false): THREE.BufferGeometry[] {
  const rnd = random(41);
  const make = (c: Crown): THREE.BufferGeometry[] => crown(far ? { ...c, cards: Math.ceil(c.cards * 0.28), card: c.card * 1.5 } : c, rnd, far);
  const trunk = (h: number, r: number, lean = 0): THREE.BufferGeometry => solid(new THREE.CylinderGeometry(r * 0.62, r, h, 7).translate(0, h / 2, 0).rotateZ(lean), '#6e5a48', 0.7);
  const cypress = mergeGeometries([
    trunk(1.2, 0.24),
    ...(far ? [2.4, 5.4, 8.6] : [1.5, 2.8, 4.1, 5.4, 6.7, 8, 9.2, 10.3]).flatMap((y) => {
      const r = 1.02 * Math.sin(Math.PI * Math.min(1, 0.2 + (y / 11.6) * 0.8)) ** 0.7;
      return make({ at: [0, y, 0], size: [r, far ? 2.3 : 1.25, r], cards: far ? 22 : 14, card: 0.5, color: '#6b8a50' });
    }),
  ]);
  const pine = mergeGeometries([
    trunk(7.4, 0.34, 0.03),
    ...make({ at: [0, 8.2, 0], size: [4.1, 1.35, 4.1], cards: 60, card: 1.15, color: '#789f5a' }),
    ...make({ at: [1.3, 9.3, 0.6], size: [2.5, 1.05, 2.5], cards: 28, card: 1.0, color: '#82a85e' }),
  ]);
  const oak = mergeGeometries([
    trunk(2.8, 0.32),
    ...make({ at: [0, 4.4, 0], size: [2.7, 2.3, 2.7], cards: 44, card: 1.05, color: '#7fa650' }),
    ...make({ at: [1.8, 3.7, 0.8], size: [1.8, 1.5, 1.8], cards: 22, card: 0.9, color: '#8bb057' }),
    ...make({ at: [-1.6, 3.9, -0.9], size: [1.7, 1.5, 1.7], cards: 22, card: 0.9, color: '#76994b' }),
  ]);
  return [cypress, pine, oak];
}

/** Casale: muri intonacati e tetto in coppi, con le coordinate prese dalla forma. */
export function farmhouse(): { walls: THREE.BufferGeometry; roof: THREE.BufferGeometry } {
  const paint = (g: THREE.BufferGeometry, color: string, tile: number): THREE.BufferGeometry => {
    const flat = g.index ? g.toNonIndexed() : g;
    flat.computeVertexNormals();
    const p = flat.attributes.position!;
    const n = flat.attributes.normal!;
    const c = new THREE.Color(color);
    const uv = new Float32Array(p.count * 2);
    const col = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      const side = Math.abs(n.getX(i)) > Math.abs(n.getZ(i));
      uv.set([(side ? p.getZ(i) : p.getX(i)) / tile, p.getY(i) / tile / (tile < 5 ? 0.45 : 1)], i * 2);
      const f = 0.72 + 0.28 * Math.min(1, Math.max(0, (p.getY(i) + 1) / 5));
      col.set([c.r * f, c.g * f, c.b * f], i * 3);
    }
    flat.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    flat.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return flat;
  };
  const roof = (w: number, d: number, h: number): THREE.BufferGeometry =>
    new THREE.ExtrudeGeometry(new THREE.Shape([new THREE.Vector2(-w / 2 - 0.6, 0), new THREE.Vector2(w / 2 + 0.6, 0), new THREE.Vector2(0, h)]), { depth: d + 1.2, bevelEnabled: false }).translate(0, 0, -d / 2 - 0.6);
  const box = (w: number, h: number, d: number, x: number, y: number, z: number): THREE.BufferGeometry => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
  const openings: THREE.BufferGeometry[] = [];
  for (const z of [-6.02, 6.02])
    for (const x of [-3, 0, 3])
      for (const y of [1.6, 5]) {
        openings.push(paint(box(1.1, 1.6, 0.12, x, y, z), '#23282c', 8));
        for (const s of [-1, 1]) openings.push(paint(box(0.55, 1.7, 0.16, x + s * 0.86, y, z * 1.003), '#3f5a45', 8));
      }
  for (const z of [-3.4, 0, 3.4]) openings.push(paint(box(0.12, 1.5, 1, -5.03, 5, z), '#23282c', 8));
  return {
    walls: mergeGeometries([paint(box(10, 9, 12, 0, 2.5, 0), '#ffe9c4', 6), paint(box(6, 6, 7, 7.5, 1, -1), '#f6dcb4', 6), paint(box(0.9, 2.2, 0.9, 2.6, 8.8, 2), '#d8b89a', 6), ...openings]),
    roof: mergeGeometries([paint(roof(10, 12, 2.7).translate(0, 7, 0), '#ffffff', 3.2), paint(roof(6, 7, 1.8).translate(7.5, 4, -1), '#f0e4dc', 3.2)]),
  };
}
