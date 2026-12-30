import { useCallback, useSyncExternalStore } from 'react';
import { subscribeFrame } from '@/app/frameClock';
import type { HeardTransport } from '@/features/transport/heardRuns';
import { transportController } from '@/features/transport/transportController';
import type { TransportState } from '@/features/transport/transportMachine';

const subscribe = (onStoreChange: () => void) => transportController.subscribeState(onStoreChange);

export function useTransportState(): TransportState {
  return useSyncExternalStore(subscribe, () => transportController.getState());
}

/** Playback is holding for the user to play the keys training has lit. */
export function useTrainingWaiting(): boolean {
  return useSyncExternalStore(subscribe, () => transportController.isWaitingForTraining());
}

/** A Keep-time run is counting the player in, the playhead held at its start. */
export function useCountingIn(): boolean {
  return useSyncExternalStore(subscribe, () => transportController.isCountingIn());
}

export function useMetronomeOn(): boolean {
  return useSyncExternalStore(subscribe, () => transportController.isMetronomeOn());
}

/** The readout's resolution: tenths, so it changes ten times a second at most. */
const PLAYHEAD_TICK_MS = 100;

/** Quantized so the snapshot is stable between ticks (uSES contract). */
const quantized = (ms: number) => Math.round(ms / PLAYHEAD_TICK_MS) * PLAYHEAD_TICK_MS;

/** The transport states whose playhead moves. */
const moves = (state: TransportState) =>
  state === 'playing' || state === 'recording' || state === 'countIn';

/** Renders when `read` gives something else, looked at on every frame while `moving`. */
function useMoving<T>(moving: boolean, read: () => T): T {
  const subscribeMoving = useCallback(
    (onStoreChange: () => void) => {
      const unsubscribe = transportController.subscribeState(onStoreChange);
      const stopFrames = moving ? subscribeFrame(onStoreChange) : null;
      return () => {
        unsubscribe();
        stopFrames?.();
      };
    },
    [moving],
  );
  return useSyncExternalStore(subscribeMoving, read);
}

/**
 * What `select` makes of the music as the player hears it (`HeardTransport`),
 * rendering only when that changes. For what shows them where they are;
 * `usePlayhead` is for what a control is about to act on. `select` should
 * return a primitive.
 */
export function useHeard<T>(select: (heard: HeardTransport) => T): T {
  const moving = useSyncExternalStore(subscribe, () => moves(transportController.getHeard().state));
  return useMoving(moving, () => select(transportController.getHeard()));
}

/**
 * The playhead for text readouts and sliders, as it is heard, read on the
 * frame clock and quantized to a tenth of a second, so React renders only when
 * the readout would change. Smooth motion (the score playhead) reads the
 * transport in its own rAF loop instead of going through React state.
 */
export function usePlayheadMs(): number {
  return useHeard(readoutMs);
}

const readoutMs = (heard: HeardTransport) => quantized(heard.playheadMs);

/**
 * What `select` makes of the transport's own playhead, to a tenth of a second,
 * rendering only when that changes: a control that needs only whether the
 * playhead is at the start is not rendered ten times a second for a value it
 * does not show. `select` should return a primitive.
 */
export function usePlayhead<T>(select: (playheadMs: number) => T): T {
  const moving = moves(useTransportState());
  return useMoving(moving, () => select(quantized(transportController.getPlayheadMs())));
}
