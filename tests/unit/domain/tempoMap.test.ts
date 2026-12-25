import { describe, expect, it } from 'vitest';
import {
  barLineNearMs,
  barStartsBetween,
  beatStartedOn,
  countInMsAt,
  createBeatTempoMap,
  createQuarterTempoMap,
  createTakeTempoMap,
  openingBeatMsAt,
  openingBpmAt,
  tempoChangesFrom,
  withTempoAt,
} from '@/domain/tempoMap';
import type { TimeSignature } from '@/domain/takeTypes';

const FOUR_FOUR: TimeSignature = { numerator: 4, denominator: 4 };
const SIX_EIGHT: TimeSignature = { numerator: 6, denominator: 8 };

/** The tempo a take stores for marks written at these beats: whole milliseconds. */
function storedTempo(
  bpm: number,
  timeSignature: TimeSignature,
  marks: readonly (readonly [beat: number, bpm: number])[],
) {
  const changes = tempoChangesFrom(createBeatTempoMap(bpm, timeSignature, marks));
  return { bpm, timeSignature, countInBars: 1 as const, changes };
}

/**
 * A new tempo on every bar line but the first. By the third, rounding has moved
 * the bar line 1.4 ms from the mark written on it.
 */
const MARK_ON_EVERY_BAR = Array.from(
  { length: 400 },
  (_, i) => [(i + 1) * 4, [70, 137, 58, 101, 83, 149, 64][i % 7] as number] as const,
);

describe('createBeatTempoMap', () => {
  it('maps beats to ms at a single tempo', () => {
    const map = createBeatTempoMap(120, FOUR_FOUR);
    expect(map.baseBpm).toBe(120);
    expect(map.msAtBeat(0)).toBe(0);
    expect(map.msAtBeat(4)).toBe(2000);
    expect(map.beatAtMs(2000)).toBe(4);
    expect(map.bpmAt(999_999)).toBe(120);
  });

  it('counts the time signature’s beat, not always a quarter', () => {
    const map = createBeatTempoMap(120, SIX_EIGHT);
    expect(map.msAtBeat(6)).toBe(1500); // six eighths at 120 per eighth
  });

  it('speeds up and slows down from the change onward', () => {
    // Four beats at 120 (2000 ms), then twice as fast.
    const map = createBeatTempoMap(120, FOUR_FOUR, [[4, 240]]);
    expect(map.msAtBeat(4)).toBe(2000);
    expect(map.msAtBeat(8)).toBe(3000);
    expect(map.bpmAt(1999)).toBe(120);
    expect(map.bpmAt(2000)).toBe(240);
    expect(map.beatAtMs(3000)).toBe(8);
  });

  it('ignores marks at or before the start, and unusable ones', () => {
    const map = createBeatTempoMap(120, FOUR_FOUR, [
      [0, 60],
      [-4, 200],
      [4, Number.NaN],
      [8, 0],
    ]);
    expect(map.segments).toHaveLength(1);
    expect(map.baseBpm).toBe(120);
  });

  it('takes the last of several marks at one position, in any order', () => {
    const map = createBeatTempoMap(120, FOUR_FOUR, [
      [8, 60],
      [4, 90],
      [4, 240],
    ]);
    expect(map.segments.map((s) => s.bpm)).toEqual([120, 240, 60]);
  });

  it('falls back to a usable tempo when the base is not one', () => {
    expect(createBeatTempoMap(0, FOUR_FOUR).baseBpm).toBe(120);
  });
});

describe('createTakeTempoMap', () => {
  const tempo = {
    bpm: 96,
    timeSignature: FOUR_FOUR,
    countInBars: 1 as const,
    changes: [{ atMs: 60_000, bpm: 104 }],
  };

  it('reads changes positioned in milliseconds', () => {
    const map = createTakeTempoMap(tempo);
    expect(map.beatAtMs(60_000)).toBe(96); // 24 bars at 96 bpm
    expect(map.bpmAt(60_000)).toBe(104);
    expect(Math.round(map.msAtBeat(100))).toBe(62_308);
  });

  it('round-trips beats and milliseconds across a change', () => {
    const map = createTakeTempoMap(tempo);
    for (const beat of [0, 12.5, 95.75, 96, 112, 127.75]) {
      expect(map.beatAtMs(map.msAtBeat(beat))).toBeCloseTo(beat, 6);
    }
  });

  it('reports the changes back as a take stores them', () => {
    expect(tempoChangesFrom(createTakeTempoMap(tempo))).toEqual([{ atMs: 60_000, bpm: 104 }]);
  });
});

describe('measureSpans', () => {
  it('fills the minimum measure count for an empty take', () => {
    const spans = createBeatTempoMap(120, FOUR_FOUR).measureSpans(0, 4);
    expect(spans).toHaveLength(4);
    expect(spans.map((span) => span.startMs)).toEqual([0, 2000, 4000, 6000]);
    expect(spans.every((span) => span.bpm === 120)).toBe(true);
  });

  it('shortens the measures that follow a faster tempo', () => {
    const spans = createBeatTempoMap(120, FOUR_FOUR, [[8, 240]]).measureSpans(4999, 1);
    expect(spans.map((span) => span.endMs - span.startMs)).toEqual([2000, 2000, 1000]);
    expect(spans.map((span) => span.bpm)).toEqual([120, 120, 240]);
    expect(spans[2]).toMatchObject({ index: 2, startMs: 4000, endMs: 5000 });
  });

  it('sizes a bar containing a mid-bar change from both tempi', () => {
    // Bar 2 runs two beats at 120 (1000 ms) then two at 240 (500 ms).
    const spans = createBeatTempoMap(120, FOUR_FOUR, [[6, 240]]).measureSpans(3000, 1);
    expect(spans[1]).toMatchObject({ startMs: 2000, endMs: 3500, bpm: 120 });
  });

  it('credits a change to the bar it lands on, even off the millisecond grid', () => {
    // 24 bars at 96 then 104 puts the next change on 69230.769… ms, which a
    // take stores rounded: the bar starting there must still read 96.
    const spans = createTakeTempoMap({
      bpm: 96,
      timeSignature: FOUR_FOUR,
      changes: [
        { atMs: 60_000, bpm: 104 },
        { atMs: 69_231, bpm: 96 },
      ],
    }).measureSpans(71_731, 1);
    expect(spans[24]).toMatchObject({ startMs: 60_000, bpm: 104 });
    expect(spans[27]).toMatchObject({ startMs: 66_923, bpm: 104 });
    expect(spans[28]).toMatchObject({ startMs: 69_231, endMs: 71_731, bpm: 96 });
  });

  it('reads every mark in the bar it opens, however many were rounded before it', () => {
    const map = createTakeTempoMap(storedTempo(120, FOUR_FOUR, MARK_ON_EVERY_BAR));
    const spans = map.measureSpans(0, MARK_ON_EVERY_BAR.length + 1);
    expect(spans.map((span) => span.bpm)).toEqual([
      120,
      ...MARK_ON_EVERY_BAR.map(([, bpm]) => bpm),
    ]);
  });

  it('counts a mark a tick past its bar line, where a score’s own bar ran long', () => {
    // A 480th of a quarter at ♩ = 42: 3 ms, six times what rounding could do.
    const spans = createTakeTempoMap(storedTempo(42, FOUR_FOUR, [[4 + 1 / 480, 60]])).measureSpans(
      0,
      3,
    );
    expect(spans.map((span) => span.bpm)).toEqual([42, 60, 60]);
  });

  it.each([FOUR_FOUR, SIX_EIGHT, { numerator: 2, denominator: 2 }])(
    'leaves a mark a 64th into a bar to the bar after it, in $numerator/$denominator',
    (timeSignature) => {
      const { numerator, denominator } = timeSignature;
      const spans = createTakeTempoMap(
        storedTempo(120, timeSignature, [[numerator + denominator / 64, 90]]),
      ).measureSpans(0, 3);
      expect(spans.map((span) => span.bpm)).toEqual([120, 120, 90]);
    },
  );

  it('keeps the first bar in the take’s own tempo, whatever follows on its heels', () => {
    const spans = createTakeTempoMap({
      bpm: 120,
      timeSignature: FOUR_FOUR,
      changes: [{ atMs: 1, bpm: 90 }],
    }).measureSpans(0, 2);
    expect(spans.map((span) => span.bpm)).toEqual([120, 90]);
  });

  it('adds the trailing measure a piece ending on a bar line needs', () => {
    const spans = createBeatTempoMap(120, FOUR_FOUR).measureSpans(4000, 1);
    expect(spans).toHaveLength(3);
  });
});

describe('barLineNearMs', () => {
  const map = createBeatTempoMap(120, FOUR_FOUR); // 2 s bars

  it('snaps to the closest bar line either side', () => {
    expect(barLineNearMs(map, FOUR_FOUR, 0)).toBe(0);
    expect(barLineNearMs(map, FOUR_FOUR, 900)).toBe(0);
    expect(barLineNearMs(map, FOUR_FOUR, 1100)).toBe(2000);
    expect(barLineNearMs(map, FOUR_FOUR, 5400)).toBe(6000);
    expect(barLineNearMs(map, FOUR_FOUR, -50)).toBe(0);
  });

  it('follows the tempo map into shorter bars', () => {
    // Bar 2 onward runs at 240 bpm, so bars are 1 s long.
    const faster = createBeatTempoMap(120, FOUR_FOUR, [[4, 240]]);
    expect(barLineNearMs(faster, FOUR_FOUR, 2400)).toBe(2000);
    expect(barLineNearMs(faster, FOUR_FOUR, 2600)).toBe(3000);
  });

  it('finds the change already on a bar line, so its tempo is read and replaced', () => {
    const tempo = storedTempo(120, FOUR_FOUR, MARK_ON_EVERY_BAR);
    const marked = createTakeTempoMap(tempo);
    for (const [index, change] of tempo.changes.entries()) {
      // From wherever in the bar's first beats the playhead stands.
      expect(barLineNearMs(marked, FOUR_FOUR, change.atMs + 300), `bar ${index + 2}`).toBe(
        change.atMs,
      );
    }
    const fourth = tempo.changes[3]!.atMs;
    const edited = withTempoAt(tempo, barLineNearMs(marked, FOUR_FOUR, fourth + 300), 77);
    expect(edited.changes).toEqual(
      tempo.changes.map((change) => (change.atMs === fourth ? { ...change, bpm: 77 } : change)),
    );
  });
});

describe('barStartsBetween', () => {
  const map = createBeatTempoMap(120, FOUR_FOUR); // 2 s bars

  it('lists the bars starting in a window: one on its start kept, one on its end not', () => {
    expect(barStartsBetween(map, FOUR_FOUR, 1000, 7000)).toEqual([2000, 4000, 6000]);
    expect(barStartsBetween(map, FOUR_FOUR, 2000, 6000)).toEqual([2000, 4000]);
    expect(barStartsBetween(map, FOUR_FOUR, 2100, 3900)).toEqual([]);
  });

  it('starts at the first bar for a window reaching back before the take', () => {
    expect(barStartsBetween(map, FOUR_FOUR, -1500, 2500)).toEqual([0, 2000]);
  });

  it('puts the bar lines where a tempo change inside a bar moves them', () => {
    // From beat 2 the tempo doubles: bar 1 ends 500 ms later, and bars after take 1 s.
    const changing = createBeatTempoMap(120, FOUR_FOUR, [[2, 240]]);
    expect(barStartsBetween(changing, FOUR_FOUR, 0, 4000)).toEqual([0, 1500, 2500, 3500]);
  });

  it('counts a bar in the time signature’s own beats', () => {
    // 120 quarters a minute: eighths of 250 ms, six to a bar of 1.5 s.
    const eighths = createBeatTempoMap(120, SIX_EIGHT);
    expect(barStartsBetween(eighths, SIX_EIGHT, 0, 5000)).toEqual([0, 1500, 3000, 4500]);
  });
});

describe('countInMsAt', () => {
  const map = createTakeTempoMap({
    bpm: 120,
    timeSignature: FOUR_FOUR,
    changes: [{ atMs: 8000, bpm: 60 }],
  });

  it('counts in at the tempo in force where recording starts', () => {
    expect(countInMsAt(map, FOUR_FOUR, 1, 0)).toBe(2000);
    expect(countInMsAt(map, FOUR_FOUR, 2, 0)).toBe(4000);
    expect(countInMsAt(map, FOUR_FOUR, 1, 8000)).toBe(4000); // 60 bpm bar
    expect(countInMsAt(map, FOUR_FOUR, 0, 8000)).toBe(0);
  });

  it('counts in at the bar’s own tempo from a bar line a hair before the mark on it', () => {
    const marked = createTakeTempoMap(storedTempo(120, FOUR_FOUR, MARK_ON_EVERY_BAR));
    // Where a loop marked on the bar starts: the bar line, in whole milliseconds.
    const starts = MARK_ON_EVERY_BAR.map(([beat]) => Math.round(marked.msAtBeat(beat)));
    // At some of them, the tempo at that very millisecond is still the bar before's.
    const late = starts.filter((ms, i) => marked.bpmAt(ms) !== MARK_ON_EVERY_BAR[i]![1]);
    expect(late).not.toHaveLength(0);
    expect(starts.map((ms) => countInMsAt(marked, FOUR_FOUR, 1, ms))).toEqual(
      MARK_ON_EVERY_BAR.map(([, bpm]) => expect.closeTo((4 * 60_000) / bpm, 9)),
    );
  });
});

describe('openingBeatMsAt', () => {
  it('gives the beat of a tempo that changes inside a bar, from a hair before it', () => {
    // From beat 3 of the first bar, stored 1 ms late: its beat falls at 1000.
    const map = createTakeTempoMap({
      bpm: 120,
      timeSignature: FOUR_FOUR,
      changes: [{ atMs: 1001, bpm: 60 }],
    });
    expect(map.bpmAt(1000)).toBe(120);
    expect(openingBeatMsAt(map, FOUR_FOUR, 1000)).toBe(1000);
    expect(openingBeatMsAt(map, FOUR_FOUR, 1001)).toBe(1000);
  });

  it.each([FOUR_FOUR, SIX_EIGHT, { numerator: 2, denominator: 2 }])(
    'keeps the tempo in force a 64th before a change, in $numerator/$denominator',
    (timeSignature) => {
      const { numerator, denominator } = timeSignature;
      const map = createTakeTempoMap(storedTempo(120, timeSignature, [[numerator, 90]]));
      const before = map.msAtBeat(numerator - denominator / 64);
      expect(openingBeatMsAt(map, timeSignature, before)).toBe(map.segments[0]!.beatMs);
      expect(openingBeatMsAt(map, timeSignature, map.msAtBeat(numerator))).toBe(
        map.segments[1]!.beatMs,
      );
    },
  );

  it('starts the take in its own tempo, whatever follows on its heels', () => {
    const map = createTakeTempoMap({
      bpm: 120,
      timeSignature: FOUR_FOUR,
      changes: [{ atMs: 1, bpm: 60 }],
    });
    expect(openingBeatMsAt(map, FOUR_FOUR, 0)).toBe(500);
    expect(openingBeatMsAt(map, FOUR_FOUR, 1)).toBe(1000);
  });

  it('is a beat of the tempo openingBpmAt gives', () => {
    const map = createTakeTempoMap(storedTempo(120, FOUR_FOUR, MARK_ON_EVERY_BAR));
    for (const [beat, bpm] of MARK_ON_EVERY_BAR) {
      const start = Math.round(map.msAtBeat(beat));
      expect(openingBpmAt(map, FOUR_FOUR, start)).toBe(bpm);
      expect(openingBeatMsAt(map, FOUR_FOUR, start)).toBeCloseTo(60_000 / bpm, 9);
    }
  });
});

describe('beatStartedOn', () => {
  it('takes a start for the beat it was rounded from, up or down', () => {
    // A beat is 461.54 ms: beat 1 is rounded up to 462, and beat 2 down to 923.
    const map = createTakeTempoMap({ bpm: 130, timeSignature: FOUR_FOUR });
    for (let beat = 0; beat < 400; beat += 1) {
      expect(beatStartedOn(map, FOUR_FOUR, Math.round(map.msAtBeat(beat)))).toBe(beat);
    }
  });

  it('takes a start on a change stored a hair past its beat for that beat', () => {
    const map = createTakeTempoMap({
      bpm: 20,
      timeSignature: FOUR_FOUR,
      changes: [{ atMs: 12_003, bpm: 130 }],
    });
    expect(map.msAtBeat(4)).toBe(12_000);
    expect(beatStartedOn(map, FOUR_FOUR, 12_003)).toBe(4);
  });

  it.each([FOUR_FOUR, SIX_EIGHT, { numerator: 2, denominator: 2 }])(
    'finds none a 64th either side of a beat, in $numerator/$denominator',
    (timeSignature) => {
      const map = createTakeTempoMap({ bpm: 120, timeSignature });
      const sixtyFourth = timeSignature.denominator / 64;
      for (const beat of [3 - sixtyFourth, 3 + sixtyFourth, 3.5]) {
        expect(beatStartedOn(map, timeSignature, map.msAtBeat(beat))).toBeNull();
      }
    },
  );
});

describe('withTempoAt', () => {
  const base = { bpm: 96, timeSignature: FOUR_FOUR, countInBars: 1 as const };

  it('edits the take tempo at the start', () => {
    expect(withTempoAt(base, 0, 120)).toMatchObject({ bpm: 120 });
    expect(withTempoAt(base, 0, 120).changes).toBeUndefined();
  });

  it('keeps existing changes when the start tempo is edited', () => {
    const mapped = { ...base, changes: [{ atMs: 60_000, bpm: 104 }] };
    const next = withTempoAt(mapped, 0, 120);
    expect(next.bpm).toBe(120);
    expect(next.changes).toEqual([{ atMs: 60_000, bpm: 104 }]);
  });

  it('writes a change later in the take', () => {
    const next = withTempoAt(base, 20_000, 120);
    expect(next.bpm).toBe(96);
    expect(next.changes).toEqual([{ atMs: 20_000, bpm: 120 }]);
  });

  it('replaces a change already at that position and keeps the order', () => {
    const mapped = { ...base, changes: [{ atMs: 40_000, bpm: 132 }] };
    const next = withTempoAt(withTempoAt(mapped, 20_000, 120), 40_000, 108);
    expect(next.changes).toEqual([
      { atMs: 20_000, bpm: 120 },
      { atMs: 40_000, bpm: 108 },
    ]);
  });

  it('removes the mark when the tempo matches what precedes it', () => {
    const mapped = { ...base, changes: [{ atMs: 20_000, bpm: 120 }] };
    expect(withTempoAt(mapped, 20_000, 96).changes).toBeUndefined();
    // Same, one change deep: 132 at 40 s reverting to the 120 before it.
    const two = {
      ...base,
      changes: [
        { atMs: 20_000, bpm: 120 },
        { atMs: 40_000, bpm: 132 },
      ],
    };
    expect(withTempoAt(two, 40_000, 120).changes).toEqual([{ atMs: 20_000, bpm: 120 }]);
  });

  it('rounds the position to a whole millisecond, as the schema requires', () => {
    expect(withTempoAt(base, 20_000.4, 120).changes).toEqual([{ atMs: 20_000, bpm: 120 }]);
  });
});

describe('createQuarterTempoMap', () => {
  it('lets the first mark govern everything before it', () => {
    const map = createQuarterTempoMap([
      { atQ: 8, bpm: 60 },
      { atQ: 0, bpm: 120 },
    ]);
    expect(map.baseBpm).toBe(120);
    expect(map.msAtBeat(8)).toBe(4000);
    expect(map.msAtBeat(9)).toBe(5000);
  });

  it('back-propagates a tempo first marked after the start', () => {
    const map = createQuarterTempoMap([{ atQ: 4, bpm: 60 }]);
    expect(map.baseBpm).toBe(60);
    expect(map.msAtBeat(4)).toBe(4000);
  });

  it('defaults to 120 when the score marks no tempo', () => {
    expect(createQuarterTempoMap([]).baseBpm).toBe(120);
  });
});
