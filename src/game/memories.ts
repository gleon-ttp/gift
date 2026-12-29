declare const __BUILD__: string;

export interface Memory {
  /** Vuoto per un messaggio senza foto. */
  file: string;
  url: string;
  /** Nome breve per il navigatore. */
  title: string;
  /** Titolo da mostrare sul cartoncino: solo se scritto nel JSON. */
  heading: string;
  caption: string;
  /** Posizione lungo il giro, 0..1 esclusi. */
  at: number;
}

/** Le parole del traguardo. */
export interface Finale {
  text: string;
  greeting: string;
}

const VERSION = typeof __BUILD__ === 'string' ? __BUILD__ : 'dev';

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

export function parseFinale(raw: unknown): Finale {
  const f = (raw as { finale?: Record<string, unknown> } | null)?.finale;
  return { text: text(f?.text), greeting: text(f?.greeting) || 'Giro completato!' };
}

/**
 * Valida il JSON: una voce sbagliata non deve mai impedire al gioco di partire.
 * Una voce senza `file` ma con `caption` è un messaggio. `title`, `caption` e `at` sono facoltativi; senza `at` i ricordi si distribuiscono lungo il giro.
 */
export function parseMemories(raw: unknown, base: string): Memory[] {
  const list = (raw as { memories?: unknown } | null)?.memories;
  if (!Array.isArray(list)) return [];
  const valid = list.filter(
    (m): m is Record<string, unknown> => typeof m === 'object' && m !== null && (text(m.file) !== '' || text(m.caption) !== ''),
  );
  let photos = 0;
  return valid
    .map((m, i) => ({
      file: text(m.file),
      url: text(m.file) && `${base}assets/memories/${encodeURIComponent(text(m.file))}?v=${VERSION}`,
      title: text(m.file) ? text(m.title) || `Ricordo ${++photos}` : 'Messaggio',
      heading: text(m.title),
      caption: text(m.caption),
      at: typeof m.at === 'number' && m.at > 0.01 && m.at < 0.99 ? m.at : (i + 1) / (valid.length + 1),
    }))
    .sort((a, b) => a.at - b.at);
}

export async function loadMemories(base: string): Promise<{ memories: Memory[]; finale: Finale }> {
  try {
    const res = await fetch(`${base}memories.json?v=${VERSION}`, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const raw: unknown = await res.json();
    return { memories: parseMemories(raw, base), finale: parseFinale(raw) };
  } catch (err) {
    console.warn('memories.json non leggibile, si corre senza ricordi:', err);
    return { memories: [], finale: parseFinale(null) };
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
