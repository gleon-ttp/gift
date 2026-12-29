import * as THREE from 'three';
import { KERB_WIDTH, ROAD_HALF, VERGE_END, WALL_AT } from '../track/layout';
import { surfaceHeight, wrap, type Track } from '../track/track';
import { kerbTexture } from './textures';

export const CHUNKS = 36;

/** Metri coperti da una piastrella della foto d'asfalto. */
const TILE = 4;

export interface GroundTextures {
  asphalt: THREE.Texture;
  asphaltNormal: THREE.Texture;
  /** Dettaglio in grigio, media 0.5: la tinta la mette il materiale. */
  grass: THREE.Texture;
  gravel: THREE.Texture;
}

/** Prato fotografico a tre scale in coordinate mondo: niente ripetizioni visibili, niente giunte col terreno. */
export function grassMaterial(grass: THREE.Texture, extra: THREE.MeshLambertMaterialParameters, mown = false): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial(extra);
  mat.onBeforeCompile = (s) => {
    s.uniforms.grassMap = { value: grass };
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vGround; varying float vAlong;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGround = (modelMatrix * vec4(position, 1.)).xz; vAlong = uv.y;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D grassMap; varying vec2 vGround; varying float vAlong;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        { float a = texture2D(grassMap, vGround / 2.3).r, b = texture2D(grassMap, vGround / 13. + .2).r, c = texture2D(grassMap, vGround / 97. + .6).r;
          vec3 g = diffuseColor.rgb * (.18 + 1.64 * a) * (.45 + 1.1 * b) * (.6 + .8 * c);
          g = mix(g, g * vec3(1.42, 1.12, .62), smoothstep(.46, .66, c * .6 + b * .4) * .55);
          ${mown ? 'g *= .93 + .14 * smoothstep(-.12, .12, sin(vAlong * 6.2832));' : ''}
          diffuseColor.rgb = g; }`,
      );
  };
  mat.customProgramCacheKey = () => `grass${mown}`;
  return mat;
}

/** Asfalto fotografico con rilievo; righe, gommatura e strisciate sono calcolate, quindi nitide a ogni distanza. */
function roadMaterial(map: THREE.Texture, normalMap: THREE.Texture, extra: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ map, normalMap, normalScale: new THREE.Vector2(0.75, 0.75), roughness: 0.86, envMapIntensity: 0.45, ...extra });
  mat.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float racing; varying float vRacing;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRacing = racing;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vRacing;')
      .replace(
        '#include <map_fragment>',
        `
        const float GREY = .0622;
        vec2 m = vMapUv * ${TILE.toFixed(1)};
        float near = pow(texture2D(map, vMapUv).g / GREY, 1.7);
        float fine = texture2D(map, vMapUv * 2.7 + .5).g / GREY;
        float far = pow(texture2D(map, vMapUv * .137 + .31).g / GREY, 2.);
        // La stessa trama stirata lungo la pista diventa strisciate di gomma
        float streak = pow(texture2D(map, vec2(m.x * .83, m.y * .0045)).g / GREY, 4.);
        float patches = pow(texture2D(map, vec2(m.x * .021, m.y * .006) + .4).g / GREY, 2.);
        vec3 road = vec3(.128, .127, .126) * mix(1., near, .8) * mix(1., fine, .45) * mix(1., far, .5) * mix(1., patches, .5);
        float off = m.x - vRacing;
        float rubber = exp(-pow(abs(off) - .8, 2.) * 2.2) * .5 + exp(-off * off * .16) * .2;
        rubber *= clamp(.35 + .8 * streak, .3, 1.35);
        road *= 1. - clamp(rubber, 0., .72);
        // Polvere chiara fuori traiettoria, verso i bordi
        road = mix(road, vec3(.17, .158, .138), smoothstep(3.5, 6.6, abs(m.x)) * .32 * clamp(far, .4, 1.4));
        float w = fwidth(m.x);
        road *= mix(.62, 1., smoothstep(0., .02 + w, abs(m.x + .35) - .012));
        float edgeLine = smoothstep(.075 + w, .075 - w, abs(abs(m.x) - 6.27)) * smoothstep(.35, .75, near * .5 + far * .5);
        road = mix(road, vec3(.70, .69, .66), edgeLine * .92);
        float shine = mix(1., .72, clamp(rubber, 0., 1.)) * mix(1., .75, edgeLine);
        diffuseColor.rgb *= road;`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor *= shine;');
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

  /** Materiali che riflettono il cielo. */
  readonly glossy: THREE.MeshStandardMaterial[];
  readonly posts: THREE.InstancedMesh[] = [];

  constructor(track: Track, tex: GroundTextures) {
    const layer = (n: number): Partial<THREE.MeshLambertMaterialParameters> => ({ polygonOffset: true, polygonOffsetFactor: -n, polygonOffsetUnits: -n * 2 });
    const mats = {
      verge: grassMaterial(tex.grass, { color: '#6f8a3c' }, true),
      gravel: new THREE.MeshLambertMaterial({ map: tex.gravel, ...layer(1) }),
      road: roadMaterial(tex.asphalt, tex.asphaltNormal, layer(2)),
      kerb: new THREE.MeshLambertMaterial({ map: kerbTexture(), ...layer(3) }),
      rail: new THREE.MeshStandardMaterial({ color: '#a9aeb2', roughness: 0.42, metalness: 0.75, side: THREE.DoubleSide }),
    };
    this.glossy = [mats.road, mats.rail];
    const post = new THREE.BoxGeometry(0.1, 1.15, 0.16).translate(0, 0.42, 0);
    const postMat = new THREE.MeshLambertMaterial({ color: '#6d7276' });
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
        // Due nastri a doppia onda, come un vero guard-rail
        for (const side of [-1, 1])
          for (const base of [0.12, 0.62])
            r.strip(a, b, 2, () => [[0, 0], [0.07, 0.05], [0.07, 0.13], [0, 0.17], [0, 0.22], [0.07, 0.26], [0.07, 0.34], [0, 0.39]].map(([o, y]) => ({ d: (WALL_AT - o!) * side, lift: base + y!, u: 0 })), 4);
      }, mats.rail);
      const posts = new THREE.InstancedMesh(post, postMat, 2 * Math.ceil((b - a) / 2));
      const place = new THREE.Matrix4();
      let count = 0;
      for (let i = a; i < b; i += 2)
        for (const side of [-1, 1]) {
          const d = (WALL_AT + 0.09) * side;
          place.makeRotationY(Math.atan2(track.tx[i]!, track.tz[i]!)).setPosition(track.x[i]! + track.tz[i]! * d, surfaceHeight(track, i * track.step, d), track.z[i]! - track.tx[i]! * d);
          posts.setMatrixAt(count++, place);
        }
      posts.count = count;
      posts.computeBoundingSphere();
      posts.matrixAutoUpdate = false;
      this.group.add(posts);
      this.posts.push(posts);
      this.line.add(this.lineChunk(track, a, b, lineMat));
    }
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
