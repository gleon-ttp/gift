import { describe, expect, it } from 'vitest';
import { World } from '../src/ecs/world';
import { EventBus } from '../src/ecs/events';
import { CAR_LENGTH, LEVELS, Rival, createRivals, standings, type Level } from '../src/game/rivals';
import { DriverInput, LapProgress, PreviousPose, RaceState, type GameEvents } from '../src/game/state';
import { autopilot } from '../src/physics/autopilot';
import { VehicleState } from '../src/physics/vehicle';
import { RivalSystem } from '../src/systems/rivals';
import { RaceDirector, RaceRulesSystem, VehicleSystem } from '../src/systems/simulation';
import { buildTrack } from '../src/track/track';

const track = buildTrack();
const DT = 1 / 240;

/** Gara completa senza grafica; `pace` 0 = il giocatore resta fermo in mezzo alla pista. */
function simulate(level: Level, pace: number, seconds = 420) {
  const race = new RaceState();
  race.mode = 'race';
  race.level = level;
  const events = new EventBus<GameEvents>();
  const world = new World();
  const id = world.create(new VehicleState(), new DriverInput(), new PreviousPose(), new LapProgress());
  const rivals = createRivals();
  for (const r of rivals) world.create(r);
  const director = new RaceDirector(world, id, track, race, events);
  world.addSystem(new VehicleSystem(track, race, events));
  world.addSystem(new RivalSystem(track, race));
  world.addSystem(new RaceRulesSystem(track, race, events, director));
  let hits = 0;
  let hardest = 0;
  let end = 0;
  events.on('impact', ({ speed }) => {
    hits++;
    hardest = Math.max(hardest, speed);
  });
  events.on('finish', ({ time }) => (end = time));
  director.toGrid();
  director.setPhase('racing');
  const car = world.get(id, VehicleState);
  const lap = world.get(id, LapProgress);
  const input = world.get(id, DriverInput);
  let overlap = 0;
  let wide = 0;
  for (let t = 0; t < seconds && !end; t += DT) {
    if (pace) autopilot(car, track, input, pace);
    world.run('fixed', DT);
    rivals.forEach((a, i) => {
      wide = Math.max(wide, Math.abs(a.d));
      if (!Number.isFinite(a.travelled + a.d + a.v)) throw new Error('NaN');
      for (const b of rivals.slice(i + 1)) if (Math.abs(a.travelled - b.travelled) < CAR_LENGTH - 0.4 && Math.abs(a.d - b.d) < 1.5) overlap += DT;
    });
  }
  const table = end ? standings(rivals, end, track.length) : [];
  return { rivals, lap, end, overlap, wide, hits, hardest, table, place: table.findIndex((s) => s.you) + 1 };
}

describe('gara', () => {
  it.each(Object.keys(LEVELS) as Level[])('avversari %s: gara pulita e combattuta', (level) => {
    const r = simulate(level, 0.8);
    console.log(level, `tu ${r.place}° in ${r.end.toFixed(0)} s | ${r.table.map((s) => `${s.name} ${s.time.toFixed(1)}`).join(', ')} | contatti ${r.hits} (max ${r.hardest.toFixed(1)}) sovrapposti ${r.overlap.toFixed(2)} s, largo ${r.wide.toFixed(1)}`);
    expect(r.end).toBeGreaterThan(150);
    expect(r.overlap).toBeLessThan(1);
    expect(r.wide).toBeLessThan(6.6);
    expect(r.table).toHaveLength(8);
    expect(r.table[7]!.time - r.table[0]!.time).toBeLessThan(60);
  });

  it('chi trova il giocatore fermo in griglia lo evita e prosegue', () => {
    const r = simulate('medi', 0, 60);
    expect(Math.min(...r.rivals.map((x) => x.travelled))).toBeGreaterThan(1500);
    expect(Math.abs(r.lap.travelled + 72)).toBeLessThan(8);
  });

  it('si parte in fila, il giocatore per ultimo', () => {
    const r = simulate('medi', 0, 0);
    expect(r.rivals.map((x) => x.travelled)).toEqual([-16, -24, -32, -40, -48, -56, -64]);
    expect(r.lap.travelled).toBeCloseTo(-72, 0);
    expect(r.rivals.every((x): boolean => x instanceof Rival)).toBe(true);
  });
});
