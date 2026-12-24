import { describe, expect, it } from 'vitest';
import { isLibraryTakeId, libraryTakeId } from '@/domain/libraryTakes';
import { parseTakeJsonString } from '@/domain/takeSchema';
import type { NoteEvent, Take } from '@/domain/takeTypes';
import { createTakeTempoMap } from '@/domain/tempoMap';
import {
  filterLibrarySections,
  getLibraryTake,
  LIBRARY_FOLDER_SECTIONS,
  LIBRARY_FOLDER_SUMMARIES,
  LIBRARY_TRACK_SUMMARIES,
  LIBRARY_TRACKS,
} from '@/features/library/catalog';
import { DEFAULT_LIBRARY_FOLDER, LIBRARY_FOLDER_IDS } from '@/features/library/folders';
import { buildLibraryTake } from '@/features/library/trackBuilder';
import { detectFifths, detectMode } from '@/features/notation/keyDetection';
import { layoutScore } from '@/features/notation/notationLayout';
import { DEFAULT_RANGE_HIGH, DEFAULT_RANGE_LOW, MIDI_MAX, MIDI_MIN } from '@/utils/midi';

/**
 * The notes struck from the start of one bar up to the start of another, both
 * counted from 1. A take keeps its tempo marks in whole milliseconds, so a note
 * written on a bar line can sit one to either side of it.
 */
function notesInBars(take: Take, from: number, to: number): NoteEvent[] {
  const bars = createTakeTempoMap(take.tempo).measureSpans(take.durationMs, to);
  const [start, end] = [from, to].map((bar) => (bars[bar - 1]?.startMs ?? 0) - 2) as [
    number,
    number,
  ];
  return take.notes.filter((note) => note.startMs >= start && note.startMs < end);
}

describe('library catalog', () => {
  it('ships the library tracks in display order', () => {
    expect(LIBRARY_TRACKS.map((def) => def.trackId)).toEqual([
      'a-beautiful-day',
      'evening-tide',
      'forward-gently',
      'crooked-lantern-waltz',
      'fur-elise',
      'gymnopedie-1',
      'blues-in-c',
      'good-night',
      'moonlight-sonata',
      'ode-to-joy-first-steps',
      'canon-in-d-first-steps',
      'where-starlight-lingers',
      'silverwood-tale',
      'coming-of-winter',
      'coffee-by-the-window',
      'twelve-strokes',
    ]);
  });

  it('shelves every track in its folder', () => {
    expect(LIBRARY_FOLDER_SUMMARIES.originals.map((track) => track.trackId)).toEqual([
      'a-beautiful-day',
      'evening-tide',
      'forward-gently',
      'crooked-lantern-waltz',
      'blues-in-c',
      'good-night',
      'where-starlight-lingers',
      'silverwood-tale',
      'coming-of-winter',
      'coffee-by-the-window',
      'twelve-strokes',
    ]);
    // Classics leads with the authored transcriptions, then the vendored pack.
    expect(
      LIBRARY_FOLDER_SUMMARIES.classics
        .filter((track) => track.source === 'authored')
        .map((track) => track.trackId),
    ).toEqual([
      'fur-elise',
      'gymnopedie-1',
      'moonlight-sonata',
      'ode-to-joy-first-steps',
      'canon-in-d-first-steps',
    ]);
    expect(
      LIBRARY_FOLDER_SUMMARIES.classics.slice(0, 5).every((t) => t.source === 'authored'),
    ).toBe(true);
    expect(LIBRARY_FOLDER_SUMMARIES.classics.slice(5).every((t) => t.source === 'score')).toBe(
      true,
    );
    // The default folder is the one shown before the user has chosen.
    expect(LIBRARY_FOLDER_SUMMARIES[DEFAULT_LIBRARY_FOLDER]).toBe(
      LIBRARY_FOLDER_SUMMARIES.originals,
    );
  });

  it('partitions the catalog exactly — every track filed once', () => {
    const filed = LIBRARY_FOLDER_IDS.flatMap((folder) => [...LIBRARY_FOLDER_SUMMARIES[folder]]);
    const authored = filed.filter((track) => track.source === 'authored');
    expect(authored).toHaveLength(LIBRARY_TRACK_SUMMARIES.length);
    // No id may repeat across the two sources: a vendored score wearing an
    // authored track's id would shadow it in getLibraryTake.
    expect(new Set(filed.map((track) => track.trackId)).size).toBe(filed.length);
    // Order inside a folder follows the catalog's display order.
    for (const folder of LIBRARY_FOLDER_IDS) {
      expect(authored.filter((track) => track.folder === folder)).toEqual(
        LIBRARY_TRACK_SUMMARIES.filter((track) => track.folder === folder),
      );
    }
  });

  it('lays each folder out as a pinned run then composer groups', () => {
    // The smaller Originals folder needs no grouping.
    expect(LIBRARY_FOLDER_SECTIONS.originals).toHaveLength(1);
    expect(LIBRARY_FOLDER_SECTIONS.originals[0]?.composer).toBeNull();

    const [pinned, ...groups] = LIBRARY_FOLDER_SECTIONS.classics;
    expect(pinned?.composer).toBeNull();
    expect(pinned?.tracks.map((track) => track.trackId)).toEqual([
      'fur-elise',
      'gymnopedie-1',
      'moonlight-sonata',
      'ode-to-joy-first-steps',
      'canon-in-d-first-steps',
    ]);
    expect(groups.length).toBeGreaterThan(1);
    // Every later section is a real composer holding only their own tracks.
    for (const group of groups) {
      expect(group.composer).not.toBeNull();
      expect(group.tracks.every((track) => track.composer === group.composer)).toBe(true);
      expect(group.tracks.length).toBeGreaterThan(0);
    }
    // Groups run by surname — the last word of the credit.
    const surnames = groups.map((group) => (group.composer ?? '').split(' ').at(-1) ?? '');
    expect(surnames).toEqual([...surnames].sort((a, b) => a.localeCompare(b)));
    // Beethoven files under B, not V.
    expect(groups[0]?.composer).toBe('Johann Sebastian Bach');
  });

  it('sections hold every track in the folder, exactly once', () => {
    for (const folder of LIBRARY_FOLDER_IDS) {
      const sectioned = LIBRARY_FOLDER_SECTIONS[folder].flatMap((section) => [...section.tracks]);
      expect(sectioned).toHaveLength(LIBRARY_FOLDER_SUMMARIES[folder].length);
      expect(new Set(sectioned.map((track) => track.trackId)).size).toBe(sectioned.length);
      // Same set as the flat view, regardless of the order grouping imposes.
      expect(sectioned.map((track) => track.trackId).sort()).toEqual(
        LIBRARY_FOLDER_SUMMARIES[folder].map((track) => track.trackId).sort(),
      );
    }
  });

  it('narrows the sections to what matches, headings and all', () => {
    const classics = LIBRARY_FOLDER_SECTIONS.classics;
    // A blank query is not a filter: same array back, so nothing re-renders.
    expect(filterLibrarySections(classics, '')).toBe(classics);
    expect(filterLibrarySections(classics, '   ')).toBe(classics);

    const nocturnes = filterLibrarySections(classics, 'nocturne');
    const matched = nocturnes.flatMap((section) => [...section.tracks]);
    expect(matched.length).toBeGreaterThan(2);
    expect(matched.every((track) => /nocturne/i.test(track.title))).toBe(true);
    // Emptied sections drop out rather than leaving a bare heading.
    expect(nocturnes.every((section) => section.tracks.length > 0)).toBe(true);
    // Surviving sections keep the order they were built in.
    const order = nocturnes.map((section) => section.composer);
    expect(order).toEqual(classics.map((s) => s.composer).filter((c) => order.includes(c)));

    // Searching a composer returns that composer's whole group — and the
    // pinned run is filtered too, so the authored Gymnopédie comes along.
    const satie = filterLibrarySections(classics, 'satie');
    expect(satie.map((section) => section.composer)).toEqual([null, 'Erik Satie']);
    expect(satie[0]?.tracks.map((track) => track.trackId)).toEqual(['gymnopedie-1']);
    expect(satie[1]?.tracks).toEqual(
      classics.find((section) => section.composer === 'Erik Satie')?.tracks,
    );

    // Accents are optional, and a miss is empty rather than everything.
    expect(filterLibrarySections(classics, 'fur elise').length).toBeGreaterThan(0);
    expect(filterLibrarySections(classics, 'zzzz nothing')).toEqual([]);
  });

  it('credits Good Night to its requested artist', () => {
    const goodNight = LIBRARY_TRACKS.find((def) => def.trackId === 'good-night');
    expect(goodNight).toMatchObject({
      title: 'Good Night',
      composer: 'GPT 5.6 Sol Ultra',
    });
  });

  it('breathes Evening Tide through its tempo map and ends on an open ninth', () => {
    const take = getLibraryTake(libraryTakeId('evening-tide'));
    expect(take?.tempo.bpm).toBe(66);
    // Bars 21, 25, 29, 37 and 41: più mosso, the climax, a tempo, the coda,
    // and the closing ritardando.
    expect(take?.tempo.changes).toEqual([
      { atMs: 72_727, bpm: 72 },
      { atMs: 86_061, bpm: 76 },
      { atMs: 98_692, bpm: 66 },
      { atMs: 127_783, bpm: 60 },
      { atMs: 143_783, bpm: 52 },
    ]);
    // The melody tops out exactly at B5, the highest key the default C3–B5
    // view shows, so its climax is always on screen. The left hand reaches an
    // octave below that view — the keyboard does not follow a take's range, so
    // the bass has to be shifted down to watch, as it does for every library
    // track except A Beautiful Day.
    const midis = take?.notes.map((note) => note.midi) ?? [];
    expect(Math.min(...midis)).toBe(36); // C2
    expect(Math.max(...midis)).toBe(83); // B5

    // The last bar is Em add9, struck once and left ringing.
    const finalChord = take?.notes.filter((note) => note.startMs >= 148_000) ?? [];
    expect(finalChord.map((note) => note.midi)).toEqual([40, 47, 52, 64, 67, 71, 78]);
    expect(finalChord.every((note) => note.durationMs === finalChord[0]?.durationMs)).toBe(true);
  });

  it('keeps the tempo marks of the score Forward, Gently came from', () => {
    const take = getLibraryTake(libraryTakeId('forward-gently'));
    expect(take?.tempo.bpm).toBe(96);
    // Bars 25, 29, 31 and 32: radiant, calm, rit., serene.
    expect(take?.tempo.changes).toEqual([
      { atMs: 60_000, bpm: 104 },
      { atMs: 69_231, bpm: 96 },
      { atMs: 74_231, bpm: 84 },
      { atMs: 77_088, bpm: 76 },
    ]);
    // The last bar is played slowest, so it is the longest in milliseconds.
    const finalChord = take?.notes.filter((note) => note.startMs >= 77_088) ?? [];
    expect(finalChord.length).toBeGreaterThan(4);
    expect(finalChord.every((note) => note.durationMs === 3158)).toBe(true);
  });

  it('keeps the crooked waltz on the staffs its score was written on', () => {
    const take = getLibraryTake(libraryTakeId('crooked-lantern-waltz'));
    expect(take?.tempo.bpm).toBe(112);
    expect(take?.tempo.timeSignature).toEqual({ numerator: 3, denominator: 4 });
    // Bars 29, 37 and the written-out ritardando of the last four bars.
    expect(take?.tempo.changes).toEqual([
      { atMs: 45_000, bpm: 126 },
      { atMs: 56_429, bpm: 112 },
      { atMs: 69_286, bpm: 96 },
      { atMs: 71_161, bpm: 84 },
      { atMs: 73_304, bpm: 72 },
      { atMs: 75_804, bpm: 56 },
    ]);
    // Every note says which hand wrote it, and the left hand climbs well past
    // middle C — where splitting the grand staff at middle C would misdraw it.
    const notes = take?.notes ?? [];
    expect(notes.every((note) => note.staff !== undefined)).toBe(true);
    const bass = notes.filter((note) => note.staff === 'bass');
    expect(bass.filter((note) => note.midi >= 60)).not.toHaveLength(0);
    expect(Math.max(...bass.map((note) => note.midi))).toBe(69); // A4

    // The last bar is A minor add 9 over an open bass, struck once and left ringing.
    const finalChord = notes.filter((note) => note.startMs >= 75_804);
    expect(finalChord.map((note) => note.midi)).toEqual([33, 40, 45, 69, 72, 76, 83]);
  });

  it('tells the Silverwood Tale in one flat, and lets no note ring into the next bar', () => {
    const take = getLibraryTake(libraryTakeId('silverwood-tale'));
    expect(take?.tempo.bpm).toBe(72);
    expect(take?.tempo.timeSignature).toEqual({ numerator: 6, denominator: 8 });
    // The ballad at 96, the dragon's roar at 116, the last bell at 48.
    const bpms = take?.tempo.changes?.map((change) => change.bpm) ?? [];
    expect(bpms).toHaveLength(20);
    expect(bpms[1]).toBe(96);
    expect(Math.max(...bpms)).toBe(116);
    expect(bpms.at(-1)).toBe(48);

    const notes = take?.notes ?? [];
    // The notation reads a single key from the pitches, so the piece keeps
    // every colour on the flat side: one flat, and no F sharp at all.
    expect(detectFifths(notes)).toBe(-1);
    expect(notes.filter((note) => note.midi % 12 === 6)).toEqual([]);
    expect(notes.every((note) => note.staff !== undefined)).toBe(true);

    // The pedal goes down on every bar line, and a note released right on one
    // is caught by it and rings through the whole next bar.
    const pedalDowns = new Set(
      take?.pedalEvents.filter((event) => event.down).map((event) => event.atMs),
    );
    expect(notes.filter((note) => pedalDowns.has(note.startMs + note.durationMs))).toEqual([]);

    // The book closes on F with its ninth, spread up to a bell on A6.
    const finalChord = notes.filter((note) => note.startMs >= 118_000);
    expect(finalChord.map((note) => note.midi)).toEqual([29, 48, 57, 67, 72, 77, 81, 93]);
  });

  it('lets winter come in F minor, and resolves its omen only in the last bar', () => {
    const take = getLibraryTake(libraryTakeId('coming-of-winter'));
    expect(take?.tempo.bpm).toBe(60);
    expect(take?.tempo.timeSignature).toEqual({ numerator: 6, denominator: 8 });
    // The theme at 84, the fall down the keyboard at 138, the last chord at 40.
    const bpms = take?.tempo.changes?.map((change) => change.bpm) ?? [];
    expect(bpms).toHaveLength(32);
    expect(bpms[1]).toBe(84);
    expect(Math.max(...bpms)).toBe(138);
    expect(bpms.at(-1)).toBe(40);

    const notes = take?.notes ?? [];
    // Four flats read from the pitches, and read as the minor: the hymn's
    // A flat major never outweighs the key it is a memory in.
    expect(detectFifths(notes)).toBe(-4);
    expect(detectMode(notes, -4)).toBe('minor');
    expect(notes.every((note) => note.staff !== undefined)).toBe(true);

    // The pedal goes down on every bar line; nothing is released onto one.
    const pedalDowns = new Set(
      take?.pedalEvents.filter((event) => event.down).map((event) => event.atMs),
    );
    expect(notes.filter((note) => pedalDowns.has(note.startMs + note.durationMs))).toEqual([]);

    // A storm, but one for two hands: neither is asked to strike more than an
    // octave at once.
    const struck = new Map<string, number[]>();
    for (const note of notes) {
      const key = `${note.staff}@${note.startMs}`;
      struck.set(key, [...(struck.get(key) ?? []), note.midi]);
    }
    const spans = [...struck.values()].map((midis) => Math.max(...midis) - Math.min(...midis));
    expect(Math.max(...spans)).toBe(12);

    // The omen's sigh, D flat to C, goes on down to F at last — a fifth with
    // no third in it, under one last flake at the top of the keyboard.
    const finalChord = notes.filter((note) => note.startMs >= 178_000);
    expect(finalChord.map((note) => note.midi)).toEqual([29, 41, 60, 65, 96]);
    const pitchClasses = new Set(finalChord.map((note) => note.midi % 12));
    expect([...pitchClasses].sort((a, b) => a - b)).toEqual([0, 5]);
  });

  it('keeps Coffee by the Window swinging in F major with clean hand separation', () => {
    const take = getLibraryTake(libraryTakeId('coffee-by-the-window'))!;
    expect(take.tempo.bpm).toBe(88);
    expect(take.tempo.timeSignature).toEqual({ numerator: 4, denominator: 4 });
    // Bars 5, 21, 37, and the four-bar coda ritardando.
    expect(take.tempo.changes).toEqual([
      { atMs: 10_909, bpm: 94 },
      { atMs: 51_760, bpm: 96 },
      { atMs: 91_760, bpm: 92 },
      { atMs: 112_630, bpm: 86 },
      { atMs: 115_420, bpm: 78 },
      { atMs: 118_497, bpm: 70 },
      { atMs: 121_926, bpm: 54 },
    ]);

    const { notes } = take;
    expect(detectFifths(notes)).toBe(-1); // F major (one flat)
    expect(detectMode(notes, -1)).toBe('major');
    expect(notes.every((note) => note.staff !== undefined)).toBe(true);

    // Every simultaneous chord in either hand stays comfortably within an octave.
    const struck = new Map<string, number[]>();
    for (const note of notes) {
      const key = `${note.staff}@${note.startMs}`;
      struck.set(key, [...(struck.get(key) ?? []), note.midi]);
    }
    const spans = [...struck.values()].map((midis) => Math.max(...midis) - Math.min(...midis));
    expect(Math.max(...spans)).toBeLessThanOrEqual(11);

    // The entire right-hand melody stays inside the default visible keyboard.
    const treble = notes.filter((note) => note.staff === 'treble');
    expect(Math.min(...treble.map((note) => note.midi))).toBeGreaterThanOrEqual(DEFAULT_RANGE_LOW);
    expect(Math.max(...treble.map((note) => note.midi))).toBeLessThanOrEqual(DEFAULT_RANGE_HIGH);

    // Left-hand jazz voicings reach E4 above middle C, so explicit staffs matter.
    const bass = notes.filter((note) => note.staff === 'bass');
    expect(Math.max(...bass.map((note) => note.midi))).toBe(64); // E4

    // Final bar blooms upward into an open Fmaj9 chord (F2..G5).
    const finalBar = notes.filter((note) => note.startMs >= 121_926);
    expect(finalBar.map((note) => note.midi).sort((a, b) => a - b)).toEqual([
      41, 48, 53, 57, 64, 67, 69, 72, 76, 79,
    ]);
  });

  it('strikes Twelve Strokes on one note, over a bass that is home at midnight', () => {
    const take = getLibraryTake(libraryTakeId('twelve-strokes'))!;
    const { notes } = take;
    expect(take.tempo.timeSignature).toEqual({ numerator: 3, denominator: 4 });
    const bars = createTakeTempoMap(take.tempo).measureSpans(take.durationMs, 1);
    // Every tempo mark is read in the bar it is written on: the tune's last two
    // bars, the clock, midnight, the breath before F, the gathering on tiptoe,
    // the last turn for home, and the clock again.
    expect(
      bars.flatMap(({ bpm }, i) => (i === 0 || bars[i - 1]?.bpm !== bpm ? [[i + 1, bpm]] : [])),
    ).toEqual([
      [1, 112],
      [16, 104],
      [17, 88],
      [18, 112],
      [32, 168],
      [47, 144],
      [48, 160],
      [56, 168],
      [64, 132],
      [65, 147],
      [66, 160],
      [67, 168],
      [87, 138],
      [88, 168],
      [92, 112],
    ]);

    expect(detectFifths(notes)).toBe(3); // A major, for all its semitones
    expect(detectMode(notes, 3)).toBe('major');
    expect(notes.every((note) => note.staff !== undefined)).toBe(true);

    // Nothing is released onto a fresh press of the pedal, to ring on through it.
    const pedalDowns = new Set(
      take.pedalEvents.filter((event) => event.down).map((event) => event.atMs),
    );
    expect(notes.filter((note) => pedalDowns.has(note.startMs + note.durationMs))).toEqual([]);

    // Neither hand is asked for more than an octave at once.
    const struck = new Map<string, number[]>();
    for (const note of notes) {
      const key = `${note.staff}@${note.startMs}`;
      struck.set(key, [...(struck.get(key) ?? []), note.midi]);
    }
    const spans = [...struck.values()].map((midis) => Math.max(...midis) - Math.min(...midis));
    expect(Math.max(...spans)).toBe(12);

    // Bars 20 to 31: the same two keys, struck as hard every time...
    const onDownbeat = (bar: number) =>
      notesInBars(take, bar, bar + 1).filter((note, _, [first]) => note.startMs === first?.startMs);
    const strokes = Array.from({ length: 12 }, (_, i) => onDownbeat(20 + i));
    for (const stroke of strokes) {
      const bell = stroke.filter((note) => note.staff === 'treble');
      expect(bell.map((note) => [note.midi, note.velocity])).toEqual([
        [69, 0.6],
        [81, 0.6],
      ]);
    }
    // ...over a bass that is a semitone lower every time, from A down to the
    // lowest A there is, which is midnight.
    const lowest = [...strokes, onDownbeat(32)].map((stroke) =>
      Math.min(...stroke.map((note) => note.midi)),
    );
    expect(lowest[0]).toBe(45); // A2
    expect(lowest.at(-1)).toBe(MIDI_MIN); // A0
    expect(lowest.slice(1).map((midi, i) => ((lowest[i] as number) - midi) % 12)).toEqual(
      Array(12).fill(1),
    );

    // One o'clock is the first stroke again, and the last thing heard.
    const one = notesInBars(take, 101, 104);
    expect(one.map((note) => note.midi)).toEqual([45, 69, 81]);
    expect(notes.slice(-3)).toEqual(one);
    expect(strokes[0]?.map((note) => note.midi)).toEqual([45, 69, 81]);
  });

  it('keeps the clock in Twelve Strokes steady, whatever the tempo around it', () => {
    const { notes } = getLibraryTake(libraryTakeId('twelve-strokes'))!;
    // Its two notes are E and B, and nothing else in the piece is so short.
    const ticks = notes.filter((note) => note.staff === 'treble' && note.durationMs < 120);
    expect(ticks).toHaveLength(67);
    expect(new Set(ticks.map((note) => note.midi))).toEqual(new Set([76, 71]));
    // Tick and tock take turns, and the one gap in earshot is 112 to the
    // minute, even in the two bars where the clock is heard inside the waltz.
    const gaps = ticks.slice(1).map((note, i) => note.startMs - (ticks[i]?.startMs ?? 0));
    const heard = gaps.filter((gap) => gap < 1000);
    expect(heard).toHaveLength(64); // all but where the tune and the dancing cover it
    expect(heard.every((gap) => gap === 535 || gap === 536)).toBe(true);
  });

  it('rings the bells of Twelve Strokes through a whole hunt, scale down to scale up', () => {
    const take = getLibraryTake(libraryTakeId('twelve-strokes'))!;
    // Bars 75 to 86: the top of the right hand, with its octave under it from 79.
    const onsets = new Map<number, number>();
    for (const note of notesInBars(take, 75, 87)) {
      if (note.staff !== 'treble') continue;
      onsets.set(note.startMs, Math.max(onsets.get(note.startMs) ?? 0, note.midi));
    }
    const rung = [...onsets].sort(([a], [b]) => a - b).map(([, midi]) => midi);
    expect(rung).toHaveLength(72);
    const rows = Array.from({ length: 9 }, (_, row) => rung.slice(row * 8, row * 8 + 8));

    const rounds = [93, 92, 90, 88, 86, 85, 83, 81]; // A6 down the scale to A5
    expect(rows[0]).toEqual(rounds);
    expect(rows.at(-1)).toEqual([...rounds].reverse());
    // Change ringing's own rules: every bell once in a row, none moving more
    // than a place at a time, and no row rung twice.
    for (const [i, row] of rows.entries()) {
      expect([...row].sort((a, b) => b - a)).toEqual(rounds);
      const before = rows[i - 1];
      if (before) {
        expect(row.every((bell, place) => Math.abs(before.indexOf(bell) - place) <= 1)).toBe(true);
      }
    }
    expect(new Set(rows.map((row) => row.join())).size).toBe(9);
  });

  it('writes the Blues Bass in C in straight eighths and still plays them swung', () => {
    const take = getLibraryTake(libraryTakeId('blues-in-c'))!;
    // Written the way swing is written: plain eighths, which are played long
    // and short. Laid out on its own grid, every boogie bar is eight of them
    // beamed by the half bar, each turnaround bar four quarters, and the last
    // chord a whole note, with not one rest between them.
    const layout = layoutScore(take.notes, {
      bpm: take.tempo.bpm,
      timeSignature: take.tempo.timeSignature,
      quantization: take.display.quantization,
      keySignature: detectFifths(take.notes),
      pedals: take.pedalEvents,
    });
    const bass = layout.chords.filter((chord) => chord.staff === 'bass');
    const values = new Set(bass.map((chord) => JSON.stringify(chord.symbol)));
    expect([...values].sort()).toEqual(
      ['eighth', 'quarter', 'whole'].map((base) => JSON.stringify({ base, dotted: false })).sort(),
    );
    expect(layout.rests.filter((rest) => rest.staff === 'bass')).toEqual([]);
    // Three choruses of eleven boogie bars, two half bars each.
    expect(layout.beams.map((beam) => beam.members.length)).toEqual(Array(66).fill(4));

    // The sound is untouched: each offbeat still lands two thirds of the way
    // through its beat, a 2:1 swing at 104 bpm.
    const firstBar = take.notes.filter((note) => note.startMs < 2308).map((note) => note.startMs);
    expect(firstBar).toEqual([0, 385, 577, 962, 1154, 1538, 1731, 2115]);
  });

  it('keeps the accidentals each track was written with', () => {
    // A name written with an accidental is its author's spelling, and the
    // notation keeps it: every A flat of the Silverwood Tale stays one.
    const silverwood = getLibraryTake(libraryTakeId('silverwood-tale'))!;
    const aFlats = silverwood.notes.filter((note) => note.midi % 12 === 8);
    expect(aFlats.length).toBeGreaterThan(0);
    expect(aFlats.every((note) => note.spelling?.step === 'A' && note.spelling.alter === -1)).toBe(
      true,
    );
    // A bare letter names only a key: the Moonlight's C's carry no spelling,
    // so the notation can write its leading tone as the B sharp it is.
    const moonlight = getLibraryTake(libraryTakeId('moonlight-sonata'))!;
    const cs = moonlight.notes.filter((note) => note.midi % 12 === 0);
    expect(cs.length).toBeGreaterThan(0);
    expect(cs.every((note) => note.spelling === undefined)).toBe(true);
  });

  it('summaries mirror the built takes', () => {
    expect(LIBRARY_TRACK_SUMMARIES).toHaveLength(LIBRARY_TRACKS.length);
    for (const summary of LIBRARY_TRACK_SUMMARIES) {
      const take = getLibraryTake(summary.takeId);
      expect(take).toBeDefined();
      expect(take?.notes).toHaveLength(summary.noteCount);
      expect(take?.durationMs).toBe(summary.durationMs);
      expect(take?.tempo.bpm).toBe(summary.bpm);
    }
  });

  it('returns a fresh pristine instance on every call', () => {
    const id = libraryTakeId('fur-elise');
    const first = getLibraryTake(id);
    const second = getLibraryTake(id);
    expect(first).not.toBe(second);
    expect(first).toEqual(second);
    expect(getLibraryTake('library:unknown-track')).toBeUndefined();
    expect(getLibraryTake('not-a-library-id')).toBeUndefined();
  });

  /**
   * Tracks a Learn chapter hands off to, which are exactly as long as the
   * lesson that teaches them — short on purpose, not a snippet by accident.
   */
  const LESSON_PIECES = new Set(['ode-to-joy-first-steps', 'canon-in-d-first-steps']);

  for (const def of LIBRARY_TRACKS) {
    describe(`track "${def.trackId}"`, () => {
      const take = buildLibraryTake(def);

      it('uses a library id and has substantial content', () => {
        expect(take.id).toBe(libraryTakeId(def.trackId));
        expect(isLibraryTakeId(take.id)).toBe(true);
        expect(take.title).toBe(def.title);
        expect(take.notes.length).toBeGreaterThan(LESSON_PIECES.has(def.trackId) ? 20 : 50);
        // Every launch track is a real piece, not a snippet (the longest,
        // the full Moonlight first movement, runs about five minutes).
        expect(take.durationMs).toBeGreaterThan(30_000);
        expect(take.durationMs).toBeLessThan(8 * 60_000);
      });

      it('stays inside the physical keyboard range', () => {
        for (const note of take.notes) {
          expect(note.midi).toBeGreaterThanOrEqual(MIDI_MIN);
          expect(note.midi).toBeLessThanOrEqual(MIDI_MAX);
        }
      });

      it('round-trips the take schema with zero repairs', () => {
        const parsed = parseTakeJsonString(JSON.stringify(take));
        expect(parsed.repairs).toEqual([]);
        expect(parsed.take.notes).toHaveLength(take.notes.length);
        expect(parsed.take.id).toBe(take.id);
      });
    });
  }
});
