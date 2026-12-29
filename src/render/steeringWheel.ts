import * as THREE from 'three';
import { formatTime } from '../ui/format';
import { box, merge, plate } from './geometry';
import { carbon, withDetail } from './materials';
import { canvasTexture } from './textures';

const FONT = '"Sofia Sans Extra Condensed Variable", "Arial Narrow", sans-serif';
/** Punto in cui il polsino incontra la manica, in coordinate volante (mano sinistra). */
const CUFF = new THREE.Vector3(0.1975, -0.0635, -0.1425);
const ELBOW = new THREE.Vector3(0.235, 0.36, -0.42);

export interface DashData {
  gear: string;
  speed: number;
  rpm: number;
  time: number;
  km: number;
  brake: number;
  throttle: number;
}

/** Volante completo di mani guantate. Il pilota lo guarda da -z; la sua sinistra è +x. */
export class SteeringWheel {
  readonly mount = new THREE.Group();
  private readonly spin = new THREE.Group();
  private readonly screen: THREE.CanvasTexture;
  private readonly leds: THREE.InstancedMesh;
  private readonly sleeves: THREE.Mesh[] = [];
  private stamp = '';
  private lit = -1;
  private readonly from = new THREE.Vector3();
  private readonly dir = new THREE.Vector3();

  constructor(geo: Record<'housing' | 'grips' | 'glove' | 'sleeve', THREE.BufferGeometry>, body: THREE.Object3D) {
    this.mount.position.set(0, 0.612, 0.42);
    this.mount.rotation.x = 0.3;
    this.mount.add(this.spin);

    const add = (g: THREE.BufferGeometry, m: THREE.Material): THREE.Mesh => {
      const mesh = new THREE.Mesh(g, m);
      this.spin.add(mesh);
      return mesh;
    };
    add(geo.housing, carbon(430, 0.55));
    add(geo.grips, withDetail(new THREE.MeshStandardMaterial({ color: '#1c1c1f', roughness: 0.96 }), {
      color: `diffuseColor.rgb *= .75 + .5 * vnoise(vObj * 900.);
        { float seam = abs(abs(vObj.x) - (.1215 + .012 * cos(vObj.y * 22.))); float dash = step(.45, fract(vObj.y * 210.));
          float inFront = step(vObj.z, -.004); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.62,.05,.04), (1. - edge(seam - .0006)) * dash * inFront); }`,
      bump: '.0005 * vnoise(vObj * 1400.) + .0005 * vnoise(vObj * 420.)',
    }));

    this.addControls(add);

    // Schermo
    this.screen = canvasTexture(512, 304, () => undefined, false);
    this.screen.generateMipmaps = false;
    this.screen.minFilter = THREE.LinearFilter;
    const lcd = add(new THREE.PlaneGeometry(0.094, 0.0558).rotateY(Math.PI), new THREE.MeshBasicMaterial({ map: this.screen, toneMapped: false }));
    lcd.position.set(0, 0.024, -0.0069);

    // Luci di cambiata
    this.leds = new THREE.InstancedMesh(new THREE.BoxGeometry(0.0046, 0.0034, 0.002), new THREE.MeshBasicMaterial({ toneMapped: false }), 15);
    const m = new THREE.Matrix4();
    for (let i = 0; i < 15; i++) this.leds.setMatrixAt(i, m.makeTranslation((7 - i) * 0.0066, 0.0605, -0.0102));
    this.spin.add(this.leds);

    // Mani: guanto sinistro e suo specchio
    const glove = this.gloveMaterial();
    const right = geo.glove.clone().scale(-1, 1, 1);
    const order = right.index!;
    for (let i = 0; i < order.count; i += 3) {
      const a = order.getX(i);
      order.setX(i, order.getX(i + 1));
      order.setX(i + 1, a);
    }
    add(geo.glove, glove);
    add(right, glove);

    const suit = withDetail(new THREE.MeshStandardMaterial({ color: '#b3100f', roughness: 0.88 }), {
      color: `diffuseColor.rgb *= .82 + .3 * vnoise(vObj * 60.);`,
      bump: '.0004 * vnoise(vObj * 1100.) + .0022 * vnoise(vObj * vec3(38., 38., 22.))',
    });
    for (let i = 0; i < 2; i++) {
      const s = new THREE.Mesh(geo.sleeve, suit);
      this.sleeves.push(s);
      body.add(s);
    }
    this.spin.traverse((o) => (o.receiveShadow = true));
    this.update(0, { gear: 'N', speed: 0, rpm: 0, time: 0, km: 13, brake: 0, throttle: 0 });
  }

  /** Pelle tecnica rossa sul dorso, silicone nero sul palmo, bordo bianco e polsino. */
  private gloveMaterial(): THREE.MeshStandardMaterial {
    return withDetail(new THREE.MeshStandardMaterial({ color: '#b3100f', roughness: 0.82 }), {
      header: `
        float gAxis(vec3 p){ return dot(p - vec3(.171,-.010,-.048), vec3(.2374,-.4748,-.8484)); }
        float gPalm(vec3 p){ return length(vec2(p.x - .1335, p.z + .003)) - .0345; }`,
      color: `
        { vec3 p = vec3(abs(vObj.x), vObj.yz); float t = gAxis(p); float palm = gPalm(p);
          vec3 red = diffuseColor.rgb, black = vec3(.018,.018,.021), white = vec3(.74,.73,.70);
          // dorso rosso, inserti bianchi sulle nocche, palmo nero antiscivolo
          vec3 c = mix(black, red, edge(palm));
          float knuckle = max(abs(p.z - .030) - .0065, .160 - p.x);
          c = mix(white, c, edge(knuckle));
          float piping = abs(palm - .0008) - .0009;
          float hand = 1. - edge(t - .012);
          c = mix(c, mix(white, c, edge(piping)), hand);
          c = mix(c, black, step(p.x, .131) * step(-.0165, p.z));
          // polso elastico scuro, polsino rosso con fascia gialla e bordo bianco
          float elastic = max(.014 - t, t - .046);
          c = mix(black * 1.6, c, edge(elastic));
          c = mix(vec3(.80,.55,.03), c, edge(max(.066 - t, t - .080)));
          // cuciture
          float stitch = min(abs(t - .0125), min(abs(t - .0475), abs(palm - .0032)));
          float dash = step(.5, fract((p.y + p.x) * 420.));
          c = mix(c, white, (1. - edge(stitch - .00035)) * dash * .75 * max(step(.131, p.x), step(p.z, -.0165)));
          c *= .84 + .3 * vnoise(vObj * 140.);
          diffuseColor.rgb = c;
          rough = mix(.62, 1.06, edge(palm)); }`,
      bump: `.00028 * sin(vObj.x * 5200.) * sin(vObj.y * 5200. + vObj.z * 5200.) * (1. - smoothstep(.0002, .0007, fwidth(vObj.y) + fwidth(vObj.x)))
        + .0011 * vnoise(vObj * vec3(150., 190., 150.)) + .0004 * vnoise(vObj * 620.)`,
    });
  }

  private addControls(add: (g: THREE.BufferGeometry, m: THREE.Material) => THREE.Mesh): void {
    const Z = -0.0098;
    const face = (g: THREE.BufferGeometry, x: number, y: number, z = Z): THREE.BufferGeometry => g.rotateX(-Math.PI / 2).translate(x, y, z);
    const cap = (r: number, h: number): THREE.BufferGeometry =>
      new THREE.LatheGeometry([[0, h], [r * 0.72, h], [r * 0.93, h * 0.86], [r, h * 0.6], [r, 0]].map(([a, b]) => new THREE.Vector2(a, b)).reverse(), 22);
    const collar = (r: number): THREE.BufferGeometry =>
      new THREE.LatheGeometry([[r * 0.98, 0.0028], [r * 1.12, 0.0036], [r * 1.3, 0.0026], [r * 1.36, 0]].map(([a, b]) => new THREE.Vector2(a, b)).reverse(), 22);
    const knob = (r: number, h: number): THREE.BufferGeometry => {
      const s = new THREE.Shape();
      for (let i = 0; i <= 48; i++) {
        const a = (i / 48) * Math.PI * 2;
        const q = r * (i % 2 ? 0.93 : 1);
        if (i === 0) s.moveTo(q * Math.cos(a), q * Math.sin(a));
        else s.lineTo(q * Math.cos(a), q * Math.sin(a));
      }
      return new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: true, bevelSize: 0.0008, bevelThickness: 0.0008, bevelSegments: 2 });
    };
    // Sinistra del pilota = +x
    const buttons: [number, number, string, string][] = [
      [0.071, 0.045, '#19a05a', 'N'], [0.071, 0.021, '#e8b80e', 'RADIO'], [0.071, -0.003, '#2a62c9', 'BERE'],
      [-0.071, 0.045, '#c8201a', 'LIMIT'], [-0.071, 0.021, '#e9e6de', 'BOX'], [-0.071, -0.003, '#e8b80e', 'DRS'],
      [0.0185, -0.066, '#e9e6de', 'OK'], [-0.0185, -0.066, '#c8201a', 'SOS'],
    ];
    const rotary: [number, number, number, string, string][] = [
      [0.05, -0.034, 0.0112, '#e8b80e', 'DIFF'], [0, -0.031, 0.0132, '#c8201a', 'MAPPA'], [-0.05, -0.034, 0.0112, '#2a62c9', 'FRENI'],
    ];
    const byColor = new Map<string, THREE.BufferGeometry[]>();
    const put = (color: string, g: THREE.BufferGeometry): void => void (byColor.get(color) ?? byColor.set(color, []).get(color)!).push(g);
    const dark: THREE.BufferGeometry[] = [];
    const steel: THREE.BufferGeometry[] = [];
    const white: THREE.BufferGeometry[] = [];
    for (const [x, y, color] of buttons) {
      const r = y < -0.05 ? 0.0048 : 0.0066;
      put(color, face(cap(r, 0.0062), x, y));
      dark.push(face(collar(r), x, y));
    }
    rotary.forEach(([x, y, r, color], i) => {
      dark.push(knob(r, 0.0085).rotateY(Math.PI).translate(x, y, Z));
      put(color, face(cap(r * 0.62, 0.0022), x, y, Z - 0.0092));
      const angle = [0.6, -0.5, 0.2][i]!;
      white.push(box(0.0016, r * 0.95, 0.0008, 0, r * 0.52, 0).rotateZ(angle).translate(x, y, Z - 0.0118));
    });
    // Rotelline per i pollici, viti a brugola
    for (const s of [-1, 1]) {
      dark.push(knob(0.0072, 0.011).rotateY(Math.PI / 2).translate(s * 0.0885 - 0.0055, 0.0615, Z + 0.004));
      for (const [x, y] of [[0.078, 0.06], [0.079, -0.047], [0.034, -0.0735]] as const) steel.push(face(cap(0.0026, 0.0014), s * x, y, Z + 0.0004));
    }
    // Cornice dello schermo
    dark.push(box(0.1, 0.0026, 0.0024, 0, 0.0538, Z), box(0.1, 0.0026, 0.0024, 0, -0.0058, Z), box(0.0026, 0.062, 0.0024, 0.0497, 0.024, Z), box(0.0026, 0.062, 0.0024, -0.0497, 0.024, Z), box(0.104, 0.0068, 0.002, 0, 0.0605, Z + 0.0004));

    add(merge(dark), new THREE.MeshStandardMaterial({ color: '#141518', roughness: 0.55 }));
    add(merge(steel), new THREE.MeshStandardMaterial({ color: '#a9adb3', roughness: 0.3, metalness: 0.9 }));
    add(merge(white), new THREE.MeshStandardMaterial({ color: '#f3f1ea', roughness: 0.5 }));
    for (const [color, parts] of byColor) add(merge(parts), new THREE.MeshPhysicalMaterial({ color, roughness: 0.42, clearcoat: 0.35, clearcoatRoughness: 0.3 }));

    // Palette del cambio dietro la corona
    const paddle = (s: number): THREE.BufferGeometry[] => [
      plate([[-0.02, 0], [0.03, 0], [0.048, 0.03], [0.036, 0.062], [-0.02, 0.058]], 0, 0.0022).rotateY(Math.PI / 2).scale(s, 1, 1).translate(s * 0.078, -0.012, 0.03),
      plate([[-0.02, 0], [0.028, 0], [0.036, 0.026], [-0.02, 0.03]], 0, 0.0022).rotateY(Math.PI / 2).scale(s, 1, 1).translate(s * 0.074, -0.052, 0.03),
    ];
    add(merge([...paddle(1), ...paddle(-1)]), new THREE.MeshPhysicalMaterial({ color: '#1a1b1e', roughness: 0.4, metalness: 0.3, clearcoat: 0.6, side: THREE.DoubleSide }));

    // Serigrafie: scritte, scale graduate, anelli
    const W = 0.19;
    const H = 0.15;
    const px = 1024 / W;
    const decal = canvasTexture(1024, Math.round(H * px), (c) => {
      const X = (x: number): number => 512 - x * px;
      const Y = (y: number): number => (H / 2 - 0.004 - y) * px;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillStyle = '#eceae4';
      c.strokeStyle = '#eceae4';
      for (const [x, y, , label] of buttons) {
        if (y < -0.05) continue;
        c.font = `700 25px ${FONT}`;
        c.fillText(label, X(x), Y(y - 0.0118));
      }
      for (const [x, y, r, color, label] of rotary) {
        c.lineWidth = 5;
        c.strokeStyle = color;
        c.beginPath();
        c.arc(X(x), Y(y), (r + 0.0062) * px, Math.PI * 0.8, Math.PI * 2.2);
        c.stroke();
        c.font = `700 19px ${FONT}`;
        for (let i = 0; i < 11; i++) {
          const a = Math.PI * (0.82 + (i / 10) * 1.36);
          c.fillText(String(i + 1), X(x) + Math.cos(a) * (r + 0.0036) * px, Y(y) + Math.sin(a) * (r + 0.0036) * px);
        }
        c.font = `800 23px ${FONT}`;
        c.fillText(label, X(x), Y(y - r - 0.0052));
      }
    }, false);
    const sheet = add(new THREE.PlaneGeometry(W, H).rotateY(Math.PI), new THREE.MeshStandardMaterial({ map: decal, transparent: true, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2 }));
    sheet.position.set(0, 0.004, Z + 0.0001);
  }

  update(turn: number, d: DashData): void {
    this.spin.rotation.z = turn;
    this.spin.updateMatrix();
    this.mount.updateMatrix();
    // Le maniche partono dal polsino, che ruota col volante, e arrivano ai gomiti fermi.
    this.sleeves.forEach((sleeve, i) => {
      const s = i === 0 ? 1 : -1;
      this.from.set(CUFF.x * s, CUFF.y, CUFF.z).applyMatrix4(this.spin.matrix).applyMatrix4(this.mount.matrix);
      this.dir.set(ELBOW.x * s, ELBOW.y, ELBOW.z).sub(this.from);
      sleeve.position.copy(this.from);
      sleeve.scale.set(1, 1, Math.max(0.9, this.dir.length() / 0.5));
      sleeve.quaternion.setFromUnitVectors(Z_AXIS, this.dir.normalize());
    });

    const lit = Math.round(Math.max(0, Math.min(1, (d.rpm - 0.62) / 0.36)) * 15);
    if (lit !== this.lit) {
      this.lit = lit;
      for (let i = 0; i < 15; i++) this.leds.setColorAt(i, LED.set(i >= lit ? '#1d1f22' : i < 5 ? '#23f07a' : i < 10 ? '#ff2a20' : '#4b8dff'));
      this.leds.instanceColor!.needsUpdate = true;
    }
    // Lo schermo si ridisegna solo quando cambia qualcosa di leggibile, al massimo 5 volte al secondo.
    const stamp = `${d.gear}|${Math.floor(d.time * 5)}|${d.time > 0 ? '' : d.speed}`;
    if (stamp === this.stamp) return;
    this.stamp = stamp;
    this.drawScreen(d);
  }

  private drawScreen(d: DashData): void {
    const c = (this.screen.image as HTMLCanvasElement).getContext('2d')!;
    c.fillStyle = '#05080b';
    c.fillRect(0, 0, 512, 304);
    c.fillStyle = '#1c2329';
    c.fillRect(14, 14, 484, 26);
    const g = c.createLinearGradient(14, 0, 498, 0);
    g.addColorStop(0, '#1fd16c');
    g.addColorStop(0.7, '#f2c417');
    g.addColorStop(1, '#ff2a20');
    c.fillStyle = g;
    c.fillRect(14, 14, 484 * Math.max(0, Math.min(1, d.rpm)), 26);
    c.strokeStyle = '#2c363d';
    c.lineWidth = 3;
    for (const x of [172, 340]) {
      c.beginPath();
      c.moveTo(x, 52);
      c.lineTo(x, 292);
      c.stroke();
    }
    const text = (s: string, x: number, y: number, size: number, color: string, weight = 700): void => {
      c.font = `${weight} ${size}px ${FONT}`;
      c.fillStyle = color;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(s, x, y);
    };
    text(d.gear, 256, 180, 236, '#ffd31a', 800);
    text(String(d.speed), 92, 104, 86, '#ffffff', 800);
    text('km/h', 92, 156, 28, '#9fb0ba');
    text(formatTime(d.time), 92, 226, 52, '#5ff0c0');
    text('GIRO', 92, 270, 26, '#9fb0ba');
    text(d.km.toFixed(1), 424, 104, 78, '#ffffff', 800);
    text('km mancanti', 424, 156, 28, '#9fb0ba');
    c.fillStyle = '#1c2329';
    c.fillRect(366, 192, 50, 96);
    c.fillRect(432, 192, 50, 96);
    c.fillStyle = '#ff2a20';
    c.fillRect(366, 288 - 96 * d.brake, 50, 96 * d.brake);
    c.fillStyle = '#1fd16c';
    c.fillRect(432, 288 - 96 * d.throttle, 50, 96 * d.throttle);
    this.screen.needsUpdate = true;
  }
}

const Z_AXIS = new THREE.Vector3(0, 0, 1);
const LED = new THREE.Color();
