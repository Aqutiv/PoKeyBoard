import { z } from 'zod';
import { MAX_STARS } from './stars';
import type { LearnChapterId, LearnChapterMeta } from './types';

/**
 * Where the user has got to, as one compact record for the whole curriculum.
 *
 * `step` is kept alongside `done` so reopening a half-finished chapter lands
 * where it was left rather than at the beginning.
 */
export interface LearnProgress {
  v: 1;
  chapters: Record<string, ChapterRecord>;
}

export interface ChapterRecord {
  step: number;
  done: boolean;
  /** Each step's best, by step id. Absent from records older than stars. */
  stars?: Record<string, number>;
  /** The chapter's best, once it was finished with stars to count. */
  rating?: number;
}

const starsSchema = z.number().int().min(1).max(MAX_STARS);

export const learnProgressSchema = z.object({
  v: z.literal(1),
  chapters: z.record(
    z.string(),
    z.object({
      step: z.number().int().min(0),
      done: z.boolean(),
      stars: z.record(z.string(), starsSchema).optional(),
      rating: starsSchema.optional(),
    }),
  ),
});

export const EMPTY_LEARN_PROGRESS: LearnProgress = { v: 1, chapters: {} };

export type ChapterStatus = 'comingSoon' | 'completed' | 'inProgress' | 'available';

/**
 * "Not written yet" and "not started yet" are different states and get
 * different words — telling someone to come back later for a chapter that is
 * simply untouched would be nonsense.
 */
export function chapterStatus(chapter: LearnChapterMeta, progress: LearnProgress): ChapterStatus {
  if (chapter.load === null) return 'comingSoon';
  const record = progress.chapters[chapter.id];
  if (record?.done) return 'completed';
  if (record !== undefined && record.step > 0) return 'inProgress';
  return 'available';
}

export function chapterStep(id: LearnChapterId, progress: LearnProgress): number {
  return progress.chapters[id]?.step ?? 0;
}

/** The best a chapter's steps have earned, by step id. */
export function chapterStepStars(
  id: LearnChapterId,
  progress: LearnProgress,
): Readonly<Record<string, number>> {
  return progress.chapters[id]?.stars ?? NO_STARS;
}
const NO_STARS: Readonly<Record<string, number>> = {};

function withRecord(
  progress: LearnProgress,
  id: LearnChapterId,
  change: Partial<ChapterRecord>,
): LearnProgress {
  const record = progress.chapters[id] ?? { step: 0, done: false };
  return { ...progress, chapters: { ...progress.chapters, [id]: { ...record, ...change } } };
}

export function withChapterStep(
  progress: LearnProgress,
  id: LearnChapterId,
  step: number,
): LearnProgress {
  return withRecord(progress, id, { step });
}

/** A step's stars, kept only where they beat its best: the same record otherwise. */
export function withStepStars(
  progress: LearnProgress,
  id: LearnChapterId,
  stepId: string,
  stars: number,
): LearnProgress {
  const earned = chapterStepStars(id, progress);
  if ((earned[stepId] ?? 0) >= stars) return progress;
  return withRecord(progress, id, { stars: { ...earned, [stepId]: stars } });
}

/** Finished, with the stars it came to where they are known. Neither is ever taken back. */
export function withChapterDone(
  progress: LearnProgress,
  id: LearnChapterId,
  rating?: number,
): LearnProgress {
  const best = Math.max(rating ?? 0, progress.chapters[id]?.rating ?? 0);
  return withRecord(progress, id, { done: true, ...(best > 0 ? { rating: best } : {}) });
}
