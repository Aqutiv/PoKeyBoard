import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEmptyTake } from '@/domain/noteEvents';
import type { NoteEvent, TempoSettings } from '@/domain/takeTypes';
import { MetronomeControls } from '@/features/metronome/MetronomeControls';
import { transportController } from '@/features/transport/transportController';
import type { TransportState } from '@/features/transport/transportMachine';
import { en } from '@/i18n/en';
import { I18nContext } from '@/i18n/i18nContext';
import { useTakeStore } from '@/state/useTakeStore';

function renderControls(): void {
  render(
    <I18nContext.Provider value={{ language: 'en', locale: 'en', m: en }}>
      <MetronomeControls />
    </I18nContext.Provider>,
  );
}

function renderWithTempo(tempo: TempoSettings): HTMLSelectElement {
  useTakeStore.getState().setTempo(tempo);
  renderControls();
  return screen.getByLabelText<HTMLSelectElement>(en.metronome.timeSignatureLabel);
}

function optionValues(select: HTMLSelectElement): string[] {
  return [...select.options].map((option) => option.value);
}

describe('MetronomeControls time signature select', () => {
  afterEach(cleanup);

  it('offers the preset list and selects 3/8 for a take like Für Elise', () => {
    const select = renderWithTempo({
      bpm: 70,
      timeSignature: { numerator: 3, denominator: 8 },
      countInBars: 0,
    });
    expect(select.value).toBe('3/8');
    expect(optionValues(select)).toEqual(['2/2', '2/4', '3/4', '3/8', '4/4', '6/8']);
  });

  it('selects 2/2 for an alla breve take like Moonlight Sonata', () => {
    const select = renderWithTempo({
      bpm: 54,
      timeSignature: { numerator: 2, denominator: 2 },
      countInBars: 0,
    });
    expect(select.value).toBe('2/2');
  });

  it('appends an unlisted signature instead of falling back to the first option', () => {
    const select = renderWithTempo({
      bpm: 120,
      timeSignature: { numerator: 5, denominator: 4 },
      countInBars: 1,
    });
    expect(select.value).toBe('5/4');
    const values = optionValues(select);
    expect(values).toEqual(['2/2', '2/4', '3/4', '3/8', '4/4', '6/8', '5/4']);
    expect(new Set(values).size).toBe(values.length);
  });
});

/** A take of `count` bars of quarter notes at 96 bpm in 4/4 (2500 ms bars). */
function fourFourTake(tempo: Partial<TempoSettings> = {}, bars = 12): void {
  const notes: NoteEvent[] = [];
  for (let beat = 0; beat < bars * 4; beat += 1) {
    notes.push({
      id: `n${beat}`,
      midi: 60,
      startMs: beat * 625,
      durationMs: 600,
      velocity: 0.7,
    });
  }
  useTakeStore.getState().setTake(
    createEmptyTake({
      notes,
      tempo: { bpm: 96, timeSignature: { numerator: 4, denominator: 4 }, countInBars: 1, ...tempo },
    }),
  );
}

function bpmField(): HTMLInputElement {
  return screen.getByLabelText<HTMLInputElement>(en.metronome.bpmLabel);
}

function typeBpm(value: string): void {
  const field = bpmField();
  fireEvent.change(field, { target: { value } });
  fireEvent.blur(field);
}

describe('MetronomeControls tempo editing', () => {
  afterEach(() => {
    cleanup();
    transportController.seek(0);
  });

  it('edits the take’s tempo at the start', () => {
    fourFourTake();
    transportController.seek(0);
    renderControls();

    expect(screen.queryByText(/from bar/)).toBeNull();
    typeBpm('120');

    const { tempo } = useTakeStore.getState().take;
    expect(tempo.bpm).toBe(120);
    expect(tempo.changes).toBeUndefined();
  });

  it('writes a tempo change from the nearest bar line when stopped mid-take', () => {
    fourFourTake();
    transportController.seek(9800); // just shy of bar 5 (10 000 ms)
    renderControls();

    // The hint names the bar the edit will start at.
    expect(screen.getByText(en.metronome.tempoFromBar({ bar: 5 }))).toBeInTheDocument();
    typeBpm('120');

    const { tempo } = useTakeStore.getState().take;
    expect(tempo.bpm).toBe(96); // the opening tempo is untouched
    expect(tempo.changes).toEqual([{ atMs: 10_000, bpm: 120 }]);
    // The playhead parks on that bar line, ready to record the next part.
    expect(transportController.getPlayheadMs()).toBe(10_000);
  });

  it('shows the tempo in force at the playhead, not the opening tempo', () => {
    fourFourTake({ changes: [{ atMs: 10_000, bpm: 120 }] });
    transportController.seek(12_000);
    renderControls();

    expect(bpmField().value).toBe('120');
    expect(useTakeStore.getState().take.tempo.bpm).toBe(96); // still the opening tempo
  });

  it('steps the tempo in force at the playhead', () => {
    fourFourTake({ changes: [{ atMs: 10_000, bpm: 120 }] });
    transportController.seek(10_000);
    renderControls();

    fireEvent.click(screen.getByLabelText(en.metronome.increaseTempo));
    expect(useTakeStore.getState().take.tempo.changes).toEqual([{ atMs: 10_000, bpm: 121 }]);
  });

  it('removes the change when the tempo is set back to the one before it', () => {
    fourFourTake({ changes: [{ atMs: 10_000, bpm: 120 }] });
    transportController.seek(10_000);
    renderControls();

    typeBpm('96');
    expect(useTakeStore.getState().take.tempo.changes).toBeUndefined();
  });

  it('edits the whole take when it has nothing recorded yet', () => {
    useTakeStore.getState().setTake(
      createEmptyTake({
        tempo: { bpm: 96, timeSignature: { numerator: 4, denominator: 4 }, countInBars: 1 },
      }),
    );
    transportController.seek(0);
    renderControls();

    expect(screen.queryByText(/from bar/)).toBeNull();
    typeBpm('132');
    expect(useTakeStore.getState().take.tempo).toMatchObject({ bpm: 132 });
    expect(useTakeStore.getState().take.tempo.changes).toBeUndefined();
  });
});

describe('MetronomeControls while the transport moves', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  /** The take's bar 3 falls at 6040 ms, and the change that opens it is stored 2 ms past. */
  const BAR_3_MS = 6040;
  function movingAt(playheadMs: number, state: TransportState, countingIn = false): void {
    fourFourTake({
      bpm: 480_000 / BAR_3_MS,
      changes: [{ atMs: BAR_3_MS + 2, bpm: 140 }],
    });
    vi.spyOn(transportController, 'getState').mockReturnValue(state);
    vi.spyOn(transportController, 'isCountingIn').mockReturnValue(countingIn);
    vi.spyOn(transportController, 'getPlayheadMs').mockReturnValue(playheadMs);
    renderControls();
  }

  // Held where the music will start, short of the change, which the readout's
  // tenth of a second (6000) is further short of.
  it.each([
    ['a Keep-time run', 'playing', true],
    ['a recording', 'countIn', false],
  ] as const)('shows the tempo %s is counted in at', (_, state, countingIn) => {
    movingAt(BAR_3_MS, state, countingIn);
    expect(bpmField().value).toBe('140');
  });

  it.each([0, 1, 5, 9])('keeps to that tempo as the music sets off, %s ms in', (ms) => {
    movingAt(BAR_3_MS + ms, 'playing');
    expect(bpmField().value).toBe('140');
  });

  it.each(['recording', 'playing'] as const)(
    'keeps to it in the lead-in, the clock not yet where the music starts, %s',
    (state) => {
      vi.spyOn(transportController, 'getPassStartMs').mockReturnValue(BAR_3_MS);
      movingAt(BAR_3_MS - 60, state);
      expect(bpmField().value).toBe('140');
    },
  );

  it('shows the tempo before until the change comes', () => {
    movingAt(BAR_3_MS - 60, 'playing');
    expect(bpmField().value).toBe('79');
  });
});

describe('MetronomeControls beat dots', () => {
  /** Which beats' dots are lit, from 0. */
  const litDots = () =>
    [...document.querySelectorAll('.metronome__dot')].flatMap((dot, beat) =>
      dot.classList.contains('is-active') ? [beat] : [],
    );

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('light while a Keep-time run counts in, the metronome off', () => {
    vi.spyOn(transportController, 'isCountingIn').mockReturnValue(true);
    vi.spyOn(transportController.metronome, 'beatInBarAt').mockReturnValue(2);
    vi.spyOn(transportController.metronome, 'nextBeatAfter').mockReturnValue(null);
    renderControls();

    expect(litDots()).toEqual([2]);
  });

  it('light with the click as it is heard, not as it is made', () => {
    fourFourTake();
    // The click made now is the third beat's; what is heard is a second behind.
    vi.spyOn(transportController, 'isMetronomeOn').mockReturnValue(true);
    vi.spyOn(transportController, 'heardAudioTime').mockReturnValue(9);
    const beatInBarAt = vi
      .spyOn(transportController.metronome, 'beatInBarAt')
      .mockImplementation((audioTime) => (audioTime < 9.5 ? 0 : 2));
    const nextBeatAfter = vi
      .spyOn(transportController.metronome, 'nextBeatAfter')
      .mockReturnValue(null);
    renderControls();
    expect(litDots()).toEqual([0]);
    expect(beatInBarAt).toHaveBeenCalledWith(9);
    expect(nextBeatAfter).toHaveBeenCalledWith(9);
  });

  it('stay on for the last of a count-in, until it has been heard', () => {
    fourFourTake();
    // The recording is under way, and the count-in's last clicks still to come out.
    const now = { ...transportController.getHeard(), state: 'recording' as const };
    const getHeard = vi
      .spyOn(transportController, 'getHeard')
      .mockReturnValue({ ...now, countingIn: true });
    vi.spyOn(transportController.metronome, 'beatInBarAt').mockReturnValue(3);
    vi.spyOn(transportController.metronome, 'nextBeatAfter').mockReturnValue(null);
    renderControls();
    expect(litDots()).toEqual([3]);
    cleanup();
    getHeard.mockReturnValue({ ...now, countingIn: false });
    renderControls();
    expect(litDots()).toEqual([]);
  });
});
