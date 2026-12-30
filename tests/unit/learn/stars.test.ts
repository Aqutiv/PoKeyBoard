import { describe, expect, it } from 'vitest';
import { chapterStars, starsForFaults, starsForTally, weakSteps } from '@/features/learn/stars';
import type { LearnStep } from '@/features/learn/types';

describe('starsForFaults', () => {
  it('gives three for none, two up to one in five, and one beyond', () => {
    expect(starsForFaults(0, 14)).toBe(3);
    expect(starsForFaults(2, 14)).toBe(2);
    expect(starsForFaults(3, 14)).toBe(1);
    // A five-round quiz: four right first time is two stars.
    expect(starsForFaults(1, 5)).toBe(2);
    expect(starsForFaults(2, 5)).toBe(1);
  });

  it('takes one star for one slip, however short the step', () => {
    expect(starsForFaults(1, 1)).toBe(2);
    expect(starsForFaults(1, 3)).toBe(2);
    expect(starsForFaults(2, 3)).toBe(1);
  });
});

describe('starsForTally', () => {
  const run = { total: 20, inTime: 20, early: 0, late: 0, missed: 0, stray: 0 };

  it('gives three only for every note in time and nothing else pressed', () => {
    expect(starsForTally(run)).toBe(3);
    expect(starsForTally({ ...run, stray: 1 })).toBe(2);
  });

  it('gives two from nine notes in ten, and one for any other pass', () => {
    expect(starsForTally({ ...run, inTime: 18, late: 2 })).toBe(2);
    expect(starsForTally({ ...run, inTime: 17, late: 3 })).toBe(1);
  });
});

/** Ten steps to play, with a card to read among them. */
const STEPS: readonly LearnStep[] = [
  { id: 'read', kind: 'theory' },
  ...Array.from({ length: 10 }, (_, index): LearnStep => ({
    id: `s${index}`,
    kind: 'exercise',
    spec: { kind: 'distinctKeys', count: 1 },
  })),
];
const earning = (...stars: number[]) =>
  Object.fromEntries(stars.map((count, index) => [`s${index}`, count]));

describe('chapterStars', () => {
  it('goes by the share of all the stars there were', () => {
    expect(chapterStars(STEPS, earning(3, 3, 3, 3, 3, 3, 3, 3, 3, 3))).toBe(3);
    // 27 of 30 is nine in ten; 26 is not.
    expect(chapterStars(STEPS, earning(3, 3, 3, 3, 3, 3, 3, 2, 2, 2))).toBe(3);
    expect(chapterStars(STEPS, earning(3, 3, 3, 3, 3, 3, 2, 2, 2, 2))).toBe(2);
    expect(chapterStars(STEPS, earning(2, 2, 2, 2, 2, 2, 2, 2, 1, 1))).toBe(2);
    expect(chapterStars(STEPS, earning(2, 2, 2, 2, 2, 2, 2, 1, 1, 1))).toBe(1);
  });

  it('counts a skipped step as none, and still gives a finished chapter one', () => {
    expect(chapterStars(STEPS, earning(3, 3, 3, 3, 3, 3))).toBe(2);
    expect(chapterStars(STEPS, {})).toBe(1);
  });
});

describe('weakSteps', () => {
  it('offers three at most, weakest first and in order among equals', () => {
    const ids = weakSteps(STEPS, earning(3, 2, 1, 2, 3, 3, 1, 3, 3, 3)).map((step) => step.id);
    expect(ids).toEqual(['s2', 's6', 's1']);
  });

  it('puts a skipped step first, never a card to read, and nothing once all is won', () => {
    expect(weakSteps(STEPS, earning(1, 3, 3, 3, 3, 3, 3, 3, 3)).map((step) => step.id)).toEqual([
      's9',
      's0',
    ]);
    expect(weakSteps(STEPS, earning(3, 3, 3, 3, 3, 3, 3, 3, 3, 3))).toEqual([]);
  });
});
