import * as THREE from 'three';
import { cloudTexture } from './textures';

/** Il giro è una giornata: si parte all'alba e si taglia il traguardo al tramonto. */
interface Hour {
  at: number;
  top: string;
  horizon: string;
  sun: string;
  ambient: string;
  power: number;
  fill: number;
  /** Altezza e direzione del sole, in gradi. */
  elev: number;
  azim: number;
}

const HOURS: Hour[] = [
  { at: 0, top: '#4a6ba3', horizon: '#f6bf98', sun: '#ffc48f', ambient: '#b9bfe0', power: 2.9, fill: 2.0, elev: 14, azim: 62 },
  { at: 0.22, top: '#3d83c9', horizon: '#d6e4ea', sun: '#fff0d6', ambient: '#c4d8ee', power: 3.0, fill: 1.6, elev: 34, azim: 95 },
  { at: 0.5, top: '#2b78c6', horizon: '#c3dfee', sun: '#fffaf0', ambient: '#c9dff2', power: 3.3, fill: 1.7, elev: 58, azim: 160 },
  { at: 0.76, top: '#4b7fb4', horizon: '#f3d9a4', sun: '#ffd48a', ambient: '#d3cfc4', power: 3.2, fill: 1.9, elev: 24, azim: 235 },
  { at: 1, top: '#38315f', horizon: '#f2804f', sun: '#ff8d4d', ambient: '#a797bd', power: 3.1, fill: 2.3, elev: 10, azim: 268 },
];

export class Sky {
  readonly dome: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  readonly sun = new THREE.DirectionalLight('#fff', 3);
  readonly fill = new THREE.HemisphereLight('#fff', '#6d6a4a', 1.5);
  readonly fog = new THREE.Fog('#fff', 220, 2100);
  private readonly dir = new THREE.Vector3();
  private readonly a = new THREE.Color();
  private readonly b = new THREE.Color();
  private last = -1;

  constructor(scene: THREE.Scene) {
    this.dome = new THREE.Mesh(
      new THREE.SphereGeometry(2900, 32, 20),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: { top: { value: new THREE.Color() }, horizon: { value: new THREE.Color() }, glow: { value: new THREE.Color() }, sun: { value: this.dir }, clouds: { value: cloudTexture() } },
        vertexShader: 'varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
        fragmentShader: `
          uniform vec3 top, horizon, glow, sun; uniform sampler2D clouds; varying vec3 vDir;
          float ridge(float a, float f, float p){ return sin(a*f+p)*.5 + sin(a*f*2.3+p*1.7)*.3 + sin(a*f*5.1+p*.6)*.12; }
          void main(){
            vec3 d = normalize(vDir);
            float h = max(d.y, 0.);
            vec3 c = mix(horizon, top, pow(smoothstep(0., .62, h), .62));
            float s = max(dot(d, sun), 0.);
            c += glow * (pow(s, 700.) * 3. + pow(s, 40.) * .22 + pow(s, 6.) * .16);
            // Nuvole: tre ottave dalla stessa trama, illuminate dal lato del sole
            vec2 q = d.xz / (h + .14) * .17;
            float n = texture2D(clouds, q).r * .62 + texture2D(clouds, q * 2.7 + .3).r * .26 + texture2D(clouds, q * 7.1 + .7).r * .12;
            float lee = texture2D(clouds, q + sun.xz * .035).r * .62 + .19;
            float cover = smoothstep(.50, .74, n) * smoothstep(.015, .17, d.y);
            vec3 lit = mix(mix(horizon, top, .55) * .82, glow * .92 + horizon * .16, clamp((n - lee) * 2.6 + .62, 0., 1.));
            c = mix(c, lit + glow * pow(s, 8.) * .35, cover * .86);
            // Colline lontane, due quinte che sfumano nella foschia
            float a = atan(d.x, d.z);
            float r1 = .052 + .022 * ridge(a, 3., 1.); float r2 = .030 + .016 * ridge(a, 5., 4.);
            c = mix(c, mix(horizon, top, .34), smoothstep(r1 + .002, r1 - .002, d.y));
            c = mix(c, mix(horizon, top, .16), smoothstep(r2 + .002, r2 - .002, d.y));
            gl_FragColor = vec4(c, 1.);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
      }),
    );
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -1;
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(1024, 1024);
    Object.assign(this.sun.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, near: 1, far: 60 });
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.02;
    scene.fog = this.fog;
    scene.add(this.dome, this.sun, this.sun.target, this.fill);
    this.setProgress(0);
  }

  /** Quello che la vernice riflette: questo cielo, a quest'ora, sopra asfalto e prati. */
  bakeEnvironment(pmrem: THREE.PMREMGenerator): THREE.WebGLRenderTarget {
    const scene = new THREE.Scene();
    const dome = new THREE.Mesh(this.dome.geometry, this.dome.material);
    const disc = (r: number, y: number, color: string): THREE.Mesh => {
      const m = new THREE.Mesh(new THREE.CircleGeometry(r, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiply(this.sun.color).multiplyScalar(0.8) }));
      m.position.y = y;
      return m;
    };
    // Filare d'alberi all'orizzonte: dà un taglio scuro ai riflessi sulle fiancate
    const trees = new THREE.Mesh(new THREE.CylinderGeometry(60, 60, 6, 40, 1, true), new THREE.MeshBasicMaterial({ color: new THREE.Color('#2c3a22').multiply(this.sun.color), side: THREE.BackSide }));
    trees.position.y = 0.5;
    scene.add(dome, disc(2500, -1.2, '#5a6e35'), disc(7, -1.1, '#4a4b4e'), trees);
    const out = pmrem.fromScene(scene, 0.008, 0.1, 5000);
    for (const o of scene.children.slice(1) as THREE.Mesh[]) {
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
    return out;
  }

  get progress(): number {
    return this.last;
  }

  setProgress(p: number): void {
    const t = Math.min(1, Math.max(0, p));
    if (Math.abs(t - this.last) < 0.0004) return;
    this.last = t;
    let i = 0;
    while (i < HOURS.length - 2 && HOURS[i + 1]!.at < t) i++;
    const x = HOURS[i]!;
    const y = HOURS[i + 1]!;
    const f = (t - x.at) / (y.at - x.at);
    const mix = (k: 'top' | 'horizon' | 'sun' | 'ambient', out: THREE.Color): THREE.Color => out.copy(this.a.set(x[k])).lerp(this.b.set(y[k]), f);
    const lerp = (k: 'power' | 'fill' | 'elev' | 'azim'): number => x[k] + (y[k] - x[k]) * f;
    const u = this.dome.material.uniforms;
    mix('top', u.top!.value);
    mix('horizon', u.horizon!.value);
    mix('sun', u.glow!.value);
    mix('horizon', this.fog.color);
    mix('sun', this.sun.color);
    mix('ambient', this.fill.color);
    this.sun.intensity = lerp('power');
    this.fill.intensity = lerp('fill');
    this.dir.setFromSphericalCoords(1, ((90 - lerp('elev')) * Math.PI) / 180, (lerp('azim') * Math.PI) / 180);
  }

  follow(target: THREE.Vector3, camera: THREE.Vector3): void {
    this.dome.position.copy(camera);
    this.sun.target.position.copy(target);
    this.sun.position.copy(target).addScaledVector(this.dir, 30);
  }
}
