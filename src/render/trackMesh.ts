import * as THREE from 'three';
import { KERB_WIDTH, ROAD_HALF, VERGE_END, WALL_AT } from '../track/layout';
import { surfaceHeight, wrap, type Track } from '../track/track';
import { grassTexture, gravelTexture, kerbTexture, railTexture } from './textures';

export const CHUNKS = 36;

/** Metri coperti da una piastrella della foto d'asfalto. */
const TILE = 4;

/** Asfalto fotografico; righe di bordo e gommatura sono calcolate, quindi nitide a ogni distanza. */
function roadMaterial(map: THREE.Texture, extra: THREE.MeshLambertMaterialParameters): THREE.MeshLambertMaterial {
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const mat = new THREE.MeshLambertMaterial({ map, ...extra });
  mat.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float racing; varying float vRacing;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRacing = racing;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vRacing;')
      .replace(
        '#include <map_fragment>',
        `
        vec2 m = vMapUv * ${TILE.toFixed(1)};
        vec3 near = texture2D(map, vMapUv).rgb;
        vec3 far = texture2D(map, vMapUv * .137 + .31).rgb;
        vec3 fine = texture2D(map, vMapUv * 2.7 + .5).rgb;
        vec3 road = near * (far / vec3(.052,.062,.060)) * (.55 + .45 * fine / vec3(.052,.062,.060));
        road = mix(vec3(dot(road, vec3(.33))), road, .35) * vec3(2.3, 2.22, 2.22);
        float off = m.x - vRacing;
        float rubber = exp(-pow(abs(off) - .8, 2.) * 2.6) * .42 + exp(-off * off * .22) * .16;
        road *= 1. - rubber * (.75 + .25 * sin(m.y * .021));
        float joint = abs(m.x + .35) - .012; road *= mix(.72, 1., smoothstep(0., .02 + fwidth(m.x), joint));
        float w = fwidth(m.x);
        float edgeLine = smoothstep(.075 + w, .075 - w, abs(abs(m.x) - 6.27));
        road = mix(road, vec3(.74,.73,.69) * (.8 + .4 * near.g / .062 * .5), edgeLine * .94);
        diffuseColor.rgb *= road;`,
      );
  };
  return mat;
}

interface Lane {
  d: number;
  lift: number;
  u: number;
}

/** Accumula nastri lungo la pista in un'unica geometria per tratto. */
class RibbonBuilder {
  private readonly pos: number[] = [];
  private readonly uv: number[] = [];
  /** Scostamento della traiettoria ideale: lì l'asfalto è gommato. */
  private readonly line: number[] = [];
  private readonly idx: number[] = [];

  constructor(private readonly track: Track) {}

  /** `lanes` ordinate da destra (d < 0) a sinistra. */
  strip(from: number, to: number, stride: number, lanes: (i: number) => Lane[], vScale: number): void {
    const { track, pos, uv, idx } = this;
    let prev = -1;
    for (let q = from; ; q = Math.min(to, q + stride)) {
      const i = wrap(q, track.n);
      const base = pos.length / 3;
      const row = lanes(i);
      for (const l of row) {
        // All'interno delle curve strette il nastro non deve ripiegarsi oltre il centro di curvatura.
        const k = track.k[i]!;
        const max = k * l.d > 0 ? 0.86 / Math.abs(k) : Infinity;
        const d = Math.sign(l.d) * Math.min(Math.abs(l.d), max);
        pos.push(track.x[i]! + track.tz[i]! * d, surfaceHeight(track, i * track.step, d) + l.lift, track.z[i]! - track.tx[i]! * d);
        this.line.push(track.line[i]!);
        uv.push(l.u, (q * track.step) / vScale);
      }
      if (prev >= 0)
        for (let c = 0; c < row.length - 1; c++) {
          const a = prev + c;
          const b = base + c;
          idx.push(a, b, a + 1, a + 1, b, b + 1);
        }
      prev = base;
      if (q >= to) break;
    }
  }

  get empty(): boolean {
    return this.idx.length === 0;
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('racing', new THREE.Float32BufferAttribute(this.line, 1));
    g.setIndex(this.idx);
    g.computeVertexNormals();
    return g;
  }
}

/** Trova le sequenze di campioni consecutivi che soddisfano `test` in [from, to]. */
function runs(from: number, to: number, n: number, test: (i: number) => boolean, emit: (a: number, b: number) => void): void {
  let start = -1;
  for (let q = from; q <= to; q++) {
    const ok = test(wrap(q, n));
    if (ok && start < 0) start = q;
    if (start >= 0 && (!ok || q === to)) {
      const end = ok ? q : q - 1;
      if (end > start) emit(start, end);
      start = -1;
    }
  }
}

export class TrackMesh {
  readonly group = new THREE.Group();
  private readonly speed = { value: 0 };
  private readonly line: THREE.Group;

  constructor(track: Track, asphalt: THREE.Texture) {
    const layer = (n: number): Partial<THREE.MeshLambertMaterialParameters> => ({ polygonOffset: true, polygonOffsetFactor: -n, polygonOffsetUnits: -n * 2 });
    const mats = {
      verge: new THREE.MeshLambertMaterial({ map: grassTexture() }),
      gravel: new THREE.MeshLambertMaterial({ map: gravelTexture(), ...layer(1) }),
      road: roadMaterial(asphalt, layer(2)),
      kerb: new THREE.MeshLambertMaterial({ map: kerbTexture(), ...layer(3) }),
      rail: new THREE.MeshLambertMaterial({ map: railTexture(), side: THREE.DoubleSide }),
    };
    const lineMat = this.lineMaterial();
    this.line = new THREE.Group();
    this.group.add(this.line);

    const per = track.n / CHUNKS;
    for (let c = 0; c < CHUNKS; c++) {
      const a = Math.round(c * per);
      const b = Math.round((c + 1) * per);
      const add = (build: (r: RibbonBuilder) => void, mat: THREE.Material, shadow = false): void => {
        const r = new RibbonBuilder(track);
        build(r);
        if (r.empty) return;
        const m = new THREE.Mesh(r.build(), mat);
        m.receiveShadow = shadow;
        m.matrixAutoUpdate = false;
        this.group.add(m);
      };

      add((r) => r.strip(a, b, 1, () => [{ d: -ROAD_HALF, lift: 0, u: -ROAD_HALF / TILE }, { d: ROAD_HALF, lift: 0, u: ROAD_HALF / TILE }], TILE), mats.road, true);
      add((r) => {
        for (const side of [-1, 1]) {
          const ds = [ROAD_HALF - 0.2, 11, 16, WALL_AT + 1, 26, VERGE_END, 60];
          const lanes = ds.map((d) => ({ d: d * side, lift: d === 60 ? -4 : -0.03, u: d / 14 }));
          if (side < 0) lanes.reverse();
          r.strip(a, b, 1, () => lanes, 14);
        }
      }, mats.verge, true);
      add((r) => {
        for (const side of [-1, 1]) {
          const lanes = [9.2, 14, WALL_AT].map((d) => ({ d: d * side, lift: 0.0, u: d / 4 }));
          if (side < 0) lanes.reverse();
          runs(a, b, track.n, (i) => track.gravel[i] === side, (p, q) => r.strip(p, q, 1, () => lanes, 4));
        }
      }, mats.gravel);
      add((r) => {
        for (const side of [-1, 1]) {
          const lanes = [[0, 0.005], [KERB_WIDTH * 0.6, 0.055], [KERB_WIDTH, 0.0]].map(([o, lift]) => ({ d: (ROAD_HALF + o!) * side, lift: lift!, u: o! / KERB_WIDTH }));
          if (side < 0) lanes.reverse();
          runs(a, b, track.n, (i) => (track.kerb[i]! & (side > 0 ? 1 : 2)) > 0, (p, q) => r.strip(p, q, 1, () => lanes, 3));
        }
      }, mats.kerb, true);
      add((r) => {
        for (const side of [-1, 1])
          r.strip(a, b, 2, () => [{ d: WALL_AT * side, lift: -0.1, u: 0 }, { d: (WALL_AT + 0.05) * side, lift: 1.05, u: 0 }], 4);
      }, mats.rail);
      this.line.add(this.lineChunk(track, a, b, lineMat));
    }
    // Il guard-rail usa la coordinata lungo pista come u: scambia gli assi della texture.
    mats.rail.map!.rotation = Math.PI / 2;
    this.addStartLine(track);
  }

  private lineMaterial(): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -8,
      uniforms: { speed: this.speed },
      vertexShader: `
        attribute float target; attribute float along; varying float vT; varying float vS; varying float vZ;
        void main(){ vT = target; vS = along; vec4 p = modelViewMatrix * vec4(position, 1.); vZ = -p.z; gl_Position = projectionMatrix * p; }`,
      fragmentShader: `
        uniform float speed; varying float vT; varying float vS; varying float vZ;
        void main(){
          float over = speed - vT * .93;
          vec3 c = mix(vec3(.10,.85,.42), vec3(1.,.80,.05), smoothstep(-5., 0., over));
          c = mix(c, vec3(1.,.13,.08), smoothstep(1., 7., over));
          float dash = smoothstep(.34, .36, fract(vS / 5.));
          float a = dash * .78 * smoothstep(6., 14., vZ) * (1. - smoothstep(120., 230., vZ));
          if (a < .01) discard;
          gl_FragColor = vec4(c, a);
          #include <colorspace_fragment>
        }`,
    });
  }

  /** Traiettoria ideale: verde = puoi accelerare, rossa = frena. */
  private lineChunk(track: Track, a: number, b: number, mat: THREE.Material): THREE.Mesh {
    const pos: number[] = [];
    const tgt: number[] = [];
    const along: number[] = [];
    const idx: number[] = [];
    for (let q = a; q <= b; q++) {
      const i = wrap(q, track.n);
      for (const w of [-0.24, 0.24]) {
        const d = track.line[i]! + w;
        pos.push(track.x[i]! + track.tz[i]! * d, track.y[i]! + 0.012, track.z[i]! - track.tx[i]! * d);
        tgt.push(track.target[i]!);
        along.push(q * track.step);
      }
      if (q > a) {
        const v = (q - a) * 2;
        idx.push(v - 2, v, v - 1, v - 1, v, v + 1);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('target', new THREE.Float32BufferAttribute(tgt, 1));
    g.setAttribute('along', new THREE.Float32BufferAttribute(along, 1));
    g.setIndex(idx);
    return new THREE.Mesh(g, mat);
  }

  private addStartLine(track: Track): void {
    const cells: number[] = [];
    const colors: number[] = [];
    const idx: number[] = [];
    const cols = 14;
    for (let r = 0; r < 3; r++)
      for (let c = 0; c < cols; c++) {
        const v = cells.length / 3;
        const shade = (r + c) % 2 ? 0.9 : 0.03;
        for (const [dr, dc] of [[0, 0], [0, 1], [1, 0], [1, 1]] as const) {
          const d = -ROAD_HALF + ((c + dc) * 2 * ROAD_HALF) / cols;
          const s = (r + dr) * 0.9;
          cells.push(track.x[0]! + track.tx[0]! * s + track.tz[0]! * d, surfaceHeight(track, s, 0) + 0.015, track.z[0]! + track.tz[0]! * s - track.tx[0]! * d);
          colors.push(shade, shade, shade);
        }
        idx.push(v, v + 2, v + 1, v + 1, v + 2, v + 3);
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(cells, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    this.group.add(new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 })));
  }

  update(speed: number, showLine: boolean): void {
    this.speed.value = speed;
    this.line.visible = showLine;
  }
}
