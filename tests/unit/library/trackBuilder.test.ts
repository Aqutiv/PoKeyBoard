import { describe, expect, it } from 'vitest';
import {
  buildLibraryTake,
  type LibraryTrackDef,
  type PedalPress,
} from '@/features/library/trackBuilder';

/** Four bars of 3/4 with a beat to the second, and only the pedal to vary. */
function pedalled(
  pedal: LibraryTrackDef['pedal'],
  tempoChanges?: LibraryTrackDef['tempoChanges'],
): readonly (readonly [atMs: number, down: boolean])[] {
  const take = buildLibraryTake({
    trackId: 'pedal-study',
    title: 'Pedal Study',
    composer: 'PoKeyBoard',
    folder: 'originals',
    descriptionKey: 'aBeautifulDay',
    bpm: 60,
    timeSignature: { numerator: 3, denominator: 4 },
    ...(pedal === undefined ? {} : { pedal }),
    ...(tempoChanges === undefined ? {} : { tempoChanges }),
    events: [[0, 'C4', 12]],
  });
  return take.pedalEvents.map((event) => [event.atMs, event.down] as const);
}

describe('library track pedalling', () => {
  it('leaves a track dry unless it asks for the pedal', () => {
    expect(pedalled(undefined)).toEqual([]);
    expect(pedalled('none')).toEqual([]);
    expect(pedalled([])).toEqual([]);
  });

  it('presses once a bar, and lifts just before the next', () => {
    expect(pedalled('bar').slice(0, 4)).toEqual([
      [0, true],
      [2960, false],
      [3000, true],
      [5960, false],
    ]);
  });

  it('presses where a list says to, and nowhere else', () => {
    const presses: PedalPress[] = [
      // Up for the third beat.
      [0, 2],
      // The second bar is dry; the third changes on its last beat.
      [6, 2],
      [8, 1],
    ];
    expect(pedalled(presses)).toEqual([
      [0, true],
      [1960, false],
      [6000, true],
      [7960, false],
      [8000, true],
      [8960, false],
    ]);
  });

  it('counts a press in beats, whatever the tempo does under it', () => {
    // Twice as fast from the second bar: the press that spans the change is
    // two beats at each speed, and the one after it is all at the new one.
    expect(
      pedalled(
        [
          [1, 4],
          [6, 3],
        ],
        [[3, 120]],
      ),
    ).toEqual([
      [1000, true],
      [3960, false],
      [4500, true],
      [5960, false],
    ]);
  });

  it('drops a press too short to sound, rather than lift before it lands', () => {
    // 0.04 of a second is all lift.
    expect(pedalled([[0, 0.04]])).toEqual([]);
  });
});
