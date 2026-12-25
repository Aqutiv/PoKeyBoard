import { readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { describe, expect, it, vi } from 'vitest';
import { extractMusicXmlText } from '@/domain/mxlContainer';
import { musicXmlToTake } from '@/domain/musicXmlImport';
import type { TempoMap } from '@/domain/tempoMap';
import {
  beatStartedOn,
  createBeatTempoMap,
  createTakeTempoMap,
  openingBeatMsAt,
} from '@/domain/tempoMap';
import type { Take } from '@/domain/takeTypes';
import { LIBRARY_TRACKS } from '@/features/library/catalog';
import { CLASSIC_SCORES } from '@/features/library/classicsManifest';
import { SCORE_PACK_PATH } from '@/features/library/scoreLoader';
import { buildLibraryTake } from '@/features/library/trackBuilder';
import { beatDurationMs } from '@/utils/timing';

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
 * The tempo a source, its marks in quarters, writes at `quarter`. A hundredth of
 * a quarter allows for a score whose own bars are a tick too long.
 */
function writtenAt(source: TempoMap, quarter: number): number | undefined {
  return source.segments.findLast((mark) => mark.startBeat <= (quarter > 0 ? quarter + 0.01 : 0))
    ?.bpm;
}

/**
 * Bars a take reads in another tempo than its source writes there. A mark opens
 * the bar whose line it is on, one bar later than that if it stands inside.
 */
function misreadBars(take: Take, source: TempoMap): string[] {
  const { numerator, denominator } = take.tempo.timeSignature;
  const quartersPerBar = (numerator * 4) / denominator;
  const bars = createTakeTempoMap(take.tempo).measureSpans(take.durationMs, 1);
  return bars.flatMap(({ index, bpm }) => {
    const written = writtenAt(source, index * quartersPerBar);
    return bpm === written ? [] : [`bar ${index + 1}: written ${written}, read ${bpm}`];
  });
}

/**
 * Beats a take is counted in to at another tempo than its source writes there,
 * or that a run then starts beside rather than on, from the whole millisecond a
 * loop marked on the beat starts at.
 */
function miscountedBeats(take: Take, source: TempoMap): string[] {
  const { timeSignature } = take.tempo;
  const { numerator, denominator } = timeSignature;
  const map = createTakeTempoMap(take.tempo);
  const wrong: string[] = [];
  for (let beat = 0; map.msAtBeat(beat) <= take.durationMs; beat += 1) {
    const written = writtenAt(source, (beat * 4) / denominator) ?? 0;
    const startMs = Math.round(map.msAtBeat(beat));
    const counted = openingBeatMsAt(map, timeSignature, startMs);
    const onBeat = beatStartedOn(map, timeSignature, startMs) === beat;
    if (onBeat && Math.abs(counted - beatDurationMs(written, timeSignature)) < 1e-6) continue;
    wrong.push(
      `bar ${Math.floor(beat / numerator) + 1}, beat ${(beat % numerator) + 1}: ` +
        `written ${written}, a beat of ${counted} ms${onBeat ? '' : ', started off the beat'}`,
    );
  }
  return wrong;
}

describe('tempo marks across the library', () => {
  it.each(LIBRARY_TRACKS)('$trackId opens and counts in at the tempo written there', (track) => {
    const { denominator } = track.timeSignature;
    const source = createBeatTempoMap(track.bpm, track.timeSignature, track.tempoChanges);
    const inQuarters = {
      ...source,
      segments: source.segments.map((mark) => ({
        ...mark,
        startBeat: (mark.startBeat * 4) / denominator,
      })),
    };
    const take = buildLibraryTake(track);
    expect(misreadBars(take, inQuarters)).toEqual([]);
    expect(miscountedBeats(take, inQuarters)).toEqual([]);
  });

  it.each(CLASSIC_SCORES)('$file opens and counts in at the tempo written there', ({ file }) => {
    const bytes = readFileSync(path.resolve(process.cwd(), 'public', SCORE_PACK_PATH, file));
    const take = musicXmlToTake(extractMusicXmlText(new Uint8Array(bytes)), file);
    expect(misreadBars(take, imported.map as TempoMap)).toEqual([]);
    expect(miscountedBeats(take, imported.map as TempoMap)).toEqual([]);
  });
});
