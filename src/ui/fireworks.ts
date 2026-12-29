interface Shell {
  born: number;
  x: number;
  fromX: number;
  y: number;
  size: number;
  color: string;
  core: string;
  gold: boolean;
  /** Velocità iniziali, x e y alternate. */
  sparks: Float32Array;
  burst: boolean;
}

const COLORS = ['#f2c417', '#ff4b3e', '#4fe39a', '#6fb4ff', '#ff8fc4', '#f6f3ea'];
const RISE = 0.75;

/** Fuochi d'artificio su canvas 2D. Moto in forma chiusa: ogni razzo costa pochi tracciati a fotogramma. */
export class Fireworks {
  private readonly ctx: CanvasRenderingContext2D;
  private shells: Shell[] = [];
  private frame = 0;
  private began = 0;
  private next = 0;
  private fired = 0;

  constructor(private readonly canvas: HTMLCanvasElement, private readonly onBurst: (pan: number) => void) {
    this.ctx = canvas.getContext('2d')!;
  }

  start(): void {
    this.stop();
    this.began = this.next = performance.now() / 1000;
    this.fired = 0;
    this.frame = requestAnimationFrame(this.draw);
  }

  stop(): void {
    cancelAnimationFrame(this.frame);
    this.shells = [];
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  private launch(now: number, w: number, h: number): void {
    const gold = this.fired % 4 === 3;
    const ring = this.fired % 5 === 2;
    // Alternati a sinistra e a destra, per lasciare leggibile il centro.
    const side = this.fired % 2 ? 1 : -1;
    const x = w * (0.5 + side * (0.12 + Math.random() * 0.32));
    const n = gold ? 110 : 150;
    const sparks = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.12;
      const v = ring && i % 3 ? 1 : Math.sqrt(Math.random()) * (ring ? 0.45 : 1);
      sparks[i * 2] = Math.cos(a) * v;
      sparks[i * 2 + 1] = Math.sin(a) * v;
    }
    const color = gold ? '#ffcf5a' : COLORS[Math.floor(Math.random() * COLORS.length)]!;
    this.shells.push({ born: now, x, fromX: x + (Math.random() - 0.5) * w * 0.12, y: h * (0.12 + Math.random() * 0.34), size: Math.min(w, h) * (0.36 + Math.random() * 0.18), color, core: '#fffbe8', gold, sparks, burst: false });
    this.fired++;
  }

  private readonly draw = (ms: number): void => {
    this.frame = requestAnimationFrame(this.draw);
    const { canvas, ctx } = this;
    const now = ms / 1000;
    const k = Math.min(1.5, window.devicePixelRatio || 1);
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * k) || canvas.height !== Math.round(h * k)) {
      canvas.width = Math.round(w * k);
      canvas.height = Math.round(h * k);
    }
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    if (now >= this.next) {
      this.launch(now, w, h);
      // Raffica d'apertura, poi un ritmo che non stanca (né scalda il telefono).
      const t = now - this.began;
      this.next = now + (this.fired < 6 ? 0.16 : t < 20 ? 0.35 + Math.random() * 0.5 : 1 + Math.random());
    }
    this.shells = this.shells.filter((s) => now - s.born < RISE + (s.gold ? 2.6 : 1.8));
    for (const s of this.shells) this.paint(s, now - s.born, h);
    ctx.globalAlpha = 1;
  };

  private paint(s: Shell, age: number, h: number): void {
    const { ctx } = this;
    if (age < RISE) {
      const at = (t: number): [number, number] => {
        const e = 1 - (1 - Math.max(0, t) / RISE) ** 2;
        return [s.fromX + (s.x - s.fromX) * e, h + (s.y - h) * e];
      };
      ctx.globalAlpha = 0.9;
      ctx.strokeStyle = '#ffe9b0';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(...at(age - 0.09));
      ctx.lineTo(...at(age));
      ctx.stroke();
      return;
    }
    if (!s.burst) {
      s.burst = true;
      this.onBurst((s.x / this.canvas.clientWidth) * 1.6 - 0.8);
    }
    const t = age - RISE;
    const life = t / (s.gold ? 2.6 : 1.8);
    const drag = 2.4;
    const spread = (q: number): number => s.size * (1 - Math.exp(-drag * q));
    const fall = (q: number): number => (s.gold ? 46 : 30) * q * q;
    const back = s.gold ? 0.34 : 0.16;
    // Scia lunga e sottile, testa corta e accesa.
    const trail = this.streaks(s, spread, fall, Math.max(0, t - back), t, life);
    const heads = this.streaks(s, spread, fall, Math.max(0, t - back * 0.22), t, life);
    const alpha = (1 - life) ** 0.9;
    ctx.strokeStyle = s.color;
    ctx.globalAlpha = alpha * 0.45;
    ctx.lineWidth = 1.3;
    ctx.stroke(trail);
    ctx.globalAlpha = alpha;
    ctx.lineWidth = 2.4;
    ctx.stroke(heads);
    if (t < 0.45) {
      ctx.globalAlpha = 1 - t / 0.45;
      ctx.strokeStyle = s.core;
      ctx.lineWidth = 1.6;
      ctx.stroke(heads);
      const glow = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, s.size * 0.9);
      glow.addColorStop(0, s.color);
      glow.addColorStop(1, 'transparent');
      ctx.globalAlpha = 0.6 * (1 - t / 0.45);
      ctx.fillStyle = glow;
      ctx.fillRect(s.x - s.size, s.y - s.size, s.size * 2, s.size * 2);
    }
  }

  private streaks(s: Shell, spread: (q: number) => number, fall: (q: number) => number, from: number, to: number, life: number): Path2D {
    const path = new Path2D();
    const [r0, r1, f0, f1] = [spread(from), spread(to), fall(from), fall(to)];
    for (let i = 0; i < s.sparks.length; i += 2) {
      // Verso la fine le scintille sfarfallano.
      if (life > 0.55 && Math.random() < 0.35) continue;
      const vx = s.sparks[i]!;
      const vy = s.sparks[i + 1]!;
      path.moveTo(s.x + vx * r0, s.y + vy * r0 + f0);
      path.lineTo(s.x + vx * r1, s.y + vy * r1 + f1);
    }
    return path;
  }
}
