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

export const grassTexture = (): THREE.CanvasTexture =>
  canvasTexture(512, 512, (c) => {
    c.fillStyle = '#7f9a4e';
    c.fillRect(0, 0, 512, 512);
    c.fillStyle = 'rgba(48,78,28,.20)';
    c.fillRect(0, 0, 512, 256);
    const rnd = random(3);
    for (let i = 0; i < 5200; i++) {
      c.fillStyle = rnd() > 0.5 ? 'rgba(52,84,30,.38)' : 'rgba(178,186,104,.30)';
      c.fillRect(rnd() * 512, rnd() * 512, 1.5, 3 + rnd() * 6);
    }
    speckle(c, 512, 512, 26, 5);
  });

export const gravelTexture = (): THREE.CanvasTexture =>
  canvasTexture(256, 256, (c) => {
    c.fillStyle = '#c6b084';
    c.fillRect(0, 0, 256, 256);
    speckle(c, 256, 256, 90, 9);
  });

export const kerbTexture = (): THREE.CanvasTexture =>
  canvasTexture(64, 128, (c) => {
    c.fillStyle = '#ece9e0';
    c.fillRect(0, 0, 64, 128);
    c.fillStyle = '#c9201f';
    c.fillRect(0, 0, 64, 64);
    speckle(c, 64, 128, 18, 2);
  });

export const railTexture = (): THREE.CanvasTexture =>
  canvasTexture(256, 64, (c) => {
    const g = c.createLinearGradient(0, 0, 0, 64);
    ['#d6d9dc', '#8e9499', '#cfd3d6', '#7d8388', '#c6cacd', '#6d7277'].forEach((k, i) => g.addColorStop(i / 5, k));
    c.fillStyle = g;
    c.fillRect(0, 0, 256, 64);
    c.fillStyle = 'rgba(30,34,38,.55)';
    c.fillRect(0, 0, 5, 64);
    c.fillRect(128, 0, 5, 64);
  });
