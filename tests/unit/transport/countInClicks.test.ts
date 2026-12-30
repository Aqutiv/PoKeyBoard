import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyTake } from '@/domain/noteEvents';
import type { TempoSettings } from '@/domain/takeTypes';
import { barLineNearMs, createTakeTempoMap } from '@/domain/tempoMap';
import { nearestBeatMs } from '@/features/transport/practiceLoop';
import { transportController } from '@/features/transport/transportController';
import { useSettingsStore } from '@/state/useSettingsStore';
import { useTakeStore } from '@/state/useTakeStore';

/**
 * The metronome is the real one here, on an audio clock the test drives, so what
 * is read back is what would be heard: every click it hands to that clock, less
 * those called off before they sound.
 */
const h = vi.hoisted(() => {
  const state = {
    now: 0,
    clicks: [] as Array<{ when: number; accent: boolean; stopAt: number }>,
    context: null as unknown,
  };
  const param = () => ({
    value: 0,
    setValueAtTime: () => {},
    linearRampToValueAtTime: () => {},
    exponentialRampToValueAtTime: () => {},
    setTargetAtTime: () => {},
  });
  const node = () => ({ connect: () => {}, disconnect: () => {} });
  state.context = {
    get currentTime() {
      return state.now;
    },
    destination: node(),
    createGain: () => ({ ...node(), gain: param() }),
    createOscillator: () => {
      const click = { when: 0, accent: false, stopAt: Number.POSITIVE_INFINITY };
      const osc = {
        ...node(),
        frequency: { value: 0 },
        start: (when: number) => {
          click.when = when;
          click.accent = osc.frequency.value > 1400;
          state.clicks.push(click);
        },
        stop: (when: number) => {
          click.stopAt = when;
        },
      };
      return osc;
    },
  };
  return state;
});

vi.mock('@/audio/AudioEngine', () => ({
  audioEngine: {
    getOutputLatencyMs: () => 0,
    get currentTime() {
      return h.now;
    },
    unlockFromUserGesture: vi.fn(async () => {}),
    getLoadProgress: vi.fn(() => ({ phase: 'core-ready' })),
    bank: { isCoreReady: () => true },
    isSwitching: () => false,
    setInstrument: vi.fn(() => Promise.resolve()),
    scheduleNote: vi.fn(),
    cancelPending: vi.fn(),
    retimeReleases: vi.fn(),
    subscribeSchedulerTick: vi.fn(() => () => {}),
    subscribeInput: vi.fn(() => () => {}),
    allNotesOff: vi.fn(),
    getAudioContext: vi.fn(() => h.context),
    getOutputDestination: vi.fn(() => null),
    activeInstrument: { packVersion: 'test-pack' },
  },
}));

/** Every start leads in by this much before its first click. */
const LEAD_S = 0.06;

/** ♩ = 130 in 2/4: a beat is 461.54 ms, so few of them fall on a whole one. */
const TEMPO: TempoSettings = {
  bpm: 130,
  timeSignature: { numerator: 2, denominator: 4 },
  countInBars: 1,
};
const BEAT_MS = 60_000 / 130;

/** ♩ = 20, then ♩ = 130 from bar 3, whose line falls at 6000, `offMs` from the change. */
function changeNearBar3(offMs: number): TempoSettings {
  return { ...TEMPO, bpm: 20, changes: [{ atMs: 6000 + offMs, bpm: 130 }] };
}

/** Advance the audio clock, and the timers with it, 5 ms at a time. */
function run(seconds: number): void {
  for (let step = 0; step < Math.round(seconds * 200); step += 1) {
    h.now += 0.005;
    vi.advanceTimersByTime(5);
  }
}

/** The clicks heard, in ms from where the music sets off: `leadBeats` beats of `beatMs` in. */
function heard(beatMs = BEAT_MS, leadBeats = 2): number[] {
  const setOff = LEAD_S + (leadBeats * beatMs) / 1000;
  return h.clicks
    .filter((click) => click.stopAt > click.when)
    .map((click) => (click.when - setOff) * 1000)
    .sort((a, b) => a - b);
}

function expectClicks(expected: readonly number[], beatMs = BEAT_MS): void {
  const clicks = heard(beatMs);
  expect(clicks.slice(0, expected.length)).toEqual(expected.map((ms) => expect.closeTo(ms, 6)));
}

function openTake(tempo: TempoSettings): void {
  useTakeStore.getState().setTake(
    createEmptyTake({
      notes: [{ id: 'n', midi: 60, startMs: 0, durationMs: 9000, velocity: 0.6, staff: 'treble' }],
      durationMs: 9000,
      tempo,
    }),
  );
}

/** Stand at `atMs` with the metronome's switch as asked, and nothing clicked yet. */
function standAt(atMs: number, metronome = true): void {
  transportController.seek(atMs);
  transportController.setMetronomeOn(metronome);
  transportController.metronome.stop();
  h.clicks = [];
}

beforeEach(() => {
  vi.useFakeTimers();
  h.now = 0;
  h.clicks = [];
  openTake(TEMPO);
  useSettingsStore.getState().setPlaybackMode('playalong-left');
});

afterEach(() => {
  transportController.stop();
  transportController.setMetronomeOn(false);
  useSettingsStore.getState().setPlaybackMode('simple');
  vi.useRealTimers();
});

describe('the clicks of a Keep-time run, from its count-in on', () => {
  it.each([
    ['up', 5, 2308],
    ['down', 2, 923],
  ])('keep the beat from a start rounded %s to the millisecond', (_, beat, startMs) => {
    expect(nearestBeatMs(TEMPO, beat * BEAT_MS)).toBe(startMs);
    standAt(startMs);
    transportController.play();
    run(2.5);
    // The run's first beat, where the take puts it, and each after it.
    const first = beat * BEAT_MS - startMs;
    expect(Math.abs(first)).toBeLessThanOrEqual(0.5);
    expectClicks(
      [-2, -1].map((n) => n * BEAT_MS).concat([0, 1, 2].map((n) => first + n * BEAT_MS)),
    );
    // As the take accents them: every other beat of its own.
    const accents = h.clicks.map((click) => click.accent);
    expect(accents.slice(0, 5)).toEqual([
      true,
      false,
      ...[0, 1, 2].map((n) => (beat + n) % 2 === 0),
    ]);
  });

  it('keep the beat into a loop at half speed, and into its next pass', () => {
    const loop = { startMs: 2308, endMs: nearestBeatMs(TEMPO, 7 * BEAT_MS) };
    transportController.setLoop(loop);
    transportController.setSpeed(0.5);
    standAt(loop.startMs);
    transportController.play();
    run(6);
    const clicks = heard(BEAT_MS * 2);
    const gaps = clicks.slice(1).map((ms, i) => ms - (clicks[i] as number));
    expect(gaps.length).toBeGreaterThanOrEqual(5);
    // Within the rounding of the loop's own marks, at half speed.
    for (const gap of gaps) expect(Math.abs(gap - BEAT_MS * 2)).toBeLessThan(2.1);
  });

  it('keep the beat from a bar line a tempo edit parks on, on the change itself', () => {
    const tempo = changeNearBar3(3);
    openTake(tempo);
    const parked = barLineNearMs(createTakeTempoMap(tempo), tempo.timeSignature, 6100);
    expect(parked).toBe(6003);
    standAt(parked);
    transportController.play();
    run(2);
    // The bar's line is 3 ms before the change that is stored for it, and those
    // 3 ms, a thousandth of its first beat, are still at the tempo before.
    expectClicks([-2 * BEAT_MS, -BEAT_MS, -3, 0.999 * BEAT_MS]);
  });

  it('wait for the next beat from a start between two', () => {
    const startMs = 2308 + 150;
    standAt(startMs);
    transportController.play();
    run(2.5);
    expectClicks([
      -2 * BEAT_MS,
      -BEAT_MS,
      6 * BEAT_MS - startMs,
      7 * BEAT_MS - startMs,
      8 * BEAT_MS - startMs,
    ]);
  });

  it('take in the run’s first beat when the metronome is switched on during the count-in', () => {
    standAt(2308, false);
    transportController.play();
    run(0.7);
    transportController.setMetronomeOn(true);
    run(1.5);
    expectClicks(
      [-2, -1, 0, 1].map((n) => (n < 0 ? n * BEAT_MS : 5 * BEAT_MS - 2308 + n * BEAT_MS)),
    );
  });

  it('never sound the run’s first beat twice, switched off and on as it sounds', () => {
    // At quarter speed the 3 ms from the bar's line to the change is 12.
    openTake(changeNearBar3(3));
    transportController.setSpeed(0.25);
    standAt(6003);
    transportController.play();
    const setOff = LEAD_S + (2 * BEAT_MS * 4) / 1000;
    run(setOff - 0.02);
    // Between the click and the moment the run sets off.
    h.now = setOff - 0.006;
    transportController.setMetronomeOn(false);
    transportController.setMetronomeOn(true);
    // The audio clock's own tick tops the clicks up at any moment, this one too.
    transportController.metronome.topUpSchedule();
    run(1);
    expectClicks([-2 * BEAT_MS * 4, -BEAT_MS * 4, -12], BEAT_MS * 4);
    expect(heard(BEAT_MS * 4)).toHaveLength(3);
  });
});

describe('the clicks of a recording, from its count-in on', () => {
  beforeEach(() => useSettingsStore.getState().setPlaybackMode('simple'));

  it.each([
    ['rounded up from its beat', 2308, 5],
    ['rounded down from its beat', 923, 2],
    ['a few ms short of its beat', 2304, 5],
    ['a few ms past its beat', 2311, 5],
  ])('click its first beat once, on the anchor, from a start %s', async (_, startMs, beat) => {
    standAt(startMs);
    await transportController.record();
    run(2.5);
    expect(transportController.getState()).toBe('recording');
    const next = (beat + 1) * BEAT_MS - startMs;
    expectClicks([-2 * BEAT_MS, -BEAT_MS, 0, next, next + BEAT_MS]);
  });

  it('click on the anchor, then on the take’s next beat, from a start between two', async () => {
    standAt(2308 + 150);
    await transportController.record();
    run(2);
    const next = 6 * BEAT_MS - 2458;
    expectClicks([-2 * BEAT_MS, -BEAT_MS, 0, next, next + BEAT_MS]);
  });
});
