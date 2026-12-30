import { describe, expect, it } from 'vitest';
import {
  dueNoteId,
  initExercise,
  isOctavePinned,
  missedNoteIds,
  needsRangeShift,
  progressOf,
  reduceExercise,
  struckNoteIds,
  targetMidisFor,
  timedResult,
  type ExerciseState,
} from '@/features/learn/exerciseMatcher';
import { goalTotal, type ExerciseSpec } from '@/features/learn/exerciseSpec';
import type { LearnPhrase } from '@/features/learn/types';
import type { TrackEvent } from '@/features/library/trackBuilder';

/**
 * One scripted event: press or release a midi at an audio-clock millisecond,
 * and optionally at a fractional click beat.
 *
 * `atBeats` defaults to `null` — no click running — which is what every spec
 * but `rhythm` is judged under.
 */
type Beat = ['on' | 'off', number, number?, (number | null)?];

/**
 * Fold a script through the same normalization `useExercise` applies, so the
 * tests exercise the held-set bookkeeping the adapter is responsible for —
 * including the orphan releases `AudioEngine.noteOff` emits unconditionally.
 */
function run(spec: ExerciseSpec, script: readonly Beat[]): ExerciseState {
  const held = new Set<number>();
  let state = initExercise();
  for (const [type, midi, atMs = 0, atBeats = null] of script) {
    if (type === 'on') {
      if (held.has(midi)) continue;
      held.add(midi);
      state = reduceExercise(spec, state, {
        kind: 'press',
        midi,
        atMs,
        atBeats,
        held: new Set(held),
      });
    } else {
      if (!held.delete(midi)) continue;
      state = reduceExercise(spec, state, {
        kind: 'release',
        midi,
        atMs,
        atBeats,
        held: new Set(held),
      });
    }
  }
  return state;
}

function progress(spec: ExerciseSpec, script: readonly Beat[]): string {
  const { done, total, satisfied } = progressOf(spec, run(spec, script));
  return `${done}/${total}${satisfied ? ' ok' : ''}`;
}

const C4 = 60;
const C5 = 72;
const C3 = 48;

describe('distinctKeys', () => {
  const spec: ExerciseSpec = { kind: 'distinctKeys', count: 3 };

  it('counts three different keys', () => {
    expect(
      progress(spec, [
        ['on', 60],
        ['on', 62],
        ['on', 64],
      ]),
    ).toBe('3/3 ok');
  });

  it('does not count the same key repeatedly', () => {
    expect(
      progress(spec, [
        ['on', 60],
        ['off', 60],
        ['on', 60],
        ['off', 60],
        ['on', 60],
      ]),
    ).toBe('1/3');
  });

  it('ignores a duplicate note-on with no intervening note-off', () => {
    expect(
      progress(spec, [
        ['on', 60],
        ['on', 60],
        ['on', 62],
      ]),
    ).toBe('2/3');
  });

  it('tolerates a release for a note that never sounded', () => {
    expect(
      progress(spec, [
        ['off', 99],
        ['on', 60],
      ]),
    ).toBe('1/3');
  });

  it('offers no targets, because any key is correct', () => {
    expect(targetMidisFor(spec, initExercise(), { lowMidi: 48, highMidi: 72 }).size).toBe(0);
    expect(needsRangeShift(spec, initExercise(), { lowMidi: 48, highMidi: 72 })).toBe(false);
  });
});

describe('risingLeap', () => {
  const spec: ExerciseSpec = { kind: 'risingLeap', minSemitoneGap: 12 };

  it('accepts a low note then a much higher one', () => {
    expect(
      progress(spec, [
        ['on', C3],
        ['on', C5],
      ]),
    ).toBe('2/2 ok');
  });

  it('accepts the leap played downwards too', () => {
    expect(
      progress(spec, [
        ['on', C5],
        ['on', C3],
      ]),
    ).toBe('2/2 ok');
  });

  it('rejects two neighbouring keys', () => {
    expect(
      progress(spec, [
        ['on', 60],
        ['on', 62],
      ]),
    ).toBe('1/2');
  });

  it('counts a single key as half the gesture', () => {
    expect(progress(spec, [['on', 60]])).toBe('1/2');
  });

  it('offers no targets and never asks for a range shift', () => {
    const range = { lowMidi: 60, highMidi: 71 };
    expect(targetMidisFor(spec, initExercise(), range).size).toBe(0);
    expect(needsRangeShift(spec, initExercise(), range)).toBe(false);
  });
});

describe('pitchClass', () => {
  const threeCs: ExerciseSpec = { kind: 'pitchClass', pitchClass: 0, octaves: 3 };

  it('counts three different Cs', () => {
    expect(
      progress(threeCs, [
        ['on', C3],
        ['on', C4],
        ['on', C5],
      ]),
    ).toBe('3/3 ok');
  });

  it('does not count one C three times', () => {
    expect(
      progress(threeCs, [
        ['on', C4],
        ['off', C4],
        ['on', C4],
        ['off', C4],
        ['on', C4],
      ]),
    ).toBe('1/3');
  });

  it('ignores notes of other pitch classes', () => {
    expect(
      progress(threeCs, [
        ['on', 59],
        ['on', 62],
        ['on', C4],
      ]),
    ).toBe('1/3');
  });

  it('accumulates across a keyboard range shift', () => {
    // The phone case: no window ever shows three Cs, so credit must survive
    // the user sliding the keyboard between presses.
    expect(
      progress(threeCs, [
        ['on', C4],
        ['off', C4],
        ['on', C5],
        ['off', C5],
        ['on', 84],
      ]),
    ).toBe('3/3 ok');
  });

  it('defaults to a single octave when none is asked for', () => {
    const anyC: ExerciseSpec = { kind: 'pitchClass', pitchClass: 0 };
    expect(goalTotal(anyC)).toBe(1);
    expect(progress(anyC, [['on', C4]])).toBe('1/1 ok');
  });

  it('targets every uncredited C on screen', () => {
    const after = run(threeCs, [['on', C4]]);
    expect([...targetMidisFor(threeCs, after, { lowMidi: 48, highMidi: 84 })]).toEqual([
      48, 72, 84,
    ]);
  });

  it('asks for a range shift when no C is on screen', () => {
    const range = { lowMidi: 61, highMidi: 71 };
    expect(needsRangeShift(threeCs, initExercise(), range)).toBe(true);
  });
});

describe('interval', () => {
  const octave: ExerciseSpec = {
    kind: 'interval',
    semitones: 12,
    lowerPitchClass: 0,
    together: { overlap: true },
  };

  it('accepts two Cs held together', () => {
    expect(
      progress(octave, [
        ['on', C4],
        ['on', C5],
      ]),
    ).toBe('2/2 ok');
  });

  it('rejects the same two Cs played one after the other', () => {
    expect(
      progress(octave, [
        ['on', C4],
        ['off', C4],
        ['on', C5],
      ]),
    ).toBe('1/2');
  });

  it('rejects an octave on the wrong pitch class', () => {
    expect(
      progress(octave, [
        ['on', 62],
        ['on', 74],
      ]),
    ).toBe('0/2');
  });

  it('rejects a fifth', () => {
    expect(
      progress(octave, [
        ['on', C4],
        ['on', 67],
      ]),
    ).toBe('1/2');
  });

  it('rejects two octaves apart', () => {
    expect(
      progress(octave, [
        ['on', C4],
        ['on', 84],
      ]),
    ).toBe('1/2');
  });

  it('accepts a fast roll when an onset window is allowed', () => {
    // A desktop mouse is one pointer and cannot hold two keys at once.
    const rolled: ExerciseSpec = { ...octave, together: { overlap: true, onsetWindowMs: 400 } };
    expect(
      progress(rolled, [
        ['on', C4, 0],
        ['off', C4, 100],
        ['on', C5, 300],
      ]),
    ).toBe('2/2 ok');
    expect(
      progress(rolled, [
        ['on', C4, 0],
        ['off', C4, 100],
        ['on', C5, 900],
      ]),
    ).toBe('1/2');
  });

  it('targets the first playable pair on screen', () => {
    expect([...targetMidisFor(octave, initExercise(), { lowMidi: 55, highMidi: 79 })]).toEqual([
      60, 72,
    ]);
  });
});

describe('blackKeyGroup', () => {
  const two: ExerciseSpec = { kind: 'blackKeyGroup', size: 2, together: { overlap: true } };
  const three: ExerciseSpec = { kind: 'blackKeyGroup', size: 3, together: { overlap: true } };

  it('accepts C#4 and D#4 together', () => {
    expect(
      progress(two, [
        ['on', 61],
        ['on', 63],
      ]),
    ).toBe('2/2 ok');
  });

  it('reports a half-finished group', () => {
    expect(progress(two, [['on', 61]])).toBe('1/2');
  });

  it('rejects two black keys from the group of three', () => {
    expect(
      progress(two, [
        ['on', 66],
        ['on', 68],
      ]),
    ).toBe('0/2');
  });

  it('rejects two black keys straddling different groups', () => {
    expect(
      progress(two, [
        ['on', 61],
        ['on', 70],
      ]),
    ).toBe('1/2');
  });

  it('accepts all three of F#4 G#4 A#4', () => {
    expect(
      progress(three, [
        ['on', 66],
        ['on', 68],
        ['on', 70],
      ]),
    ).toBe('3/3 ok');
  });

  it('reports two of three', () => {
    expect(
      progress(three, [
        ['on', 66],
        ['on', 68],
      ]),
    ).toBe('2/3');
  });

  it('targets one concrete group rather than every group on screen', () => {
    expect([...targetMidisFor(two, initExercise(), { lowMidi: 60, highMidi: 84 })]).toEqual([
      61, 63,
    ]);
  });
});

describe('exactKeys', () => {
  const cMajor: ExerciseSpec = {
    kind: 'exactKeys',
    midis: [60, 64, 67],
    together: { overlap: true },
  };

  it('accepts the whole chord held', () => {
    expect(
      progress(cMajor, [
        ['on', 60],
        ['on', 64],
        ['on', 67],
      ]),
    ).toBe('3/3 ok');
  });

  it('reports partial progress', () => {
    expect(
      progress(cMajor, [
        ['on', 60],
        ['on', 64],
      ]),
    ).toBe('2/3');
  });

  it('ignores notes outside the chord', () => {
    expect(
      progress(cMajor, [
        ['on', 62],
        ['on', 60],
      ]),
    ).toBe('1/3');
  });
});

describe('sequence', () => {
  // C D E F G A B C — the first and last note share a pitch class, which is
  // exactly why a run cannot be a set.
  const scaleUp: ExerciseSpec = {
    kind: 'sequence',
    pitchClasses: [0, 2, 4, 5, 7, 9, 11, 0],
    direction: 'up',
  };

  const walk = (from: number, degrees: readonly number[]): Beat[] =>
    degrees.map((semitones) => ['on', from + semitones] as Beat);

  it('accepts the scale walked up in order', () => {
    expect(progress(scaleUp, walk(C4, [0, 2, 4, 5, 7, 9, 11, 12]))).toBe('8/8 ok');
  });

  it('counts a repeated pitch class twice, at its own position', () => {
    expect(progress(scaleUp, walk(C4, [0, 2, 4, 5, 7, 9, 11]))).toBe('7/8');
  });

  it('rejects the closing C played below the B', () => {
    // Same pitch classes, wrong shape: `direction: 'up'` is what forbids it.
    expect(progress(scaleUp, walk(C4, [0, 2, 4, 5, 7, 9, 11, 0]))).toBe('7/8');
  });

  it('keeps its place on a wrong note, and goes on from there', () => {
    const slip: Beat[] = [
      ['on', C4],
      ['on', 62],
      ['on', 65], // F, where E was expected
    ];
    expect(progress(scaleUp, slip)).toBe('2/8');
    expect(run(scaleUp, slip).wrongMidi).toBe(65);
    expect(progress(scaleUp, [...slip, ['on', 64]])).toBe('3/8');
    // Not even its own first note sends a line back once it is under way.
    expect(
      progress(scaleUp, [
        ['on', C4],
        ['on', 62],
        ['on', C5],
      ]),
    ).toBe('2/8');
  });

  it('lets the start move to another octave until the second note is in', () => {
    // Begun too high to finish: the first note lower down begins it again.
    const moved = run(scaleUp, [
      ['on', C5],
      ['on', C4],
    ]);
    expect(moved.run).toEqual([C4]);
    expect(moved).toMatchObject({ wrongMidi: null, slips: 0 });
  });

  it('ignores releases entirely', () => {
    expect(
      progress(scaleUp, [
        ['on', C4],
        ['off', C4],
        ['on', 62],
        ['off', 62],
      ]),
    ).toBe('2/8');
  });

  it('walks down when the direction says so', () => {
    const scaleDown: ExerciseSpec = {
      kind: 'sequence',
      pitchClasses: [0, 11, 9, 7, 5, 4, 2, 0],
      direction: 'down',
    };
    expect(progress(scaleDown, walk(C4, [12, 11, 9, 7, 5, 4, 2, 0]))).toBe('8/8 ok');
    // A B *above* the opening C is the right letter going the wrong way.
    const upward = run(scaleDown, [
      ['on', C4],
      ['on', 71],
    ]);
    expect(progressOf(scaleDown, upward).done).toBe(1);
    expect(upward).toMatchObject({ wrongMidi: 71, wrongOctave: true });
  });

  it('ignores height when no direction is asked for', () => {
    const anyOrder: ExerciseSpec = { kind: 'sequence', pitchClasses: [2, 5, 9] };
    expect(
      progress(anyOrder, [
        ['on', 62],
        ['on', 53],
        ['on', 81],
      ]),
    ).toBe('3/3 ok');
  });

  it('targets only the next note, and only where it is legal', () => {
    const started = run(scaleUp, [['on', C4]]);
    // D above C4, not the D below it, and not the E after it.
    expect([...targetMidisFor(scaleUp, started, { lowMidi: 48, highMidi: 84 })]).toEqual([62, 74]);
  });

  it('asks for a range shift when the next note is off screen', () => {
    const started = run(scaleUp, [['on', 72]]);
    expect(needsRangeShift(scaleUp, started, { lowMidi: 60, highMidi: 73 })).toBe(true);
  });
});

describe('satisfaction is sticky', () => {
  it('does not fall back when the keys are released', () => {
    const spec: ExerciseSpec = {
      kind: 'interval',
      semitones: 12,
      lowerPitchClass: 0,
      together: { overlap: true },
    };
    expect(
      progress(spec, [
        ['on', C4],
        ['on', C5],
        ['off', C4],
        ['off', C5],
      ]),
    ).toBe('2/2 ok');
  });

  it('reports a fresh state as zero', () => {
    const spec: ExerciseSpec = { kind: 'distinctKeys', count: 3 };
    expect(progressOf(spec, initExercise())).toEqual({ done: 0, total: 3, satisfied: false });
  });
});

describe('rhythm', () => {
  const C4 = 60;
  const PULSE: ExerciseSpec = { kind: 'rhythm', beats: [0, 1, 2, 3], barBeats: 4 };
  const ON_C4: ExerciseSpec = { kind: 'rhythm', beats: [0, 1, 2, 3], barBeats: 4, midi: C4 };
  /** The chapter's rest figure: a hole where beat 1 would be. */
  const WITH_REST: ExerciseSpec = { kind: 'rhythm', beats: [0, 2, 3], barBeats: 4, midi: C4 };

  /** Press `midi` at each of these grid beats. Time in ms is irrelevant here. */
  function atBeats(midi: number, beats: readonly number[]): Beat[] {
    return beats.flatMap((beat): Beat[] => [
      ['on', midi, 0, beat],
      ['off', midi, 0, beat],
    ]);
  }

  it('credits a pattern played on the beat', () => {
    expect(progress(PULSE, atBeats(C4, [0, 1, 2, 3]))).toBe('4/4 ok');
  });

  it('does not begin before the first click has sounded', () => {
    // -0.1 is inside the tolerance of beat 0, but that click has not played
    // yet: the press is in the grid's lead, timed against a beat nobody heard.
    expect(progress(PULSE, atBeats(C4, [-0.1, 1, 2, 3]))).toBe('0/4');
  });

  it('accepts the pattern at any bar, so nobody has to catch the first one', () => {
    // The whole reason `beats` are offsets from a bar line: you listen for a
    // bar or two, then come in. That is what counting in means.
    expect(progress(PULSE, atBeats(C4, [8, 9, 10, 11]))).toBe('4/4 ok');
  });

  it('forgives playing consistently a little behind', () => {
    expect(progress(PULSE, atBeats(C4, [0.2, 1.2, 2.2, 3.2]))).toBe('4/4 ok');
  });

  it('does not count a note that is properly late, and takes the next bar', () => {
    expect(progress(PULSE, atBeats(C4, [0, 1, 2.4]))).toBe('2/4');
    expect(progress(PULSE, atBeats(C4, [0, 1, 2.4, 3]))).toBe('3/4');
    // The next clean bar stands on its own, so a slip costs a bar and not the
    // step.
    expect(progress(PULSE, atBeats(C4, [0, 1, 2.4, 4, 5, 6, 7]))).toBe('4/4 ok');
  });

  it('cannot be passed by mashing', () => {
    // Every beat has a press on it, and every press between them is a stray.
    const mash: number[] = [];
    for (let beat = 0; beat < 8; beat += 0.125) mash.push(beat);
    expect(progress(PULSE, atBeats(C4, mash))).not.toContain('ok');
  });

  it('does not pass a bar with an extra note between the beats', () => {
    // All four beats are played, and the fifth press still fails the bar.
    expect(progress(PULSE, atBeats(C4, [0, 0.5, 1, 2, 3]))).toBe('4/4');
    expect(progress(PULSE, atBeats(C4, [0, 0.5, 1, 2, 3, 4, 5, 6, 7]))).toBe('4/4 ok');
  });

  it('does not pass a bar with a press in its rest', () => {
    expect(progress(WITH_REST, atBeats(C4, [0, 1, 2, 3]))).toBe('3/3');
    // On the only key it has, that is a stray and not a wrong key.
    expect(run(WITH_REST, atBeats(C4, [0, 1])).wrongMidi).toBeNull();
    expect(progress(WITH_REST, atBeats(C4, [0, 2, 3]))).toBe('3/3 ok');
  });

  it('takes any key when no pitch is pinned', () => {
    expect(
      progress(PULSE, [
        ['on', 60, 0, 0],
        ['off', 60, 0, 0],
        ['on', 64, 0, 1],
        ['off', 64, 0, 1],
        ['on', 67, 0, 2],
        ['off', 67, 0, 2],
        ['on', 72, 0, 3],
        ['off', 72, 0, 3],
      ]),
    ).toBe('4/4 ok');
  });

  it('does not take another key for the one that is pinned', () => {
    // Not merely ignored: otherwise a two-finger user passes a one-pitch
    // rhythm by alternating hands.
    const alternating = [60, 62, 60, 60].flatMap((midi, beat) => atBeats(midi, [beat]));
    expect(progress(ON_C4, alternating)).toBe('3/4');
    expect(run(ON_C4, alternating.slice(0, 4)).wrongMidi).toBe(62);
  });

  it('ignores releases', () => {
    expect(
      progress(ON_C4, [
        ['on', C4, 0, 0],
        ['off', C4, 0, 0.5],
        ['on', C4, 0, 1],
        ['off', C4, 0, 1.5],
      ]),
    ).toBe('2/4');
  });

  it('neither credits nor resets while no click is running', () => {
    // `atBeats` defaults to null in the helper: nothing to be in time with, so
    // nothing happens rather than something arbitrary.
    expect(
      progress(ON_C4, [
        ['on', C4],
        ['off', C4],
        ['on', C4],
        ['off', C4],
      ]),
    ).toBe('0/4');
    // And a press before the click cannot poison an attempt made after it.
    expect(progress(ON_C4, [['on', C4], ['off', C4], ...atBeats(C4, [0, 1, 2, 3])])).toBe('4/4 ok');
  });

  it('never starts an attempt against a bar that has not clicked yet', () => {
    expect(progress(ON_C4, atBeats(C4, [-4, -3, -2, -1]))).toBe('0/4');
  });

  it('keeps satisfaction once the pattern lands', () => {
    const state = run(PULSE, atBeats(C4, [0, 1, 2, 3, 4, 5.7, 6.3]));
    expect(state.satisfied).toBe(true);
    expect(progressOf(PULSE, state).done).toBe(4);
  });

  it('offers the pinned note as a hint target, and nothing when any key will do', () => {
    const range = { lowMidi: 60, highMidi: 72 };
    expect([...targetMidisFor(ON_C4, initExercise(), range)]).toEqual([C4]);
    expect([...targetMidisFor(PULSE, initExercise(), range)]).toEqual([]);
  });

  it('asks for a range shift only when the pinned note is off screen', () => {
    const offScreen = { lowMidi: 72, highMidi: 84 };
    expect(needsRangeShift(ON_C4, initExercise(), offScreen)).toBe(true);
    expect(needsRangeShift(ON_C4, initExercise(), { lowMidi: 60, highMidi: 72 })).toBe(false);
    // "Any key" has no targets by design, so an empty set is not a hint.
    expect(needsRangeShift(PULSE, initExercise(), offScreen)).toBe(false);
  });
});

describe('playAlong', () => {
  const D4 = 62;
  const EB4 = 63;
  const E4 = 64;
  const F4 = 65;
  const G4 = 67;

  /** 4/4 at 60bpm, one event per [beat, note or chord, beats]. */
  function line(...events: readonly [number, string | string[], number][]): LearnPhrase {
    return {
      bpm: 60,
      timeSignature: { numerator: 4, denominator: 4 },
      events: events.map(([beat, note, beats]): TrackEvent => [beat, note, beats, 0.7]),
    };
  }

  /** E E F G | G(h) E(h) — two bars, opening on a repeated pitch. */
  const TUNE = line(
    [0, 'E4', 1],
    [1, 'E4', 1],
    [2, 'F4', 1],
    [3, 'G4', 1],
    [4, 'G4', 2],
    [6, 'E4', 2],
  );
  const UNTIMED: ExerciseSpec = { kind: 'playAlong', phrase: TUNE };
  const TIMED: ExerciseSpec = { kind: 'playAlong', phrase: TUNE, timed: {} };

  /** Press and release each midi in turn, with no click running. */
  function taps(...midis: readonly number[]): Beat[] {
    return midis.flatMap((midi, i): Beat[] => [
      ['on', midi, i * 1000],
      ['off', midi, i * 1000 + 50],
    ]);
  }

  /** Press and release each [midi, grid beat]. */
  function timedTaps(...notes: readonly (readonly [number, number])[]): Beat[] {
    return notes.flatMap(([midi, beat]): Beat[] => [
      ['on', midi, beat * 1000, beat],
      ['off', midi, beat * 1000 + 50, beat + 0.05],
    ]);
  }

  describe('untimed', () => {
    it('counts the line in order, one moment at a time', () => {
      expect(goalTotal(UNTIMED)).toBe(6);
      expect(progress(UNTIMED, taps(E4, E4, F4))).toBe('3/6');
      expect(progress(UNTIMED, taps(E4, E4, F4, G4, G4, E4))).toBe('6/6 ok');
    });

    it('keeps its place on a wrong note, and marks it', () => {
      const wrong = run(UNTIMED, taps(E4, E4, D4));
      expect(progressOf(UNTIMED, wrong).done).toBe(2);
      expect(wrong.wrongMidi).toBe(D4);
      expect(progress(UNTIMED, taps(E4, E4, D4, F4))).toBe('3/6');
      // The line's own first note is as wrong as any other once it is past.
      expect(progress(UNTIMED, taps(E4, E4, F4, E4))).toBe('3/6');
    });

    it('keeps the half of a chord already struck through a wrong note', () => {
      const spec: ExerciseSpec = { kind: 'playAlong', phrase: line([0, ['C4', 'E4'], 4]) };
      expect(progress(spec, taps(C4, D4, E4))).toBe('1/1 ok');
    });

    it('clears the wrong mark on the next press', () => {
      expect(run(UNTIMED, taps(D4, E4)).wrongMidi).toBeNull();
    });

    it('cannot be passed by mashing every key in turn', () => {
      const mash = Array.from({ length: 13 }, (_, i) => 60 + i);
      expect(progress(UNTIMED, [...taps(...mash), ...taps(...mash)])).not.toContain('ok');
    });

    it('lights the heads played so far, by position rather than by pitch', () => {
      if (UNTIMED.kind !== 'playAlong') throw new Error('expected playAlong');
      const played = run(UNTIMED, taps(E4, E4));
      // The third E, at beat 6, stays dark: only the two already played light.
      expect([...struckNoteIds(UNTIMED, played)]).toEqual(['learn-n0-0', 'learn-n1-0']);
      expect(dueNoteId(UNTIMED, played)).toBe('learn-n2-0');
    });

    it('accumulates a chord in any order, however far apart', () => {
      // One mouse pointer can finish a moment meant for two hands.
      const spec: ExerciseSpec = {
        kind: 'playAlong',
        phrase: line([0, ['C3', 'E3', 'G3', 'E4'], 4], [4, 'D4', 4]),
      };
      expect(progress(spec, taps(55, 64, 48))).toBe('0/2');
      expect(progress(spec, taps(55, 64, 48, 52))).toBe('1/2');
      // Striking one of the chord's notes twice costs nothing.
      expect(progress(spec, taps(55, 55, 64, 48, 52, D4))).toBe('2/2 ok');
    });

    it('points at what is left of the due moment, and asks for a shift if any of it is off screen', () => {
      const spec: ExerciseSpec = { kind: 'playAlong', phrase: line([0, ['C3', 'E4'], 4]) };
      const range = { lowMidi: 60, highMidi: 72 };
      const state = run(spec, taps(E4));
      expect([...targetMidisFor(spec, state, range)]).toEqual([]);
      expect(needsRangeShift(spec, state, range)).toBe(true);
      expect(needsRangeShift(spec, initExercise(), { lowMidi: 48, highMidi: 72 })).toBe(false);
    });
  });

  describe('together', () => {
    const TOGETHER = { overlap: true, onsetWindowMs: 400 };
    /** C major, then C minor: one note moves. */
    const TO_MINOR: ExerciseSpec = {
      kind: 'playAlong',
      phrase: line([0, ['C4', 'E4', 'G4'], 4], [4, ['C4', 'Eb4', 'G4'], 4]),
      together: TOGETHER,
    };

    it('takes a block chord, then the chord with one note moved', () => {
      expect(
        progress(TO_MINOR, [
          ['on', C4, 0],
          ['on', E4, 10],
          ['on', G4, 20],
          ['off', E4, 1000],
          ['on', EB4, 1500],
        ]),
      ).toBe('2/2 ok');
    });

    it('refuses the second chord while the old third is still held', () => {
      const script: Beat[] = [
        ['on', C4, 0],
        ['on', E4, 10],
        ['on', G4, 20],
        ['on', EB4, 1500],
      ];
      expect(progress(TO_MINOR, script)).toBe('1/2');
      // Letting the E go is what moves it — and it finishes the chord.
      expect(progress(TO_MINOR, [...script, ['off', E4, 1600]])).toBe('2/2 ok');
    });

    it('never credits a repeated chord for keys struck for the one before', () => {
      // The onset window is scoped to the moment: letting go of one key of a
      // finished chord must not play the same chord again on its own.
      const TWICE: ExerciseSpec = {
        kind: 'playAlong',
        phrase: line([0, ['C4', 'E4', 'G4'], 4], [4, ['C4', 'E4', 'G4'], 4]),
        together: TOGETHER,
      };
      const held: Beat[] = [
        ['on', C4, 0],
        ['on', E4, 10],
        ['on', G4, 20],
        ['off', C4, 200],
      ];
      expect(progress(TWICE, held)).toBe('1/2');
      // Striking the key again is playing the chord again.
      expect(progress(TWICE, [...held, ['on', C4, 1500]])).toBe('2/2 ok');
    });

    it('takes the next chord straight away, without waiting out the last one', () => {
      // The old third, struck for the chord before, is inside the 400ms window
      // here — but it belongs to that chord, not this one.
      expect(
        progress(TO_MINOR, [
          ['on', C4, 0],
          ['on', E4, 10],
          ['on', G4, 20],
          ['off', E4, 100],
          ['on', EB4, 150],
        ]),
      ).toBe('2/2 ok');
    });

    it('keeps its place on a wrong key, and wants the chord without it', () => {
      const slipped: Beat[] = [
        ['on', C4, 0],
        ['on', D4, 10],
        ['on', E4, 20],
        ['on', G4, 30],
      ];
      expect(progress(TO_MINOR, slipped)).toBe('0/2');
      expect(progress(TO_MINOR, [...slipped, ['off', D4, 600]])).toBe('1/2');
      // Rolled one key at a time, the wrong one breaks the roll.
      const roll = [C4, D4, E4, G4].flatMap((midi, i): Beat[] => [
        ['on', midi, i * 50],
        ['off', midi, i * 50 + 20],
      ]);
      expect(progress(TO_MINOR, roll)).toBe('0/2');
    });

    it('lets a mouse roll a chord inside the onset window', () => {
      const roll: Beat[] = [C4, E4, G4].flatMap((midi, i): Beat[] => [
        ['on', midi, i * 100],
        ['off', midi, i * 100 + 50],
      ]);
      expect(progress(TO_MINOR, roll)).toBe('1/2');
    });
  });

  describe('timed', () => {
    const TUNE_BEATS: readonly (readonly [number, number])[] = [
      [E4, 0],
      [E4, 1],
      [F4, 2],
      [G4, 3],
      [G4, 4],
      [E4, 6],
    ];
    const shifted = (by: number) => TUNE_BEATS.map(([midi, beat]) => [midi, beat + by] as const);

    it('credits the line played in time, from any bar line', () => {
      expect(progress(TIMED, timedTaps(...TUNE_BEATS))).toBe('6/6 ok');
      expect(progress(TIMED, timedTaps(...shifted(8)))).toBe('6/6 ok');
    });

    it('tells a late note from a wrong one', () => {
      // The F comes 0.4 of a beat late: past the tolerance, still the F.
      const late = run(TIMED, timedTaps([E4, 0], [E4, 1], [F4, 2.4], [G4, 3], [G4, 4], [E4, 6]));
      expect(late.wrongMidi).toBeNull();
      expect(timedResult(late)).toMatchObject({ total: 6, inTime: 5, late: 1, missed: 0 });
      expect(late.satisfied).toBe(true);
      expect(run(TIMED, timedTaps([E4, 0], [E4, 1], [D4, 2])).wrongMidi).toBe(D4);
    });

    it('goes on past a wrong note, and lights the notes by how they went', () => {
      if (TIMED.kind !== 'playAlong') throw new Error('expected playAlong');
      const state = run(TIMED, timedTaps([E4, 0], [D4, 1], [F4, 2], [G4, 3]));
      expect(progressOf(TIMED, state).done).toBe(3);
      expect([...struckNoteIds(TIMED, state)]).toEqual(['learn-n0-0', 'learn-n2-0', 'learn-n3-0']);
      expect([...missedNoteIds(state)]).toEqual(['learn-n1-0']);
      expect(dueNoteId(TIMED, state)).toBe('learn-n4-0');
      expect(timedResult(state)).toBeNull();
    });

    it('does not call the right key at the wrong time a wrong octave', () => {
      const late = timedTaps([E4, 0], [E4, 1], [F4, 3]);
      expect(run(TIMED, late).wrongOctave).toBe(false);
      expect(run(TIMED, timedTaps([E4, 1.5])).wrongOctave).toBe(false);
      // The same letter an octave up still is one.
      expect(run(TIMED, timedTaps([E4 + 12, 0])).wrongOctave).toBe(true);
    });

    it('does not begin before the first click has sounded', () => {
      // A press in the click's lead has a negative beat. Within tolerance of
      // beat 0 it would otherwise snap there and count against a silent beat.
      expect(progress(TIMED, timedTaps([E4, -0.1], ...TUNE_BEATS.slice(1)))).toBe('0/6');
      expect(run(TIMED, timedTaps([E4, -0.1]))).toMatchObject({ wrongMidi: null, offBeat: true });
    });

    it('does not begin between bar lines', () => {
      expect(progress(TIMED, timedTaps(...shifted(1)))).not.toContain('ok');
    });

    it('cannot be passed by mashing on the beats', () => {
      const mash: [number, number][] = [];
      for (let beat = 0; beat < 16; beat += 1) {
        for (const midi of [E4, F4, G4]) mash.push([midi, beat]);
      }
      expect(progress(TIMED, timedTaps(...mash))).not.toContain('ok');
    });

    it('moves on by the clock alone, and hands back the same state until it does', () => {
      const state = run(TIMED, timedTaps([E4, 0]));
      expect(reduceExercise(TIMED, state, { kind: 'tick', atBeats: 1.2 })).toBe(state);
      const later = reduceExercise(TIMED, state, { kind: 'tick', atBeats: 1.6 });
      expect([...missedNoteIds(later)]).toEqual(['learn-n1-0']);
      // An untimed line does not know what time it is.
      const waiting = run(UNTIMED, taps(E4));
      expect(reduceExercise(UNTIMED, waiting, { kind: 'tick', atBeats: 9 })).toBe(waiting);
    });

    it('takes a chord whose notes each land in the window, in any order', () => {
      const spec: ExerciseSpec = {
        kind: 'playAlong',
        phrase: line([0, ['C4', 'E4'], 2], [2, 'G4', 2]),
        timed: {},
      };
      expect(progress(spec, timedTaps([E4, 0.1], [C4, 0.05], [G4, 2]))).toBe('2/2 ok');
      // Half a chord is a chord missed.
      expect(progress(spec, timedTaps([E4, 0], [G4, 2]))).toBe('1/2');
    });
  });
});

describe('chord', () => {
  const TOGETHER = { overlap: true, onsetWindowMs: 400 };
  const A_MINOR: ExerciseSpec = {
    kind: 'chord',
    chord: { root: 9, quality: 'minor' },
    together: TOGETHER,
  };
  const C_MAJOR: ExerciseSpec = {
    kind: 'chord',
    chord: { root: 0, quality: 'major' },
    together: TOGETHER,
  };

  /** Hold these keys down together. */
  const hold = (...midis: readonly number[]): Beat[] =>
    midis.map((midi, i): Beat => ['on', midi, i * 10]);

  it('takes the triad in close root position, in any octave', () => {
    expect(progress(A_MINOR, hold(57, 60, 64))).toBe('3/3 ok');
    expect(progress(A_MINOR, hold(69, 72, 76))).toBe('3/3 ok');
    expect(progress(C_MAJOR, hold(48, 52, 55))).toBe('3/3 ok');
  });

  it('refuses the chord of the other quality on the same root', () => {
    // A–C♯–E is A major: the third decides.
    expect(progress(A_MINOR, hold(57, 61, 64))).not.toContain('ok');
  });

  it('refuses a chord with an extra key down, and reads it as not yet clean', () => {
    // The A goes down first: C–E–G arriving under it is never the chord alone.
    expect(progress(C_MAJOR, hold(69, 60, 64, 67))).toBe('2/3');
    // Letting it go is not enough while it is still part of the same gesture
    // — struck inside the onset window, like a rolled chord's released keys.
    const extra = [...hold(69, 60, 64, 67), ['off', 69, 500]] satisfies Beat[];
    expect(progress(C_MAJOR, extra)).toBe('2/3');
    // Striking again, with only the chord down, plays the chord.
    expect(progress(C_MAJOR, [...extra, ['off', 67, 600], ['on', 67, 1000]])).toBe('3/3 ok');
  });

  it('counts two notes of the chord as two, whichever two', () => {
    expect(progress(C_MAJOR, hold(64, 67))).toBe('2/3');
    expect(progress(C_MAJOR, hold(60, 67))).toBe('2/3');
  });

  it('refuses the same notes out of root position', () => {
    // E–G–C is C major's first inversion: the same chord, but not the one a
    // Beginner is asked for — inversions are Intermediate chapter 6.
    expect(progress(C_MAJOR, hold(64, 67, 72))).not.toContain('ok');
  });

  it('lets a mouse roll the chord inside the onset window', () => {
    const roll: Beat[] = [57, 60, 64].flatMap((midi, i): Beat[] => [
      ['on', midi, i * 100],
      ['off', midi, i * 100 + 50],
    ]);
    expect(progress(A_MINOR, roll)).toBe('3/3 ok');
  });

  it('points at the lowest whole instance on screen', () => {
    const range = { lowMidi: 60, highMidi: 76 };
    expect([...targetMidisFor(A_MINOR, initExercise(), range)]).toEqual([69, 72, 76]);
    expect(needsRangeShift(A_MINOR, initExercise(), { lowMidi: 60, highMidi: 72 })).toBe(true);
  });
});

describe('playAlong with pedal changes', () => {
  const TOGETHER = { overlap: true, onsetWindowMs: 400 };
  const phrase: LearnPhrase = {
    bpm: 60,
    timeSignature: { numerator: 4, denominator: 4 },
    events: [
      [0, ['C4', 'E4', 'G4'], 4, 0.7],
      [4, ['G4', 'B4', 'D5'], 4, 0.7],
    ],
  };
  const PEDALLED: ExerciseSpec = {
    kind: 'playAlong',
    phrase,
    together: TOGETHER,
    pedal: 'changeEach',
  };

  /** A key, as in `run`, or the combined pedal going down or up. */
  type Event = Beat | ['pedal', boolean, number];

  function play(spec: ExerciseSpec, script: readonly Event[]): ExerciseState {
    const held = new Set<number>();
    let state = initExercise();
    for (const event of script) {
      if (event[0] === 'pedal') {
        state = reduceExercise(spec, state, {
          kind: 'pedal',
          down: event[1],
          atMs: event[2],
          atBeats: null,
        });
        continue;
      }
      const [type, midi, atMs = 0] = event;
      if (type === 'on') {
        held.add(midi);
        state = reduceExercise(spec, state, {
          kind: 'press',
          midi,
          atMs,
          atBeats: null,
          held: new Set(held),
        });
      } else {
        held.delete(midi);
        state = reduceExercise(spec, state, {
          kind: 'release',
          midi,
          atMs,
          atBeats: null,
          held: new Set(held),
        });
      }
    }
    return state;
  }
  const readout = (script: readonly Event[]): string => {
    const { done, total, satisfied } = progressOf(PEDALLED, play(PEDALLED, script));
    return `${done}/${total}${satisfied ? ' ok' : ''}`;
  };

  const chord = (midis: readonly number[], at: number): Event[] =>
    midis.map((midi, i): Event => ['on', midi, at + i * 10]);
  const lift = (midis: readonly number[], at: number): Event[] =>
    midis.map((midi): Event => ['off', midi, at]);
  const C = [60, 64, 67];
  const G = [67, 71, 74];

  it('holds a finished chord until the pedal goes down after it', () => {
    const played = chord(C, 0);
    expect(readout(played)).toBe('0/2');
    expect(play(PEDALLED, played).along?.pedalOwed).toBe(true);
    expect(readout([...played, ['pedal', true, 500]])).toBe('1/2');
  });

  it('changes the pedal with the harmony: up, then down again, after the new chord', () => {
    expect(
      readout([
        ...chord(C, 0),
        ['pedal', true, 500],
        ...lift(C, 1000),
        ...chord(G, 1500),
        ['pedal', false, 2000],
        ['pedal', true, 2100],
      ]),
    ).toBe('2/2 ok');
  });

  it('does not count a pedal held straight through the change', () => {
    const blurred: Event[] = [
      ...chord(C, 0),
      ['pedal', true, 500],
      ...lift(C, 1000),
      ...chord(G, 1500),
    ];
    // The pedal never came up, so there is no fresh press to finish G with.
    expect(readout(blurred)).toBe('1/2');
    expect(play(PEDALLED, blurred).along?.pedalOwed).toBe(true);
  });

  it('waits for the pedal, whatever is played before it changes', () => {
    const early: Event[] = [...chord(C, 0), ...lift(C, 600), ...chord(G, 800)];
    const state = play(PEDALLED, early);
    expect(progressOf(PEDALLED, state).done).toBe(0);
    expect(state.along?.pedalOwed).toBe(true);
    // The keys may well be right; it is the pedal that is missing.
    expect(state.wrongMidi).toBeNull();
    // Once it changes, the next chord has to be played after it.
    expect(readout([...early, ['pedal', true, 1200]])).toBe('1/2');
  });

  it('does not take a pedal pressed before the chord as a change after it', () => {
    expect(readout([['pedal', true, 0], ...chord(C, 500)])).toBe('0/2');
  });

  it('keeps a finished chord owed while its keys come up', () => {
    // Letting go before the pedal goes down is sloppy pedalling, but the notes
    // were played: the moment still only waits on the pedal.
    expect(readout([...chord(C, 0), ...lift(C, 400), ['pedal', true, 600]])).toBe('1/2');
  });

  it('is ignored by every spec that does not ask for pedal changes', () => {
    const plain: ExerciseSpec = { kind: 'playAlong', phrase, together: TOGETHER };
    const state = play(plain, [...chord(C, 0), ['pedal', true, 500]]);
    expect(progressOf(plain, state).done).toBe(1);
    const keys: ExerciseSpec = { kind: 'exactKeys', midis: [60] };
    expect(progressOf(keys, play(keys, [['pedal', true, 0]])).done).toBe(0);
  });
});

describe('wrong keys', () => {
  const taps = (...midis: number[]): Beat[] =>
    midis.flatMap((midi, index): Beat[] => [
      ['on', midi, index * 500],
      ['off', midi, index * 500 + 200],
    ]);
  const PHRASE: LearnPhrase = {
    bpm: 60,
    timeSignature: { numerator: 4, denominator: 4 },
    events: [
      [0, 'E4', 1],
      [1, 'F4', 1],
    ],
  };

  // One row per kind that has a wrong key: [spec, a wrong press, a right one].
  const JUDGED: [string, ExerciseSpec, number, number][] = [
    ['pitchClass', { kind: 'pitchClass', pitchClass: 0 }, 62, 72],
    ['exactKeys', { kind: 'exactKeys', midis: [60, 64] }, 62, 64],
    ['interval', { kind: 'interval', semitones: 1, lowerPitchClass: 4 }, 62, 65],
    ['blackKeyGroup', { kind: 'blackKeyGroup', size: 2 }, 66, 63],
    ['sequence', { kind: 'sequence', pitchClasses: [0, 2] }, 62, 60],
    ['playAlong', { kind: 'playAlong', phrase: PHRASE }, 62, 64],
    [
      'chord',
      {
        kind: 'chord',
        chord: { root: 0, quality: 'major' },
        together: { overlap: true, onsetWindowMs: 400 },
      },
      62,
      67,
    ],
  ];

  it.each(JUDGED)('%s marks a wrong key, and never a right one', (_kind, spec, wrong, right) => {
    const slipped = run(spec, taps(wrong));
    expect(slipped).toMatchObject({ wrongMidi: wrong, slips: 1, stuck: 1, started: true });
    expect(slipped.satisfied).toBe(false);
    expect(run(spec, taps(right))).toMatchObject({ wrongMidi: null, slips: 0, stuck: 0 });
    // Right straight after wrong: the mark goes, and the slip is remembered.
    expect(run(spec, taps(wrong, right))).toMatchObject({ wrongMidi: null, slips: 1, stuck: 0 });
  });

  it('calls nothing wrong where any key will do', () => {
    const free: ExerciseSpec[] = [
      { kind: 'distinctKeys', count: 9 },
      { kind: 'risingLeap', minSemitoneGap: 40 },
      { kind: 'interval', semitones: 2 },
    ];
    for (const spec of free) {
      const state = run(spec, taps(60, 61, 71));
      expect(state, spec.kind).toMatchObject({ wrongMidi: null, slips: 0, started: true });
    }
  });

  it('keeps the mark through the release, and counts each slip until the way on', () => {
    const spec: ExerciseSpec = { kind: 'pitchClass', pitchClass: 0 };
    expect(
      run(spec, [
        ['on', 62],
        ['off', 62],
      ]).wrongMidi,
    ).toBe(62);
    expect(run(spec, taps(62, 64, 65))).toMatchObject({ wrongMidi: 65, slips: 3, stuck: 3 });
  });

  it('tells the right letter in the wrong octave from a wrong letter', () => {
    const exact: ExerciseSpec = { kind: 'exactKeys', midis: [60] };
    expect(run(exact, taps(72)).wrongOctave).toBe(true);
    expect(run(exact, taps(74)).wrongOctave).toBe(false);
    const line: ExerciseSpec = { kind: 'playAlong', phrase: PHRASE };
    expect(run(line, taps(76)).wrongOctave).toBe(true);
    // An E again once the F is due is just a wrong note.
    expect(run(line, taps(64, 76)).wrongOctave).toBe(false);
  });

  it('judges an interval on the last two keys, not on every key so far', () => {
    const whole: ExerciseSpec = { kind: 'interval', semitones: 2 };
    // C, G, D: C and D are a whole step apart, but not one after the other.
    expect(progress(whole, taps(60, 67, 62))).not.toContain('ok');
    expect(progress(whole, taps(67, 60, 62))).toContain('ok');
    // C again counts as newly played: C, G, C, D ends on a whole step.
    expect(progress(whole, taps(60, 67, 60, 62))).toContain('ok');
  });

  it('knows which exercises ask for one key and no other', () => {
    expect(isOctavePinned({ kind: 'exactKeys', midis: [60] })).toBe(true);
    expect(isOctavePinned({ kind: 'playAlong', phrase: PHRASE })).toBe(true);
    expect(isOctavePinned({ kind: 'pitchClass', pitchClass: 0 })).toBe(false);
  });
});
