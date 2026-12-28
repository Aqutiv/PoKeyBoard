import type { KeyCue } from '@/domain/hands';
import type { NoteEvent } from '@/domain/takeTypes';
import { SoundingNotes } from '@/features/keyboard/soundingNotes';

/** What a demo lights at one moment. */
export interface DemoLights {
  /** The keys sounding, each in the hand that plays it, as hard as it is heard. */
  keys: ReadonlyMap<number, KeyCue>;
  /** The written notes sounding, by the ids the staff draws them under. */
  noteIds: ReadonlySet<string>;
}

export const NO_DEMO_LIGHTS: DemoLights = { keys: new Map(), noteIds: new Set() };

/**
 * How long a key goes dark before the same key is struck again. Without it the
 * two Es that open a tune would light as one long note. Longer than the 40 ms
 * between a light-up keyboard's updates, so it shows there too.
 */
export const RESTRIKE_GAP_MS = 90;

/** `notes` as the lights show them: cut short where the same key comes straight back. */
function withRestrikeGaps(notes: readonly NoteEvent[]): NoteEvent[] {
  const nextStart = new Map<number, number>();
  const out: NoteEvent[] = [];
  // From the last note back, so each knows when its key is struck next.
  for (let index = notes.length - 1; index >= 0; index -= 1) {
    const note = notes[index] as NoteEvent;
    const next = nextStart.get(note.midi);
    nextStart.set(note.midi, note.startMs);
    const longest = next === undefined ? note.durationMs : next - RESTRIKE_GAP_MS - note.startMs;
    // A quick repeat keeps half its light rather than losing it to the gap.
    const durationMs = Math.min(note.durationMs, Math.max(longest, note.durationMs / 2));
    out.unshift({ ...note, durationMs });
  }
  return out;
}

/** Reads what a demo's notes (sorted by start) light, at any moment of it. */
export class DemoLightReader {
  private readonly notes: readonly NoteEvent[];
  private readonly sounding = new SoundingNotes();
  private last: DemoLights = NO_DEMO_LIGHTS;

  constructor(notes: readonly NoteEvent[]) {
    this.notes = withRestrikeGaps(notes);
    this.sounding.setNotes(this.notes);
  }

  /** The lights at `ms` into the demo: the same object for as long as they stay the same. */
  at(ms: number): DemoLights {
    const noteIds = new Set<string>();
    for (const note of this.notes) {
      if (note.startMs > ms) break;
      if (note.startMs + note.durationMs > ms) noteIds.add(note.id);
    }
    const { last } = this;
    if (noteIds.size === last.noteIds.size && [...noteIds].every((id) => last.noteIds.has(id))) {
      return last;
    }
    this.last = { keys: this.sounding.keysAt(ms), noteIds };
    return this.last;
  }
}
