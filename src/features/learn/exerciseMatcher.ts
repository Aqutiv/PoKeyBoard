import {
  blackGroupRootPitchClass,
  DEFAULT_RHYTHM_TOLERANCE_BEATS,
  goalTotal,
  pitchClassOf,
  triadMidis,
  type ExerciseSpec,
  type NamedChord,
  type Togetherness,
  type UnorderedSpec,
} from './exerciseSpec';
import { FULL_RANGE_HIGH, FULL_RANGE_LOW } from '@/features/keyboard/keyboardGeometry';
import { momentsOf, writtenNoteId, type PhraseMoment } from './phrase';
import {
  dueNotes,
  pressTimed,
  tickTimed,
  type TimedLine,
  type TimedRun,
  type TimedTally,
} from './timedRun';

/**
 * Exercise matching, as a pure reducer.
 *
 * Nothing here touches the audio engine or React, so the whole matcher suite
 * runs in jsdom against a synthetic event log. The React adapter
 * (`useExercise`) owns the subscription and the held-set bookkeeping and hands
 * both to `reduceExercise` — which is what keeps this a pure function of its
 * input log rather than of engine state.
 */

/**
 * Normalized user input. `held` is the adapter's own bookkeeping.
 *
 * `atBeats` is the moment in fractional click-grid beats, or `null` when no
 * click is running. Nullable rather than optional on purpose: the "nothing to
 * judge against" branch then has to be written once, visibly, instead of
 * arriving as an `undefined` nobody handled.
 */
export type ExerciseInput =
  | {
      kind: 'press';
      midi: number;
      atMs: number;
      atBeats: number | null;
      held: ReadonlySet<number>;
    }
  | {
      kind: 'release';
      midi: number;
      atMs: number;
      atBeats: number | null;
      held: ReadonlySet<number>;
    }
  | {
      /**
       * The sustain pedal went down or came up — the combined pedal, whichever
       * of the on-screen button, Space or a MIDI pedal moved it. It carries no
       * held set because it is not a key: only a `playAlong` line asking for
       * pedal changes reads it at all.
       */
      kind: 'pedal';
      down: boolean;
      atMs: number;
      atBeats: number | null;
    }
  | {
      /**
       * Time went by. Only a line played with the click reads it: its notes
       * fall due, and are missed, whether or not a key is pressed.
       */
      kind: 'tick';
      atBeats: number | null;
    }
  | {
      /** The keys due were lit for the player: the note is no longer found alone. */
      kind: 'lit';
    };

/** A key going down or coming up — everything but the pedal and the clock. */
type KeyInput = Extract<ExerciseInput, { kind: 'press' | 'release' }>;

/** What the player did, or time did: everything but the help they were given. */
type PlayedInput = Exclude<ExerciseInput, { kind: 'lit' }>;

/** An untimed `playAlong` only: how far along the written line the player has got. */
export interface AlongRun {
  /** The moment due next — which is also how many are done. */
  index: number;
  /** Notes of the due moment already down: half a chord, so far. */
  struck: ReadonlySet<number>;
  /**
   * `together` only: the keys struck since this moment became due — the only
   * presses its onset window may count. The exercise-wide onset history would
   * otherwise carry a finished chord into the next moment: two identical
   * chords in a row, and letting go of one key would credit the second.
   */
  fresh: ReadonlySet<number>;
  /**
   * `pedal: 'changeEach'` only: the moment's notes are all down and it now
   * waits for a fresh press of the pedal. Keys pressed meanwhile count for
   * nothing — the harmony cannot move on until the pedal changes with it.
   */
  pedalOwed: boolean;
}

export interface ExerciseState {
  /** Midis counted toward the goal. Grows monotonically for cumulative specs;
   *  reflects the current gesture for specs that require simultaneity. */
  credited: ReadonlySet<number>;
  /** `sequence` only: the midis matched so far, in the order they were played.
   *  A set cannot carry order, nor a scale whose first and last note are both C. */
  run: readonly number[];
  /** Last press time per midi, audio-clock ms — backs `onsetWindowMs`. */
  onsets: ReadonlyMap<number, number>;
  /** A `rhythm`, or a `playAlong` played with the click: the run going on, or
   *  the last one once it is over, until another comes in. */
  timed: TimedRun | null;
  /** Timed only: the last press was the opening note, but not on its beat. */
  offBeat: boolean;
  /** An untimed `playAlong` only. */
  along: AlongRun | null;
  /**
   * The last press, when it was a wrong key, kept until the next press. The
   * keyboard marks it, so a wrong note reads as wrong rather than as silence —
   * held in state rather than on a timer, which keeps the reducer pure and
   * still leaves a mouse click's mark on screen.
   */
  wrongMidi: number | null;
  /** That wrong key was the right letter, in another octave than the one due. */
  wrongOctave: boolean;
  /** Wrong keys pressed since the exercise began. */
  slips: number;
  /** Wrong keys pressed since it last got further on: how stuck the player is. */
  stuck: number;
  /** Notes that took a wrong key or a guide light, each counted once. */
  faults: number;
  /** Whether the note due now is one of them already. */
  faulted: boolean;
  /** A key has been pressed at all: until then the player may still be reading. */
  started: boolean;
  satisfied: boolean;
}

/** The exercises that walk a written line, note by note. */
type LineSpec = Extract<ExerciseSpec, { kind: 'playAlong' } | { kind: 'rhythm' }>;

export interface ExerciseProgress {
  done: number;
  total: number;
  satisfied: boolean;
}

/** Every key there is: a light-up keyboard shows keys the screen may not. */
export const WHOLE_PIANO: MidiRange = { lowMidi: FULL_RANGE_LOW, highMidi: FULL_RANGE_HIGH };

export interface MidiRange {
  lowMidi: number;
  highMidi: number;
}

export function initExercise(): ExerciseState {
  return {
    credited: new Set(),
    run: [],
    onsets: new Map(),
    timed: null,
    offBeat: false,
    along: null,
    wrongMidi: null,
    wrongOctave: false,
    slips: 0,
    stuck: 0,
    faults: 0,
    faulted: false,
    started: false,
    satisfied: false,
  };
}

/**
 * Fold one input into the state.
 *
 * Satisfaction is sticky: once the step is met, later input is ignored
 * entirely, so releasing the keys cannot walk the readout backwards or flicker
 * the Next button off under the user's finger.
 */
export function reduceExercise(
  spec: ExerciseSpec,
  state: ExerciseState,
  input: ExerciseInput,
): ExerciseState {
  if (state.satisfied) return state;
  if (input.kind === 'lit') {
    return state.faulted ? state : { ...state, faults: state.faults + 1, faulted: true };
  }
  const { next, wrong } = advance(spec, state, input);
  // Time passing, with nothing to show for it, is no change at all.
  if (next === state) return state;
  const movedOn =
    doneFor(spec, next) > doneFor(spec, state) || next.timed?.origin !== state.timed?.origin;
  const stuck = movedOn ? 0 : state.stuck;
  const faulted = !movedOn && state.faulted;
  // Nothing but a press touches the mark; the next one replaces it.
  if (input.kind !== 'press') {
    return stuck === next.stuck && faulted === next.faulted ? next : { ...next, stuck, faulted };
  }
  return {
    ...next,
    wrongMidi: wrong ? input.midi : null,
    wrongOctave: wrong && isOctaveSlip(spec, state, input.midi),
    slips: state.slips + (wrong ? 1 : 0),
    stuck: wrong ? stuck + 1 : stuck,
    faults: state.faults + (wrong && !faulted ? 1 : 0),
    faulted: faulted || wrong,
    started: true,
  };
}

interface Advanced {
  next: ExerciseState;
  /** The press was a key the exercise did not ask for. */
  wrong: boolean;
}

function advance(spec: ExerciseSpec, state: ExerciseState, input: PlayedInput): Advanced {
  const line = timedLineOf(spec);
  if (line) return advanceTimed(line, state, input);
  if (input.kind === 'tick') return { next: state, wrong: false };
  if (input.kind === 'pedal') {
    // A pedal is not a key: only a line that asks for pedal changes listens,
    // and to it a press is what completes the moment waiting on one.
    if (spec.kind !== 'playAlong' || !spec.pedal) return { next: state, wrong: false };
    const run = pedalAlong(state.along ?? AT_START, input.down);
    return {
      next: { ...state, along: run, satisfied: run.index >= goalTotal(spec) },
      wrong: false,
    };
  }

  // Timed, always: it was handed over above.
  if (spec.kind === 'rhythm') return { next: state, wrong: false };

  const onsets = new Map(state.onsets);
  if (input.kind === 'press') {
    // Taken out first, so the map runs from the oldest press to the newest.
    onsets.delete(input.midi);
    onsets.set(input.midi, input.atMs);
  }

  if (spec.kind === 'playAlong') {
    const { run, wrong } = advanceAlong(spec, state.along ?? AT_START, input, onsets);
    return {
      next: { ...state, along: run, onsets, satisfied: run.index >= goalTotal(spec) },
      wrong,
    };
  }

  const wrong = input.kind === 'press' && isWrongKey(spec, state, input.midi);

  if (spec.kind === 'sequence') {
    // Order is a story about onsets; releasing a key says nothing about where
    // in the line you are.
    const run = input.kind === 'press' ? advanceRun(spec, state.run, input.midi) : state.run;
    return { next: { ...state, run, onsets, satisfied: run.length >= goalTotal(spec) }, wrong };
  }

  if (spec.kind === 'chord') {
    // Credited is the best instance's notes that are down; satisfied only when
    // the keys down are that instance exactly. An extra key is not a near miss
    // — C–E–G with an A in it is A minor seventh, not C major.
    const candidate = candidateSet(input, onsets, spec.together);
    const credited = bestTriad(candidate, spec.chord);
    const exact = credited.size === 3 && candidate.size === 3;
    return { next: { ...state, credited, onsets, satisfied: exact }, wrong };
  }

  const candidate =
    spec.kind === 'interval' && !spec.together
      ? newestPair(onsets)
      : candidateSet(input, onsets, togethernessOf(spec));
  const credited = creditFrom(spec, candidate);
  return {
    next: { ...state, credited, onsets, satisfied: credited.size >= goalTotal(spec) },
    wrong,
  };
}

/**
 * Whether a key pressed now is one the exercise never asked for.
 *
 * Only what is certainly wrong: a step that takes any key marks none, and the
 * first of "any two touching keys" is as good as any other. `playAlong` and
 * `rhythm` answer for themselves, as the line they walk decides. A switch, so a
 * new kind has to say which of its keys are wrong.
 */
function isWrongKey(
  spec: Exclude<ExerciseSpec, { kind: 'playAlong' } | { kind: 'rhythm' }>,
  state: ExerciseState,
  midi: number,
): boolean {
  const pitchClass = pitchClassOf(midi);
  switch (spec.kind) {
    case 'distinctKeys':
    case 'risingLeap':
      return false;
    case 'pitchClass':
      return pitchClass !== spec.pitchClass;
    case 'exactKeys':
      return !spec.midis.includes(midi);
    case 'interval':
      return (
        spec.lowerPitchClass !== undefined &&
        pitchClass !== spec.lowerPitchClass &&
        pitchClass !== pitchClassOf(spec.lowerPitchClass + spec.semitones)
      );
    case 'blackKeyGroup':
      return !groupMembers(blackGroupRootPitchClass(spec.size), spec.size).includes(pitchClass);
    case 'sequence':
      return !fitsNext(spec, state.run, midi) && !movesStart(spec, state.run, midi);
    case 'chord':
      return !triadMidis(spec.chord.root, spec.chord.quality)
        .map(pitchClassOf)
        .includes(pitchClass);
  }
}

/**
 * Whether a wrong key is a right letter in the wrong place. The very key that
 * is due never is: with the click, it was only played at the wrong time.
 */
function isOctaveSlip(spec: ExerciseSpec, state: ExerciseState, midi: number): boolean {
  if (spec.kind === 'playAlong' && remainingAlong(spec, state).includes(midi)) return false;
  return dueLetters(spec, state).includes(pitchClassOf(midi));
}

/**
 * The letters due now, as pitch classes, where the octave matters too: a wrong
 * key of one of them is a right letter in the wrong place.
 */
function dueLetters(spec: ExerciseSpec, state: ExerciseState): readonly number[] {
  switch (spec.kind) {
    case 'exactKeys':
      return spec.midis.filter((midi) => !state.credited.has(midi)).map(pitchClassOf);
    case 'playAlong':
      return remainingAlong(spec, state).map(pitchClassOf);
    case 'sequence': {
      const expected = spec.pitchClasses[state.run.length];
      return expected === undefined ? [] : [expected];
    }
    case 'rhythm':
      return spec.midi === undefined ? [] : [pitchClassOf(spec.midi)];
    case 'distinctKeys':
    case 'risingLeap':
    case 'pitchClass':
    case 'interval':
    case 'blackKeyGroup':
    case 'chord':
      return [];
  }
}

/**
 * Whether the exercise asks for keys in one octave and no other, so its next
 * key is worth lighting on a light-up keyboard even while the screen shows
 * another stretch of the piano.
 */
export function isOctavePinned(spec: ExerciseSpec): boolean {
  switch (spec.kind) {
    case 'exactKeys':
    case 'playAlong':
    case 'rhythm':
      return true;
    case 'distinctKeys':
    case 'risingLeap':
    case 'pitchClass':
    case 'interval':
    case 'blackKeyGroup':
    case 'sequence':
    case 'chord':
      return false;
  }
}

export function progressOf(spec: ExerciseSpec, state: ExerciseState): ExerciseProgress {
  const total = goalTotal(spec);
  const done = doneFor(spec, state);
  return {
    done: state.satisfied ? total : Math.min(done, total),
    total,
    satisfied: state.satisfied,
  };
}

/**
 * Which keys to mark as targets, given the window currently on screen.
 *
 * Open-ended specs return nothing on purpose — lighting up every key says no
 * more than lighting up none, and group specs return exactly one concrete
 * group because a hint should point somewhere, not paper the keyboard.
 */
export function targetMidisFor(
  spec: ExerciseSpec,
  state: ExerciseState,
  range: MidiRange,
): ReadonlySet<number> {
  const out = new Set<number>();
  const inRange = (midi: number): boolean => midi >= range.lowMidi && midi <= range.highMidi;

  switch (spec.kind) {
    case 'distinctKeys':
    case 'risingLeap':
      return out;

    case 'pitchClass':
      for (let midi = range.lowMidi; midi <= range.highMidi; midi += 1) {
        if (pitchClassOf(midi) === spec.pitchClass && !state.credited.has(midi)) out.add(midi);
      }
      return out;

    case 'exactKeys':
      for (const midi of spec.midis) {
        if (inRange(midi) && !state.credited.has(midi)) out.add(midi);
      }
      return out;

    case 'blackKeyGroup': {
      const rootPitchClass = blackGroupRootPitchClass(spec.size);
      for (let root = range.lowMidi; root <= range.highMidi; root += 1) {
        if (pitchClassOf(root) !== rootPitchClass) continue;
        const members = groupMembers(root, spec.size);
        if (!members.every(inRange)) continue;
        for (const midi of members) out.add(midi);
        return out;
      }
      return out;
    }

    case 'interval': {
      for (let lower = range.lowMidi; lower <= range.highMidi; lower += 1) {
        if (spec.lowerPitchClass !== undefined && pitchClassOf(lower) !== spec.lowerPitchClass) {
          continue;
        }
        if (!inRange(lower + spec.semitones)) continue;
        out.add(lower);
        out.add(lower + spec.semitones);
        return out;
      }
      return out;
    }

    case 'rhythm':
      // Nothing to point at when any key will do. A pinned pitch is the same
      // key every time, so it simply stays lit for the whole attempt.
      if (spec.midi !== undefined && inRange(spec.midi)) out.add(spec.midi);
      return out;

    case 'playAlong':
      // The moment due, and only what is left of it — `sequence`'s reasoning:
      // lighting the whole line would read the page for the user.
      for (const midi of remainingAlong(spec, state)) if (inRange(midi)) out.add(midi);
      return out;

    case 'chord':
      // The lowest whole instance on screen, as `blackKeyGroup` points at one
      // group: a hint should point somewhere, not paper the keyboard.
      for (let root = range.lowMidi; root <= range.highMidi; root += 1) {
        if (pitchClassOf(root) !== spec.chord.root) continue;
        const members = triadMidis(root, spec.chord.quality);
        if (!members.every(inRange)) continue;
        for (const midi of members) out.add(midi);
        return out;
      }
      return out;

    case 'sequence': {
      // Only the next note is a target: showing the whole line at once would
      // tell the user the answer instead of where they are in it.
      const expected = spec.pitchClasses[state.run.length];
      if (expected === undefined) return out;
      const previous = state.run[state.run.length - 1];
      for (let midi = range.lowMidi; midi <= range.highMidi; midi += 1) {
        if (pitchClassOf(midi) !== expected) continue;
        if (previous !== undefined && !directionHolds(spec.direction, previous, midi)) continue;
        out.add(midi);
      }
      return out;
    }
  }
}

/**
 * The step still needs notes, but none of them are on screen — the cue to point
 * a phone user at the range shifter rather than let them hunt.
 */
export function needsRangeShift(
  spec: ExerciseSpec,
  state: ExerciseState,
  range: MidiRange,
): boolean {
  if (state.satisfied) return false;
  // Open-ended specs have no targets by design; absence is not a hint here.
  if (spec.kind === 'distinctKeys' || spec.kind === 'risingLeap') return false;
  if (spec.kind === 'rhythm' && spec.midi === undefined) return false;
  if (spec.kind === 'playAlong') {
    // Any note of the moment off screen, not only all of them: a chord that is
    // half visible cannot be played, and the visible half would otherwise
    // silence the hint for the rest.
    return remainingAlong(spec, state).some(
      (midi) => midi < range.lowMidi || midi > range.highMidi,
    );
  }
  return targetMidisFor(spec, state, range).size === 0;
}

/**
 * The written heads an attempt at a `playAlong` line has played so far — with
 * the click, those it played in time — which the stave lights. By position, not by pitch: a tune with six Es would
 * otherwise light all six at once and say nothing about where the player is.
 */
export function struckNoteIds(spec: LineSpec, state: ExerciseState): ReadonlySet<string> {
  if (spec.kind === 'rhythm' || spec.timed) return state.timed?.inTimeIds ?? NO_NOTES;
  const moments = momentsOf(spec.phrase);
  const run = state.along ?? AT_START;
  const out = new Set<string>();
  moments.forEach((moment, index) => {
    for (const note of moment.notes) {
      if (index < run.index || (index === run.index && run.struck.has(note.midi))) {
        out.add(note.id);
      }
    }
  });
  return out;
}

/** The written heads a line played with the click has let go by: the stave says so. */
export function missedNoteIds(state: ExerciseState): ReadonlySet<string> {
  return state.timed?.missedIds ?? NO_NOTES;
}

/** The first written head of the moment due next, or `null` once the line is played. */
export function dueNoteId(spec: LineSpec, state: ExerciseState): string | null {
  const line = timedLineOf(spec);
  if (line) return state.satisfied ? null : (dueNotes(line, state.timed)[0]?.id ?? null);
  if (spec.kind === 'rhythm') return null;
  const moment = momentsOf(spec.phrase)[(state.along ?? AT_START).index];
  return moment?.notes[0]?.id ?? null;
}

/** How a line played with the click went, once it is over; null until then. */
export function timedResult(state: ExerciseState): TimedTally | null {
  return state.timed?.over ? state.timed.tally : null;
}

// ---- internals ----------------------------------------------------------

/**
 * How much of the goal is done, per kind.
 *
 * A switch rather than a ternary: the expression this replaced read
 * `sequence ? run.length : credited.size`, which failed open — a kind nobody
 * remembered to add here would have reported 0 forever, with nothing to say so.
 */
function doneFor(spec: ExerciseSpec, state: ExerciseState): number {
  switch (spec.kind) {
    case 'sequence':
      return state.run.length;
    case 'rhythm':
      return state.timed?.tally.inTime ?? 0;
    case 'playAlong':
      return spec.timed ? (state.timed?.tally.inTime ?? 0) : (state.along?.index ?? 0);
    case 'chord':
      // All three found with something else down reads 2 of 3, not a 3 of 3
      // that somehow is not done: the chord is not clean yet.
      return state.satisfied ? 3 : Math.min(state.credited.size, 2);
    default:
      return state.credited.size;
  }
}

// ---- playAlong ----------------------------------------------------------

type PlayAlongSpec = Extract<ExerciseSpec, { kind: 'playAlong' }>;

const NOTHING_STRUCK: ReadonlySet<number> = new Set();
const NO_NOTES: ReadonlySet<string> = new Set();
const AT_START: AlongRun = {
  index: 0,
  struck: NOTHING_STRUCK,
  fresh: NOTHING_STRUCK,
  pedalOwed: false,
};

interface AlongStep {
  run: AlongRun;
  /** The press counted for nothing, anywhere. */
  wrong: boolean;
}

function remainingAlong(spec: PlayAlongSpec, state: ExerciseState): readonly number[] {
  const line = timedLineOf(spec);
  if (line) return dueNotes(line, state.timed).map((note) => note.midi);
  const run = state.along ?? AT_START;
  const moment = momentsOf(spec.phrase)[run.index];
  return moment ? moment.midis.filter((midi) => !run.struck.has(midi)) : [];
}

/**
 * Walk an untimed line on by one input.
 *
 * The line waits: a press that is not one of the due moment's remaining notes
 * is wrong and changes nothing else, so a slip costs a slip and not the line.
 */
function advanceAlong(
  spec: PlayAlongSpec,
  run: AlongRun,
  input: KeyInput,
  onsets: ReadonlyMap<number, number>,
): AlongStep {
  // Its notes are in, and only the pedal can move it on: letting the keys go
  // undoes nothing, and the next chord cannot begin before the change.
  if (run.pedalOwed) return { run, wrong: false };
  const moments = momentsOf(spec.phrase);
  if (spec.together) return advanceTogether(spec, moments, run, input, onsets, spec.together);
  return input.kind === 'press'
    ? advanceAccumulating(spec, moments, run, input.midi)
    : { run, wrong: false };
}

/**
 * Notes in any order: the "wait for you" of Play's Training. A moment
 * is done once every one of its notes has been struck, however far apart —
 * which is what lets one mouse pointer play a moment meant for two hands.
 */
function advanceAccumulating(
  spec: PlayAlongSpec,
  moments: readonly PhraseMoment[],
  run: AlongRun,
  midi: number,
): AlongStep {
  const hold = spec.pedal === 'changeEach';
  const struck = strike(moments, run, midi, hold);
  if (struck) return { run: struck, wrong: false };
  // Striking again a note this moment already has is not a mistake.
  return { run, wrong: !run.struck.has(midi) };
}

/**
 * A chord at a time: the moment is done when the keys down together
 * are exactly its notes. Exactly, because "turn a major chord minor by moving
 * one note" is only moving one if the old note has to come up — and a release
 * can finish a moment for the same reason.
 */
function advanceTogether(
  spec: PlayAlongSpec,
  moments: readonly PhraseMoment[],
  run: AlongRun,
  input: KeyInput,
  onsets: ReadonlyMap<number, number>,
  together: Togetherness,
): AlongStep {
  const moment = moments[run.index];
  if (!moment) return { run, wrong: false };
  const hold = spec.pedal === 'changeEach';
  if (input.kind === 'press' && !moment.midis.includes(input.midi)) {
    // A roll with a wrong key in it is not that chord: what was struck before
    // it no longer counts, but the keys still held down do.
    const broken = { ...run, fresh: NOTHING_STRUCK };
    return { run: gesture(moment, broken, input, onsets, together, hold), wrong: true };
  }
  const fresh = input.kind === 'press' ? new Set(run.fresh).add(input.midi) : run.fresh;
  return { run: gesture(moment, { ...run, fresh }, input, onsets, together, hold), wrong: false };
}

function gesture(
  moment: PhraseMoment,
  run: AlongRun,
  input: KeyInput,
  onsets: ReadonlyMap<number, number>,
  together: Togetherness,
  /** Keep a finished moment waiting for a pedal change instead of moving on. */
  hold: boolean,
): AlongRun {
  // Keys held down still count, however long ago they were struck — that is
  // how "move one note" keeps the other two. Only the onset window is scoped.
  const recent = new Map([...onsets].filter(([midi]) => run.fresh.has(midi)));
  const candidate = candidateSet(input, recent, together);
  const exact =
    candidate.size === moment.midis.length && moment.midis.every((midi) => candidate.has(midi));
  if (exact) return complete(run, moment, hold);
  return { ...run, struck: new Set(moment.midis.filter((midi) => candidate.has(midi))) };
}

/** Credit `midi` to the due moment, if it is one of the notes still owed. */
function strike(
  moments: readonly PhraseMoment[],
  run: AlongRun,
  midi: number,
  /** Keep a finished moment waiting for a pedal change instead of moving on. */
  hold: boolean,
): AlongRun | null {
  const moment = moments[run.index];
  if (!moment || !moment.midis.includes(midi) || run.struck.has(midi)) return null;
  const struck = new Set(run.struck).add(midi);
  return struck.size >= moment.midis.length
    ? complete({ ...run, struck }, moment, hold)
    : { ...run, struck };
}

/**
 * A moment's notes are all in: move on to the next — or, on a line that
 * changes the pedal with the harmony, stay and wait for that change.
 */
function complete(run: AlongRun, moment: PhraseMoment, hold: boolean): AlongRun {
  if (hold) return { ...run, struck: new Set(moment.midis), pedalOwed: true };
  return { ...AT_START, index: run.index + 1 };
}

/**
 * The pedal moved. Only a press does anything, and only for a moment that is
 * waiting on one: the pedal coming up is half of a change, and a press with
 * nothing owed is a player resting a foot on it.
 */
function pedalAlong(run: AlongRun, down: boolean): AlongRun {
  if (!run.pedalOwed || !down) return run;
  return { ...AT_START, index: run.index + 1 };
}

// ---- with the click -----------------------------------------------------

/** Each timed exercise's line, read off its spec once: specs are lesson content. */
const TIMED_LINES = new WeakMap<ExerciseSpec, TimedLine>();

/** The line an exercise plays with the click, or null for one that has none. */
function timedLineOf(spec: ExerciseSpec): TimedLine | null {
  if (spec.kind !== 'rhythm' && !(spec.kind === 'playAlong' && spec.timed)) return null;
  const known = TIMED_LINES.get(spec);
  if (known) return known;
  const line: TimedLine =
    spec.kind === 'rhythm'
      ? {
          // Named as its picture names them: a rhythm drawn on a staff is
          // written one note to an event (a catalog check holds it to that).
          notes: spec.beats.map((beat, index) => ({
            id: writtenNoteId(index),
            midi: spec.midi ?? 0,
            beat,
          })),
          barBeats: spec.barBeats,
          anyKey: spec.midi === undefined,
          toleranceBeats: spec.toleranceBeats ?? DEFAULT_RHYTHM_TOLERANCE_BEATS,
        }
      : {
          notes: momentsOf(spec.phrase).flatMap((moment) =>
            moment.notes.map(({ id, midi }) => ({ id, midi, beat: moment.beat })),
          ),
          barBeats: spec.phrase.timeSignature.numerator,
          anyKey: false,
          toleranceBeats: spec.timed?.toleranceBeats ?? DEFAULT_RHYTHM_TOLERANCE_BEATS,
        };
  TIMED_LINES.set(spec, line);
  return line;
}

/** A release says nothing about where in the bar you are, and nor does the pedal. */
function advanceTimed(line: TimedLine, state: ExerciseState, input: PlayedInput): Advanced {
  if (input.kind === 'tick') {
    const timed = tickTimed(line, state.timed, input.atBeats);
    if (timed === state.timed) return { next: state, wrong: false };
    return { next: { ...state, timed, satisfied: timed?.passed ?? false }, wrong: false };
  }
  if (input.kind !== 'press') return { next: state, wrong: false };
  const { run, wrong, offBeat } = pressTimed(line, state.timed, input.midi, input.atBeats);
  return { next: { ...state, timed: run, offBeat, satisfied: run?.passed ?? false }, wrong };
}

// ---- sequence -----------------------------------------------------------

/**
 * Walk the run on by one note. A wrong one changes nothing: the line waits.
 *
 * All but the first: until the second note is in, the start can still move.
 * Someone who began in an octave with too few keys above it begins again
 * where there is room, just by playing the first note there.
 */
function advanceRun(
  spec: Extract<ExerciseSpec, { kind: 'sequence' }>,
  run: readonly number[],
  midi: number,
): readonly number[] {
  if (fitsNext(spec, run, midi)) return [...run, midi];
  return movesStart(spec, run, midi) ? [midi] : run;
}

/** Whether this press is the line's first note over again, with nothing after it yet. */
function movesStart(
  spec: Extract<ExerciseSpec, { kind: 'sequence' }>,
  run: readonly number[],
  midi: number,
): boolean {
  return run.length === 1 && fitsNext(spec, [], midi);
}

function fitsNext(
  spec: Extract<ExerciseSpec, { kind: 'sequence' }>,
  run: readonly number[],
  midi: number,
): boolean {
  const expected = spec.pitchClasses[run.length];
  if (expected === undefined || pitchClassOf(midi) !== expected) return false;
  const previous = run[run.length - 1];
  return previous === undefined || directionHolds(spec.direction, previous, midi);
}

function directionHolds(
  direction: 'up' | 'down' | 'any' | undefined,
  previous: number,
  midi: number,
): boolean {
  if (direction === 'up') return midi > previous;
  if (direction === 'down') return midi < previous;
  return true;
}

function togethernessOf(spec: UnorderedSpec): Togetherness | undefined {
  switch (spec.kind) {
    case 'distinctKeys':
    case 'risingLeap':
    case 'pitchClass':
      return undefined;
    case 'exactKeys':
    case 'interval':
    case 'blackKeyGroup':
      return spec.together;
  }
}

/**
 * The notes currently eligible to be counted.
 *
 * Without a `together` rule that is everything pressed since the step opened,
 * so progress survives a keyboard range shift — which chapter 1 depends on,
 * since a phone cannot show three Cs at once.
 */
function candidateSet(
  input: KeyInput,
  onsets: ReadonlyMap<number, number>,
  together: Togetherness | undefined,
): ReadonlySet<number> {
  if (!together) return new Set(onsets.keys());

  const out = new Set<number>(together.overlap ? input.held : []);
  const windowMs = together.onsetWindowMs;
  if (windowMs !== undefined) {
    let newest = Number.NEGATIVE_INFINITY;
    for (const at of onsets.values()) if (at > newest) newest = at;
    for (const [midi, at] of onsets) if (newest - at <= windowMs) out.add(midi);
  }
  return out;
}

/**
 * The two keys pressed last, in either order. An interval played one key after
 * the other is judged on these alone: out of every key pressed since the step
 * opened, some two would soon be the right distance apart by accident.
 */
function newestPair(onsets: ReadonlyMap<number, number>): ReadonlySet<number> {
  return new Set([...onsets.keys()].slice(-2));
}

function creditFrom(spec: UnorderedSpec, candidate: ReadonlySet<number>): ReadonlySet<number> {
  switch (spec.kind) {
    case 'distinctKeys':
      return candidate;

    case 'risingLeap': {
      if (candidate.size === 0) return new Set();
      const lowest = Math.min(...candidate);
      const highest = Math.max(...candidate);
      // One key played is half the gesture; the leap itself is the other half.
      return highest - lowest >= spec.minSemitoneGap
        ? new Set([lowest, highest])
        : new Set([lowest]);
    }

    case 'pitchClass': {
      const out = new Set<number>();
      for (const midi of candidate) if (pitchClassOf(midi) === spec.pitchClass) out.add(midi);
      return out;
    }

    case 'exactKeys': {
      const out = new Set<number>();
      for (const midi of spec.midis) if (candidate.has(midi)) out.add(midi);
      return out;
    }

    case 'blackKeyGroup':
      return bestBlackGroup(candidate, spec.size);

    case 'interval':
      return bestInterval(candidate, spec.semitones, spec.lowerPitchClass);
  }
}

/** Black-key groups step in whole tones: C♯ D♯, and F♯ G♯ A♯. */
function groupMembers(root: number, size: 2 | 3): number[] {
  const out: number[] = [];
  for (let i = 0; i < size; i += 1) out.push(root + i * 2);
  return out;
}

/** The most complete group present, so partial progress reads "1 of 2". */
function bestBlackGroup(candidate: ReadonlySet<number>, size: 2 | 3): ReadonlySet<number> {
  const rootPitchClass = blackGroupRootPitchClass(size);
  let best = new Set<number>();
  for (const midi of candidate) {
    // Any member could be the one that was pressed, so walk back to each root.
    for (let step = 0; step < size; step += 1) {
      const root = midi - step * 2;
      // `%` keeps the sign in JS, so a root below 0 would compare wrongly.
      if (root < 0 || pitchClassOf(root) !== rootPitchClass) continue;
      const present = new Set(groupMembers(root, size).filter((m) => candidate.has(m)));
      if (present.size > best.size) best = present;
    }
  }
  return best;
}

/**
 * The notes of the most complete instance of `chord` present. Any key down
 * could be its root, third or fifth, so each is walked back to the root it
 * would imply — two notes of the chord read 2 of 3 whichever two they are.
 */
function bestTriad(candidate: ReadonlySet<number>, chord: NamedChord): ReadonlySet<number> {
  const offsets = triadMidis(0, chord.quality);
  let best = new Set<number>();
  for (const midi of candidate) {
    for (const offset of offsets) {
      const root = midi - offset;
      if (root < 0 || pitchClassOf(root) !== chord.root) continue;
      const present = new Set(triadMidis(root, chord.quality).filter((m) => candidate.has(m)));
      if (present.size > best.size) best = present;
    }
  }
  return best;
}

/** The most complete matching pair present. */
function bestInterval(
  candidate: ReadonlySet<number>,
  semitones: number,
  lowerPitchClass: number | undefined,
): ReadonlySet<number> {
  let best = new Set<number>();
  for (const midi of candidate) {
    // The pressed note could be either end of the pair.
    for (const lower of [midi, midi - semitones]) {
      if (lower < 0) continue;
      if (lowerPitchClass !== undefined && pitchClassOf(lower) !== lowerPitchClass) continue;
      const present = new Set([lower, lower + semitones].filter((m) => candidate.has(m)));
      if (present.size > best.size) best = present;
    }
  }
  return best;
}
