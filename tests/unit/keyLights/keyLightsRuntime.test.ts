import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyTake } from '@/domain/noteEvents';
import type { NoteEvent } from '@/domain/takeTypes';
import { keyLightsController } from '@/features/keyLights/keyLightsRuntime';
import type { HeardTransport } from '@/features/transport/heardRuns';
import { transportController } from '@/features/transport/transportController';
import { useSettingsStore } from '@/state/useSettingsStore';
import { useTakeStore } from '@/state/useTakeStore';

/** C4, D4 and E4, three seconds apart, for the right hand. */
const NOTES: NoteEvent[] = [60, 62, 64].map((midi, i) => ({
  id: `n${midi}`,
  midi,
  startMs: i * 3000,
  durationMs: 500,
  velocity: 0.7,
  staff: 'treble',
}));

/** The transport plays at `playedMs`, and `heard` of it is what comes out. */
function playing(playedMs: number, heard: Partial<HeardTransport>): void {
  vi.spyOn(transportController, 'getState').mockReturnValue('playing');
  vi.spyOn(transportController, 'getPlayheadMs').mockReturnValue(playedMs);
  const now = transportController.getHeard();
  vi.spyOn(transportController, 'getHeard').mockReturnValue({ ...now, ...heard });
}

const lit = (keys: ReadonlyMap<number, unknown>) => [...keys.keys()];

describe('the light-up keyboard’s scene through an output that keeps the sound back', () => {
  beforeEach(() => {
    useTakeStore.getState().setTake(createEmptyTake({ notes: NOTES, durationMs: 6500 }));
    transportController.seek(0);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    useSettingsStore.getState().setPlaybackMode('simple');
  });

  it('lights the take’s keys by what is heard', () => {
    playing(3100, { playheadMs: 2850 });
    expect(lit(keyLightsController.scene().cues)).toEqual([]);
    vi.restoreAllMocks();
    playing(3300, { playheadMs: 3050 });
    expect(lit(keyLightsController.scene().cues)).toEqual([62]);
  });

  it('shows what is coming by what is heard, where the player keeps time with it', () => {
    useSettingsStore.getState().setPlaybackMode('playalong-right');
    // D4 has been played, and is still to be heard: it is what comes next.
    playing(3100, { playheadMs: 2850 });
    expect(lit(keyLightsController.scene().coming)).toEqual([62]);
  });

  it('counts the delay into how far off the first note is as a run counts in', () => {
    useSettingsStore.getState().setPlaybackMode('playalong-right');
    const from = { playheadMs: 2900, countingIn: true };
    // D4 falls 100 ms into the run, and lights once it is two seconds away.
    playing(2900, { ...from, countInRemainingMs: 1950 });
    expect(lit(keyLightsController.scene().coming)).toEqual([]);
    vi.restoreAllMocks();
    playing(2900, { ...from, countInRemainingMs: 1850 });
    expect(lit(keyLightsController.scene().coming)).toEqual([62]);
  });

  it('keeps to the transport for music that waits, whose hold comes when it stops', () => {
    useSettingsStore.getState().setPlaybackMode('training-right');
    playing(2900, { playheadMs: 900 });
    expect(lit(keyLightsController.scene().coming)).toEqual([62]);
    // Held there, with C4's end still being heard: D4 is asked for at once.
    vi.spyOn(transportController, 'getState').mockReturnValue('paused');
    vi.spyOn(transportController, 'getPlayheadMs').mockReturnValue(3000);
    vi.spyOn(transportController, 'getTrainingTargets').mockReturnValue(new Set([62]));
    expect(lit(keyLightsController.scene().targets)).toEqual([62]);
  });
});
