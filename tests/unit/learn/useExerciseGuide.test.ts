import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { audioEngine, type InputNoteEvent } from '@/audio/AudioEngine';
import type { ExerciseSpec } from '@/features/learn/exerciseSpec';
import { useExercise } from '@/features/learn/useExercise';

const LINE: ExerciseSpec = { kind: 'sequence', pitchClasses: [0, 2, 4, 5] };
const FIND: ExerciseSpec = { kind: 'pitchClass', pitchClass: 0 };

let tap: (midi: number) => void;

beforeEach(() => {
  vi.useFakeTimers();
  const inputs = new Set<(event: InputNoteEvent) => void>();
  vi.spyOn(audioEngine, 'subscribeInput').mockImplementation((listener) => {
    inputs.add(listener);
    return () => inputs.delete(listener);
  });
  vi.spyOn(audioEngine, 'subscribeSustain').mockReturnValue(() => undefined);
  vi.spyOn(audioEngine, 'getActiveNotes').mockReturnValue(new Set());
  tap = (midi) =>
    act(() => {
      for (const listener of [...inputs]) {
        listener({ type: 'on', midi, velocity: 0.7, audioTime: 0, sourceId: 'test' });
        listener({ type: 'off', midi, audioTime: 0, sourceId: 'test' });
      }
    });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

describe('the guide light', () => {
  it('leaves a new step dark while it is read, then helps', () => {
    const { result } = renderHook(() => useExercise(LINE));
    wait(14_900);
    expect(result.current.guideOn).toBe(false);
    wait(200);
    expect(result.current.guideOn).toBe(true);
  });

  it('lights on the first wrong key of a line, for one key only', () => {
    const { result } = renderHook(() => useExercise(LINE));
    tap(60);
    expect(result.current.guideOn).toBe(false);
    tap(66);
    expect(result.current.guideOn).toBe(true);
    // Played, whatever the line made of the slip: the next key is not lit.
    tap(60);
    tap(62);
    expect(result.current.guideOn).toBe(false);
  });

  it('lights after five seconds stuck in a line, and goes out on the way on', () => {
    const { result } = renderHook(() => useExercise(LINE));
    tap(60);
    wait(4_900);
    expect(result.current.guideOn).toBe(false);
    wait(200);
    expect(result.current.guideOn).toBe(true);
    tap(62);
    expect(result.current.guideOn).toBe(false);
  });

  it('gives a key to find longer: two wrong keys, or ten seconds', () => {
    const { result } = renderHook(() => useExercise(FIND));
    tap(62);
    expect(result.current.guideOn).toBe(false);
    wait(9_900);
    expect(result.current.guideOn).toBe(false);
    wait(200);
    expect(result.current.guideOn).toBe(true);

    const other = renderHook(() => useExercise(FIND));
    tap(62);
    tap(64);
    expect(other.result.current.guideOn).toBe(true);
    tap(60);
    expect(other.result.current.guideOn).toBe(false);
  });

  it('starts the wait afresh when the line is tried again', () => {
    const { result } = renderHook(() => useExercise(LINE));
    tap(60);
    wait(5_100);
    expect(result.current.guideOn).toBe(true);
    tap(62);
    act(() => result.current.reset());
    // One note in, where the last attempt got stuck: this one has not.
    tap(60);
    expect(result.current.guideOn).toBe(false);
    wait(5_100);
    expect(result.current.guideOn).toBe(true);
  });

  it('waits out a demo: listening is not being stuck', () => {
    const { result, rerender } = renderHook(
      ({ listening }) => useExercise(LINE, undefined, { listening }),
      { initialProps: { listening: true } },
    );
    wait(20_000);
    expect(result.current.guideOn).toBe(false);
    rerender({ listening: false });
    expect(result.current.guideOn).toBe(false);
    wait(15_100);
    expect(result.current.guideOn).toBe(true);
  });
});

describe('the stars a line earns', () => {
  const EIGHT: ExerciseSpec = { kind: 'sequence', pitchClasses: [0, 2, 4, 5, 7, 9, 11, 0] };
  const SCALE = [60, 62, 64, 65, 67, 69, 71, 72];

  it('is three for a clean one, and nothing until it is done', () => {
    const { result } = renderHook(() => useExercise(EIGHT));
    for (const midi of SCALE.slice(0, 7)) tap(midi);
    expect(result.current.stars).toBeNull();
    tap(72);
    expect(result.current.stars).toBe(3);
    act(() => result.current.reset());
    expect(result.current.stars).toBeNull();
  });

  it('counts a note once, however often it slipped and whatever lit it', () => {
    const { result } = renderHook(() => useExercise(EIGHT));
    tap(60);
    // Three wrong keys, and the guide light they bring: one note's trouble.
    for (const midi of [61, 63, 66]) tap(midi);
    expect(result.current.guideOn).toBe(true);
    for (const midi of SCALE.slice(1)) tap(midi);
    expect(result.current.stars).toBe(2);
  });

  it('counts a note the guide lit, though no key was wrong', () => {
    const { result } = renderHook(() => useExercise(EIGHT));
    tap(60);
    wait(5_100);
    tap(62);
    wait(5_100);
    for (const midi of SCALE.slice(2)) tap(midi);
    // Two of eight is past one in five.
    expect(result.current.stars).toBe(1);
  });

  it('does not charge for a light that came while the step was being read', () => {
    const { result } = renderHook(() => useExercise(EIGHT));
    wait(16_000);
    expect(result.current.guideOn).toBe(true);
    for (const midi of SCALE) tap(midi);
    expect(result.current.stars).toBe(3);
    // Where one key is the whole question, the light was the answer.
    const find = renderHook(() => useExercise(FIND));
    wait(16_000);
    tap(60);
    expect(find.result.current.stars).toBe(2);
  });

  it('charges every note played with "Show me" on', () => {
    const { result } = renderHook(() => useExercise(EIGHT, undefined, { hinted: true }));
    for (const midi of SCALE) tap(midi);
    expect(result.current.stars).toBe(1);
  });

  it('has nothing to charge where any key will do', () => {
    const any: ExerciseSpec = { kind: 'distinctKeys', count: 2 };
    const { result } = renderHook(() => useExercise(any, undefined, { hinted: true }));
    tap(60);
    wait(11_000);
    tap(62);
    expect(result.current.stars).toBe(3);
  });
});
