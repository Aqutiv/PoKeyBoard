import { describe, expect, it } from 'vitest';
import {
  HeardRuns,
  passStartIn,
  playheadIn,
  type RunStretch,
} from '@/features/transport/heardRuns';
import { ClockLine } from '@/features/transport/transportClock';

/** A run from 1000 ms, set off at audio time 10. */
function stretch(over: Partial<RunStretch> = {}): RunStretch {
  return {
    line: new ClockLine(1000, 10),
    fromAudioTime: 10,
    runFromMs: 1000,
    passesBefore: 0,
    countedIn: false,
    ...over,
  };
}

describe('where a stretch of a run is', () => {
  it('stands at the run’s start until its music begins, then plays on', () => {
    expect(playheadIn(stretch(), 9.5)).toBe(1000);
    expect(playheadIn(stretch(), 10)).toBe(1000);
    expect(playheadIn(stretch(), 12)).toBeCloseTo(3000);
    expect(playheadIn(stretch({ line: new ClockLine(1000, 10, 0.5) }), 12)).toBeCloseTo(2000);
  });

  it('goes round its loop, whose top each pass after the first began at', () => {
    const loop = { startMs: 1500, endMs: 2500 };
    const round = stretch({ line: new ClockLine(1000, 10, 1, loop) });
    expect(playheadIn(round, 11.6)).toBeCloseTo(1600);
    expect(passStartIn(round, 11.4)).toBe(1000);
    expect(passStartIn(round, 11.6)).toBe(1500);
    // Carried on after a change of speed, it had come round already.
    expect(passStartIn({ ...round, passesBefore: 1 }, 11.4)).toBe(1500);
  });
});

describe('HeardRuns', () => {
  it('gives each run until it stopped, then the next, then nothing', () => {
    const runs = new HeardRuns();
    runs.begin(stretch());
    expect(runs.endAudioTime).toBeNull(); // plays on
    runs.end(11);
    runs.begin(stretch({ fromAudioTime: 12, runFromMs: 5000 }));
    runs.end(13);
    expect(runs.endAudioTime).toBe(13);
    expect(runs.at(10.5)?.runFromMs).toBe(1000);
    expect(runs.at(11)?.runFromMs).toBe(5000); // the next, not begun yet
    expect(runs.at(12.9)?.runFromMs).toBe(5000);
    expect(runs.at(13)).toBeNull();
    expect(runs.endAudioTime).toBeNull();
  });

  it('forgets a run stopped before any of it sounded', () => {
    const runs = new HeardRuns();
    runs.begin(stretch());
    runs.end(9.98);
    expect(runs.at(9)).toBeNull();
  });

  it('changes speed where the change is heard', () => {
    const runs = new HeardRuns();
    runs.begin(stretch());
    runs.retime(new ClockLine(2000, 11, 0.5), 11, 0);
    const before = runs.at(10.9);
    const after = runs.at(11);
    expect(before?.line.rate).toBe(1);
    expect(after?.line.rate).toBe(0.5);
    expect(playheadIn(after!, 13)).toBeCloseTo(3000);
    // It is one run still, from where it set off.
    expect(after?.runFromMs).toBe(1000);
  });

  it('sets off later, or sooner, at a speed changed before it began', () => {
    const runs = new HeardRuns();
    runs.begin(stretch());
    // At 9.9 it had 100 ms to go; at half speed it has twice that.
    runs.retime(new ClockLine(900, 9.9, 0.5), 9.9, 0);
    const only = runs.at(9);
    expect(only?.fromAudioTime).toBeCloseTo(10.1);
    expect(playheadIn(only!, 10)).toBe(1000);
    expect(playheadIn(only!, 10.3)).toBeCloseTo(1100);
  });

  it('shows nothing of what was played once told the playhead moved', () => {
    const runs = new HeardRuns();
    runs.begin(stretch());
    runs.end(11);
    runs.clear();
    expect(runs.at(10.5)).toBeNull();
  });
});
