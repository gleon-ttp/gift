/** Vertici del tracciato: [x, z, raggio di curva] in metri. Rettilinei e archi sono raccordati in track.ts. */
export const LAYOUT: ReadonlyArray<readonly [number, number, number]> = [
  [960, 0, 70],
  [1030, -320, 120],
  [1500, -456, 240],
  [1800, -144, 95],
  [2280, -168, 75],
  [2424, -744, 330],
  [2040, -1080, 55],
  [2280, -1500, 180],
  [1800, -1800, 95],
  [1416, -1416, 60],
  [1080, -1476, 85],
  [984, -1980, 130],
  [360, -2100, 220],
  [144, -1620, 48],
  [504, -1200, 70],
  [120, -912, 95],
  [-420, -1080, 150],
  [-576, -1800, 220],
  [-1140, -1920, 130],
  [-1380, -1200, 380],
  [-960, -744, 52],
  [-1200, -360, 65],
  [-912, 0, 95],
];

export const ROAD_HALF = 6.5;
export const KERB_WIDTH = 1.4;
export const WALL_AT = 20;
export const VERGE_END = 32;

/** Campo di quota: un'unica funzione per pista, terreno e scenografia, così combaciano sempre. */
export function groundHeight(x: number, z: number): number {
  return (
    13 * Math.sin(x / 430 + 0.5) * Math.cos(z / 390) +
    5 * Math.sin(x / 190 + z / 260) +
    3 * Math.cos(z / 150 - x / 310)
  );
}
