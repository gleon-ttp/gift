import * as THREE from 'three';

export function canvasTexture(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void, repeat = true): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext('2d')!);
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Generatore deterministico: la scenografia è identica a ogni partita. */
export function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function speckle(c: CanvasRenderingContext2D, w: number, h: number, amount: number, seed: number): void {
  const rnd = random(seed);
  const img = c.getImageData(0, 0, w, h);
  const p = img.data;
  for (let i = 0; i < p.length; i += 4) {
    const n = (rnd() + rnd() - 1) * amount;
    p[i] = p[i]! + n;
    p[i + 1] = p[i + 1]! + n;
    p[i + 2] = p[i + 2]! + n;
  }
  c.putImageData(img, 0, 0);
}

/** Rumore frattale ripetibile, in scala di grigi: basta per le nuvole. */
export function cloudTexture(): THREE.DataTexture {
  const n = 256;
  const rnd = random(9);
  const sum = new Float32Array(n * n);
  let weight = 0.5;
  for (let cells = 4; cells <= 128; cells *= 2, weight *= 0.55) {
    const grid = Float32Array.from({ length: cells * cells }, rnd);
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const u = (x / n) * cells;
        const v = (y / n) * cells;
        const i = Math.floor(u);
        const j = Math.floor(v);
        const f = (u - i) ** 2 * (3 - 2 * (u - i));
        const g = (v - j) ** 2 * (3 - 2 * (v - j));
        const at = (a: number, b: number): number => grid[(b % cells) * cells + (a % cells)]!;
        sum[y * n + x]! += weight * ((at(i, j) * (1 - f) + at(i + 1, j) * f) * (1 - g) + (at(i, j + 1) * (1 - f) + at(i + 1, j + 1) * f) * g);
      }
  }
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of sum) {
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  const data = new Uint8Array(n * n * 4);
  sum.forEach((v, i) => data.fill(((v - lo) / (hi - lo)) * 255, i * 4, i * 4 + 4));
  const t = new THREE.DataTexture(data, n, n);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/** Cordolo: denti in rilievo, vernice consumata e gomma lasciata dalle ruote. */
export const kerbTexture = (): THREE.CanvasTexture =>
  canvasTexture(256, 1024, (c) => {
    const rnd = random(21);
    c.fillStyle = '#e6e2d8';
    c.fillRect(0, 0, 256, 1024);
    c.fillStyle = '#bf1d1b';
    c.fillRect(0, 0, 256, 512);
    for (let y = 0; y < 1024; y += 64) {
      const g = c.createLinearGradient(0, y, 0, y + 64);
      g.addColorStop(0, 'rgba(255,255,255,.22)');
      g.addColorStop(0.45, 'rgba(255,255,255,0)');
      g.addColorStop(0.86, 'rgba(0,0,0,.18)');
      g.addColorStop(1, 'rgba(0,0,0,.42)');
      c.fillStyle = g;
      c.fillRect(0, y, 256, 64);
    }
    for (let i = 0; i < 420; i++) {
      c.fillStyle = `rgba(22,22,24,${0.015 + rnd() * 0.045})`;
      c.fillRect(rnd() ** 1.5 * 210, rnd() * 1024, 5 + rnd() * 26, 60 + rnd() * 320);
    }
    speckle(c, 256, 1024, 34, 2);
  });
