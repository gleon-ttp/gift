/** Melodie scritte in note MIDI e suonate con campane sintetiche: nessun file, nessun diritto. */
interface Note {
  /** Inizio e durata in battiti. */
  at: number;
  len: number;
  midi: number;
}

interface Tune {
  bpm: number;
  melody: Note[];
  /** [battito, durata, note dell'accordo] */
  chords: [number, number, number[]][];
}

const line = (steps: [number, number][], from = 0): Note[] => {
  let at = from;
  return steps.map(([midi, len]) => {
    const n = { at, len, midi };
    at += len;
    return n;
  });
};

/** "Tanti auguri a te": melodia del 1893, di pubblico dominio. */
export const BIRTHDAY: Tune = {
  bpm: 126,
  melody: line([
    [67, 0.75], [67, 0.25], [69, 1], [67, 1], [72, 1], [71, 2],
    [67, 0.75], [67, 0.25], [69, 1], [67, 1], [74, 1], [72, 2],
    [67, 0.75], [67, 0.25], [79, 1], [76, 1], [72, 1], [71, 1], [69, 2],
    [77, 0.75], [77, 0.25], [76, 1], [72, 1], [74, 1], [72, 4],
  ]),
  chords: [
    [1, 3, [48, 60, 64, 67]], [4, 3, [43, 59, 62, 65]], [7, 3, [43, 59, 62, 65]], [10, 3, [48, 60, 64, 67]],
    [13, 3, [48, 60, 64, 70]], [16, 4, [53, 60, 65, 69]], [20, 2, [48, 60, 64, 67]], [22, 1, [43, 59, 62, 65]], [23, 4, [48, 60, 64, 67]],
  ],
};

/** Motivetto originale per i ricordi: ogni foto lo porta un passo più su. */
export const memoryTune = (step: number): Tune => {
  const up = [0, 2, 4, 5, 7, 9, 12][step % 7]! - 5;
  const t = (n: number): number => n + up;
  return {
    bpm: 92,
    melody: line([[72, 0.5], [76, 0.5], [79, 1], [77, 0.5], [76, 0.5], [74, 1], [72, 0.5], [74, 0.5], [76, 1.5], [79, 0.5], [84, 3]].map(([m, l]) => [t(m!), l!])),
    chords: ([[0, 2, [48, 60, 64, 67]], [2, 2, [45, 60, 64, 69]], [4, 2, [41, 60, 65, 69]], [6, 1, [43, 59, 62, 67]], [7, 3, [48, 60, 64, 67]]] as [number, number, number[]][]).map(([a, l, c]) => [a, l, c.map(t)]),
  };
};

const hz = (midi: number): number => 440 * 2 ** ((midi - 69) / 12);

/** Programma il brano dentro `out`; restituisce la durata in secondi. */
export function playTune(ctx: BaseAudioContext, out: AudioNode, tune: Tune, start: number): number {
  const beat = 60 / tune.bpm;
  const voice = (type: OscillatorType, freq: number, level: number, t: number, attack: number, decay: number): void => {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.value = freq;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(level, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0004, t + attack + decay);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + attack + decay + 0.05);
  };
  let end = 0;
  for (const n of tune.melody) {
    const t = start + n.at * beat;
    const f = hz(n.midi);
    const ring = 0.7 + n.len * beat * 0.9;
    // Campanella: fondamentale più parziali inarmonici che si spengono prima
    voice('sine', f, 0.3, t, 0.004, ring);
    voice('sine', f * 2, 0.11, t, 0.003, ring * 0.6);
    voice('sine', f * 4.07, 0.045, t, 0.002, ring * 0.22);
    voice('triangle', f / 2, 0.07, t, 0.012, ring * 0.7);
    end = Math.max(end, n.at + n.len);
  }
  for (const [at, len, notes] of tune.chords)
    notes.forEach((m, i) => voice(i ? 'triangle' : 'sine', hz(m), i ? 0.035 : 0.13, start + at * beat + i * 0.018, 0.03, len * beat * 1.15));
  return end * beat;
}
