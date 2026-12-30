import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { audioEngine } from '@/audio/AudioEngine';
import { playPhrase, stopDemo } from '@/features/learn/demo';
import type { LearnPhrase } from '@/features/learn/types';

const PHRASE: LearnPhrase = {
  bpm: 60,
  timeSignature: { numerator: 4, denominator: 4 },
  events: [
    [0, 'C4', 1],
    [1, 'E4', 1],
  ],
};

let schedule: ReturnType<typeof vi.spyOn>;
let cancel: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.spyOn(audioEngine, 'currentTime', 'get').mockReturnValue(10);
  vi.spyOn(audioEngine, 'unlockFromUserGesture').mockResolvedValue(undefined);
  vi.spyOn(audioEngine, 'ensurePlayableRange').mockResolvedValue(undefined);
  schedule = vi.spyOn(audioEngine, 'scheduleNote').mockImplementation(() => undefined);
  cancel = vi.spyOn(audioEngine, 'cancelPending').mockImplementation(() => undefined);
});

afterEach(() => vi.restoreAllMocks());

describe('playPhrase', () => {
  it('says what it scheduled and when, so the keys can light with the sound', async () => {
    const demo = await playPhrase(PHRASE, { startAtAudioTime: 12 });
    expect(demo).toMatchObject({ phrase: PHRASE, startAudioTime: 12, remainingMs: 4_000 });
    expect(demo?.notes.map((note) => note.midi)).toEqual([60, 64]);
    expect(schedule).toHaveBeenCalledTimes(2);
  });

  it('never starts in the past, however long the notes took to load', async () => {
    const demo = await playPhrase(PHRASE, { startAtAudioTime: 9 });
    expect(demo?.startAudioTime).toBeGreaterThan(10);
  });

  it('is heard, and so lit, later by the delay of the player’s headphones', async () => {
    vi.spyOn(audioEngine, 'getOutputLatencyMs').mockReturnValue(250);
    const demo = await playPhrase(PHRASE, { startAtAudioTime: 12 });
    expect(demo).toMatchObject({ startAudioTime: 12.25, remainingMs: 4_250 });
    // The sound itself stays on the beat it was asked for.
    expect(schedule.mock.calls.map((call: unknown[]) => call[1])).toEqual([12, 13]);
  });

  it('schedules nothing once the lesson has moved on', async () => {
    const controller = new AbortController();
    const demo = playPhrase(PHRASE, { signal: controller.signal });
    controller.abort();
    expect(await demo).toBeNull();
    expect(schedule).not.toHaveBeenCalled();
  });
});

describe('stopDemo', () => {
  it('calls off the demo’s notes to come, and nobody else’s', () => {
    stopDemo();
    expect(cancel).toHaveBeenCalledWith('learn', 10);
  });
});
