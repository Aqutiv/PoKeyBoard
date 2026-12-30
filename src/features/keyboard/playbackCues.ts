import type { KeyCue } from '@/domain/hands';
import type { NoteEvent } from '@/domain/takeTypes';
import { scrubController } from '@/features/notation/scrubController';
import type { HeardTransport } from '@/features/transport/heardRuns';
import type { TransportState } from '@/features/transport/transportMachine';
import type { SoundingNotes } from './soundingNotes';

export const NO_KEYS: ReadonlyMap<number, KeyCue> = new Map();

/** The transport states whose playhead the key bed lights: moving, or dragged. */
export function cuesMove(state: TransportState): boolean {
  return state === 'playing' || state === 'recording' || state === 'scrubbing';
}

/** What of the transport lights the keys; see `HeardTransport`. */
export type CueMoment = Pick<HeardTransport, 'state' | 'playheadMs' | 'waiting'>;

/**
 * The keys a take lights as it is heard, each in the hand that plays it, as
 * hard as it is heard: the notes sounding under the playhead or, while the
 * score is dragged, the keys the drag auditions. None before any of a run is
 * heard. The on-screen keys and a light-up keyboard's both read it here, so
 * the two always show the same.
 *
 * `asked` are the keys a Training hold waits for. It begins with the music
 * before it still to be heard out, and the ask comes first: such a key shows
 * as asked for, even while the take's last note on it sounds.
 */
export function takeCuesAt(
  sounding: SoundingNotes,
  { state, playheadMs, waiting }: CueMoment,
  notes: readonly NoteEvent[],
  asked: ReadonlySet<number>,
): ReadonlyMap<number, KeyCue> {
  if (state === 'scrubbing') return scrubController.getActiveKeys();
  if (waiting) return NO_KEYS;
  sounding.setNotes(notes);
  const keys = sounding.keysAt(playheadMs);
  for (const midi of asked) keys.delete(midi);
  return keys;
}
