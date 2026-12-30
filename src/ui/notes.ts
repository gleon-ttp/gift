import type { System, World } from '../ecs/world';
import { Checkpoint, LapProgress, type RaceState } from '../game/state';
import { findCorners } from '../track/notes';
import type { Track } from '../track/track';
import { $ } from './hud';

interface Note {
  start: number;
  end: number;
  title: string;
  detail: string;
  icon: string;
  memory?: boolean;
}

/** Freccia che piega quanto la curva: 20° appena accennata, 120° quasi a tornare indietro. */
function arrow(side: 1 | -1, angle: number): string {
  const a = (Math.min(135, Math.max(28, angle)) * Math.PI) / 180;
  const bend = [24, 22] as const;
  const tip = [bend[0] - side * Math.sin(a) * 15, bend[1] - Math.cos(a) * 15] as const;
  const dir = Math.atan2(tip[1] - bend[1], tip[0] - bend[0]);
  const wing = (o: number): string => `${(tip[0] - 9 * Math.cos(dir + o)).toFixed(1)} ${(tip[1] - 9 * Math.sin(dir + o)).toFixed(1)}`;
  return `<path d="M24 43V29Q24 22 ${tip[0].toFixed(1)} ${tip[1].toFixed(1)}M${wing(0.65)}L${tip[0].toFixed(1)} ${tip[1].toFixed(1)}L${wing(-0.65)}"/>`;
}

/** Il "navigatore": prossima curva o ricordo, distanza, velocità consigliata e cosa viene dopo. */
export class NotesSystem implements System {
  readonly stage = 'frame';
  readonly priority = 55;
  enabled = true;
  private readonly all: Note[];
  private readonly corners: Note[];
  private notes: Note[] = [];
  private shown = -1;
  private distance = '';

  constructor(track: Track, private readonly race: RaceState, world: World) {
    const notes: Note[] = findCorners(track).map((c) => ({ start: c.start, end: c.end, title: c.name, detail: `${c.speed} km/h`, icon: arrow(c.side, c.angle) }));
    for (const [, cp] of world.each(Checkpoint)) {
      const s = cp.at * track.length;
      notes.push({ start: s, end: s, title: cp.memory.title, detail: cp.memory.file ? 'foto' : 'per te', icon: cp.memory.file ? '<path d="M7 14h34v24H7zM12 33l8-9 6 6 4-4 6 7"/>' : '<path d="M7 12h34v26H7zM8 14l16 14 16-14"/>', memory: true });
    }
    notes.push({ start: track.length, end: track.length + 1, title: 'Traguardo', detail: '', icon: '<path d="M13 43V8h24l-6 8 6 8H13"/>' });
    this.all = notes.sort((a, b) => a.start - b.start);
    this.corners = this.all.filter((n) => !n.memory);
  }

  update(world: World): void {
    const box = $('notes');
    if (box.hidden === this.enabled) box.hidden = !this.enabled;
    if (!this.enabled || this.race.phase === 'menu') return;
    const notes = this.race.mode === 'race' ? this.corners : this.all;
    if (notes !== this.notes) {
      this.notes = notes;
      this.shown = -1;
    }
    for (const [, lap] of world.each(LapProgress)) {
      const i = this.notes.findIndex((n) => n.end > lap.travelled);
      const note = this.notes[i];
      if (!note) return;
      if (i !== this.shown) {
        this.shown = i;
        $('note-icon').innerHTML = note.icon;
        $('note-title').textContent = note.title;
        $('note-detail').textContent = note.detail;
        const next = this.notes[i + 1];
        $('note-next').textContent = next ? `poi ${next.title.toLowerCase()}` : '';
      }
      const left = note.start - lap.travelled;
      const text = left <= 5 ? 'Ora' : `${Math.ceil(left / 10) * 10} m`;
      if (text !== this.distance) {
        this.distance = text;
        $('note-distance').textContent = text;
        box.classList.toggle('near', left < 150);
      }
    }
  }
}
