import { libraryTakeId } from '@/domain/libraryTakes';
import { computeTakeDurationMs, createEmptyTake, sortNotes } from '@/domain/noteEvents';
import { createBeatTempoMap, tempoChangesFrom, type TempoMap } from '@/domain/tempoMap';
import { writtenSpellingOf } from '@/domain/writtenSpelling';
import type {
  CountInBars,
  NoteEvent,
  NoteStaff,
  PedalEvent,
  QuantizationSetting,
  Take,
  TimeSignature,
} from '@/domain/takeTypes';
import type { Messages } from '@/i18n/types';
import { noteNameToMidi } from '@/utils/midi';
import type { LibraryFolderId } from './folders';

/**
 * One authored event: `[beat, note(s), durationBeats, velocity?, staff?]`.
 * `beat` counts from 0 in units of the time signature's denominator note
 * (quarters in 4/4, eighths in 3/8); fractional beats express sixteenths and
 * swing placement. A string array sounds a chord.
 *
 * `staff` says which side of the grand staff the source score wrote the event
 * on. Leaving it off — as every track written straight into this format does —
 * lets the notation split at middle C, which is right for a piece composed
 * that way and wrong for one whose left hand climbs above it.
 */
export type TrackEvent = [
  beat: number,
  note: string | string[],
  durationBeats: number,
  velocity?: number,
  staff?: NoteStaff,
];

/**
 * One authored press of the sustain pedal, in the same units as the events:
 * down on `beat`, and up just before `durationBeats` have passed.
 */
export type PedalPress = readonly [beat: number, durationBeats: number];

export interface LibraryTrackDef {
  trackId: string;
  title: string;
  composer: string;
  /** Which library folder shelves this track. */
  folder: LibraryFolderId;
  descriptionKey: keyof Messages['library']['descriptions'];
  bpm: number;
  timeSignature: TimeSignature;
  countInBars?: CountInBars;
  quantization?: QuantizationSetting;
  /** Explicit signature for an authored teaching arrangement. */
  keySignature?: number;
  /**
   * 'bar' lays a sustain-pedal cycle under every bar (lifting just before the next).
   * A list is the track's own pedalling, for one that needs dry passages or
   * a pedal that changes inside the bar.
   */
  pedal?: 'bar' | 'none' | readonly PedalPress[];
  /**
   * Tempo marks after the opening one, as `[beat, bpm]` — the beat is in the
   * same units as the events. Event beats stay musical; only the milliseconds
   * they land on change.
   */
  tempoChanges?: readonly (readonly [beat: number, bpm: number])[];
  events: TrackEvent[];
}

/** Frozen so a rebuilt library take is byte-identical to the last one. */
export const LIBRARY_TIMESTAMP = '2026-07-18T00:00:00.000Z';

const DEFAULT_VELOCITY = 0.7;
/** Pedal lifts this long before its press is over so the next harmony starts clean. */
const PEDAL_LIFT_MS = 40;

/** One press to a bar, for as long as the take lasts. */
function barPresses(def: LibraryTrackDef, map: TempoMap, durationMs: number): PedalPress[] {
  const { numerator } = def.timeSignature;
  const bars = Math.ceil(map.beatAtMs(durationMs) / numerator);
  return Array.from({ length: bars }, (_, bar) => [bar * numerator, numerator] as const);
}

function pedalEventsFor(def: LibraryTrackDef, map: TempoMap, durationMs: number): PedalEvent[] {
  if (def.pedal === undefined || def.pedal === 'none') return [];
  const presses = def.pedal === 'bar' ? barPresses(def, map, durationMs) : def.pedal;
  return presses.flatMap(([beat, durationBeats]) => {
    const downMs = Math.round(map.msAtBeat(beat));
    const upMs = Math.min(
      durationMs,
      Math.round(map.msAtBeat(beat + durationBeats)) - PEDAL_LIFT_MS,
    );
    if (upMs <= downMs) return [];
    return [
      { atMs: downMs, down: true },
      { atMs: upMs, down: false },
    ];
  });
}

/**
 * Build the canonical `Take` for a library track. Times are rounded to the
 * integer milliseconds the take schema requires; note ids are deterministic
 * so rebuilding the catalog always yields identical content.
 */
export function buildLibraryTake(def: LibraryTrackDef): Take {
  const map = createBeatTempoMap(def.bpm, def.timeSignature, def.tempoChanges);
  const notes: NoteEvent[] = [];

  def.events.forEach((event, index) => {
    const [beat, noteOrChord, durationBeats, velocity, staff] = event;
    const names = Array.isArray(noteOrChord) ? noteOrChord : [noteOrChord];
    // Endpoints, not durations, go through the map: a note held across a tempo
    // change then sounds exactly as long as it is written.
    const startMs = Math.round(map.msAtBeat(beat));
    const durationMs = Math.max(1, Math.round(map.msAtBeat(beat + durationBeats)) - startMs);
    names.forEach((name, chordIndex) => {
      const midi = noteNameToMidi(name);
      if (midi === null) {
        throw new Error(`Library track "${def.trackId}": invalid note "${name}" in event ${index}`);
      }
      const spelling = writtenSpellingOf(name);
      notes.push({
        id: `${def.trackId}-n${index}-${chordIndex}`,
        midi,
        startMs,
        durationMs,
        velocity: velocity ?? DEFAULT_VELOCITY,
        // Omitted entirely when unsaid, so tracks that never mention a staff
        // serialize exactly as they did before.
        ...(staff !== undefined ? { staff } : {}),
        ...(spelling !== undefined ? { spelling } : {}),
      });
    });
  });

  const sorted = sortNotes(notes);
  const durationMs = computeTakeDurationMs(sorted);
  const changes = tempoChangesFrom(map);

  return createEmptyTake({
    id: libraryTakeId(def.trackId),
    title: def.title,
    createdAt: LIBRARY_TIMESTAMP,
    updatedAt: LIBRARY_TIMESTAMP,
    durationMs,
    tempo: {
      bpm: def.bpm,
      timeSignature: def.timeSignature,
      countInBars: def.countInBars ?? 1,
      ...(def.keySignature !== undefined ? { keySignature: def.keySignature } : {}),
      ...(changes.length > 0 ? { changes } : {}),
    },
    notes: sorted,
    pedalEvents: pedalEventsFor(def, map, durationMs),
    display: { quantization: def.quantization ?? '1/16', zoom: 1, playheadMs: 0 },
  });
}
