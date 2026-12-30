import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { CAR } from '../physics/config';
import { box, merge, plate, rod, wing, type AirfoilSection } from './geometry';
import { carbon, withDetail } from './materials';
import { Mirrors } from './mirrors';
import { SteeringWheel } from './steeringWheel';
import { canvasTexture } from './textures';

const FONT = '"Sofia Sans Extra Condensed Variable", "Arial Narrow", sans-serif';

function tyreMaterial(): THREE.MeshStandardMaterial {
  return withDetail(new THREE.MeshStandardMaterial({ color: '#1a1a1c', roughness: 0.92 }), {
    // Battistrada consumato al centro, spalla più scura e satinata
    color: `{ float r = length(vObj.yz); float tread = smoothstep(.352, .359, r);
      diffuseColor.rgb *= mix(.8, 1.35 + .35 * vnoise(vec3(vObj.x * 260., atan(vObj.y, vObj.z) * 26., 0.)), tread); rough = mix(.72, 1.05, tread); }`,
    bump: '.0008 * vnoise(vObj * 320.)',
  });
}

function sidewallTexture(): THREE.CanvasTexture {
  return canvasTexture(1024, 1024, (c) => {
    c.translate(512, 512);
    const R = 512 / 0.345;
    c.strokeStyle = '#f0bd12';
    c.lineWidth = 0.017 * R;
    for (const a of [0.28, 0.28 + Math.PI]) {
      c.beginPath();
      c.arc(0, 0, 0.292 * R, a, a + Math.PI - 0.56 - 0.0);
      c.stroke();
    }
    c.fillStyle = '#f0bd12';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = `800 ${0.052 * R}px ${FONT}`;
    const word = 'IL GIRO';
    for (const turn of [0, Math.PI])
      [...word].forEach((ch, i) => {
        c.save();
        c.rotate(turn + Math.PI / 2 + (i - (word.length - 1) / 2) * 0.072);
        c.translate(0, -0.292 * R);
        c.fillText(ch, 0, 0);
        c.restore();
      });
    c.strokeStyle = 'rgba(255,255,255,.05)';
    c.lineWidth = 2;
    for (const r of [0.25, 0.262, 0.322]) {
      c.beginPath();
      c.arc(0, 0, r * R, 0, Math.PI * 2);
      c.stroke();
    }
  }, false);
}

function createWheel(width: number, outer: 1 | -1, tyre: THREE.Material, wall: THREE.Material): THREE.Group {
  const h = width / 2;
  const curve: [number, number][] = [
    [0.232, -h * 0.9], [0.25, -h * 0.985], [0.285, -h * 1.0], [0.318, -h * 0.985], [0.34, -h * 0.93], [0.353, -h * 0.82], [0.3595, -h * 0.62], [0.36, 0],
    [0.3595, h * 0.62], [0.353, h * 0.82], [0.34, h * 0.93], [0.318, h * 0.985], [0.285, h * 1.0], [0.25, h * 0.985], [0.232, h * 0.9],
  ];
  const g = new THREE.Group();
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material): void => {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = true;
    g.add(m);
  };
  add(new THREE.LatheGeometry(curve.map(([r, y]) => new THREE.Vector2(r, y)), 56).rotateZ(-Math.PI / 2), tyre);
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.238, 0.33, 64, 1).rotateY((outer * Math.PI) / 2).translate(outer * (h + 0.0015), 0, 0), wall);
  g.add(ring);

  // Cerchio da 18": canale, razze sottili e dado centrale
  const barrel = new THREE.LatheGeometry([[0.236, -h * 0.9], [0.226, -h * 0.8], [0.215, 0], [0.222, h * 0.78], [0.238, h * 0.92]].map(([r, y]) => new THREE.Vector2(r!, y!)), 48).rotateZ(-Math.PI / 2);
  const spokes: THREE.BufferGeometry[] = [];
  const out = outer * (h - 0.035);
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    for (const o of [-0.09, 0.09]) spokes.push(rod([out - outer * 0.045, 0.045 * Math.cos(a), 0.045 * Math.sin(a)], [out, 0.226 * Math.cos(a + o), 0.226 * Math.sin(a + o)], 0.0075, 1.5));
  }
  spokes.push(new THREE.TorusGeometry(0.227, 0.0085, 8, 48).rotateY(Math.PI / 2).translate(out + outer * 0.012, 0, 0));
  const satin = new THREE.MeshStandardMaterial({ color: '#3b3d42', roughness: 0.34, metalness: 0.85, side: THREE.DoubleSide });
  add(barrel, satin);
  add(merge(spokes), satin);
  add(
    merge([new THREE.CylinderGeometry(0.21, 0.21, width * 0.45, 32).rotateZ(Math.PI / 2).translate(-outer * h * 0.35, 0, 0)]),
    new THREE.MeshStandardMaterial({ color: '#0c0d0f', roughness: 0.8 }),
  );
  add(
    merge([new THREE.CylinderGeometry(0.03, 0.036, 0.05, 6).rotateZ(-outer * Math.PI / 2).translate(out - outer * 0.02, 0, 0)]),
    new THREE.MeshStandardMaterial({ color: outer > 0 ? '#c8201a' : '#2a62c9', roughness: 0.3, metalness: 0.7 }),
  );
  return g;
}

/** Livrea: proiettata di lato sul cofano e dall'alto sul muso. */
function liveryTexture(): THREE.CanvasTexture {
  const t = canvasTexture(1024, 512, (c) => {
    c.fillStyle = '#f4f1e8';
    c.textBaseline = 'middle';
    c.textAlign = 'center';
    c.font = `800 118px ${FONT}`;
    c.fillText('FRANCESCO', 330, 128);
    c.font = `800 210px ${FONT}`;
    c.fillText('1', 880, 128);
    c.beginPath();
    c.arc(256, 384, 116, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = '#15171c';
    c.font = `800 200px ${FONT}`;
    c.fillText('1', 256, 396);
  }, false);
  t.generateMipmaps = true;
  return t;
}

function paintMaterial(): THREE.MeshPhysicalMaterial {
  return withDetail(new THREE.MeshPhysicalMaterial({ color: '#b00807', roughness: 0.5, metalness: 0.08, clearcoat: 1, clearcoatRoughness: 0.035 }), {
    uniforms: { livery: { value: liveryTexture() } },
    header: `uniform sampler2D livery;
      vec4 decal(vec2 uv, vec2 o, vec2 s){ if (uv.x < 0. || uv.x > 1. || uv.y < 0. || uv.y > 1.) return vec4(0.); return texture2D(livery, o + uv * s); }`,
    color: `{
      vec3 p = vObj; float ax = abs(p.x); vec3 c = diffuseColor.rgb;
      // Scaglie metalliche: brillano da vicino, sfumano prima di sfarfallare
      c *= 1. + (hash3(floor(p * 1400.)) - .5) * .5 * (1. - smoothstep(.0004, .0016, fwidth(p.x) + fwidth(p.y) + fwidth(p.z)));
      float t = twill(planar(), 160.);
      vec3 cf = vec3(.0095,.010,.0115) * (.6 + .9 * t);
      vec3 white = vec3(.80,.78,.73), yellow = vec3(.82,.52,.012);
      // Lato: scritta sul cofano, numero sulla coda
      float zz = p.x > 0. ? -p.z : p.z;
      vec2 side = p.x > 0. ? vec2((-.44 - p.z) / .86, (p.y - .585) / .155) : vec2((p.z + 1.30) / .86, (p.y - .585) / .155);
      vec4 a = decal(side, vec2(0., .5), vec2(.645, .5)) * step(.45, abs(vObjN.x));
      // Dall'alto: cerchio col numero sul muso
      vec4 b = decal(vec2(.5 - p.x / .30, .5 + (p.z - 1.62) / .30), vec2(0., 0.), vec2(.5, .5)) * step(.4, vObjN.y);
      // Fascia bianca e gialla che scende dal muso alle fiancate
      float sweep = p.y - (.315 + .085 * smoothstep(2.9, .4, p.z) - .10 * smoothstep(.4, -1.6, p.z));
      float band = abs(sweep) - .017; float pin = abs(sweep + .028) - .0045;
      c = mix(white, c, edge(band)); c = mix(yellow, c, edge(pin));
      c = mix(white, c, edge(2.70 - p.z)); c = mix(yellow, c, edge(abs(p.z - 2.685) - .012));
      c = mix(c, a.rgb, a.a); c = mix(c, b.rgb, b.a);
      // Fondo in carbonio a vista
      float low = edge((.235 + .035 * smoothstep(-.4, -1.8, p.z)) - p.y) * edge(.85 - p.z);
      c = mix(c, cf, low); clear = 1. - .45 * low;
      // Giunti dei pannelli
      float gap = min(abs(p.z - 1.90), min(abs(p.z + .60 + .25 * (p.y - .5)), abs(p.z - .80)));
      c *= mix(.25, 1., edge(gap - .0016));
      // Interni: abitacolo imbottito, condotti
      float pit = min(min(.250 - ax, .640 + .06 * smoothstep(.1, -.25, p.z) - p.y), min(p.z + .31, .70 - p.z));
      float duct = min(min(.168 - abs(ax - .53), .066 - abs(p.y - .50)), min(p.z, .485 - p.z));
      float scoop = min(min(.096 - ax, .083 - abs(p.y - .855)), -.285 - p.z);
      float inner = max(edge(pit), max(edge(duct), edge(scoop) * step(-.62, p.z)));
      c = mix(c, vec3(.012,.012,.014) * (.7 + .6 * vnoise(p * 300.)), inner);
      clear *= 1. - inner; rough = mix(1., 2.1, inner);
      diffuseColor.rgb = c; }`,
  });
}

/** Ombra di contatto: scurisce l'asfalto sotto il fondo e le ruote anche a sole alto. */
export function contactShadow(): { geometry: THREE.BufferGeometry; material: THREE.Material } {
  const contact = canvasTexture(256, 512, (c) => {
    c.shadowColor = '#000';
    c.shadowBlur = 26;
    c.fillStyle = '#000';
    // Le forme stanno fuori dal foglio: si vede solo la loro ombra sfumata
    c.shadowOffsetX = 1000;
    const X = (x: number): number => 128 + x * 98 - 1000;
    const Z = (z: number): number => 256 - (z - 0.35) * 88;
    c.fillRect(X(-0.72), Z(1.2), 1.44 * 98, 3.3 * 88);
    c.fillRect(X(-0.8), Z(3.0), 1.6 * 98, 0.5 * 88);
    for (const s of [-1, 1]) for (const [z, w] of [[CAR.front, 0.34], [-CAR.rear, 0.44]] as const) c.fillRect(X(s * CAR.halfTrack - w / 2), Z(z + 0.24), w * 98, 0.48 * 88);
  }, false);
  const material = new THREE.MeshBasicMaterial({ map: contact, transparent: true, opacity: 0.62, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -10 });
  const geometry = new THREE.PlaneGeometry(256 / 98, 512 / 88).rotateX(-Math.PI / 2).rotateY(Math.PI).translate(0, 0.02, 0.35);
  return { geometry, material };
}

export interface CarModel {
  root: THREE.Group;
  /** Massa sospesa: beccheggia e rolla con i trasferimenti di carico. */
  body: THREE.Group;
  wheels: { steer: THREE.Group; spin: THREE.Group }[];
  brakeLight: THREE.MeshBasicMaterial;
  steering: SteeringWheel;
  mirrors: Mirrors;
  /** Casco, busto e halo: spariscono in prima persona. */
  hiddenInCockpit: THREE.Object3D[];
}

export async function createCar(url: string): Promise<CarModel> {
  const gltf = await new GLTFLoader().loadAsync(url);
  const shape = (name: string): THREE.BufferGeometry => {
    let found: THREE.BufferGeometry | undefined;
    gltf.scene.traverse((o) => {
      if (o instanceof THREE.Mesh && (o.name === name || o.parent?.name === name)) found = o.geometry as THREE.BufferGeometry;
    });
    if (!found) throw new Error(`Manca "${name}" nel modello`);
    return found;
  };

  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const paint = paintMaterial();
  const weave = carbon(220, 0.12);
  const red = new THREE.MeshPhysicalMaterial({ color: '#b00807', roughness: 0.5, metalness: 0.08, clearcoat: 1, clearcoatRoughness: 0.04 });
  const white = new THREE.MeshPhysicalMaterial({ color: '#efece4', roughness: 0.4, clearcoat: 0.8, clearcoatRoughness: 0.1 });
  const yellow = new THREE.MeshPhysicalMaterial({ color: '#efbd13', roughness: 0.4, clearcoat: 0.8, clearcoatRoughness: 0.1 });
  const satin = new THREE.MeshStandardMaterial({ color: '#17181b', roughness: 0.42, metalness: 0.5 });
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material): THREE.Mesh => {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = true;
    m.receiveShadow = true;
    body.add(m);
    return m;
  };
  add(shape('body'), paint);

  // ---------- Ali ----------
  const flap = (n: number): AirfoilSection[] => {
    const up = n * 0.036;
    const back = n * 0.112;
    return [0.15, 0.32, 0.55, 0.78, 0.9].map((x, i) => ({
      x,
      y: [0.165, 0.12, 0.105, 0.1, 0.115][i]! + up * [1.15, 1.15, 1.05, 0.85, 0.7][i]!,
      z: 2.86 - back - x * 0.16,
      chord: [0.1, 0.13, 0.135, 0.12, 0.1][i]!,
      pitch: 0.12 + n * 0.17,
    }));
  };
  const mirrored = (s: AirfoilSection[]): THREE.BufferGeometry[] => [wing(s), wing(s.map((q) => ({ ...q, x: -q.x })).reverse())];
  const frontMain: AirfoilSection[] = [0, 0.14, 0.35, 0.6, 0.9].map((x, i) => ({ x, y: [0.15, 0.145, 0.095, 0.08, 0.09][i]!, z: 3.0 - x * 0.16, chord: 0.2, pitch: 0.05 }));
  const rearMain: AirfoilSection[] = [0, 0.2, 0.38, 0.46, 0.485].map((x, i) => ({ x, y: [0.845, 0.85, 0.875, 0.89, 0.885][i]!, z: -1.94, chord: 0.31, pitch: 0.2 }));
  const rearFlap: AirfoilSection[] = [0, 0.25, 0.485].map((x) => ({ x, y: 0.935, z: -2.2, chord: 0.17, pitch: 0.72 }));
  const beam = (y: number): AirfoilSection[] => [0, 0.45].map((x) => ({ x, y, z: -1.95, chord: 0.15, pitch: 0.35 }));

  const floor = new THREE.Shape();
  floor.moveTo(0.3, 1.2);
  floor.bezierCurveTo(0.55, 1.1, 0.72, 0.95, 0.76, 0.7);
  floor.lineTo(0.79, -0.7);
  floor.bezierCurveTo(0.78, -1.05, 0.5, -1.15, 0.48, -1.4);
  floor.lineTo(0.5, -2.08);
  floor.lineTo(-0.5, -2.08);
  floor.lineTo(-0.48, -1.4);
  floor.bezierCurveTo(-0.5, -1.15, -0.78, -1.05, -0.79, -0.7);
  floor.lineTo(-0.76, 0.7);
  floor.bezierCurveTo(-0.72, 0.95, -0.55, 1.1, -0.3, 1.2);
  const floorGeo = new THREE.ExtrudeGeometry(floor, { depth: 0.022, bevelEnabled: true, bevelSize: 0.008, bevelThickness: 0.006, bevelSegments: 2 }).rotateX(Math.PI / 2).translate(0, 0.1, 0);

  const arms: THREE.BufferGeometry[] = [];
  const F = CAR.front;
  const B = -CAR.rear;
  for (const s of [-1, 1]) {
    const hub = s * 0.64;
    arms.push(
      rod([s * 0.13, 0.46, F - 0.34], [hub, 0.47, F - 0.02], 0.0105, 2.6), rod([s * 0.13, 0.46, F + 0.12], [hub, 0.47, F + 0.02], 0.0105, 2.6),
      rod([s * 0.14, 0.31, F - 0.36], [hub, 0.24, F - 0.02], 0.0105, 2.6), rod([s * 0.13, 0.31, F + 0.16], [hub, 0.24, F + 0.02], 0.0105, 2.6),
      rod([s * 0.13, 0.49, F - 0.08], [hub, 0.26, F], 0.009, 1.8), rod([s * 0.13, 0.42, F + 0.2], [hub, 0.39, F + 0.12], 0.008, 1.8),
      rod([s * 0.14, 0.45, B + 0.46], [hub, 0.47, B], 0.012, 2.4), rod([s * 0.08, 0.43, B - 0.16], [hub, 0.47, B], 0.012, 2.4),
      rod([s * 0.16, 0.24, B + 0.46], [hub, 0.23, B], 0.012, 2.4), rod([s * 0.08, 0.26, B - 0.12], [hub, 0.23, B], 0.012, 2.4), rod([s * 0.08, 0.34, B], [hub, 0.36, B], 0.022, 1.6),
      // steli degli specchi e telecamere sul muso
      rod([s * 0.33, 0.6, 0.62], [s * 0.5, 0.715, 0.6], 0.007, 2), rod([s * 0.46, 0.55, 0.42], [s * 0.55, 0.7, 0.58], 0.005, 2),
      // prese d'aria dei freni
      new THREE.CylinderGeometry(0.2, 0.2, 0.05, 28).rotateZ(Math.PI / 2).translate(s * 0.63, 0.36, F), new THREE.CylinderGeometry(0.2, 0.2, 0.05, 28).rotateZ(Math.PI / 2).translate(s * 0.59, 0.36, B),
    );
  }
  const strakes = [-0.32, -0.16, 0, 0.16, 0.32].map((x) => plate([[-1.6, 0.08], [-2.12, 0.1], [-2.14, 0.27], [-1.75, 0.14]], x, 0.008));
  add(
    merge([
      floorGeo, ...arms, ...strakes, wing(frontMain, 0.08), wing(rearMain, 0.09), wing(beam(0.42)), wing(beam(0.5)),
      box(0.98, 0.012, 0.52, 0, 0.2, -1.86, 0.33),
      ...[-1, 1].map((s) => plate([[2.95, 0.11], [2.6, 0.2], [2.62, 0.27], [2.94, 0.25]], s * 0.075, 0.018)),
      plate([[-1.75, 0.45], [-2.0, 0.45], [-2.12, 0.86], [-1.98, 0.86]], 0, 0.028),
    ]),
    weave,
  );
  add(
    merge([
      ...mirrored(flap(1)), ...mirrored(flap(2)),
      ...[-1, 1].flatMap((s) => [
        plate([[2.9, 0.065], [2.4, 0.065], [2.34, 0.2], [2.46, 0.26], [2.78, 0.2]], s * 0.915, 0.014),
        plate([[-1.86, 0.6], [-1.9, 0.99], [-2.36, 1.05], [-2.38, 0.74], [-2.18, 0.46], [-1.96, 0.42]], s * 0.492, 0.014),
      ]),
    ]),
    red,
  );
  add(merge([...mirrored(flap(3)), wing(rearFlap, 0.09)]), white);

  // ---------- Halo, specchi, T-cam ----------
  const halo = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.27, 0.72, -0.4), new THREE.Vector3(-0.315, 0.82, -0.22), new THREE.Vector3(-0.31, 0.875, 0.08), new THREE.Vector3(-0.21, 0.895, 0.4),
    new THREE.Vector3(0, 0.895, 0.56), new THREE.Vector3(0.21, 0.895, 0.4), new THREE.Vector3(0.31, 0.875, 0.08), new THREE.Vector3(0.315, 0.82, -0.22), new THREE.Vector3(0.27, 0.72, -0.4),
  ]);
  const haloBar = add(merge([new THREE.TubeGeometry(halo, 60, 0.0235, 14)]), satin);
  const pillar = add(merge([rod([0, 0.62, 0.78], [0, 0.89, 0.55], 0.013, 2.2)]), satin);
  add(merge([-1, 1].map((s) => new RoundedBoxGeometry(0.16, 0.066, 0.07, 5, 0.022).rotateY(s * 0.3).translate(s * 0.55, 0.73, 0.6))), red);
  const mirrors = new Mirrors(root);
  for (const s of [-1, 1] as const) {
    const glass = add(Mirrors.glass(s, 0.142, 0.05, 0.014).translate(0, 0, -0.0356).rotateY(s * 0.3).translate(s * 0.55, 0.73, 0.6), mirrors.material);
    glass.castShadow = glass.receiveShadow = false;
  }
  add(merge([new THREE.CapsuleGeometry(0.028, 0.1, 4, 12).rotateX(Math.PI / 2).translate(0, 1.055, -0.46), box(0.03, 0.05, 0.07, 0, 1.02, -0.46)]), yellow);
  add(merge([rod([0, 0.62, 1.02], [0, 0.72, 1.0], 0.003), rod([0.05, 0.6, 1.1], [0.05, 0.63, 1.09], 0.006)]), satin);

  // ---------- Pilota ----------
  const helmet = add(
    new THREE.SphereGeometry(0.128, 32, 24),
    withDetail(new THREE.MeshPhysicalMaterial({ color: '#f1eee6', roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.05 }), {
      color: `{ vec3 p = vObj; vec3 c = diffuseColor.rgb;
        c = mix(vec3(.55,.006,.005), c, edge(abs(p.x) - .032)); c = mix(vec3(.82,.52,.012), c, edge(abs(abs(p.x) - .040) - .006));
        c = mix(vec3(.55,.006,.005), c, edge(p.y + .055 + .2 * p.z * p.z));
        float v = max(abs(p.y - .012) - .034, .028 - p.z); c = mix(vec3(.02), c, edge(abs(v) - .004));
        // Visiera iridata e parasole
        vec3 tint = mix(vec3(.10,.03,.16), vec3(.02,.10,.16), smoothstep(-.09, .09, p.x));
        c = mix(tint, c, edge(v)); rough = mix(.12, 1., edge(v));
        c = mix(vec3(.55,.006,.005), c, edge(max(max(abs(p.y - .037) - .0085, .028 - p.z), v - .002)));
        diffuseColor.rgb = c; }`,
    }),
  );
  helmet.scale.set(0.94, 1.08, 1.12);
  helmet.position.set(0, 0.755, -0.06);
  // Busto in tuta, collare HANS e cinture
  const suit = withDetail(new THREE.MeshStandardMaterial({ color: '#a50d0c', roughness: 0.86 }), {
    color: 'diffuseColor.rgb *= .8 + .35 * vnoise(vObj * 45.);',
    bump: '.003 * vnoise(vObj * vec3(30., 44., 30.)) + .0004 * vnoise(vObj * 900.)',
  });
  const torso = add(merge([
    new THREE.SphereGeometry(1, 28, 20).scale(0.185, 0.2, 0.125).translate(0, 0.5, -0.1),
    ...[-1, 1].flatMap((s) => [new THREE.SphereGeometry(1, 20, 16).scale(0.078, 0.07, 0.08).translate(s * 0.158, 0.61, -0.1), new THREE.CapsuleGeometry(0.05, 0.16, 6, 16).rotateX(1.05).rotateY(s * -0.12).translate(s * 0.188, 0.57, 0.01)]),
  ]), suit);
  const collar = add(merge([
    new THREE.TorusGeometry(0.098, 0.02, 10, 32).rotateX(Math.PI / 2 - 0.12).translate(0, 0.648, -0.07),
    ...[-1, 1].map((s) => new RoundedBoxGeometry(0.052, 0.022, 0.2, 3, 0.009).rotateX(0.62).translate(s * 0.078, 0.632, 0.01)),
  ]), carbon(300, 0.5));
  const belts = add(merge([-1, 1].map((s) => new RoundedBoxGeometry(0.044, 0.012, 0.21, 2, 0.004).rotateX(0.95).translate(s * 0.07, 0.585, 0.045))), new THREE.MeshStandardMaterial({ color: '#1d1f24', roughness: 0.75 }));
  const steering = new SteeringWheel({ housing: shape('housing'), grips: shape('grips'), glove: shape('glove'), sleeve: shape('sleeve') }, body);
  body.add(steering.mount);

  const brakeLight = new THREE.MeshBasicMaterial({ color: '#3a0505' });
  const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.15, 0.03), brakeLight);
  lamp.position.set(0, 0.33, -2.13);
  body.add(lamp);

  const contact = contactShadow();
  root.add(new THREE.Mesh(contact.geometry, contact.material));

  const tyre = tyreMaterial();
  const wall = new THREE.MeshStandardMaterial({ map: sidewallTexture(), transparent: true, roughness: 0.8 });
  const wheels = [0, 1, 2, 3].map((i) => {
    const front = i < 2;
    const side = i % 2 === 0 ? 1 : -1;
    const steer = new THREE.Group();
    const spin = createWheel(front ? 0.305 : 0.4, side, tyre, wall);
    steer.add(spin);
    steer.position.set(side * CAR.halfTrack, 0.36, front ? CAR.front : -CAR.rear);
    root.add(steer);
    return { steer, spin };
  });
  return { root, body, wheels, brakeLight, steering, mirrors, hiddenInCockpit: [helmet, pillar, haloBar, torso, collar, belts] };
}
