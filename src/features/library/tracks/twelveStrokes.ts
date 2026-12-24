import type { LibraryTrackDef, PedalPress, TrackEvent } from '../trackBuilder';

/**
 * "Twelve Strokes" — original composition by Claude Opus 5.6 for PoKeyBoard:
 * New Year's Eve beside a clock.
 *
 * A major, 3/4, 103 bars, about 2:15. The clock strikes one note, A, and the
 * piece is about what stands under it: the same note twelve times, and never
 * the same chord.
 *
 *   1–10   The clock, and under it one voice humming a tune.
 *   11–19  The tune again, warmly, until it breaks off a note short of its
 *          end. The clock is still going.
 *   20–31  Twelve. The first stroke is the note the tune was missing. Under
 *          the strokes the bass goes down a semitone at a time, A to B flat;
 *          above it the right hand answers in ones, in twos, then in threes.
 *   32–47  Midnight: the bass comes down on the lowest A of the keyboard, and
 *          the tune is a waltz.
 *   48–63  The same tune upside down, in F, where the clock's A is the third
 *          of the chord. Its second half climbs, over a bass that goes back up
 *          the semitones the strokes came down.
 *   64–66  On tiptoe: nine more semitones, up to the tune's first note.
 *   67–74  The waltz at full height.
 *   75–86  Every bell in town: a ring of eight, struck in changes (see
 *          `HUNT`), over the second half of the tune in the bass.
 *   87–91  The harmony of the twelfth stroke, once more, falling the semitone
 *          home. As the last chord dies away the clock is still going.
 *   92–100 The tune, hummed by two voices now, and again a note short.
 *   101–3  One o'clock.
 *
 * The clock never hurries. It ticks at 112 to the minute, the strokes come
 * every third tick, and a bar of the waltz, at 168, is exactly one tick and
 * one tock long: the triplets of the last two strokes are already the
 * waltz's quavers, and in bars 90–91 the ticks fall on its dotted crotchets.
 *
 * The pedal is written out, because the clock has to be dry and a waltz has to
 * be let go: it goes down with the bass and comes up for the third beat. Every
 * event names its staff.
 */

const events: TrackEvent[] = [];
const pedal: PedalPress[] = [];

type Staff = 'treble' | 'bass';

/**
 * How early, in beats, every note lets go of its written length, so that none
 * is still down when the pedal is pressed for the next harmony.
 */
const RELEASE = 0.05;

/** Velocities are authored to two places; sums of shadings are trimmed back. */
function trim(velocity: number): number {
  return Math.round(velocity * 100) / 100;
}

/** One note or chord at bar/beat (both 1-based); duration in quarter notes. */
function n(
  bar: number,
  beat: number,
  note: string | string[],
  beats: number,
  velocity: number,
  staff: Staff,
): void {
  events.push([(bar - 1) * 3 + (beat - 1), note, beats - RELEASE, trim(velocity), staff]);
}

/** The pedal in a bar: how many beats each press lasts, one straight after another. */
function foot(bar: number, ...presses: number[]): void {
  let beat = (bar - 1) * 3;
  for (const beats of presses) {
    if (beats > 0) pedal.push([beat, beats]);
    beat += beats;
  }
}

/** Notes spread evenly over `beats`, their loudness moving from `from` to `to`. */
function run(
  bar: number,
  beat: number,
  notes: readonly string[],
  beats: number,
  from: number,
  to: number,
  staff: Staff = 'treble',
): void {
  const step = beats / notes.length;
  const last = Math.max(1, notes.length - 1);
  notes.forEach((note, i) =>
    n(bar, beat + i * step, note, step, from + ((to - from) * i) / last, staff),
  );
}

/** A right-hand chord, low to high, whose top note carries the tune. */
function chord(
  bar: number,
  beat: number,
  notes: readonly string[],
  beats: number,
  velocity: number,
): void {
  notes.forEach((note, i) =>
    n(bar, beat, note, beats, i === notes.length - 1 ? velocity : velocity - 0.12, 'treble'),
  );
}

/**
 * Left hand: one low, two light. The foot goes down with the low one and is up
 * again for the third beat, unless the bar is one long chord.
 */
function waltz(bar: number, bass: string[], upper: string[], velocity: number, down = 2): void {
  n(bar, 1, bass, 1, velocity, 'bass');
  n(bar, 2, upper, 1, velocity - 0.16, 'bass');
  n(bar, 3, upper, 0.85, velocity - 0.19, 'bass');
  foot(bar, down);
}

/** Left hand: one low, then four quavers swept up from it. */
function sweep(
  bar: number,
  bass: string[],
  upper: readonly [string, string, string, string],
  velocity: number,
  down = 3,
): void {
  n(bar, 1, bass, 1, velocity, 'bass');
  run(bar, 2, upper, 2, velocity - 0.26, velocity - 0.18, 'bass');
  foot(bar, down);
}

/** The same note an octave lower: 'Bb5' → 'Bb4'. */
function octaveBelow(note: string): string {
  return note.replace(/\d+$/, (octave) => String(Number(octave) - 1));
}

/** The clock's two notes, and how long it holds either: just long enough to sound. */
const TICK = 'E5';
const TOCK = 'B4';
const CLICK = 0.25;

/**
 * The clock, a beat at a time. It never stops, so wherever it comes back into
 * earshot it is on whichever of its two notes it would have got to.
 */
function clock(from: number, to: number, first: typeof TICK | typeof TOCK, velocity: number): void {
  let next = first;
  for (let bar = from; bar <= to; bar += 1) {
    for (let beat = 1; beat <= 3; beat += 1) {
      n(bar, beat, next, CLICK, next === TICK ? velocity : velocity - 0.08, 'treble');
      next = next === TICK ? TOCK : TICK;
    }
  }
}

/** The clock's bell: always these two keys, and always this hard. */
function strike(bar: number, beats: number): void {
  n(bar, 1, ['A4', 'A5'], beats, 0.6, 'treble');
}

type LineNote = readonly [beat: number, note: string, beats: number, velocity: number];

/** A single line, in either hand. */
function line(bar: number, staff: Staff, notes: readonly LineNote[]): void {
  notes.forEach(([beat, note, beats, velocity]) => n(bar, beat, note, beats, velocity, staff));
}

// ---- 1–10: the clock, and one voice humming ---------------------------------
// The tune is one figure, three notes down and a leap below them, climbing a
// step each time it comes: C sharp, B, A – E; D, C sharp, B – F sharp; E, D, A.

clock(1, 2, TICK, 0.52);
clock(3, 10, TICK, 0.36);

line(3, 'bass', [
  [1, 'C#4', 2, 0.44],
  [3, 'B3', 1, 0.4],
]);
line(4, 'bass', [
  [1, 'A3', 2, 0.42],
  [3, 'E3', 1, 0.38],
]);
line(5, 'bass', [
  [1, 'D4', 2, 0.46],
  [3, 'C#4', 1, 0.42],
]);
line(6, 'bass', [
  [1, 'B3', 2, 0.44],
  [3, 'F#3', 1, 0.39],
]);
line(7, 'bass', [
  [1, 'E4', 2, 0.49],
  [3, 'D4', 1, 0.45],
]);
line(8, 'bass', [
  [1, 'A3', 1, 0.44],
  [2, 'F#4', 2, 0.52],
]);
line(9, 'bass', [
  [1, 'F#4', 1, 0.48],
  [2, 'E4', 1, 0.46],
  [3, 'D#4', 1, 0.43],
]);
line(10, 'bass', [[1, 'E4', 3, 0.42]]);

// ---- 11–19: the tune again, a note short ------------------------------------

/** Left hand: six quavers, up through the chord and back, leaning on the first. */
function rock(bar: number, notes: readonly string[], velocity: number): void {
  notes.forEach((note, i) =>
    n(bar, 1 + i / 2, note, 0.5, velocity + (i === 0 ? 0.06 : i > 3 ? -0.03 : 0), 'bass'),
  );
}

line(11, 'treble', [
  [1, 'E4', 2, 0.34],
  [1, 'C#5', 2, 0.54],
  [3, 'B4', 1, 0.5],
]);
rock(11, ['A2', 'E3', 'A3', 'C#4', 'A3', 'E3'], 0.27);
foot(11, 3);
line(12, 'treble', [
  [1, 'C#4', 2, 0.33],
  [1, 'A4', 2, 0.52],
  [3, 'E4', 1, 0.47],
]);
rock(12, ['F#2', 'C#3', 'F#3', 'A3', 'F#3', 'C#3'], 0.27);
foot(12, 3);
line(13, 'treble', [
  [1, 'F#4', 2, 0.35],
  [1, 'D5', 2, 0.56],
  [3, 'C#5', 1, 0.52],
]);
rock(13, ['B2', 'F#3', 'B3', 'D4', 'B3', 'F#3'], 0.28);
foot(13, 2, 1);
line(14, 'treble', [
  [1, 'D4', 2, 0.34],
  [1, 'B4', 2, 0.54],
  [3, 'F#4', 1, 0.48],
]);
rock(14, ['E2', 'B2', 'E3', 'G#3', 'B3', 'G#3'], 0.28);
foot(14, 3);
line(15, 'treble', [
  [1, 'A4', 2, 0.38],
  [1, 'E5', 2, 0.6],
  [3, 'D5', 1, 0.55],
]);
rock(15, ['C#3', 'E3', 'A3', 'C#4', 'A3', 'E3'], 0.3);
foot(15, 2, 1);
line(16, 'treble', [
  [1, 'A4', 1, 0.52],
  [2, 'D5', 2, 0.42],
  [2, 'F#5', 2, 0.63],
]);
rock(16, ['D3', 'F#3', 'A3', 'D4', 'A3', 'F#3'], 0.32);
foot(16, 3);
// E, B, G sharp, and then the A that does not come.
line(17, 'treble', [
  [1, 'E5', 1, 0.52],
  [2, 'B4', 1, 0.46],
  [3, 'G#4', 1, 0.4],
]);
line(17, 'bass', [
  [1, 'E3', 0.5, 0.36],
  [1.5, 'B3', 0.5, 0.3],
  [2, 'D4', 2, 0.3],
]);
foot(17, 3);

clock(18, 19, TOCK, 0.52);

// ---- 20–31: the twelve strokes ----------------------------------------------

/** What stands under each stroke, and from the fifth, what answers it. */
const STROKES: readonly {
  bass: string[];
  upper: string[];
  answer?: readonly string[];
}[] = [
  // A: the note the tune was missing.
  { bass: ['A2'], upper: ['C#4', 'E4'] },
  // A over its seventh.
  { bass: ['G#2'], upper: ['C#4', 'E4'] },
  // A seventh.
  { bass: ['G2'], upper: ['C#4', 'E4'] },
  // F sharp minor.
  { bass: ['F#2'], upper: ['C#4', 'F#4'] },
  // F.
  { bass: ['F2'], upper: ['C4', 'F4'], answer: ['C5', 'F5'] },
  // A over its fifth.
  { bass: ['E2'], upper: ['C#4', 'E4'], answer: ['C#5', 'E5'] },
  // D sharp diminished.
  { bass: ['D#2'], upper: ['C4', 'F#4'], answer: ['D#5', 'F#5'] },
  // D.
  { bass: ['D2'], upper: ['D4', 'F#4'], answer: ['D5', 'F#5'] },
  // C sharp augmented.
  {
    bass: ['C#1', 'C#2'],
    upper: ['A3', 'C#4', 'E#4'],
    answer: ['C#5', 'E#5', 'A5', 'C#6'],
  },
  // A minor over its third.
  {
    bass: ['C1', 'C2'],
    upper: ['A3', 'C4', 'E4'],
    answer: ['C5', 'E5', 'A5', 'C6'],
  },
  // B seventh.
  {
    bass: ['B0', 'B1'],
    upper: ['A3', 'D#4', 'F#4'],
    answer: ['D#5', 'F#5', 'A5', 'B5', 'D#6', 'F#6'],
  },
  // B flat major seventh, a semitone above home.
  {
    bass: ['Bb0', 'Bb1'],
    upper: ['A3', 'D4', 'F4'],
    answer: ['D5', 'F5', 'A5', 'D6', 'F6', 'A6'],
  },
];

STROKES.forEach(({ bass, upper, answer }, i) => {
  const bar = 20 + i;
  // Everything grows but the bell, which only strikes.
  const level = 0.34 + i * 0.03;
  strike(bar, answer ? 1 : 3);
  n(bar, 1, bass, 3, bass.length > 1 ? level : level + 0.06, 'bass');
  n(bar, 2, upper, 1, level - 0.08, 'bass');
  n(bar, 3, upper, 1, level - 0.1, 'bass');
  if (answer) run(bar, 2, answer, 2, level, level + 0.1);
  foot(bar, 3);
});

// ---- 32–47: midnight --------------------------------------------------------

/**
 * A bar of the tune: a long note, then a short one that leads on. `between`
 * fills the long note's second beat.
 */
function turn(
  bar: number,
  long: readonly string[],
  short: readonly string[],
  velocity: number,
  between?: readonly [string, string],
): void {
  chord(bar, 1, long, between ? 1 : 2, velocity);
  if (between) run(bar, 2, between, 1, velocity - 0.18, velocity - 0.14);
  chord(bar, 3, short, 1, velocity - 0.05);
}

turn(32, ['C#5', 'E5', 'A5', 'C#6'], ['B4', 'B5'], 0.92);
waltz(32, ['A0', 'A1'], ['E3', 'A3', 'C#4'], 0.76, 3);
turn(33, ['A4', 'C#5', 'F#5', 'A5'], ['E4', 'E5'], 0.8);
waltz(33, ['F#1', 'F#2'], ['F#3', 'A3', 'C#4'], 0.66);
turn(34, ['D5', 'F#5', 'B5', 'D6'], ['C#5', 'C#6'], 0.82);
waltz(34, ['B1', 'B2'], ['F#3', 'B3', 'D4'], 0.66);
turn(35, ['B4', 'D5', 'G#5', 'B5'], ['F#4', 'F#5'], 0.8);
waltz(35, ['E1', 'E2'], ['G#3', 'B3', 'D4'], 0.66);
turn(36, ['E5', 'A5', 'C#6', 'E6'], ['D5', 'D6'], 0.84);
waltz(36, ['C#2', 'C#3'], ['E3', 'A3', 'E4'], 0.67);
chord(37, 1, ['A4', 'A5'], 1, 0.78);
chord(37, 2, ['F#5', 'A5', 'D6', 'F#6'], 2, 0.86);
waltz(37, ['D2', 'D3'], ['F#3', 'A3', 'D4'], 0.68, 3);
chord(38, 1, ['F#5', 'B5', 'F#6'], 1, 0.82);
chord(38, 2, ['E5', 'B5', 'E6'], 1, 0.79);
chord(38, 3, ['D#5', 'A5', 'D#6'], 1, 0.77);
waltz(38, ['D#2', 'D#3'], ['F#3', 'A3', 'B3'], 0.67);
chord(39, 1, ['E5', 'G#5', 'B5', 'E6'], 1, 0.8);
run(39, 2, ['E5', 'G#5', 'B5', 'D6'], 2, 0.62, 0.76);
waltz(39, ['E1', 'E2'], ['G#3', 'B3', 'E4'], 0.64, 3);

// The second half dances: every long note is thrown up a third and caught.
turn(40, ['C#5', 'E5', 'A5', 'C#6'], ['B4', 'B5'], 0.83, ['E6', 'C#6']);
waltz(40, ['A1', 'A2'], ['E3', 'A3', 'C#4'], 0.68);
turn(41, ['A4', 'C#5', 'F#5', 'A5'], ['E4', 'E5'], 0.81, ['C#6', 'A5']);
waltz(41, ['F#1', 'F#2'], ['F#3', 'A3', 'C#4'], 0.66);
turn(42, ['D5', 'F#5', 'B5', 'D6'], ['C#5', 'C#6'], 0.83, ['F#6', 'D6']);
waltz(42, ['B1', 'B2'], ['F#3', 'B3', 'D4'], 0.67);
turn(43, ['B4', 'D5', 'G#5', 'B5'], ['F#4', 'F#5'], 0.81, ['D6', 'B5']);
waltz(43, ['E1', 'E2'], ['G#3', 'B3', 'D4'], 0.66);
turn(44, ['E5', 'A5', 'C#6', 'E6'], ['D5', 'D6'], 0.85, ['A6', 'E6']);
waltz(44, ['C#2', 'C#3'], ['E3', 'A3', 'E4'], 0.68);
chord(45, 1, ['A4', 'A5'], 1, 0.79);
chord(45, 2, ['F#5', 'A5', 'D6', 'F#6'], 2, 0.87);
waltz(45, ['D2', 'D3'], ['F#3', 'A3', 'D4'], 0.68, 3);
chord(46, 1, ['E5', 'G#5', 'B5', 'E6'], 1, 0.82);
chord(46, 2, ['B4', 'D5', 'B5'], 1, 0.78);
chord(46, 3, ['G#4', 'D5', 'G#5'], 1, 0.74);
waltz(46, ['E1', 'E2'], ['G#3', 'B3', 'D4'], 0.64, 3);
// The clock's own two keys, tolling the way from A into F.
chord(47, 1, ['A4', 'C#5', 'E5', 'A5'], 1, 0.76);
chord(47, 2, ['A4', 'A5'], 1, 0.62);
chord(47, 3, ['A4', 'A5'], 1, 0.54);
n(47, 1, ['A1', 'A2'], 1, 0.62, 'bass');
n(47, 2, ['E3', 'A3', 'C#4'], 2, 0.42, 'bass');
foot(47, 3);

// ---- 48–63: the tune upside down, in F --------------------------------------
// Three notes up and a leap above them, sinking a step each time it comes.

turn(48, ['F5', 'A5'], ['G5', 'Bb5'], 0.58);
waltz(48, ['F2'], ['A3', 'C4'], 0.46);
turn(49, ['A5', 'C6'], ['C6', 'F6'], 0.6);
waltz(49, ['A2'], ['C4', 'F4'], 0.46);
turn(50, ['E5', 'G5'], ['F5', 'A5'], 0.57);
waltz(50, ['G2'], ['Bb3', 'D4'], 0.45);
turn(51, ['G5', 'Bb5'], ['Bb5', 'E6'], 0.59);
waltz(51, ['C3'], ['Bb3', 'E4'], 0.45);
turn(52, ['D5', 'F5'], ['E5', 'G5'], 0.56);
waltz(52, ['D3'], ['A3', 'D4'], 0.45);
chord(53, 1, ['A5', 'C6'], 1, 0.6);
chord(53, 2, ['C5', 'E5'], 2, 0.54);
waltz(53, ['A2'], ['C4', 'E4'], 0.44, 3);
chord(54, 1, ['D5', 'F5'], 1, 0.55);
chord(54, 2, ['F5', 'Bb5'], 1, 0.58);
chord(54, 3, ['Bb5', 'D6'], 1, 0.61);
waltz(54, ['Bb2'], ['D4', 'F4'], 0.45, 3);
chord(55, 1, ['E5', 'G5', 'C6'], 3, 0.6);
waltz(55, ['C3'], ['G3', 'Bb3', 'E4'], 0.45, 3);

// And again, climbing instead: F, F sharp, G, G sharp, A in the bass, and the
// top of the tune a step higher every time, E flat, F, G and the clock's A.
turn(56, ['C5', 'F5', 'A5'], ['E5', 'G5', 'Bb5'], 0.6);
waltz(56, ['F2'], ['A3', 'C4'], 0.48);
turn(57, ['Eb5', 'A5', 'C6'], ['A5', 'C6', 'Eb6'], 0.63);
waltz(57, ['F#2'], ['A3', 'C4', 'Eb4'], 0.5, 3);
turn(58, ['D5', 'G5', 'Bb5'], ['F5', 'A5', 'C6'], 0.66);
waltz(58, ['G2'], ['Bb3', 'D4'], 0.53);
turn(59, ['F5', 'B5', 'D6'], ['B5', 'D6', 'F6'], 0.69);
waltz(59, ['G#2'], ['B3', 'D4', 'F4'], 0.55, 3);
turn(60, ['E5', 'A5', 'C6'], ['G5', 'B5', 'D6'], 0.74);
waltz(60, ['A1', 'A2'], ['A3', 'C4', 'E4'], 0.54);
turn(61, ['G5', 'C#6', 'E6'], ['C#6', 'E6', 'G6'], 0.79);
waltz(61, ['A1', 'A2'], ['G3', 'C#4', 'E4'], 0.55, 3);
turn(62, ['F5', 'Bb5', 'D6'], ['A5', 'C6', 'E6'], 0.83);
waltz(62, ['Bb1', 'Bb2'], ['F3', 'Bb3', 'D4'], 0.58);
turn(63, ['A5', 'D6', 'F6'], ['D6', 'F6', 'A6'], 0.87);
waltz(63, ['Bb1', 'Bb2'], ['F3', 'A3', 'D4'], 0.6, 3);

// ---- 64–66: on tiptoe -------------------------------------------------------

/** The nine semitones from the dominant to the tune's first note. */
const TIPTOE = ['E5', 'F5', 'F#5', 'G5', 'G#5', 'A5', 'A#5', 'B5', 'B#5'];

TIPTOE.forEach((note, i) =>
  chord(64 + Math.floor(i / 3), 1 + (i % 3), [octaveBelow(note), note], 0.85, 0.44 + i * 0.045),
);
waltz(64, ['E2'], ['G#3', 'D4'], 0.44, 0);
waltz(65, ['E2'], ['G#3', 'D4'], 0.52, 0);
waltz(66, ['E1', 'E2'], ['G#3', 'B3', 'D4'], 0.62, 0);

// ---- 67–74: the waltz at full height ----------------------------------------

turn(67, ['C#5', 'E5', 'A5', 'C#6'], ['B4', 'E5', 'B5'], 0.9, ['E6', 'A6']);
sweep(67, ['A1', 'A2'], ['E3', 'A3', 'C#4', 'E4'], 0.76);
turn(68, ['A4', 'C#5', 'F#5', 'A5'], ['E4', 'A4', 'E5'], 0.88, ['C#6', 'F#6']);
sweep(68, ['F#1', 'F#2'], ['C#3', 'F#3', 'A3', 'C#4'], 0.74);
turn(69, ['D5', 'F#5', 'B5', 'D6'], ['C#5', 'F#5', 'C#6'], 0.9, ['F#6', 'B6']);
sweep(69, ['B1', 'B2'], ['F#3', 'B3', 'D4', 'F#4'], 0.75, 2);
turn(70, ['B4', 'D5', 'G#5', 'B5'], ['F#4', 'B4', 'F#5'], 0.88, ['D6', 'G#6']);
sweep(70, ['E1', 'E2'], ['E3', 'G#3', 'B3', 'D4'], 0.74);
turn(71, ['E5', 'A5', 'C#6', 'E6'], ['D5', 'A5', 'D6'], 0.92, ['A6', 'C#7']);
sweep(71, ['C#2', 'C#3'], ['A3', 'C#4', 'E4', 'A3'], 0.76, 2);
chord(72, 1, ['A4', 'D5', 'F#5', 'A5'], 1, 0.86);
chord(72, 2, ['F#5', 'A5', 'D6', 'F#6'], 2, 0.94);
sweep(72, ['D2', 'D3'], ['F#3', 'A3', 'D4', 'F#4'], 0.77);
chord(73, 1, ['F#5', 'A5', 'B5', 'F#6'], 1, 0.9);
chord(73, 2, ['E5', 'B5', 'E6'], 1, 0.87);
chord(73, 3, ['D#5', 'F#5', 'A5', 'D#6'], 1, 0.85);
sweep(73, ['D#2', 'D#3'], ['F#3', 'A3', 'B3', 'D#4'], 0.76, 2);
chord(74, 1, ['E5', 'G#5', 'B5', 'E6'], 1, 0.88);
run(74, 2, ['D6', 'E6', 'F#6', 'G#6'], 2, 0.72, 0.84);
sweep(74, ['E1', 'E2'], ['B2', 'E3', 'G#3', 'B3'], 0.7);

// ---- 75–86: every bell in town ----------------------------------------------

/** A ring of eight, tuned to the scale: the treble is bell one, the tenor bell eight. */
const RING = ['A6', 'G#6', 'F#6', 'E6', 'D6', 'C#6', 'B5', 'A5'];

/**
 * A plain hunt, the simplest way eight bells change their order: neighbours
 * swap, first in all four pairs and then in the three inside the ends, so that
 * every bell works its way through every place. It starts from rounds, straight
 * down the scale, and eight changes later has turned it straight up.
 *
 * Nine rows of eight are twelve bars of quavers exactly, and the last of them,
 * going up, runs straight into the end.
 */
const HUNT: number[][] = [[1, 2, 3, 4, 5, 6, 7, 8]];
for (let change = 0; change < 8; change += 1) {
  const row = [...(HUNT[change] as number[])];
  for (let place = change % 2; place + 1 < row.length; place += 2) {
    [row[place], row[place + 1]] = [row[place + 1] as number, row[place] as number];
  }
  HUNT.push(row);
}

HUNT.flat().forEach((bell, i) => {
  const note = RING[bell - 1] as string;
  n(75, 1 + i / 2, note, 0.5, 0.82 + i * 0.0015, 'treble');
  // Three rows on one tower, and then the rest of the town an octave below.
  if (i >= 24) n(75, 1 + i / 2, octaveBelow(note), 0.5, 0.68 + i * 0.0015, 'treble');
});

waltz(75, ['A1', 'A2'], ['E3', 'A3', 'C#4'], 0.62, 3);
waltz(76, ['E1', 'E2'], ['G#3', 'B3', 'D4'], 0.6, 3);
waltz(77, ['A1', 'A2'], ['E3', 'A3', 'C#4'], 0.62, 3);
waltz(78, ['D2', 'D3'], ['F#3', 'A3', 'D4'], 0.64, 3);

/** The tune in bass octaves, a chord on the beat it leaves free, and the pedal changing with it. */
function toll(
  bar: number,
  tune: readonly (readonly [note: string, beats: number])[],
  free?: readonly [beat: number, upper: string[]],
): void {
  let beat = 1;
  for (const [note, beats] of tune) {
    n(bar, beat, [octaveBelow(note), note], 1, 0.72, 'bass');
    beat += beats;
  }
  if (free) n(bar, free[0], free[1], 1, 0.48, 'bass');
  foot(bar, ...tune.map(([, beats]) => beats));
}

toll(
  79,
  [
    ['C#3', 2],
    ['B2', 1],
  ],
  [2, ['E3', 'A3', 'C#4']],
);
toll(
  80,
  [
    ['A2', 2],
    ['E2', 1],
  ],
  [2, ['E3', 'A3', 'C#4']],
);
toll(
  81,
  [
    ['D3', 2],
    ['C#3', 1],
  ],
  [2, ['F#3', 'B3', 'D4']],
);
toll(
  82,
  [
    ['B2', 2],
    ['F#2', 1],
  ],
  [2, ['G#3', 'B3', 'D4']],
);
toll(
  83,
  [
    ['E3', 2],
    ['D3', 1],
  ],
  [2, ['A3', 'C#4', 'E4']],
);
toll(
  84,
  [
    ['A2', 1],
    ['F#3', 2],
  ],
  [3, ['A3', 'C#4', 'E4']],
);
toll(85, [
  ['E3', 1],
  ['B2', 1],
  ['G#2', 1],
]);
waltz(86, ['A1', 'A2'], ['E3', 'A3', 'C#4'], 0.7, 0);
foot(86, 1, 1, 1);

// ---- 87–91: home, and the clock ---------------------------------------------

// Both chords are struck on the clock's own two keys.
chord(87, 1, ['A4', 'D5', 'F5', 'A5'], 3, 0.92);
waltz(87, ['Bb1', 'Bb2'], ['F3', 'Bb3', 'D4'], 0.74, 3);
chord(88, 1, ['A4', 'C#5', 'E5', 'A5'], 3, 0.96);
chord(89, 1, ['A3', 'C#4', 'E4', 'A4'], 3, 0.56);
n(88, 1, ['A1', 'E2', 'A2'], 12, 0.78, 'bass');
foot(88, 6);

// Two ticks to a bar, which at this speed is the clock's own.
n(90, 1, TICK, CLICK * 1.5, 0.32, 'treble');
n(90, 2.5, TOCK, CLICK * 1.5, 0.28, 'treble');
n(91, 1, TICK, CLICK * 1.5, 0.38, 'treble');
n(91, 2.5, TOCK, CLICK * 1.5, 0.32, 'treble');

// ---- 92–100: two voices -----------------------------------------------------

clock(92, 98, TICK, 0.36);

type PairNote = readonly [
  beat: number,
  under: string,
  note: string,
  beats: number,
  velocity: number,
];

/** The tune with a second voice under it, both in the left hand. */
function duet(bar: number, notes: readonly PairNote[]): void {
  notes.forEach(([beat, under, note, beats, velocity]) => {
    n(bar, beat, note, beats, velocity, 'bass');
    n(bar, beat, under, beats, velocity - 0.06, 'bass');
  });
}

duet(92, [
  [1, 'E3', 'C#4', 2, 0.42],
  [3, 'D3', 'B3', 1, 0.38],
]);
duet(93, [
  [1, 'C#3', 'A3', 2, 0.4],
  [3, 'G#2', 'E3', 1, 0.36],
]);
duet(94, [
  [1, 'F#3', 'D4', 2, 0.44],
  [3, 'E3', 'C#4', 1, 0.4],
]);
duet(95, [
  [1, 'D3', 'B3', 2, 0.42],
  [3, 'A2', 'F#3', 1, 0.37],
]);
duet(96, [
  [1, 'G#3', 'E4', 2, 0.46],
  [3, 'F#3', 'D4', 1, 0.42],
]);
duet(97, [
  [1, 'F#3', 'A3', 1, 0.41],
  [2, 'A3', 'F#4', 2, 0.48],
]);
duet(98, [
  [1, 'G#3', 'E4', 1, 0.42],
  [2, 'D3', 'B3', 1, 0.38],
  [3, 'B2', 'G#3', 1, 0.34],
]);

clock(99, 100, TOCK, 0.52);

// ---- 101–103: one -----------------------------------------------------------

// The first of the twelve again, low A and all, with nothing after it.
strike(101, 9);
n(101, 1, 'A2', 9, 0.4, 'bass');
foot(101, 9);

export const TWELVE_STROKES: LibraryTrackDef = {
  trackId: 'twelve-strokes',
  title: 'Twelve Strokes',
  composer: 'Claude Opus 5.6',
  folder: 'originals',
  descriptionKey: 'twelveStrokes',
  bpm: 112,
  timeSignature: { numerator: 3, denominator: 4 },
  countInBars: 1,
  quantization: '1/8',
  pedal,
  tempoChanges: [
    // The tune takes its time over its last two bars; the clock does not.
    [15 * 3, 104],
    [16 * 3, 88],
    [17 * 3, 112],
    // Midnight: a bar to a tick and a tock.
    [31 * 3, 168],
    // A breath before F, which is danced a little slower until it climbs.
    [46 * 3, 144],
    [47 * 3, 160],
    [55 * 3, 168],
    // On tiptoe, gathering.
    [63 * 3, 132],
    [64 * 3, 147],
    [65 * 3, 160],
    [66 * 3, 168],
    // The last turn for home, broadened.
    [86 * 3, 138],
    [87 * 3, 168],
    // The clock.
    [91 * 3, 112],
  ],
  events,
};
