interface RevealOptions {
  /** Attesa prima della prima parola, ms. */
  delay?: number;
  /** Distanza tra un pezzo e il successivo, ms. */
  step?: number;
  /** A lettere invece che a parole. */
  letters?: boolean;
}

/**
 * Scrive il testo un pezzo alla volta (l'animazione è nel CSS, classe `ink`).
 * I puntini finali arrivano per ultimi, uno a uno. Restituisce quando è tutto visibile, in ms.
 */
export function reveal(el: HTMLElement, text: string, { delay = 0, step = 90, letters = false }: RevealOptions = {}): number {
  let at = delay;
  const piece = (content: string, className: string, wait: number): HTMLElement => {
    const span = document.createElement('span');
    span.className = className;
    span.textContent = content;
    span.style.animationDelay = `${Math.round(at)}ms`;
    at += wait;
    return span;
  };
  const dots = /(\.{3}|…)$/.test(text);
  const words = text.replace(/(\.{3}|…)$/, '').split(/\s+/).filter(Boolean);
  el.replaceChildren();
  words.forEach((word, i) => {
    if (i) el.append(' ');
    // La parola resta intera a fine riga anche quando si anima a lettere.
    const box = document.createElement('span');
    box.className = 'word';
    if (letters) box.append(...[...word].map((c) => piece(c, 'ink', step)));
    else box.append(piece(word, 'ink', step));
    if (dots && i === words.length - 1) box.append(...[0, 1, 2].map(() => piece('.', 'ink dot', 380)));
    el.append(box);
  });
  return at;
}
