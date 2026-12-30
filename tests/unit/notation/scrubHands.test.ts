import { beforeEach, describe, expect, it, vi } from 'vitest';
import { audioEngine } from '@/audio/AudioEngine';
import { curveDb } from '@/audio/velocityCurve';
import type { KeyCue } from '@/domain/hands';
import { createEmptyTake } from '@/domain/noteEvents';
import type { NoteEvent } from '@/domain/takeTypes';
import {
  PREVIEW_VELOCITY_FLOOR,
  scrubController,
  UNCALIBRATED_PREVIEW_VELOCITY_FLOOR,
} from '@/features/notation/scrubController';
import { transportController } from '@/features/transport/transportController';
import { useTakeStore } from '@/state/useTakeStore';

// The auditions themselves are the engine's business; this is about the
// lights the key bed reads back, and the velocity each note is auditioned at.
vi.mock('@/audio/AudioEngine', () => ({
  audioEngine: {
    scheduleNote: vi.fn(),
    currentTime: 0,
    getOutputLatencyMs: () => 0,
    activeInstrument: { packVersion: 'test-pack' },
    bank: { isCalibrated: vi.fn(() => true) },
  },
}));

function note(id: string, startMs: number, staff: NoteEvent['staff'], velocity = 0.6): NoteEvent {
  return { id, midi: 60, startMs, durationMs: 200, velocity, staff };
}

describe('scrub key lights', () => {
  beforeEach(() => {
    const take = createEmptyTake({
      notes: [note('a', 100, 'bass'), note('b', 400, 'treble')],
      durationMs: 5_000,
    });
    useTakeStore.getState().setTake(take);
    expect(scrubController.begin()).toBe(true);
  });

  it('follows a key that changes hands within one flash', () => {
    scrubController.update(200);
    expect(scrubController.getActiveKeys()).toEqual(
      new Map([[60, { hand: 'left', velocity: 0.6 }]]),
    );
    // The same pitch again from the other staff, well inside the 260ms flash:
    // one key lit either way, so a size check alone would keep it green.
    scrubController.update(500);
    expect(scrubController.getActiveKeys()).toEqual(
      new Map([[60, { hand: 'right', velocity: 0.6 }]]),
    );
    scrubController.end();
  });

  it('follows a key struck again in the same hand at another velocity', () => {
    scrubController.end();
    const take = createEmptyTake({
      notes: [note('soft', 100, 'treble', 0.3), note('loud', 400, 'treble', 0.9)],
      durationMs: 5_000,
    });
    useTakeStore.getState().setTake(take);
    expect(scrubController.begin()).toBe(true);
    try {
      scrubController.update(0);
      scrubController.update(200);
      expect(scrubController.getActiveKeys().get(60)).toEqual({ hand: 'right', velocity: 0.3 });
      // Same key, same hand, inside the first flash: only the velocity tells.
      scrubController.update(500);
      expect(scrubController.getActiveKeys().get(60)).toEqual({ hand: 'right', velocity: 0.9 });
    } finally {
      scrubController.end();
    }
  });

  it('puts the playhead back without a sound when a scrub is called off', () => {
    // A second finger on the score turns the first one's scrub into a pinch.
    const start = transportController.getPlayheadMs();
    const away = start < 250 ? 450 : 50; // across one of the notes either way
    scrubController.update(away);
    expect(transportController.getPlayheadMs()).toBe(away);
    vi.mocked(audioEngine.scheduleNote).mockClear();
    scrubController.cancel(start);
    expect(scrubController.isActive).toBe(false);
    expect(transportController.getPlayheadMs()).toBe(start);
    // Crossing that note again on the way back auditions nothing.
    expect(audioEngine.scheduleNote).not.toHaveBeenCalled();
    expect(scrubController.getActiveKeys().size).toBe(0);
  });
});

describe('scrub auditions', () => {
  /** Whether the stubbed engine's piano plays by a velocity calibration. */
  const playCalibrated = (calibrated: boolean) =>
    vi.mocked(audioEngine.bank.isCalibrated).mockReturnValue(calibrated);

  /** Scrub from the take's start across `notes`, returning each audition's [midi, velocity]. */
  function audition(
    notes: NoteEvent[],
    across: (to: number) => void = (to) => scrubController.update(to),
  ) {
    useTakeStore.getState().setTake(createEmptyTake({ notes, durationMs: 5_000 }));
    expect(scrubController.begin()).toBe(true);
    scrubController.update(0);
    vi.mocked(audioEngine.scheduleNote).mockClear();
    across(900);
    scrubController.end();
    return vi
      .mocked(audioEngine.scheduleNote)
      .mock.calls.map(([event]) => [event.midi, event.velocity]);
  }

  // Soft enough that 85% of it is under either floor.
  const soft: NoteEvent = { id: 'soft', midi: 60, startMs: 100, durationMs: 200, velocity: 0.2 };
  const loud: NoteEvent = { id: 'loud', midi: 64, startMs: 400, durationMs: 200, velocity: 0.9 };

  it('play a soft note at the calibrated floor on a calibrated piano, a louder one at 85%', () => {
    playCalibrated(true);
    expect(audition([soft, loud])).toEqual([
      [60, PREVIEW_VELOCITY_FLOOR],
      [64, 0.9 * 0.85],
    ]);
  });

  it('play a soft note at 0.25 on a piano with its own velocity model, like the Wurlitzer', () => {
    // There the velocity also picks the recording: the calibrated floor, MIDI
    // 64, would swap the pp sample 0.25 plays (MIDI 32) for the mp one.
    playCalibrated(false);
    expect(UNCALIBRATED_PREVIEW_VELOCITY_FLOOR).toBe(0.25);
    expect(audition([soft, loud])).toEqual([
      [60, 0.25],
      [64, 0.9 * 0.85],
    ]);
  });

  it('take a change of piano at once, deciding the floor per audition', () => {
    const later: NoteEvent = { ...soft, id: 'later', midi: 62, startMs: 700 };
    playCalibrated(true);
    const auditioned = audition([soft, later], (to) => {
      scrubController.update(500);
      playCalibrated(false);
      scrubController.update(to);
    });
    expect(auditioned).toEqual([
      [60, PREVIEW_VELOCITY_FLOOR],
      [62, UNCALIBRATED_PREVIEW_VELOCITY_FLOOR],
    ]);
    playCalibrated(true);
  });

  it('light a note written but not played, and audition nothing for it', () => {
    playCalibrated(true);
    const silent: NoteEvent = { ...soft, id: 'silent', velocity: 0, staff: 'treble' };
    let lit: ReadonlyMap<number, KeyCue> = new Map();
    const auditioned = audition([silent], (to) => {
      scrubController.update(to);
      lit = scrubController.getActiveKeys();
    });
    expect(auditioned).toEqual([]);
    expect(lit).toEqual(new Map([[60, { hand: 'right', velocity: 0 }]]));
  });

  it('light a key at the velocity the take plays it at, not the audition floor', () => {
    playCalibrated(true);
    let lit: ReadonlyMap<number, KeyCue> = new Map();
    const auditioned = audition([soft], (to) => {
      scrubController.update(to);
      lit = scrubController.getActiveKeys();
    });
    expect(auditioned).toEqual([[60, PREVIEW_VELOCITY_FLOOR]]);
    expect(lit.get(60)?.velocity).toBe(0.2);
  });

  it('light the louder of two copies crossed together, either way across them', () => {
    playCalibrated(true);
    const first: NoteEvent = { ...loud, id: 'a', velocity: 0.9 };
    const second: NoteEvent = { ...loud, id: 'b', velocity: 0.7 };
    let forward: KeyCue | undefined;
    audition([first, second], (to) => {
      scrubController.update(to);
      forward = scrubController.getActiveKeys().get(64);
    });
    expect(forward?.velocity).toBe(0.9);
    let backward: KeyCue | undefined;
    audition([second, first], (to) => {
      scrubController.update(to);
      scrubController.update(0);
      backward = scrubController.getActiveKeys().get(64);
    });
    expect(backward?.velocity).toBe(0.9);
  });

  it('audition the louder of two copies of a key last, whichever is stored first', () => {
    playCalibrated(true);
    const first: NoteEvent = { ...loud, id: 'a', velocity: 0.9 };
    const second: NoteEvent = { ...loud, id: 'b', velocity: 0.7 };
    const softThenLoud = [
      [64, 0.7 * 0.85],
      [64, 0.9 * 0.85],
    ];
    expect(audition([first, second])).toEqual(softThenLoud);
    // And the same crossing them backward.
    const back = audition([first, second], (to) => {
      scrubController.update(to);
      vi.mocked(audioEngine.scheduleNote).mockClear();
      scrubController.update(0);
    });
    expect(back).toEqual(softThenLoud);
  });

  it('keep the floor as loud as it was before the grands were calibrated', () => {
    // 0.25 then, heard 4.1 dB under the computer keyboard's velocity on the
    // two grands; on the calibrated curve that takes about 0.51.
    expect(curveDb(PREVIEW_VELOCITY_FLOOR)).toBeCloseTo(-4.1, 9);
    expect(PREVIEW_VELOCITY_FLOOR).toBeCloseTo(0.506, 3);
  });
});
