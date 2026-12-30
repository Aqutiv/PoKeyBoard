import { describe, expect, it } from 'vitest';
import {
  dueNotes,
  passes,
  pressTimed,
  tickTimed,
  type TimedLine,
  type TimedRun,
  type TimedTally,
} from '@/features/learn/timedRun';

const C4 = 60;
const D4 = 62;
const E4 = 64;

/** A line of one note a beat, from beat 0. */
function lineOf(...midis: number[]): TimedLine {
  return {
    notes: midis.map((midi, beat) => ({ id: `n${beat}`, midi, beat })),
    barBeats: 4,
    anyKey: false,
    toleranceBeats: 0.25,
  };
}

/** Ten notes, three bars: long enough for a run to survive a slip or two. */
const TEN = lineOf(C4, D4, E4, D4, C4, D4, E4, D4, C4, E4);
const ON_THE_BEAT = TEN.notes.map(({ midi, beat }) => [midi, beat] as const);

/** Play [midi, beat] presses, the clock ticking as finely as a screen would between them. */
function play(
  line: TimedLine,
  presses: readonly (readonly [number, number])[],
  until?: number,
): { run: TimedRun | null; wrong: number[]; offBeat: number[] } {
  let run: TimedRun | null = null;
  const wrong: number[] = [];
  const offBeat: number[] = [];
  let clock = 0;
  const tickTo = (at: number) => {
    for (; clock < at; clock += 1 / 64) run = tickTimed(line, run, clock);
  };
  for (const [midi, at] of presses) {
    tickTo(at);
    const step = pressTimed(line, run, midi, at);
    run = step.run;
    if (step.wrong) wrong.push(at);
    if (step.offBeat) offBeat.push(at);
  }
  if (until !== undefined) tickTo(until);
  return { run, wrong, offBeat };
}

const tally = (over: Partial<TimedTally>): TimedTally => ({
  total: 10,
  inTime: 10,
  early: 0,
  late: 0,
  missed: 0,
  stray: 0,
  ...over,
});

describe('passes', () => {
  it('asks for four notes in five in time', () => {
    expect(passes(tally({ inTime: 8 }))).toBe(true);
    expect(passes(tally({ inTime: 7 }))).toBe(false);
    // So a one-bar rhythm still needs every note.
    expect(passes(tally({ total: 4, inTime: 3 }))).toBe(false);
    expect(passes(tally({ total: 3, inTime: 2 }))).toBe(false);
  });

  it('allows one stray key for every five notes', () => {
    expect(passes(tally({ stray: 2 }))).toBe(true);
    expect(passes(tally({ stray: 3 }))).toBe(false);
    expect(passes(tally({ total: 4, inTime: 4, stray: 1 }))).toBe(false);
  });
});

describe('a line played with the click', () => {
  it('is over the moment its last note is in, with no wait for the bar to end', () => {
    const { run } = play(TEN, ON_THE_BEAT);
    expect(run).toMatchObject({ over: true, passed: true, origin: 0 });
    expect(run?.tally).toEqual(tally({}));
  });

  it('runs on past a slip and still passes', () => {
    // The E on beat 2 is 0.4 late and the C on beat 4 never comes.
    const presses = ON_THE_BEAT.filter(([, beat]) => beat !== 4).map(
      ([midi, beat]) => [midi, beat === 2 ? 2.4 : beat] as const,
    );
    const { run, wrong } = play(TEN, presses);
    expect(run?.tally).toEqual(tally({ inTime: 8, late: 1, missed: 1 }));
    expect(run?.passed).toBe(true);
    expect([...run!.missedIds]).toEqual(['n4']);
    expect(run?.inTimeIds.has('n2')).toBe(false);
    // Late is late, not a wrong key.
    expect(wrong).toEqual([]);
  });

  it('marks a key the line does not have there, and counts it against the run', () => {
    const { run, wrong } = play(TEN, [
      ...ON_THE_BEAT.slice(0, 3),
      [71, 2.6],
      ...ON_THE_BEAT.slice(3),
    ]);
    expect(wrong).toEqual([2.6]);
    expect(run?.tally).toEqual(tally({ stray: 1 }));
    expect(run?.passed).toBe(true);
  });

  it('does not mark the key it is waiting for, however early it comes', () => {
    // The E due on beat 2, struck on beat 1.3: too early to be that note.
    const { run, wrong } = play(TEN, [
      ...ON_THE_BEAT.slice(0, 2),
      [E4, 1.3],
      ...ON_THE_BEAT.slice(2),
    ]);
    expect(wrong).toEqual([]);
    expect(run?.tally).toEqual(tally({ stray: 1 }));
  });

  it('tells every note of a line dragged behind the click that it was late', () => {
    const { run } = play(
      TEN,
      ON_THE_BEAT.map(([midi, beat]) => [midi, beat + 0.4]),
    );
    expect(run).toMatchObject({ over: true, passed: false });
    expect(run?.tally).toEqual(tally({ inTime: 0, late: 10 }));
  });

  it('lets notes go by as time passes, and changes nothing in between', () => {
    const { run } = play(TEN, ON_THE_BEAT.slice(0, 2));
    expect(tickTimed(TEN, run, 2.4)).toBe(run);
    const later = tickTimed(TEN, run, 2.5);
    expect([...later!.missedIds]).toEqual(['n2']);
    expect(tickTimed(TEN, later, 2.9)).toBe(later);
    expect(dueNotes(TEN, later).map((note) => note.id)).toEqual(['n3']);
  });

  it('ends after a bar of silence, with everything it never got to missed', () => {
    // Stopped after beat 2: the first note let go by is on beat 3.
    const { run: waiting } = play(TEN, ON_THE_BEAT.slice(0, 3), 6.9);
    expect(waiting?.over).toBe(false);
    const { run } = play(TEN, ON_THE_BEAT.slice(0, 3), 7.1);
    expect(run).toMatchObject({ over: true, passed: false });
    expect(run?.tally).toEqual(tally({ inTime: 3, missed: 7 }));
    expect(run?.missedIds.size).toBe(7);
    // And waits for its first note again.
    expect(dueNotes(TEN, run).map((note) => note.id)).toEqual(['n0']);
  });

  it('does not take a long note for silence', () => {
    const slow: TimedLine = {
      ...TEN,
      notes: [0, 4, 8].map((beat) => ({ id: `n${beat}`, midi: C4, beat })),
    };
    const { run } = play(slow, [
      [C4, 0],
      [C4, 4],
      [C4, 8],
    ]);
    expect(run?.passed).toBe(true);
  });

  it('comes in on any bar line, and says so when the first note is off it', () => {
    expect(
      play(
        TEN,
        ON_THE_BEAT.map(([midi, beat]) => [midi, beat + 8]),
      ).run?.origin,
    ).toBe(8);
    const off = play(TEN, [[C4, 1.9]]);
    expect(off.run).toBeNull();
    expect(off.offBeat).toEqual([1.9]);
    expect(off.wrong).toEqual([]);
    // A key that is not the first note is simply the wrong one.
    expect(play(TEN, [[E4, 4]]).wrong).toEqual([4]);
  });

  it('starts from the press nearest the bar line, when the first note was tried on the way in', () => {
    const { run } = play(TEN, [[C4, 3.6], ...ON_THE_BEAT.map(([m, b]) => [m, b + 4] as const)]);
    expect(run).toMatchObject({ origin: 4, passed: true });
    expect(run?.tally.stray).toBe(0);
  });

  it('lets the player come in again on a bar line, without sitting the lost run out', () => {
    const { run } = play(TEN, [
      ...ON_THE_BEAT.slice(0, 5),
      ...ON_THE_BEAT.map(([midi, beat]) => [midi, beat + 8] as const),
    ]);
    // The line has its opening note on beat 8 too, so that press alone could be
    // either run; the one after it is only the new one's.
    expect(run).toMatchObject({ origin: 8, passed: true });
  });

  it('keeps to the run it is in when the player rejoins it after a gap', () => {
    // Three notes dropped, then back in at the C on beat 8, and on to the E.
    const { run } = play(TEN, [...ON_THE_BEAT.slice(0, 5), ...ON_THE_BEAT.slice(8)]);
    expect(run).toMatchObject({ origin: 0, over: true, passed: false });
    expect(run?.tally).toEqual(tally({ inTime: 7, missed: 3 }));
  });

  it('counts a chord with a note missing as a chord missed', () => {
    const chords: TimedLine = {
      ...TEN,
      notes: [
        { id: 'a', midi: C4, beat: 0 },
        { id: 'b', midi: E4, beat: 0 },
        { id: 'c', midi: D4, beat: 2 },
      ],
    };
    expect(
      play(chords, [
        [C4, 0],
        [D4, 2],
      ]).run?.tally,
    ).toMatchObject({ total: 2, inTime: 1, missed: 1 });
  });

  it('cannot be passed by pressing its keys over and over', () => {
    const mash: [number, number][] = [];
    for (let beat = 0; beat < 24; beat += 0.25) {
      for (const midi of [C4, D4, E4]) mash.push([midi, beat]);
    }
    let run: TimedRun | null = null;
    for (const [midi, at] of mash) {
      run = pressTimed(TEN, tickTimed(TEN, run, at), midi, at).run;
      expect(run?.passed ?? false).toBe(false);
    }
  });

  it('does nothing without a click', () => {
    expect(pressTimed(TEN, null, C4, null)).toEqual({ run: null, wrong: false, offBeat: false });
    expect(tickTimed(TEN, null, null)).toBeNull();
  });
});

describe('a rhythm on any key', () => {
  const pulse: TimedLine = { ...lineOf(0, 0, 0, 0), anyKey: true };

  it('never calls a key wrong, and still fails a drummed one', () => {
    const { run, wrong } = play(
      pulse,
      Array.from({ length: 64 }, (_, i) => [60 + (i % 5), i / 8] as const),
      9,
    );
    expect(wrong).toEqual([]);
    expect(run?.passed ?? false).toBe(false);
  });

  it('takes a different key on every beat', () => {
    expect(
      play(pulse, [
        [60, 0],
        [64, 1],
        [67, 2],
        [72, 3],
      ]).run?.passed,
    ).toBe(true);
  });
});
