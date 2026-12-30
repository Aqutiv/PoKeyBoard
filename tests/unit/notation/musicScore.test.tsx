import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyTake } from '@/domain/noteEvents';
import type { NoteEvent } from '@/domain/takeTypes';
import { MusicScore } from '@/features/notation/MusicScore';
import { transportController } from '@/features/transport/transportController';
import { en } from '@/i18n/en';
import { I18nContext } from '@/i18n/i18nContext';
import { useTakeStore } from '@/state/useTakeStore';

/**
 * The loop shaded by each frame the score drew, one entry per drawn frame — the
 * whole score, or (standing still) its base layer, which ghosts are drawn over.
 */
const h = vi.hoisted(() => ({ drawnLoops: [] as unknown[], playheads: [] as number[] }));

vi.mock('@/features/notation/scoreRenderer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/notation/scoreRenderer')>()),
  drawScore: (_ctx: unknown, _view: unknown, input: { loop?: unknown; playheadMs: number }) => {
    h.drawnLoops.push(input.loop ?? null);
    h.playheads.push(input.playheadMs);
  },
  drawScoreBase: (_ctx: unknown, _view: unknown, input: { loop?: unknown; playheadMs: number }) => {
    h.drawnLoops.push(input.loop ?? null);
    h.playheads.push(input.playheadMs);
  },
  drawScoreOverlay: () => {},
}));

/** Animation frames wait here until a test runs them. */
let frames: FrameRequestCallback[] = [];

function frame(): void {
  const due = frames;
  frames = [];
  for (const callback of due) callback(performance.now());
}

describe('MusicScore', () => {
  beforeEach(() => {
    h.drawnLoops = [];
    h.playheads = [];
    frames = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
      frames.push(callback),
    );
    vi.stubGlobal('cancelAnimationFrame', () => {});
    // jsdom lays nothing out, so the score is given a size to draw at.
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe(): void {}
        disconnect(): void {}
      },
    );
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(800);
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(400);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      setTransform: () => {},
      clearRect: () => {},
      drawImage: () => {},
    } as unknown as CanvasRenderingContext2D);
    const notes: NoteEvent[] = [{ id: 'a', midi: 60, startMs: 0, durationMs: 400, velocity: 0.7 }];
    useTakeStore.getState().setTake(createEmptyTake({ notes, durationMs: 4000 }));
    transportController.seek(0);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('shows a loop set or cleared while stopped on the very next frame', () => {
    render(
      <I18nContext.Provider value={{ language: 'en', locale: 'en', m: en }}>
        <MusicScore />
      </I18nContext.Provider>,
    );
    frame();
    frame(); // nothing has changed, so nothing is drawn again
    expect(h.drawnLoops).toEqual([null]);

    // Set on the take itself, not through the transport, so nothing but the
    // loop changing can wake the score to draw it.
    act(() => useTakeStore.getState().setPlaybackLoop({ startMs: 1000, endMs: 2000 }));
    frame();
    expect(h.drawnLoops).toEqual([null, { startMs: 1000, endMs: 2000 }]);

    act(() => useTakeStore.getState().setPlaybackLoop(null));
    frame();
    expect(h.drawnLoops).toEqual([null, { startMs: 1000, endMs: 2000 }, null]);
  });

  it('draws its playhead where the sound is, and on until the last of a run is heard', () => {
    render(
      <I18nContext.Provider value={{ language: 'en', locale: 'en', m: en }}>
        <MusicScore />
      </I18nContext.Provider>,
    );
    frame();
    // The transport has stopped at 1000, with the sound still on its way there.
    transportController.seek(1000);
    const heard = { ...transportController.getHeard(), state: 'playing' as const, playheadMs: 700 };
    const getHeard = vi.spyOn(transportController, 'getHeard').mockImplementation(() => heard);
    frame();
    heard.playheadMs = 850;
    frame();
    getHeard.mockRestore();
    frame();
    frame();
    expect(h.playheads).toEqual([0, 700, 850, 1000]);
  });

  it('lets its scrub go when it goes away mid-fling', () => {
    // jsdom has no pointer capture; the score only asks for it.
    HTMLElement.prototype.setPointerCapture = () => {};
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    try {
      const { container } = render(
        <I18nContext.Provider value={{ language: 'en', locale: 'en', m: en }}>
          <MusicScore />
        </I18nContext.Provider>,
      );
      frame();
      const canvas = container.querySelector('canvas') as HTMLCanvasElement;
      fireEvent.pointerDown(canvas, { pointerId: 1, isPrimary: true, clientX: 400 });
      now += 10;
      fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 300 });
      now += 10;
      fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 300 });
      // Flung: the score coasts on, still scrubbing, as the Play page switches away.
      expect(transportController.getState()).toBe('scrubbing');
      cleanup();
      expect(transportController.getState()).toBe('idle');
    } finally {
      delete (HTMLElement.prototype as Partial<HTMLElement>).setPointerCapture;
    }
  });
});
