import { readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { describe, expect, it, vi } from 'vitest';
import { extractMusicXmlText } from '@/domain/mxlContainer';
import { musicXmlToTake } from '@/domain/musicXmlImport';
import type { TempoMap } from '@/domain/tempoMap';
import { createBeatTempoMap, createTakeTempoMap } from '@/domain/tempoMap';
import type { Take } from '@/domain/takeTypes';
import { LIBRARY_TRACKS } from '@/features/library/catalog';
import { CLASSIC_SCORES } from '@/features/library/classicsManifest';
import { SCORE_PACK_PATH } from '@/features/library/scoreLoader';
import { buildLibraryTake } from '@/features/library/trackBuilder';

/** The importer's own tempo map, in quarters, before a take rounds it to milliseconds. */
const imported = vi.hoisted((): { map: TempoMap | null } => ({ map: null }));
vi.mock('@/domain/importedTake', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/domain/importedTake')>();
  return {
    ...actual,
    buildImportedTake: (...args: Parameters<typeof actual.buildImportedTake>) => {
      imported.map = args[0].tempoMap;
      return actual.buildImportedTake(...args);
    },
  };
});

/**
 * Bars a take reads in another tempo than its source writes there. A mark opens
 * the bar whose line it is on, one bar later than that if it stands inside; a
 * hundredth of a quarter allows for a score whose own bars are a tick too long.
 */
function misreadBars(take: Take, source: TempoMap): string[] {
  const { numerator, denominator } = take.tempo.timeSignature;
  const quartersPerBar = (numerator * 4) / denominator;
  const bars = createTakeTempoMap(take.tempo).measureSpans(take.durationMs, 1);
  return bars.flatMap(({ index, bpm }) => {
    const written = source.segments.findLast(
      (mark) => mark.startBeat <= (index > 0 ? index * quartersPerBar + 0.01 : 0),
    )?.bpm;
    return bpm === written ? [] : [`bar ${index + 1}: written ${written}, read ${bpm}`];
  });
}

describe('tempo marks across the library', () => {
  it.each(LIBRARY_TRACKS)('$trackId opens every bar in the tempo written there', (track) => {
    const { denominator } = track.timeSignature;
    const source = createBeatTempoMap(track.bpm, track.timeSignature, track.tempoChanges);
    const inQuarters = {
      ...source,
      segments: source.segments.map((mark) => ({
        ...mark,
        startBeat: (mark.startBeat * 4) / denominator,
      })),
    };
    expect(misreadBars(buildLibraryTake(track), inQuarters)).toEqual([]);
  });

  it.each(CLASSIC_SCORES)('$file opens every bar in the tempo written there', ({ file }) => {
    const bytes = readFileSync(path.resolve(process.cwd(), 'public', SCORE_PACK_PATH, file));
    const take = musicXmlToTake(extractMusicXmlText(new Uint8Array(bytes)), file);
    expect(misreadBars(take, imported.map as TempoMap)).toEqual([]);
  });
});
