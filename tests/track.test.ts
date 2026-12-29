import { describe, expect, it } from 'vitest';
import { findCorners } from '../src/track/notes';
import { buildTrack, locate, surfaceAt } from '../src/track/track';

const track = buildTrack();

describe('tracciato', () => {
  it('è un giro unico molto lungo e chiuso', () => {
    expect(track.length).toBeGreaterThan(12_000);
    const last = track.n - 1;
    expect(Math.hypot(track.x[0]! - track.x[last]!, track.z[0]! - track.z[last]!)).toBeLessThan(track.step * 1.2);
  });

  it('non ha curve più strette della fascia tra le barriere', () => {
    expect(1 / Math.max(...track.k.map(Math.abs))).toBeGreaterThan(34);
  });

  it('non si avvicina mai a se stesso', () => {
    let min = Infinity;
    for (let i = 0; i < track.n; i += 4)
      for (let j = i + 60; j < track.n; j += 4) {
        if (track.n - j + i < 60) continue;
        min = Math.min(min, Math.hypot(track.x[i]! - track.x[j]!, track.z[i]! - track.z[j]!));
      }
    expect(min).toBeGreaterThan(75);
  });

  it('proietta la posizione con il segno giusto (positivo = sinistra)', () => {
    const p = locate(track, track.x[50]! + track.tz[50]! * 3, track.z[50]! - track.tx[50]! * 3, 48, { index: 0, s: 0, d: 0 });
    expect(p.index).toBe(50);
    expect(p.d).toBeCloseTo(3, 1);
  });

  it('annuncia le curve in ordine, col verso giusto', () => {
    const corners = findCorners(track);
    console.log(corners.map((c) => `${Math.round(c.start)} ${c.name} ${c.angle.toFixed(0)}° ${c.speed}`).join(' | '));
    expect(corners.length).toBeGreaterThan(18);
    expect(corners[0]!.name).toMatch(/^Sinistra/);
    corners.reduce((a, b) => (expect(b.start).toBeGreaterThanOrEqual(a.end - 1), b));
  });

  it('riconosce asfalto, cordolo, erba e ghiaia', () => {
    const i = track.gravel.indexOf(1);
    expect(surfaceAt(track, i, 0)).toBe('asphalt');
    expect(surfaceAt(track, i, 7.2)).toBe('kerb');
    expect(surfaceAt(track, i, 12)).toBe('gravel');
    expect(surfaceAt(track, i, -12)).toBe('grass');
  });
});
