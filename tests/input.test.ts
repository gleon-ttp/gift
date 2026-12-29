import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseFinale, parseMemories } from '../src/game/memories';
import { quarterTurnError, wheelAngle } from '../src/systems/input';

/** Angoli W3C (beta, gamma) che il sensore riporta per questa verticale in assi dispositivo. */
function sensor(ux: number, uy: number, uz: number): [number, number] {
  const deg = 180 / Math.PI;
  const beta = Math.asin(uy);
  return [(uz >= 0 ? beta : Math.PI - beta) * deg, Math.atan2(-ux * (uz >= 0 ? 1 : -1), Math.abs(uz)) * deg];
}

/** Telefono ruotato di `turn` gradi in senso orario, inclinato di `pitch` (90 = in piedi), con lo schermo a `screen`. */
function held(turn: number, pitch: number, screen: number): number {
  const rad = Math.PI / 180;
  const phi = (turn - screen) * rad;
  const s = Math.sin(pitch * rad);
  const [b, g] = sensor(-Math.sin(phi) * s, Math.cos(phi) * s, Math.cos(pitch * rad));
  return wheelAngle(b, g, screen);
}

describe('telefono come volante', () => {
  for (const screen of [0, 90, 270, -90])
    it(`segue la rotazione con schermo a ${screen}°`, () => {
      for (const pitch of [50, 70, 89]) {
        expect(held(0, pitch, screen)).toBeCloseTo(0, 5);
        expect(held(25, pitch, screen)).toBeGreaterThan(20);
        expect(held(25, pitch, screen)).toBeLessThan(29);
        expect(held(-25, pitch, screen)).toBeCloseTo(-held(25, pitch, screen), 5);
      }
    });

  it('corregge un orientamento dichiarato male, ma non una sterzata', () => {
    const upright = (screen: number, turn: number): [number, number] => {
      const phi = ((turn - screen) * Math.PI) / 180;
      return sensor(-Math.sin(phi) * 0.94, Math.cos(phi) * 0.94, 0.342);
    };
    expect(quarterTurnError(...upright(90, 5), 90)).toBe(0);
    expect(quarterTurnError(...upright(90, 40), 90)).toBe(0);
    expect(quarterTurnError(...upright(90, 5), 0)).toBe(90);
    expect(quarterTurnError(...upright(270, -8), 0)).toBe(-90);
    expect(quarterTurnError(2, 3, 0)).toBe(0);
  });

  it('resta docile col telefono quasi sdraiato', () => {
    expect(Math.abs(held(10, 15, 90))).toBeLessThan(10);
  });
});

describe('memories.json', () => {
  it('basta il nome del file: titolo e posizione si completano da soli', () => {
    const m = parseMemories({ memories: [{ file: 'a.jpg' }, { file: 'b c.jpg' }, {}, null] }, './');
    expect(m.map((x) => x.at)).toEqual([1 / 3, 2 / 3]);
    expect(m[0]!.title).toBe('Ricordo 1');
    expect(m[1]!.url).toContain('./assets/memories/b%20c.jpg?v=');
  });
  it('una voce senza foto è un messaggio e non conta tra i ricordi', () => {
    const m = parseMemories({ memories: [{ title: 'Ciao', caption: 'Testo', at: 0.03 }, { file: 'a.jpg', at: 0.2 }] }, './');
    expect(m.map((x) => [x.title, x.heading, x.url === ''])).toEqual([['Messaggio', 'Ciao', true], ['Ricordo 1', '', false]]);
    expect(parseFinale(null).greeting).not.toBe('');
  });
  it('il file pubblicato ha i due messaggi, sei foto con didascalia e gli auguri', () => {
    const raw: unknown = JSON.parse(readFileSync('public/memories.json', 'utf8'));
    const m = parseMemories(raw, './');
    expect(m.map((x) => x.file)).toEqual(['', '', ...[1, 2, 3, 4, 5, 6].map((i) => `foto-${i}.jpg`)]);
    expect(m.every((x) => x.caption !== '')).toBe(true);
    expect(parseFinale(raw).greeting).toMatch(/buon compleanno/);
  });
  it('ordina per posizione e ignora un JSON inatteso', () => {
    expect(parseMemories({ memories: [{ file: 'b', at: 0.8 }, { file: 'a', at: 0.1 }] }, './').map((x) => x.file)).toEqual(['a', 'b']);
    expect(parseMemories([], './')).toEqual([]);
    expect(parseMemories(null, './')).toEqual([]);
  });
});
