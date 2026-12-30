import type { TimedTally } from './timedRun';
import type { LearnStep } from './types';

/**
 * What a step or a chapter earns. A finished step always earns one: the stars
 * say how it went, and never that it does not count.
 */
export type Stars = 1 | 2 | 3;

export const MAX_STARS = 3;

/**
 * For a step without the click, by its faults: the notes, or the rounds, that
 * took a wrong key or a guide light. One in five may — and one always may, so
 * that a slip in a three-note step costs a star and not two.
 */
export function starsForFaults(faults: number, total: number): Stars {
  if (faults === 0) return 3;
  return faults <= Math.max(1, total / 5) ? 2 : 1;
}

/** For a line played with the click, once it has passed. */
export function starsForTally({ inTime, total, stray }: TimedTally): Stars {
  if (inTime === total && stray === 0) return 3;
  return inTime * 10 >= total * 9 ? 2 : 1;
}

/** Whether a step has something to do, and so stars to earn. */
export function earnsStars(step: LearnStep): boolean {
  return step.kind !== 'theory';
}

/** A chapter's stars, from each of its steps' best: a step skipped has none. */
export function chapterStars(
  steps: readonly LearnStep[],
  earned: Readonly<Record<string, number>>,
): Stars {
  const played = steps.filter(earnsStars);
  const best = played.reduce((sum, step) => sum + (earned[step.id] ?? 0), 0);
  const possible = played.length * MAX_STARS;
  if (best * 10 >= possible * 9) return 3;
  return best * 10 >= possible * 6 ? 2 : 1;
}

/** How many steps the closing card offers to play again. */
const WEAK_STEPS = 3;

/** The steps with the most to gain, weakest first and then in order. */
export function weakSteps(
  steps: readonly LearnStep[],
  earned: Readonly<Record<string, number>>,
): readonly LearnStep[] {
  const starsOf = (step: LearnStep): number => earned[step.id] ?? 0;
  return steps
    .filter((step) => earnsStars(step) && starsOf(step) < MAX_STARS)
    .sort((a, b) => starsOf(a) - starsOf(b))
    .slice(0, WEAK_STEPS);
}
