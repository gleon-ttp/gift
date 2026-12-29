declare const __BUILD__: string;

export interface Memory {
  file: string;
  url: string;
  title: string;
  caption: string;
  /** Posizione lungo il giro, 0..1 esclusi. */
  at: number;
}

const VERSION = typeof __BUILD__ === 'string' ? __BUILD__ : 'dev';

/**
 * Valida il JSON: una voce sbagliata non deve mai impedire al gioco di partire.
 * `title`, `caption` e `at` sono facoltativi; senza `at` i ricordi si distribuiscono lungo il giro.
 */
export function parseMemories(raw: unknown, base: string): Memory[] {
  const list = (raw as { memories?: unknown } | null)?.memories;
  if (!Array.isArray(list)) return [];
  const valid = list.filter(
    (m): m is Record<string, unknown> & { file: string } =>
      typeof m === 'object' && m !== null && typeof m.file === 'string' && m.file.trim() !== '',
  );
  return valid
    .map((m, i) => ({
      file: m.file,
      url: `${base}assets/memories/${encodeURIComponent(m.file.trim())}?v=${VERSION}`,
      title: typeof m.title === 'string' ? m.title : `Ricordo ${i + 1}`,
      caption: typeof m.caption === 'string' ? m.caption : '',
      at: typeof m.at === 'number' && m.at > 0.01 && m.at < 0.99 ? m.at : (i + 1) / (valid.length + 1),
    }))
    .sort((a, b) => a.at - b.at);
}

export async function loadMemories(base: string): Promise<Memory[]> {
  try {
    const res = await fetch(`${base}memories.json?v=${VERSION}`, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return parseMemories(await res.json(), base);
  } catch (err) {
    console.warn('memories.json non leggibile, si corre senza ricordi:', err);
    return [];
  }
}

export function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}
