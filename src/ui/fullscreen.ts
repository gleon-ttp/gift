type LegacyDocument = Document & { webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => void };
type LegacyElement = HTMLElement & { webkitRequestFullscreen?: () => void };

const doc = document as LegacyDocument;
const root = document.documentElement as LegacyElement;

export const isTouch = matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
/** iPhone e iPad (che si presenta come un Mac, ma con lo schermo tattile). */
export const isApple = /iPhone|iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
/** Aperto dall'icona nella schermata Home: è già senza barre. */
export const isInstalled = matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches || (navigator as { standalone?: boolean }).standalone === true;
export const canFullscreen = typeof (root.requestFullscreen ?? root.webkitRequestFullscreen) === 'function';
export const inFullscreen = (): boolean => Boolean(doc.fullscreenElement ?? doc.webkitFullscreenElement);

/** Va chiamata dentro un tocco. Restituisce false se il browser non lo permette. */
export async function enterFullscreen(): Promise<boolean> {
  if (inFullscreen()) return true;
  try {
    if (root.requestFullscreen) await root.requestFullscreen({ navigationUI: 'hide' });
    else if (root.webkitRequestFullscreen) root.webkitRequestFullscreen();
    else return false;
  } catch {
    return false;
  }
  // Alcuni browser accettano la richiesta e poi non fanno nulla: conta solo il risultato.
  for (let i = 0; i < 12 && !inFullscreen(); i++) await new Promise((r) => setTimeout(r, 75));
  if (!inFullscreen()) return false;
  try {
    // Android: blocca l'orientamento, così girare il "volante" non ruota la pagina.
    const o = screen.orientation as ScreenOrientation & { lock?: (t: string) => Promise<void> };
    await o.lock?.(o.type);
  } catch {
    /* iPad: non previsto, resta la pausa automatica su rotazione */
  }
  return true;
}

export function exitFullscreen(): void {
  if (doc.exitFullscreen) void doc.exitFullscreen().catch(() => undefined);
  else doc.webkitExitFullscreen?.();
}

export function onFullscreenChange(fn: () => void): void {
  for (const type of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(type, fn);
}
