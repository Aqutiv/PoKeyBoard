import { describe, expect, it } from 'vitest';
import { DemoLightReader, RESTRIKE_GAP_MS } from '@/features/learn/demoCues';
import { phraseToNotes } from '@/features/learn/phrase';
import type { LearnPhrase } from '@/features/learn/types';

/** At 60 bpm a beat is a second: E, E again, then a C under a G. */
const PHRASE: LearnPhrase = {
  bpm: 60,
  timeSignature: { numerator: 4, denominator: 4 },
  events: [
    [0, 'E4', 1],
    [1, 'E4', 1],
    [2, 'G4', 1, 0.9, 'treble'],
    [2, 'C3', 2, 0.5, 'bass'],
  ],
};
const reader = () => new DemoLightReader(phraseToNotes(PHRASE));

describe('DemoLightReader', () => {
  it('lights each key as it sounds, in its hand, as hard as it is played', () => {
    const demo = reader();
    expect(demo.at(-10).keys.size).toBe(0);
    expect([...demo.at(2_000).keys]).toEqual([
      [48, { hand: 'left', velocity: 0.5 }],
      [67, { hand: 'right', velocity: 0.9 }],
    ]);
    // The left hand holds on alone, then nothing sounds.
    expect([...demo.at(3_500).keys.keys()]).toEqual([48]);
    expect(demo.at(4_000).keys.size).toBe(0);
  });

  it('names the written notes sounding, so the staff can light the very same ones', () => {
    const demo = reader();
    expect([...demo.at(0).noteIds]).toEqual(['learn-n0-0']);
    expect([...demo.at(1_000).noteIds]).toEqual(['learn-n1-0']);
    expect([...demo.at(2_500).noteIds].sort()).toEqual(['learn-n2-0', 'learn-n3-0']);
  });

  it('lets a key go dark before it is struck again, so two notes read as two', () => {
    const demo = reader();
    expect(demo.at(1_000 - RESTRIKE_GAP_MS - 1).keys.has(64)).toBe(true);
    expect(demo.at(1_000 - RESTRIKE_GAP_MS + 1).keys.has(64)).toBe(false);
    expect(demo.at(1_000).keys.has(64)).toBe(true);
    // Its last strike has nothing to make room for.
    expect(demo.at(1_999).keys.has(64)).toBe(true);
  });

  it('keeps half the light of a repeat too quick for the gap', () => {
    const quick = new DemoLightReader(
      phraseToNotes({
        ...PHRASE,
        events: [
          [0, 'E4', 0.1],
          [0.1, 'E4', 0.1],
        ],
      }),
    );
    expect(quick.at(40).keys.has(64)).toBe(true);
    expect(quick.at(60).keys.has(64)).toBe(false);
    expect(quick.at(110).keys.has(64)).toBe(true);
  });

  it('gives the same lights back until they change, so nothing renders between notes', () => {
    const demo = reader();
    const first = demo.at(100);
    expect(demo.at(500)).toBe(first);
    expect(demo.at(1_200)).not.toBe(first);
  });
});
