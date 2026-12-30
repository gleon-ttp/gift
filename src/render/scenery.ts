import * as THREE from 'three';
import { ROAD_HALF, groundHeight } from '../track/layout';
import { surfaceHeight, wrap, type Track } from '../track/track';
import { farmhouse, foliageMaterial, plants } from './foliage';
import { canvasTexture, random } from './textures';
import { CHUNKS, grassMaterial } from './trackMesh';

export interface SceneryTextures {
  grass: THREE.Texture;
  tiles: THREE.Texture;
  plaster: THREE.Texture;
}

const LAKE = { x: 900, z: -830, rx: 380, rz: 210, level: -9 };
const lakeAmount = (x: number, z: number): number => Math.hypot((x - LAKE.x) / LAKE.rx, (z - LAKE.z) / LAKE.rz);

/** Distanza dalla pista su griglia: evita migliaia di confronti per ogni punto del terreno. */
class TrackDistance {
  private readonly cells = new Map<string, number[]>();
  constructor(private readonly track: Track, private readonly size = 140) {
    for (let i = 0; i < track.n; i += 2) {
      const key = `${Math.floor(track.x[i]! / size)},${Math.floor(track.z[i]! / size)}`;
      const list = this.cells.get(key);
      if (list) list.push(i);
      else this.cells.set(key, [i]);
    }
  }
  at(x: number, z: number): number {
    const cx = Math.floor(x / this.size);
    const cz = Math.floor(z / this.size);
    let best = this.size;
    for (let a = -1; a <= 1; a++)
      for (let b = -1; b <= 1; b++)
        for (const i of this.cells.get(`${cx + a},${cz + b}`) ?? [])
          best = Math.min(best, Math.hypot(x - this.track.x[i]!, z - this.track.z[i]!));
    return best;
  }
}

const smooth = (a: number, b: number, v: number): number => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function terrainHeight(x: number, z: number, dist: number): number {
  const hills = (Math.sin(x / 260 + 2) * Math.cos(z / 310 + 1) + 1) * 11 + Math.sin(x / 95) * Math.cos(z / 120) * 3;
  const lake = 1 - smooth(0.75, 1.15, lakeAmount(x, z));
  const base = groundHeight(x, z) - 2.2 * (1 - smooth(48, 90, dist)) + hills * smooth(60, 140, dist) * (1 - lake);
  return base + (LAKE.level - 7 - base) * lake;
}

function buildTerrain(dist: TrackDistance, grass: THREE.Texture): THREE.Mesh {
  const cell = 40;
  const x0 = -2200, x1 = 3240, z0 = -2920, z1 = 800;
  const nx = Math.round((x1 - x0) / cell);
  const nz = Math.round((z1 - z0) / cell);
  const pos = new Float32Array((nx + 1) * (nz + 1) * 3);
  const col = new Float32Array(pos.length);
  const idx: number[] = [];
  const tones = ['#7f9145', '#9c9a4c', '#b9a357', '#6f8a3c', '#87994d'].map((c) => new THREE.Color(c));
  const c = new THREE.Color();
  let p = 0;
  for (let j = 0; j <= nz; j++)
    for (let i = 0; i <= nx; i++) {
      const x = x0 + i * cell;
      const z = z0 + j * cell;
      const d = dist.at(x, z);
      pos[p] = x;
      pos[p + 1] = terrainHeight(x, z, d);
      pos[p + 2] = z;
      // Mosaico di campi: grano, prato, ulivi
      const field = Math.abs(Math.floor((x + z * 0.35) / 210) * 7 + Math.floor((z - x * 0.25) / 170) * 13) % tones.length;
      c.copy(tones[field]!).lerp(tones[3]!, 1 - smooth(50, 110, d));
      col.set([c.r, c.g, c.b], p);
      p += 3;
    }
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i;
      idx.push(a, a + nx + 1, a + 1, a + 1, a + nx + 1, a + nx + 2);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  return new THREE.Mesh(g, grassMaterial(grass, { vertexColors: true }));
}

export interface PhotoGate {
  /** Schermo del portale: riceve la foto appena caricata. */
  setPhoto(img: HTMLImageElement | null | HTMLCanvasElement): void;
  /** In gara i portali dei ricordi non ci sono. */
  show(on: boolean): void;
}

export class Scenery {
  readonly group = new THREE.Group();
  private readonly lights: THREE.MeshBasicMaterial[] = [];
  private readonly levels: { near: THREE.InstancedMesh; far?: THREE.InstancedMesh }[] = [];
  private readonly water: THREE.MeshStandardMaterial;

  /** Materiali che riflettono il cielo. */
  readonly glossy: THREE.MeshStandardMaterial[];

  constructor(private readonly track: Track, private readonly tex: SceneryTextures) {
    const dist = new TrackDistance(track);
    this.group.add(buildTerrain(dist, tex.grass));
    this.water = new THREE.MeshStandardMaterial({ color: '#3f7f96', roughness: 0.12, metalness: 0.35 });
    this.glossy = [this.water];
    const lake = new THREE.Mesh(new THREE.CircleGeometry(1, 48).rotateX(-Math.PI / 2).scale(LAKE.rx * 1.12, 1, LAKE.rz * 1.12), this.water);
    lake.position.set(LAKE.x, LAKE.level, LAKE.z);
    this.group.add(lake);
    this.plant(dist);
    this.addBrakeBoards();
    this.addStart();
    this.group.traverse((o) => {
      o.matrixAutoUpdate = false;
      o.updateMatrix();
    });
  }

  /** Alberi e casali a istanze, raggruppati per tratto così il frustum culling lavora davvero. */
  private plant(dist: TrackDistance): void {
    const { track } = this;
    const rnd = random(2026);
    const leaves = foliageMaterial();
    const house = farmhouse();
    const light = plants(true);
    const kinds: [THREE.BufferGeometry, THREE.Material][][] = [
      ...plants().map((g): [THREE.BufferGeometry, THREE.Material][] => [[g, leaves]]),
      [[house.walls, new THREE.MeshLambertMaterial({ map: this.tex.plaster, vertexColors: true })], [house.roof, new THREE.MeshLambertMaterial({ map: this.tex.tiles, vertexColors: true })]],
    ];
    // Ombra morbida ai piedi degli alberi vicini alla pista: senza, sembrano appoggiati
    const pool = canvasTexture(64, 64, (g) => {
      const fade = g.createRadialGradient(32, 32, 2, 32, 32, 32);
      fade.addColorStop(0, 'rgba(12,18,8,.62)');
      fade.addColorStop(0.55, 'rgba(12,18,8,.34)');
      fade.addColorStop(1, 'rgba(12,18,8,0)');
      g.fillStyle = fade;
      g.fillRect(0, 0, 64, 64);
    }, false);
    const shadeMat = new THREE.MeshBasicMaterial({ map: pool, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -12 });
    const shadeGeo = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
    const spread = [2.6, 6, 4.6];
    const per = track.n / CHUNKS;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    for (let c = 0; c < CHUNKS; c++) {
      const lists: THREE.Matrix4[][] = kinds.map(() => []);
      const shades: THREE.Matrix4[] = [];
      const put = (kind: number, i: number, d: number, scale: number, min: number, sink: number): void => {
        const x = track.x[i]! + track.tz[i]! * d;
        const z = track.z[i]! - track.tx[i]! * d;
        const away = dist.at(x, z);
        if (away < min || lakeAmount(x, z) < 1.2) return;
        const y = (away < 44 ? groundHeight(x, z) - 0.4 : terrainHeight(x, z, away)) - sink;
        const reach = spread[kind];
        if (reach && away < 42) shades.push(new THREE.Matrix4().makeScale(reach * scale, 1, reach * scale).setPosition(x, groundHeight(x, z) + 0.12, z));
        q.setFromAxisAngle(up, rnd() * Math.PI * 2);
        lists[kind]!.push(m.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(scale, scale * (0.85 + rnd() * 0.35), scale)).clone());
      };
      // Ogni tratto ha il suo carattere: viale di cipressi, pineta o querce sparse.
      const mood = c % 6;
      for (let k = 0; k < per; k++) {
        const i = wrap(Math.round(c * per + k), track.n);
        for (const side of [-1, 1]) {
          if (i * track.step < 420 || i * track.step > track.length - 420) {
            if (rnd() < 0.05) put(0, i, side * (95 + rnd() * 80), 1 + rnd() * 0.4, 60, 0.3);
            continue;
          }
          if ((mood === 0 || mood === 3) && k % 5 === 0 && side === (mood === 0 ? 1 : -1)) put(0, i, side * 27, 1.05 + rnd() * 0.25, 24, 0.2);
          if ((mood === 1 || mood === 4) && rnd() < 0.28) put(1, i, side * (28 + rnd() ** 1.6 * 85), 0.85 + rnd() * 0.6, 26, 0.2);
          if (rnd() < 0.08) put(2, i, side * (29 + rnd() * 90), 0.8 + rnd() * 0.8, 27, 0.2);
          if (rnd() < 0.03) put(0, i, side * (50 + rnd() * 80), 0.9 + rnd() * 0.5, 45, 0.2);
        }
        if (rnd() < 0.009) put(3, i, (rnd() > 0.5 ? 1 : -1) * (85 + rnd() * 45), 1 + rnd() * 0.3, 70, 0);
      }
      lists.forEach((list, kind) => {
        if (list.length === 0) return;
        const near = kinds[kind]!.map(([geo, mat]) => this.addInstances(geo, mat, list))[0]!;
        if (light[kind]) this.levels.push({ near, far: this.addInstances(light[kind]!, leaves, list) });
      });
      if (shades.length) this.addInstances(shadeGeo, shadeMat, shades);
    }
  }

  private addInstances(geo: THREE.BufferGeometry, mat: THREE.Material, list: THREE.Matrix4[]): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((mx, j) => mesh.setMatrixAt(j, mx));
    mesh.computeBoundingSphere();
    this.group.add(mesh);
    return mesh;
  }

  /** Oggetti piccoli, visibili solo da vicino. */
  nearOnly(meshes: THREE.InstancedMesh[]): void {
    this.levels.push(...meshes.map((near) => ({ near })));
  }

  /** Alberi dettagliati solo vicino a chi guarda. */
  updateDetail(eye: THREE.Vector3): void {
    for (const { near, far } of this.levels) {
      const { center, radius } = near.boundingSphere!;
      near.visible = center.distanceTo(eye) < radius + 70;
      if (far) far.visible = !near.visible;
    }
  }

  private frame(s: number, d: number, y = 0): THREE.Group {
    const { track } = this;
    const i = wrap(Math.round(s / track.step), track.n);
    const g = new THREE.Group();
    g.position.set(track.x[i]! + track.tz[i]! * d, surfaceHeight(track, i * track.step, d) + y, track.z[i]! - track.tx[i]! * d);
    // +Z locale guarda verso chi arriva
    g.rotation.y = Math.atan2(-track.tx[i]!, -track.tz[i]!);
    this.group.add(g);
    return g;
  }

  /** Cartelli 150 / 100 / 50 prima delle staccate vere. */
  private addBrakeBoards(): void {
    const { track } = this;
    const boards = [150, 100, 50].map((m) => {
      const map = canvasTexture(128, 128, (c) => {
        c.fillStyle = '#f4f2ea';
        c.fillRect(0, 0, 128, 128);
        c.fillStyle = '#16181c';
        c.font = '700 66px "Sofia Sans Extra Condensed Variable", sans-serif';
        c.textAlign = 'center';
        c.fillText(String(m), 64, 66);
        for (let i = 0; i < m / 50; i++) c.fillRect(14, 82 + i * 14, 100, 8);
      }, false);
      return { m, mat: new THREE.MeshLambertMaterial({ map }) };
    });
    const geo = new THREE.PlaneGeometry(1.7, 1.7).translate(0, 1.6, 0);
    const post = new THREE.CylinderGeometry(0.05, 0.05, 1, 5).translate(0, 0.4, 0);
    const grey = new THREE.MeshLambertMaterial({ color: '#55585e' });
    for (let i = 0; i < track.n; i++) {
      const prev = track.target[wrap(i - 1, track.n)]!;
      const here = track.target[i]!;
      if (!(here < prev && track.target[wrap(i + 1, track.n)]! >= here)) continue;
      const entry = track.target[wrap(i - Math.round(150 / track.step), track.n)]!;
      if (entry - here < 14) continue;
      const side = track.k[i]! > 0 ? -1 : 1;
      for (const b of boards) {
        const g = this.frame(i * track.step - 25 - b.m, side * 11);
        g.add(new THREE.Mesh(geo, b.mat), new THREE.Mesh(post, grey));
      }
    }
  }

  private addStart(): void {
    const dark = new THREE.MeshLambertMaterial({ color: '#22252b' });
    const pale = new THREE.MeshLambertMaterial({ color: '#dfe2e4' });
    const red = new THREE.MeshLambertMaterial({ color: '#c4100f' });
    const box = (w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material, to: THREE.Object3D): void => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      to.add(m);
    };
    // Portale dei semafori, poco oltre la linea
    const gate = this.frame(12, 0);
    for (const s of [-1, 1]) box(0.5, 6.4, 0.5, s * 9.5, 3.2, 0, dark, gate);
    box(19.5, 0.9, 0.7, 0, 6.2, 0, dark, gate);
    box(6.4, 1.5, 0.4, 0, 5.3, 0.45, dark, gate);
    for (let i = 0; i < 5; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: '#2a0a0a', toneMapped: false });
      this.lights.push(mat);
      const lamp = new THREE.Mesh(new THREE.CircleGeometry(0.42, 20), mat);
      lamp.position.set((i - 2) * 1.2, 5.3, 0.66);
      gate.add(lamp);
    }
    const crowd = canvasTexture(1024, 512, (c) => {
      const rnd = random(12);
      const tones = ['#a81513', '#d9ae1a', '#e4e1d8', '#2c4870', '#aab0b8', '#6d1d1b', '#2b2e34', '#7a8a96'];
      const skin = ['#d6a383', '#c08a68', '#8a5a40', '#e2b698'];
      c.fillStyle = '#23262c';
      c.fillRect(0, 0, 1024, 512);
      for (let y = 0; y < 16; y++) {
        c.fillStyle = 'rgba(120,126,134,.55)';
        c.fillRect(0, y * 32 + 27, 1024, 5);
        for (let x = 0; x < 68; x++) {
          if (rnd() < 0.14) continue;
          const px = x * 15 + rnd() * 5 + 4;
          const py = y * 32 + 9 + rnd() * 4;
          c.fillStyle = tones[Math.floor(rnd() * tones.length)]!;
          c.beginPath();
          c.ellipse(px, py + 13, 6.4, 9, 0, 0, Math.PI * 2);
          c.fill();
          c.fillStyle = skin[Math.floor(rnd() * skin.length)]!;
          c.beginPath();
          c.arc(px, py, 3.6, 0, Math.PI * 2);
          c.fill();
          c.fillStyle = rnd() > 0.35 ? '#2a211b' : tones[Math.floor(rnd() * tones.length)]!;
          c.beginPath();
          c.arc(px, py - 1, 3.9, Math.PI, 0);
          c.fill();
        }
      }
    });
    crowd.repeat.set(3, 1);
    const seats = new THREE.MeshLambertMaterial({ map: crowd, side: THREE.DoubleSide });
    for (const [s, side] of [[60, 1], [150, 1], [240, 1], [-70, 1], [60, -1], [170, -1]] as const) {
      const g = this.frame(wrap(s, this.track.length), side * 30);
      const stand = new THREE.Group();
      stand.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
      g.add(stand);
      const bank = new THREE.Mesh(new THREE.PlaneGeometry(76, 15), seats);
      bank.rotation.x = -Math.PI / 3.1;
      bank.position.set(0, 5, -6);
      stand.add(bank);
      box(76, 1.4, 0.3, 0, 0.9, 0.6, red, stand);
      box(78, 0.35, 15, 0, 13.4, -7, pale, stand);
      box(76, 13.5, 0.4, 0, 6.6, -13, dark, stand);
      for (const x of [-37, 0, 37]) box(0.4, 13, 0.4, x, 6.6, -1, pale, stand);
    }
    // Box: basso e lungo, lato destro prima del via
    const pit = this.frame(this.track.length - 90, -34);
    box(14, 7, 130, 0, 3, 0, pale, pit);
    box(15, 0.8, 131, 0, 6.8, 0, red, pit);
  }

  setLights(on: number, green = false): void {
    this.lights.forEach((l, i) => l.color.set(green ? '#19e06b' : i < on ? '#ff1b12' : '#2a0a0a'));
  }

  addPhotoGate(at01: number): PhotoGate {
    const g = this.frame(at01 * this.track.length, 0);
    const steel = new THREE.MeshLambertMaterial({ color: '#2a2d34' });
    const yellow = new THREE.MeshLambertMaterial({ color: '#f2c417' });
    const bar = (w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material): void => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      g.add(m);
    };
    for (const s of [-1, 1]) bar(0.6, 13, 0.6, s * 9.2, 6, -0.2, steel);
    bar(19, 0.5, 0.6, 0, 5.4, -0.2, yellow);
    bar(12.4, 7.4, 0.3, 0, 9.4, 0, steel);
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(12, 7), new THREE.MeshBasicMaterial({ color: '#30343c' }));
    screen.position.set(0, 9.4, 0.17);
    g.add(screen);
    const glow = new THREE.Mesh(
      new THREE.PlaneGeometry(ROAD_HALF * 2, 1.1).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: '#f2c417', polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -10 }),
    );
    glow.position.y = 0.02;
    g.add(glow);
    g.traverse((o) => {
      o.updateMatrix();
      o.matrixAutoUpdate = false;
    });
    return {
      show: (on) => void (g.visible = on),
      setPhoto: (img) => {
        if (!img) return;
        const map = canvasTexture(768, 448, (c) => {
          c.fillStyle = '#14161a';
          c.fillRect(0, 0, 768, 448);
          const cover = Math.max(768 / img.width, 448 / img.height);
          const fit = Math.min(768 / img.width, 448 / img.height);
          const paint = (k: number): void => c.drawImage(img, (768 - img.width * k) / 2, (448 - img.height * k) / 2, img.width * k, img.height * k);
          // Le foto verticali restano intere, sopra una copia attenuata che riempie lo schermo.
          c.globalAlpha = 0.35;
          paint(cover);
          c.globalAlpha = 1;
          paint(fit);
        }, false);
        screen.material.dispose();
        screen.material = new THREE.MeshBasicMaterial({ map, toneMapped: false });
      },
    };
  }
}
