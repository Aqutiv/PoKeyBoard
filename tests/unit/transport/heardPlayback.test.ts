import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InputNoteEvent } from '@/audio/AudioEngine';
import { createEmptyTake } from '@/domain/noteEvents';
import type { NoteEvent } from '@/domain/takeTypes';
import { transportController } from '@/features/transport/transportController';
import { useSettingsStore } from '@/state/useSettingsStore';
import { useTakeStore } from '@/state/useTakeStore';

/** The engine is the clock, and the output that keeps its sound back `delayMs`. */
const h = vi.hoisted(() => ({
  now: 0,
  delayMs: 0,
  inputs: new Set<(event: InputNoteEvent) => void>(),
}));

vi.mock('@/audio/AudioEngine', () => ({
  audioEngine: {
    get currentTime() {
      return h.now;
    },
    getOutputLatencyMs: () => h.delayMs,
    unlockFromUserGesture: vi.fn(async () => {}),
    getLoadProgress: vi.fn(() => ({ phase: 'core-ready' })),
    bank: { isCoreReady: () => true },
    isSwitching: () => false,
    setInstrument: vi.fn(() => Promise.resolve()),
    scheduleNote: vi.fn(),
    cancelPending: vi.fn(),
    retimeReleases: vi.fn(),
    subscribeSchedulerTick: vi.fn(() => () => {}),
    subscribeInput: vi.fn((listener: (event: InputNoteEvent) => void) => {
      h.inputs.add(listener);
      return () => h.inputs.delete(listener);
    }),
    allNotesOff: vi.fn(),
    getAudioContext: vi.fn(() => null),
    getOutputDestination: vi.fn(() => null),
    activeInstrument: { packVersion: 'test-pack' },
  },
}));

vi.mock('@/audio/MetronomeEngine', () => ({
  MetronomeEngine: class {
    isRunning = false;
    attach(): void {}
    configure(): void {}
    start(): void {}
    stop(): void {}
    finish(): void {}
    setGrid(): void {}
    retime(): void {}
    topUpSchedule(): void {}
  },
  gridForTake: () => ({}),
  constantClickGrid: () => ({}),
}));

function note(id: string, midi: number, startMs: number, durationMs = 200): NoteEvent {
  return { id, midi, startMs, durationMs, velocity: 0.6, staff: 'treble' };
}

/** A note every half second: 60 at 0 ms, 61 at 500 ms … 67 at 3500 ms. */
const NOTES = Array.from({ length: 8 }, (_, i) => note(`n${i}`, 60 + i, i * 500));

/** The lead every start from rest has, in ms. */
const LEAD_MS = 60;
const STEP_MS = 10;

const heard = () => transportController.getHeard();

/** Advance the audio clock `ms`, with the timers, calling `each` after every step. */
function run(ms: number, each?: () => void): void {
  for (let step = 0; step < Math.round(ms / STEP_MS); step += 1) {
    h.now += STEP_MS / 1000;
    vi.advanceTimersByTime(STEP_MS);
    each?.();
  }
}

function key(type: 'on' | 'off', midi: number): void {
  const at = { midi, audioTime: h.now, sourceId: 'kbd' };
  for (const listener of [...h.inputs]) {
    listener(type === 'on' ? { type, velocity: 0.7, ...at } : { type, ...at });
  }
}

/** What anything reading the transport itself would show; see `getHeard`. */
function asItStands() {
  const { clock } = transportController;
  const state = transportController.getState();
  const countingIn = state === 'countIn' || transportController.isCountingIn();
  const playheadMs = transportController.getPlayheadMs();
  return {
    state,
    playheadMs,
    approachMs: countingIn ? clock.currentTakeMs() : playheadMs,
    waiting: false,
    countingIn,
    countInRemainingMs: transportController.countInRemainingMs(),
    rate: clock.rate,
    loop: clock.loop,
    passStartMs: transportController.getPassStartMs(),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  h.now = 100;
  h.delayMs = 0;
  h.inputs.clear();
  useSettingsStore.getState().setPlaybackMode('simple');
  useTakeStore.getState().setTake(createEmptyTake({ notes: NOTES, durationMs: 3700 }));
  transportController.seek(0);
});

afterEach(() => {
  transportController.stop();
  useSettingsStore.getState().setPlaybackMode('simple');
  vi.useRealTimers();
});

describe('what is heard through an output that reports no delay', () => {
  const same = () => expect(heard()).toEqual(asItStands());

  it('is the transport exactly, played to its end', () => {
    transportController.seek(500);
    same();
    transportController.play();
    same();
    run(4200, same);
    expect(heard()).toMatchObject({ state: 'paused', playheadMs: 3700 });
    expect(vi.getTimerCount()).toBe(0); // nothing is waited for
  });

  it('is the transport exactly, round a loop and through a change of speed and a pause', () => {
    transportController.setLoop({ startMs: 500, endMs: 1500 });
    transportController.play();
    same();
    run(2000, same);
    transportController.setSpeed(0.5);
    same();
    run(3000, same);
    transportController.pause();
    same();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('is the transport exactly, at a Training hold and on from it', () => {
    useSettingsStore.getState().setPlaybackMode('training-right');
    transportController.seek(200);
    transportController.play();
    run(600, same);
    expect(transportController.isWaitingForTraining()).toBe(true);
    key('on', 61);
    same();
    run(300, same);
  });

  it('is the transport exactly, counted in to keep time and to record', async () => {
    useSettingsStore.getState().setPlaybackMode('playalong-right');
    transportController.play();
    expect(heard().countingIn).toBe(true);
    run(4500, same);
    transportController.stop();
    useSettingsStore.getState().setPlaybackMode('simple');
    await transportController.record();
    expect(heard().countingIn).toBe(true);
    run(4500, same);
    key('on', 72);
    run(300, same);
    key('off', 72);
    const { notes } = useTakeStore.getState().take;
    expect(notes).toHaveLength(9);
    expect(transportController.heardNotes(notes)).toBe(notes);
  });
});

describe('what is heard through an output 250 ms behind', () => {
  beforeEach(() => {
    h.delayMs = 250;
  });

  it('stands at the start until the music is heard, then follows it 250 ms behind', () => {
    transportController.seek(500);
    transportController.play();
    // The transport is off at once; nothing has come out, so no key is down.
    expect(heard()).toMatchObject({ state: 'playing', playheadMs: 500, waiting: true });
    run(LEAD_MS + 240);
    expect(heard()).toMatchObject({ playheadMs: 500, waiting: true });
    expect(transportController.getPlayheadMs()).toBeCloseTo(740);
    run(20);
    expect(heard().waiting).toBe(false);
    run(1000, () => {
      expect(heard().playheadMs).toBeCloseTo(transportController.getPlayheadMs() - 250);
    });
  });

  it('plays the last notes out after the transport has stopped at the end', () => {
    transportController.seek(3500);
    transportController.play();
    run(LEAD_MS + 220);
    // The take is over, and parked at its end, with its last note yet to be heard.
    expect(transportController.getState()).toBe('paused');
    expect(transportController.getPlayheadMs()).toBe(3700);
    const seen: number[] = [];
    run(200, () => seen.push(heard().playheadMs));
    expect(heard().state).toBe('playing');
    expect(Math.min(...seen)).toBeLessThan(3520);
    expect(Math.max(...seen)).toBeGreaterThan(3600);
    const told = vi.fn();
    const stop = transportController.subscribeState(told);
    run(100);
    expect(heard()).toMatchObject({ state: 'paused', playheadMs: 3700 });
    // Told once more, for the keys to go up and the frames to stop.
    expect(told).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    stop();
  });

  it('parks where the transport does on a pause, and shows the rest as it is heard', () => {
    transportController.play();
    run(LEAD_MS + 1000);
    transportController.pause();
    const parkedMs = transportController.getPlayheadMs();
    expect(parkedMs).toBe(1000);
    expect(useTakeStore.getState().take.display.playheadMs).toBe(1000);
    expect(heard().state).toBe('playing');
    expect(heard().playheadMs).toBeCloseTo(750);
    run(100);
    expect(heard().playheadMs).toBeCloseTo(850);
    run(160);
    expect(heard()).toMatchObject({ state: 'paused', playheadMs: 1000 });
    expect(transportController.getPlayheadMs()).toBe(1000);
  });

  it('goes at once to where a seek, a scrub or a stop puts the playhead', () => {
    const playAndPause = () => {
      transportController.play();
      run(LEAD_MS + 600);
      transportController.pause();
      expect(heard().state).toBe('playing');
    };
    playAndPause();
    transportController.seek(2000);
    expect(heard()).toMatchObject({ state: 'paused', playheadMs: 2000 });
    playAndPause();
    expect(transportController.beginScrub()).toBe(true);
    expect(heard()).toMatchObject({ state: 'scrubbing', playheadMs: 2600 });
    transportController.setScrubTime(1200);
    expect(heard().playheadMs).toBe(1200);
    transportController.endScrub(1200);
    playAndPause();
    transportController.stop();
    expect(heard().state).toBe('idle');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('asks at a hold as soon as the transport stops for it, while the music before is heard out', () => {
    useSettingsStore.getState().setPlaybackMode('training-right');
    transportController.seek(200);
    transportController.play();
    for (let i = 0; i < 100 && !transportController.isWaitingForTraining(); i += 1) run(STEP_MS);
    // The hold and its target are the transport's: parked on the note, at once.
    expect([...transportController.getTrainingTargets()]).toEqual([61]);
    expect(transportController.getPlayheadMs()).toBe(500);
    expect(heard().state).toBe('playing');
    expect(heard().playheadMs).toBeLessThan(300);
    run(300);
    expect(heard()).toMatchObject({ state: 'paused', playheadMs: 500 });

    // Played, the run goes on 20 ms later, as ever; the view waits to hear it.
    key('on', 61);
    expect(transportController.getState()).toBe('playing');
    expect(heard()).toMatchObject({ state: 'playing', playheadMs: 500, waiting: true });
    run(260);
    expect(heard()).toMatchObject({ playheadMs: 500, waiting: true });
    run(30);
    expect(heard().waiting).toBe(false);
    expect(heard().playheadMs).toBeCloseTo(520);
  });

  it('never steps back or skips when a hold is played before the music reaching it is heard', () => {
    useSettingsStore.getState().setPlaybackMode('training-right');
    transportController.seek(200);
    transportController.play();
    let last = heard().playheadMs;
    const onward = () => {
      const { playheadMs } = heard();
      expect(playheadMs).toBeGreaterThanOrEqual(last);
      expect(playheadMs - last).toBeLessThan(STEP_MS * 2);
      last = playheadMs;
    };
    for (let i = 0; i < 100 && !transportController.isWaitingForTraining(); i += 1) {
      run(STEP_MS, onward);
    }
    run(100, onward);
    key('on', 61);
    run(450, onward);
    expect(last).toBeGreaterThan(600);
  });

  it('comes round a loop when the loop is heard to, a pass at a time', () => {
    transportController.setLoop({ startMs: 500, endMs: 1500 });
    transportController.seek(500);
    transportController.play();
    run(LEAD_MS + 1100);
    // The transport is round; its first pass is still what is heard.
    expect(transportController.getPlayheadMs()).toBeCloseTo(600);
    expect(heard().playheadMs).toBeCloseTo(1350);
    expect(heard().loop).toEqual({ startMs: 500, endMs: 1500 });
    run(200);
    expect(heard().playheadMs).toBeCloseTo(550);
  });

  it('tells a note held into the loop’s first pass from its later ones as each is heard', () => {
    useTakeStore.getState().setPlaybackLoop({ startMs: 500, endMs: 1500 });
    transportController.play(); // from 0, into the loop
    run(LEAD_MS + 1600);
    expect(transportController.getPassStartMs()).toBe(500);
    expect(heard().passStartMs).toBe(0);
    run(200);
    expect(heard().passStartMs).toBe(500);
  });

  it('takes up a new speed when it is heard, without a jump', () => {
    transportController.play();
    run(LEAD_MS + 1000);
    transportController.setSpeed(0.5);
    expect(transportController.clock.rate).toBe(0.5);
    expect(heard().rate).toBe(1);
    expect(heard().playheadMs).toBeCloseTo(750);
    run(240);
    expect(heard().playheadMs).toBeCloseTo(990);
    run(110);
    expect(heard().rate).toBe(0.5);
    expect(heard().playheadMs).toBeCloseTo(1050);
  });

  it('shows a Keep-time count-in’s chord throughout, and sets off when the run is heard', () => {
    useSettingsStore.getState().setPlaybackMode('playalong-right');
    transportController.seek(1000);
    transportController.play();
    const first = heard();
    // The chord to come in on stays lit, though the playhead waits there.
    expect(first).toMatchObject({ playheadMs: 1000, waiting: false, countingIn: true });
    expect(first.countInRemainingMs).toBeCloseTo(transportController.countInRemainingMs() + 250);
    // The falling notes come in by the clock, as far off as they will be heard.
    expect(first.approachMs).toBeCloseTo(1000 - first.countInRemainingMs);
    while (transportController.isCountingIn()) run(STEP_MS);
    expect(heard()).toMatchObject({ playheadMs: 1000, waiting: false, countingIn: true });
    run(300);
    expect(heard().countingIn).toBe(false);
    expect(heard().playheadMs).toBeCloseTo(transportController.getPlayheadMs() - 250);
  });

  it('records where the player’s keys fall on the transport’s clock, whatever the delay', async () => {
    const recorded = async (delayMs: number) => {
      h.delayMs = delayMs;
      useTakeStore.getState().setTake(createEmptyTake({ notes: NOTES, durationMs: 3700 }));
      transportController.seek(500);
      await transportController.record();
      while (transportController.getState() === 'countIn') run(STEP_MS);
      run(700);
      key('on', 72);
      run(200);
      key('off', 72);
      transportController.stop();
      const { notes, display } = useTakeStore.getState().take;
      const { startMs, durationMs } = notes.find((n) => n.midi === 72)!;
      return { startMs, durationMs, playheadMs: display.playheadMs };
    };
    expect(await recorded(250)).toEqual(await recorded(0));
  });

  it('shows a recording’s backing as it is heard, less the notes just played', async () => {
    await transportController.record();
    expect(heard()).toMatchObject({ state: 'countIn', playheadMs: 0, countingIn: true });
    while (transportController.getState() === 'countIn') run(STEP_MS);
    // Under way, with the count-in's last click still to be heard: no key lights.
    expect(heard()).toMatchObject({ state: 'recording', waiting: true, countingIn: true });
    run(1000);
    expect(heard().waiting).toBe(false);
    expect(heard().playheadMs).toBeCloseTo(transportController.getPlayheadMs() - 250);

    key('on', 72);
    run(200);
    key('off', 72);
    // Its key was lit by the press itself: a moment later it would light again.
    const { notes } = useTakeStore.getState().take;
    expect(notes.map((n) => n.midi)).toContain(72);
    const backing = transportController.heardNotes(notes);
    expect(backing).toEqual(NOTES);
    expect(transportController.heardNotes(notes)).toBe(backing);

    // Stopped, the recording is over, and all of the take is shown at rest.
    transportController.stop();
    expect(heard()).toMatchObject({ state: 'idle', waiting: false });
    expect(transportController.heardNotes(notes)).toBe(notes);
  });

  it('waits rather than step back when the delay grows, and catches up when it goes', () => {
    h.delayMs = 30;
    transportController.play();
    run(LEAD_MS + 1000);
    expect(heard().playheadMs).toBeCloseTo(970);
    // Bluetooth headphones take over.
    h.delayMs = 250;
    expect(heard().playheadMs).toBeCloseTo(970);
    run(200, () => expect(heard().playheadMs).toBeCloseTo(970));
    run(120);
    expect(heard().playheadMs).toBeCloseTo(1070);
    h.delayMs = 0;
    expect(heard().playheadMs).toBeCloseTo(1320);
    expect(heard()).toEqual(asItStands());
  });

  it('ends a run by the timer when the audio clock has stopped with it', () => {
    transportController.play();
    run(LEAD_MS + 1000);
    transportController.pause();
    vi.advanceTimersByTime(260); // the page put away, its audio suspended
    expect(heard()).toMatchObject({ state: 'paused', playheadMs: 1000 });
  });

  it('starts afresh on a new audio clock', () => {
    transportController.play();
    run(500);
    expect(transportController.heardAudioTime()).toBeCloseTo(100.25);
    h.now = 0.5;
    expect(transportController.heardAudioTime()).toBeCloseTo(0.25);
  });
});
