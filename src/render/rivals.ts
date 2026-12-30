import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import type { System, World } from '../ecs/world';
import { DRIVERS, Rival } from '../game/rivals';
import type { RaceState } from '../game/state';
import { CAR } from '../physics/config';
import { surfaceHeight, wrap, type Track } from '../track/track';
import { contactShadow } from './car';
import { box, plate, rod, wing } from './geometry';
import { withDetail } from './materials';

const COUNT = DRIVERS.length;
/** Oltre questa distanza sono puntini: non si disegnano. */
const FAR = 900;

/** Colora un pezzo: bianco = tinta della squadra, il resto si vede com'è, appena velato. */
function tint(g: THREE.BufferGeometry, color: string): THREE.BufferGeometry {
  const flat = g.index ? g.toNonIndexed() : g;
  for (const name of Object.keys(flat.attributes)) if (name !== 'position' && name !== 'normal') flat.deleteAttribute(name);
  const c = new THREE.Color(color);
  const n = flat.attributes.position!.count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
  flat.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return flat;
}
const join = (parts: THREE.BufferGeometry[]): THREE.BufferGeometry => mergeVertices(mergeGeometries(parts), 1e-4);

function trimGeometry(): THREE.BufferGeometry {
  const dark = '#1b1c20';
  const team = '#ffffff';
  const flap = (n: number): THREE.BufferGeometry[] =>
    [1, -1].map((s) => {
      const half = [0.15, 0.5, 0.9].map((x) => ({ x: x * s, y: 0.115 + n * 0.038, z: 2.86 - n * 0.112 - x * 0.16, chord: 0.13, pitch: 0.12 + n * 0.17 }));
      return wing(s > 0 ? half : half.reverse(), 0.1);
    });
  const F = CAR.front;
  const B = -CAR.rear;
  const parts = [
    tint(wing([0, 0.5, 0.9].map((x) => ({ x, y: 0.1, z: 3 - x * 0.16, chord: 0.2, pitch: 0.05 })), 0.08), dark),
    tint(wing([0, 0.485].map((x) => ({ x, y: 0.87, z: -1.94, chord: 0.31, pitch: 0.2 })), 0.09), dark),
    tint(wing([0, 0.485].map((x) => ({ x, y: 0.935, z: -2.2, chord: 0.17, pitch: 0.72 })), 0.09), team),
    tint(box(1.52, 0.03, 2.5, 0, 0.09, -0.3), dark),
    tint(box(0.98, 0.02, 0.55, 0, 0.19, -1.86, 0.33), dark),
    tint(plate([[-1.75, 0.45], [-2.0, 0.45], [-2.12, 0.86], [-1.98, 0.86]], 0, 0.03), dark),
    tint(box(0.09, 0.15, 0.03, 0, 0.33, -2.13), '#c01208'),
    ...[...flap(1), ...flap(2)].map((g) => tint(g, team)),
    ...[-1, 1].flatMap((s) => [
      tint(plate([[2.9, 0.065], [2.4, 0.065], [2.34, 0.2], [2.46, 0.26], [2.78, 0.2]], s * 0.915, 0.014), team),
      tint(plate([[-1.86, 0.6], [-1.9, 0.99], [-2.36, 1.05], [-2.38, 0.74], [-2.18, 0.46], [-1.96, 0.42]], s * 0.492, 0.014), team),
      tint(box(0.16, 0.06, 0.07, s * 0.55, 0.73, 0.6), team),
      ...[
        [[s * 0.13, 0.46, F - 0.3], [s * 0.64, 0.47, F]], [[s * 0.13, 0.31, F - 0.3], [s * 0.64, 0.24, F]], [[s * 0.13, 0.31, F + 0.16], [s * 0.64, 0.24, F]],
        [[s * 0.14, 0.45, B + 0.46], [s * 0.64, 0.47, B]], [[s * 0.16, 0.24, B + 0.46], [s * 0.64, 0.23, B]], [[s * 0.08, 0.34, B], [s * 0.64, 0.36, B]],
        [[s * 0.35, 0.58, 0.58], [s * 0.5, 0.71, 0.6]],
      ].map(([a, b]) => tint(rod(a as [number, number, number], b as [number, number, number], 0.013, 2, 5), dark)),
    ]),
  ];
  const halo = new THREE.CatmullRomCurve3([[-0.27, 0.72, -0.4], [-0.315, 0.82, -0.22], [-0.31, 0.875, 0.08], [-0.21, 0.895, 0.4], [0, 0.895, 0.56], [0.21, 0.895, 0.4], [0.31, 0.875, 0.08], [0.315, 0.82, -0.22], [0.27, 0.72, -0.4]].map(([x, y, z]) => new THREE.Vector3(x, y, z)));
  parts.push(tint(new THREE.TubeGeometry(halo, 22, 0.025, 6), dark), tint(rod([0, 0.62, 0.78], [0, 0.89, 0.55], 0.014, 2.2, 5), dark));
  // Casco con visiera scura
  parts.push(tint(new THREE.SphereGeometry(0.128, 16, 12).scale(0.94, 1.08, 1.12).translate(0, 0.755, -0.06), team));
  parts.push(tint(new THREE.SphereGeometry(0.131, 14, 5, Math.PI * 0.15, Math.PI * 0.7, 1.2, 0.62).scale(0.94, 1.08, 1.12).translate(0, 0.755, -0.06), '#08090c'));
  parts.push(tint(box(0.055, 0.055, 0.14, 0, 1.04, -0.46), '#f0c020'));
  return join(parts);
}

function wheelGeometry(): THREE.BufferGeometry {
  // Larghezza unitaria: la scala dell'istanza fa la differenza tra anteriori e posteriori.
  const h = 0.5;
  const tyre = new THREE.LatheGeometry([[0.236, -h * 0.9], [0.285, -h], [0.34, -h * 0.93], [0.36, -h * 0.6], [0.36, h * 0.6], [0.34, h * 0.93], [0.285, h], [0.236, h * 0.9]].map(([r, y]) => new THREE.Vector2(r, y)), 28).rotateZ(-Math.PI / 2);
  const parts = [tint(tyre, '#141416')];
  for (const s of [-1, 1]) {
    const face = (g: THREE.BufferGeometry, x: number): THREE.BufferGeometry => g.rotateY((s * Math.PI) / 2).translate(s * x, 0, 0);
    parts.push(tint(face(new THREE.RingGeometry(0.284, 0.3, 28, 1), h + 0.006), '#f0bd12'), tint(face(new THREE.CircleGeometry(0.238, 24), h * 0.72), '#0e0f11'));
    for (let i = 0; i < 6; i++) parts.push(tint(face(new THREE.PlaneGeometry(0.035, 0.2).translate(0, 0.12, 0).rotateZ((i / 6) * Math.PI * 2), h * 0.74), '#6b6e74'));
  }
  return join(parts);
}

/** Tutti gli avversari in quattro chiamate di disegno. */
export class RivalView implements System {
  readonly stage = 'frame';
  readonly priority = 45;
  readonly group = new THREE.Group();
  readonly glossy: THREE.MeshStandardMaterial[];
  private readonly shell: THREE.InstancedMesh;
  private readonly trim: THREE.InstancedMesh;
  private readonly wheels: THREE.InstancedMesh;
  private readonly shade: THREE.InstancedMesh;
  private readonly colors: THREE.Color[];
  private readonly base = new THREE.Matrix4();
  private readonly part = new THREE.Matrix4();
  private readonly spot = new THREE.Vector3();
  private readonly turn = new THREE.Quaternion();
  private readonly euler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly one = new THREE.Vector3(1, 1, 1);

  static async load(url: string, track: Track, race: RaceState, camera: THREE.Camera): Promise<RivalView> {
    const gltf = await new GLTFLoader().loadAsync(url);
    let body: THREE.BufferGeometry | undefined;
    gltf.scene.traverse((o) => {
      if (o instanceof THREE.Mesh) body = o.geometry as THREE.BufferGeometry;
    });
    if (!body) throw new Error('Modello degli avversari vuoto');
    return new RivalView(body, track, race, camera);
  }

  private constructor(body: THREE.BufferGeometry, private readonly track: Track, private readonly race: RaceState, private readonly camera: THREE.Camera) {
    const paint = withDetail(new THREE.MeshStandardMaterial({ roughness: 0.32, metalness: 0.15, envMapIntensity: 0.7 }), {
      color: `{ vec3 p = vObj; float ax = abs(p.x); vec3 c = diffuseColor.rgb;
        float sweep = p.y - (.315 + .085 * smoothstep(2.9, .4, p.z) - .10 * smoothstep(.4, -1.6, p.z));
        c = mix(vec3(.75,.74,.70), c, edge(abs(sweep) - .02));
        c = mix(vec3(.02), c, edge(2.70 - p.z));
        float low = edge((.235 + .035 * smoothstep(-.4, -1.8, p.z)) - p.y) * edge(.85 - p.z);
        float pit = min(min(.250 - ax, .640 + .06 * smoothstep(.1, -.25, p.z) - p.y), min(p.z + .31, .70 - p.z));
        float duct = min(min(.168 - abs(ax - .53), .066 - abs(p.y - .50)), min(p.z, .485 - p.z));
        float scoop = min(min(.096 - ax, .083 - abs(p.y - .855)), min(-.285 - p.z, p.z + .62));
        float inner = max(low, max(edge(pit), max(edge(duct), edge(scoop))));
        diffuseColor.rgb = mix(c, vec3(.012), inner); rough = mix(1., 2., inner); }`,
    });
    const plain = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.15, envMapIntensity: 0.45, side: THREE.DoubleSide });
    this.glossy = [paint, plain];
    const shadow = contactShadow();
    this.shell = new THREE.InstancedMesh(body, paint, COUNT);
    this.trim = new THREE.InstancedMesh(trimGeometry(), plain, COUNT);
    this.wheels = new THREE.InstancedMesh(wheelGeometry(), new THREE.MeshLambertMaterial({ vertexColors: true }), COUNT * 4);
    this.shade = new THREE.InstancedMesh(shadow.geometry, shadow.material, COUNT);
    this.colors = DRIVERS.map(([, c]) => new THREE.Color(c));
    this.colors.forEach((c, i) => {
      this.shell.setColorAt(i, c);
      this.trim.setColorAt(i, c);
    });
    for (const m of [this.shell, this.trim, this.wheels, this.shade]) {
      m.frustumCulled = false;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.group.add(m);
    }
    this.group.visible = false;
  }

  update(world: World): void {
    const shown = this.race.mode === 'race' && this.race.phase !== 'menu';
    this.group.visible = shown;
    if (!shown) return;
    const { track } = this;
    let n = 0;
    let index = 0;
    for (const [, r] of world.each(Rival)) {
      const color = this.colors[index++]!;
      const a = this.race.alpha;
      const s = r.prevTravelled + (r.travelled - r.prevTravelled) * a;
      const d = r.prevD + (r.d - r.prevD) * a;
      const f = s / track.step;
      const i = wrap(Math.floor(f), track.n);
      const j = (i + 1) % track.n;
      const t = f - Math.floor(f);
      const mix = (v: Float64Array): number => v[i]! + (v[j]! - v[i]!) * t;
      const tx = mix(track.tx);
      const tz = mix(track.tz);
      this.spot.set(mix(track.x) + tz * d, surfaceHeight(track, s, d), mix(track.z) - tx * d);
      if (this.spot.distanceToSquared(this.camera.position) > FAR * FAR) continue;
      // In terza persona chi segue da vicino finirebbe dentro la telecamera: meglio non disegnarlo.
      const ex = this.camera.position.x - this.spot.x;
      const ez = this.camera.position.z - this.spot.z;
      if (Math.abs(ex * tx + ez * tz) < 3.5 && Math.abs(ex * tz - ez * tx) < 1.25) continue;
      const drift = Math.atan2(r.vd, Math.max(12, r.v));
      this.euler.set(-Math.atan(track.slope[i]!), Math.atan2(tx, tz) + drift, 0);
      this.base.compose(this.spot, this.turn.setFromEuler(this.euler), this.one);
      this.shell.setMatrixAt(n, this.base);
      this.trim.setMatrixAt(n, this.base);
      this.shade.setMatrixAt(n, this.base);
      this.shell.setColorAt(n, color);
      this.trim.setColorAt(n, color);
      const spin = (s / 0.36) % (Math.PI * 2);
      const steer = Math.max(-0.3, Math.min(0.3, track.k[i]! * 3.5));
      for (let w = 0; w < 4; w++) {
        const front = w < 2;
        this.euler.set(spin, front ? steer : 0, 0);
        this.part.makeRotationFromEuler(this.euler).scale(this.one.set(front ? 0.305 : 0.4, 1, 1));
        this.one.set(1, 1, 1);
        this.part.setPosition((w % 2 ? -1 : 1) * CAR.halfTrack, 0.36, front ? CAR.front : -CAR.rear).premultiply(this.base);
        this.wheels.setMatrixAt(n * 4 + w, this.part);
      }
      n++;
    }
    this.shell.count = this.trim.count = this.shade.count = n;
    this.wheels.count = n * 4;
    for (const m of [this.shell, this.trim, this.wheels, this.shade]) m.instanceMatrix.needsUpdate = true;
    this.shell.instanceColor!.needsUpdate = this.trim.instanceColor!.needsUpdate = true;
  }
}
