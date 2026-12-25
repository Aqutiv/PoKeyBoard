import type { TrackEvent } from '@/features/library/trackBuilder';
import type { ExerciseSpec, PitchClass } from '../exerciseSpec';
import type { LearnChapter, LearnPhrase, LearnVisual } from '../types';

/**
 * Intermediate chapter 4 — Minor Keys.
 *
 * Chapter 2 of this level taught what a signature says and chapter 3 made
 * three major scales known by heart. This one gives every signature its second
 * home. Two ideas carry it: the relative minor, which shares a major key's
 * notes, and the parallel minor, which shares its home note.
 *
 * The scales are all on D, because both of those are already in the hand: F
 * major is D minor's relative and D major its parallel, each learned in
 * chapter 3. The octave also sits on the computer keyboard without a shift. A
 * minor only opens the chapter, as C major's notes with a different home.
 *
 * The three forms are taught as one story rather than three lists: natural
 * minor has no note leading home, so harmonic raises the seventh, which leaves
 * a wide gap, so melodic raises the sixth too — and coming down, where nothing
 * leads home, both go back.
 *
 * The grading is the roadmap's — the three scales from one root, and the
 * relative minor of a given major — plus an ear quiz, because what tells the
 * forms apart is a sound. Natural and harmonic are played by heart, climbing.
 * Melodic is read, since its way down is half of what it is and the signs that
 * raise two of its notes are the thing to see on a page.
 */

const MIDDLE_C = 60;
const A4 = 69;
const A5 = 81;
const D4 = 62;
const D5 = 74;

function phrase(events: readonly TrackEvent[], keySignature?: number): LearnPhrase {
  return {
    bpm: 60,
    timeSignature: { numerator: 4, denominator: 4 },
    events,
    ...(keySignature !== undefined ? { keySignature } : {}),
  };
}

/** One quarter note per name, from beat 0, on the treble staff. */
function quarters(names: readonly string[]): TrackEvent[] {
  return names.map((name, beat): TrackEvent => [beat, name, 1, 0.7, 'treble']);
}

const C_MAJOR = ['C4', 'D4', 'E4', 'F4', 'G4', 'A4', 'B4', 'C5'];
const A_MINOR = ['A4', 'B4', 'C5', 'D5', 'E5', 'F5', 'G5', 'A5'];
const D_MAJOR = ['D4', 'E4', 'F#4', 'G4', 'A4', 'B4', 'C#5', 'D5'];
const D_NATURAL = ['D4', 'E4', 'F4', 'G4', 'A4', 'Bb4', 'C5', 'D5'];
const D_HARMONIC = ['D4', 'E4', 'F4', 'G4', 'A4', 'Bb4', 'C#5', 'D5'];

/** The two scales on the same white keys, one after the other. */
const C_THEN_A = phrase(quarters([...C_MAJOR, ...A_MINOR]));
/** The two scales from the same home, one after the other. */
const MAJOR_THEN_MINOR = phrase(quarters([...D_MAJOR, ...D_NATURAL]));
const NATURAL_UP = phrase(quarters(D_NATURAL));
const HARMONIC_UP = phrase(quarters(D_HARMONIC));

/** The top of the scale twice: its seventh as the signature has it, then raised. */
const TWO_WAYS_HOME = phrase(quarters(['A4', 'Bb4', 'C5', 'D5', 'A4', 'Bb4', 'C#5', 'D5']), -1);

/**
 * The melodic scale up and back down under D minor's one flat: B♮ and C♯ on
 * the way up, C and B♭ on the way down. The two raised notes share the second
 * bar, so its bar line clears their signs and the way down needs none. Home is
 * a half note, so the line ends on its last beat.
 */
const MELODIC_UP_AND_DOWN = phrase(
  [
    ...quarters([
      'D4',
      'E4',
      'F4',
      'G4',
      'A4',
      'B4',
      'C#5',
      'D5',
      'C5',
      'Bb4',
      'A4',
      'G4',
      'F4',
      'E4',
    ]),
    [14, 'D4', 2, 0.7, 'treble'],
  ],
  -1,
);

/** The scales played by heart, as the pitch classes they climb through. */
const NATURAL: readonly PitchClass[] = [2, 4, 5, 7, 9, 10, 0, 2];
const HARMONIC: readonly PitchClass[] = [2, 4, 5, 7, 9, 10, 1, 2];

const D_NATURAL_KEYS = [62, 64, 65, 67, 69, 70, 72, 74];
const D_HARMONIC_KEYS = [62, 64, 65, 67, 69, 70, 73, 74];
/** What D minor lowers, and where D major has them: degrees 3, 6 and 7. */
const LOWERED = [65, 70, 72];
const RAISED = [66, 71, 73];

/**
 * D minor's octave on a diagram, every key it names labelled. A diagram spells
 * all its black keys one way, and these pictures need B♭ beside a sharp, so
 * the black keys are named one by one.
 */
function dOctave(
  marks: { highlight: readonly number[]; highlightSecondary: readonly number[] },
  labels: readonly number[],
): LearnVisual {
  return {
    kind: 'keyboard',
    lowMidi: D4,
    highMidi: D5,
    ...marks,
    labels,
    labelText: Object.fromEntries(
      Object.entries({ 66: 'F♯', 70: 'B♭', 73: 'C♯' }).filter(([midi]) =>
        labels.includes(Number(midi)),
      ),
    ),
  };
}

function staff(line: LearnPhrase): LearnVisual {
  return { kind: 'staff', staves: 'treble', chrome: 'lesson', phrase: line };
}

const byHeart = (pitchClasses: readonly PitchClass[]): ExerciseSpec => ({
  kind: 'sequence',
  pitchClasses,
  direction: 'up',
});

/** Where every step on D parks: the octave whole, on the narrowest phone too. */
const ON_D = { anchorMidi: D4, fit: { lowMidi: D4, highMidi: D5 } };

export const MINOR_KEYS: LearnChapter = {
  id: 'minorKeys',
  // The theme's first eight bars. Bar 1 of the track holds only the pickup, so
  // they are bars 2 to 9: beats 3 to 27, counted in eighths. The loop ends on
  // the pickup that leads back to its start.
  handoff: {
    trackId: 'fur-elise',
    mode: 'training-right',
    speed: 0.6,
    loopBeats: [3, 27],
  },
  steps: [
    {
      id: 'sameNotesNewHome',
      kind: 'theory',
      anchorMidi: MIDDLE_C,
      visual: {
        kind: 'keyboard',
        lowMidi: MIDDLE_C,
        highMidi: A5,
        // A minor's home, then C major's.
        highlight: [A4, A5],
        highlightSecondary: [60, 72],
        labels: [60, 62, 64, 65, 67, 69, 71, 72, 74, 76, 77, 79, 81],
      },
      listen: C_THEN_A,
    },
    {
      id: 'relativeMinor',
      kind: 'theory',
      anchorMidi: MIDDLE_C,
      // C, whose relative opened the chapter, and F, whose relative is the key
      // the rest of it plays.
      visual: { kind: 'circle', highlight: [0], highlightSecondary: [-1], relativeMinors: true },
    },
    {
      id: 'findTheRelative',
      kind: 'drill',
      anchorMidi: MIDDLE_C,
      rounds: 6,
      // Written for the stride of five over six, so the rounds ask C, G, B♭,
      // A, D, F: first the one the last step counted out, then sharp and flat
      // keys mixed, with a black key, F♯, among the answers. No `listen`:
      // "Show me" would fire one fixed phrase at a note that changes every
      // round.
      drill: { kind: 'relativeMinor', keys: [0, -1, 2, 3, -2, 1] },
    },
    {
      id: 'naturalMinor',
      kind: 'theory',
      ...ON_D,
      visual: dOctave(
        { highlight: [62, 64, 65, 67, 69, 72, 74], highlightSecondary: [70] },
        D_NATURAL_KEYS,
      ),
      listen: NATURAL_UP,
    },
    {
      id: 'playNatural',
      kind: 'exercise',
      ...ON_D,
      listen: NATURAL_UP,
      spec: byHeart(NATURAL),
    },
    {
      id: 'parallelMinor',
      kind: 'theory',
      ...ON_D,
      visual: dOctave({ highlight: LOWERED, highlightSecondary: RAISED }, [
        ...D_NATURAL_KEYS,
        ...RAISED,
      ]),
      listen: MAJOR_THEN_MINOR,
    },
    {
      id: 'leadingTone',
      kind: 'theory',
      ...ON_D,
      visual: staff(TWO_WAYS_HOME),
      listen: TWO_WAYS_HOME,
    },
    {
      id: 'harmonicMinor',
      kind: 'theory',
      ...ON_D,
      visual: dOctave(
        { highlight: [62, 64, 65, 67, 69, 70, 74], highlightSecondary: [73] },
        D_HARMONIC_KEYS,
      ),
      listen: HARMONIC_UP,
    },
    {
      id: 'playHarmonic',
      kind: 'exercise',
      ...ON_D,
      listen: HARMONIC_UP,
      spec: byHeart(HARMONIC),
    },
    {
      id: 'melodicMinor',
      kind: 'theory',
      ...ON_D,
      visual: staff(MELODIC_UP_AND_DOWN),
      listen: MELODIC_UP_AND_DOWN,
    },
    {
      id: 'readMelodic',
      kind: 'exercise',
      ...ON_D,
      visual: staff(MELODIC_UP_AND_DOWN),
      listen: MELODIC_UP_AND_DOWN,
      spec: { kind: 'playAlong', phrase: MELODIC_UP_AND_DOWN },
    },
    {
      id: 'whichMinor',
      kind: 'quiz',
      ...ON_D,
      rounds: 6,
      // Written for the stride of five over six, so the rounds play natural,
      // harmonic, melodic, harmonic, natural, melodic: each form twice, never
      // the same one twice running.
      question: {
        kind: 'minorForm',
        tonic: 2,
        forms: ['natural', 'melodic', 'natural', 'harmonic', 'melodic', 'harmonic'],
      },
    },
    {
      id: 'melodicInTime',
      kind: 'exercise',
      ...ON_D,
      visual: staff(MELODIC_UP_AND_DOWN),
      listen: MELODIC_UP_AND_DOWN,
      spec: { kind: 'playAlong', phrase: MELODIC_UP_AND_DOWN, timed: {} },
    },
    {
      id: 'chapterComplete',
      kind: 'theory',
      anchorMidi: MIDDLE_C,
      // The hand-off's key: A minor, inside C.
      visual: { kind: 'circle', highlight: [0], relativeMinors: true },
    },
  ],
};
