import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { frameSubscriberCount } from '@/app/frameClock';
import { useHeard, usePlayhead, usePlayheadMs } from '@/app/hooks/useTransport';
import { createEmptyTake } from '@/domain/noteEvents';
import { transportController } from '@/features/transport/transportController';
import { useTakeStore } from '@/state/useTakeStore';

describe('reading the transport as it is heard', () => {
  beforeEach(() => {
    const notes = [{ id: 'a', midi: 60, startMs: 0, durationMs: 4000, velocity: 0.7 }];
    useTakeStore.getState().setTake(createEmptyTake({ notes, durationMs: 4000 }));
    transportController.seek(0);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('follows the frames until the last of a run is heard, though the transport has stopped', () => {
    act(() => transportController.seek(2000));
    const heard = {
      ...transportController.getHeard(),
      state: 'playing' as const,
      playheadMs: 1760,
    };
    const getHeard = vi.spyOn(transportController, 'getHeard').mockImplementation(() => heard);
    const readout = renderHook(() => usePlayheadMs());
    const rate = renderHook(() => useHeard(({ rate: r }) => r));
    // To the tenth of a second the readout shows.
    expect(readout.result.current).toBe(1800);
    expect(rate.result.current).toBe(1);
    expect(frameSubscriberCount()).toBe(2);

    getHeard.mockRestore();
    act(() => transportController.seek(2000)); // the transport tells of the change
    expect(readout.result.current).toBe(2000);
    expect(frameSubscriberCount()).toBe(0);
  });

  it('gives what a control acts on from the transport itself', () => {
    act(() => transportController.seek(2000));
    const heard = { ...transportController.getHeard(), playheadMs: 1760 };
    vi.spyOn(transportController, 'getHeard').mockReturnValue(heard);
    expect(renderHook(() => usePlayhead((ms) => ms)).result.current).toBe(2000);
  });
});
