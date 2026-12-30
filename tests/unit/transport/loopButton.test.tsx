import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEmptyTake } from '@/domain/noteEvents';
import type { NoteEvent } from '@/domain/takeTypes';
import { LoopButton } from '@/features/transport/LoopButton';
import { transportController } from '@/features/transport/transportController';
import { en } from '@/i18n/en';
import { I18nContext } from '@/i18n/i18nContext';
import { useTakeStore } from '@/state/useTakeStore';

/** Eight quarter notes at 120 bpm: a beat every half second. */
const NOTES: NoteEvent[] = Array.from({ length: 8 }, (_, i) => ({
  id: `n${i}`,
  midi: 60 + i,
  startMs: i * 500,
  durationMs: 400,
  velocity: 0.7,
}));

describe('LoopButton', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    transportController.setLoop(null);
  });

  it('marks the passage as it is heard, where the transport is already a beat further on', () => {
    useTakeStore.getState().setTake(createEmptyTake({ notes: NOTES, durationMs: 3900 }));
    transportController.setLoop(null);
    render(
      <I18nContext.Provider value={{ language: 'en', locale: 'en', m: en }}>
        <LoopButton disabled={false} />
      </I18nContext.Provider>,
    );
    const heard = { ...transportController.getHeard(), state: 'playing' as const };
    vi.spyOn(transportController, 'getHeard').mockImplementation(() => heard);
    const played = vi.spyOn(transportController, 'getPlayheadMs');
    heard.playheadMs = 1040;
    played.mockReturnValue(1290);
    fireEvent.click(screen.getByRole('button', { name: en.transport.loopStart }));
    heard.playheadMs = 2030;
    played.mockReturnValue(2280);
    fireEvent.click(screen.getByRole('button'));
    expect(useTakeStore.getState().take.display.loop).toEqual({ startMs: 1000, endMs: 2000 });
  });
});
