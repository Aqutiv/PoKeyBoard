import type { NoteEvent } from '@/domain/takeTypes';
import { FULL_RANGE_HIGH, FULL_RANGE_LOW } from '@/features/keyboard/keyboardGeometry';
import type { ScheduledDemo } from './demo';
import type { LearnPhrase } from './types';

/** The white keys of an octave, as the ripple crosses them. */
const RIPPLE_STEPS = [0, 2, 4, 5, 7, 9, 11] as const;
/** Slower than a light-up keyboard's 40 ms between updates, so none is skipped. */
const RIPPLE_STEP_MS = 60;
const RIPPLE_LIT_MS = 120;
export const RIPPLE_MS = (RIPPLE_STEPS.length - 1) * RIPPLE_STEP_MS + RIPPLE_LIT_MS;

/** Named only so that nothing else is taken for it: no staff draws this. */
const RIPPLE_PHRASE: LearnPhrase = {
  bpm: 60,
  timeSignature: { numerator: 4, denominator: 4 },
  events: [],
};

/**
 * The light that runs up every octave when a step is done. By letter rather
 * than from end to end, so it crosses whatever keys are there — a phone's nine
 * or a light-up keyboard's thirty-six — in the same half second.
 */
const RIPPLE_NOTES: readonly NoteEvent[] = RIPPLE_STEPS.flatMap((pitchClass, step) => {
  const notes: NoteEvent[] = [];
  for (let midi = FULL_RANGE_LOW; midi <= FULL_RANGE_HIGH; midi += 1) {
    if (midi % 12 !== pitchClass) continue;
    notes.push({
      id: `ripple-${midi}`,
      midi,
      startMs: step * RIPPLE_STEP_MS,
      durationMs: RIPPLE_LIT_MS,
      velocity: 0.7,
      // One colour from end to end: the ripple is nobody's left hand.
      staff: 'treble',
    });
  }
  return notes;
});

/** A ripple beginning at `startAudioTime`: lights as a demo's do, and silent. */
export function rippleAt(startAudioTime: number): ScheduledDemo {
  return { phrase: RIPPLE_PHRASE, notes: RIPPLE_NOTES, startAudioTime, remainingMs: RIPPLE_MS };
}

export function isRipple(demo: ScheduledDemo | null): boolean {
  return demo?.phrase === RIPPLE_PHRASE;
}

/** Played when a chapter is finished: up the chord, and the chord. */
export const FLOURISH: LearnPhrase = {
  bpm: 120,
  timeSignature: { numerator: 4, denominator: 4 },
  events: [
    [0, 'C4', 0.25, 0.55, 'treble'],
    [0.25, 'E4', 0.25, 0.6, 'treble'],
    [0.5, 'G4', 0.25, 0.65, 'treble'],
    [0.75, ['C4', 'E4', 'G4', 'C5'], 2, 0.75, 'treble'],
  ],
};
