import * as THREE from 'three';

/**
 * Specchietti veri: una camera guarda indietro e il risultato finisce sui due vetri.
 * Un fotogramma sì e uno no se ne aggiorna uno, senza ricalcolare le ombre.
 */
export class Mirrors {
  enabled = true;
  readonly material: THREE.MeshBasicMaterial;
  private readonly target = new THREE.WebGLRenderTarget(384, 144, { type: THREE.HalfFloatType });
  private readonly cameras: THREE.PerspectiveCamera[];
  private turn = 0;

  constructor(private readonly root: THREE.Object3D, private readonly hidden: THREE.Object3D[]) {
    this.target.texture.generateMipmaps = false;
    this.target.scissorTest = true;
    this.material = new THREE.MeshBasicMaterial({ map: this.target.texture, color: '#dfe6ea' });
    // La camera three guarda verso -z, che per l'auto è già "indietro"; ognuna un po' aperta verso l'esterno.
    this.cameras = [1, -1].map((side) => {
      const c = new THREE.PerspectiveCamera(15, 384 / 144, 0.25, 3200);
      c.position.set(side * 0.62, 0.76, 0.5);
      c.rotation.set(-0.02, side * -0.16, 0, 'YXZ');
      root.add(c);
      return c;
    });
  }

  /** Vetro del lato `side` (+1 = sinistra del pilota) nel piano xy, rivolto verso -z. */
  static glass(side: 1 | -1, w: number, h: number, r: number): THREE.BufferGeometry {
    const s = new THREE.Shape();
    const x = w / 2;
    const y = h / 2;
    s.moveTo(-x + r, -y);
    s.lineTo(x - r, -y).quadraticCurveTo(x, -y, x, -y + r).lineTo(x, y - r).quadraticCurveTo(x, y, x - r, y);
    s.lineTo(-x + r, y).quadraticCurveTo(-x, y, -x, y - r).lineTo(-x, -y + r).quadraticCurveTo(-x, -y, -x + r, -y);
    const g = new THREE.ShapeGeometry(s, 6).rotateY(Math.PI);
    const p = g.attributes.position!;
    const uv = g.attributes.uv!;
    // Metà superiore = specchio sinistro. L'immagine è già ribaltata: la camera guarda indietro.
    for (let i = 0; i < p.count; i++) uv.setXY(i, 0.5 + p.getX(i) / w, (side > 0 ? 0.75 : 0.25) + (p.getY(i) / h) * 0.48);
    return g;
  }

  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene): void {
    if (!this.enabled || ++this.turn % 2) return;
    const shadows = renderer.shadowMap.autoUpdate;
    const seen = this.hidden.map((o) => o.visible);
    this.hidden.forEach((o) => (o.visible = false));
    renderer.shadowMap.autoUpdate = false;
    this.root.updateMatrixWorld();
    const side = this.turn % 4 === 0 ? 0 : 1;
    this.target.viewport.set(0, side ? 0 : 72, 384, 72);
    this.target.scissor.copy(this.target.viewport);
    renderer.setRenderTarget(this.target);
    renderer.render(scene, this.cameras[side]!);
    renderer.setRenderTarget(null);
    renderer.shadowMap.autoUpdate = shadows;
    this.hidden.forEach((o, i) => (o.visible = seen[i]!));
  }
}
