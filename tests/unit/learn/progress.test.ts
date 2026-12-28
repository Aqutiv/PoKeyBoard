import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '@/data/db';
import { loadLearnProgress, saveLearnProgress } from '@/data/learnProgressRepository';
import { META_LEARN_PROGRESS, setMetadata } from '@/data/metadataRepository';
import { findLearnChapter, LEARN_CHAPTERS } from '@/features/learn/chapters';
import {
  chapterStatus,
  chapterStep,
  chapterStepStars,
  EMPTY_LEARN_PROGRESS,
  withChapterDone,
  withChapterStep,
  withStepStars,
} from '@/features/learn/progress';

const chapterOne = findLearnChapter('meetTheKeyboard');
/** Whichever chapter is still a stub — found rather than named, so shipping
 *  one does not send this test stale. */
const unwritten = LEARN_CHAPTERS.find((chapter) => chapter.load === null);

describe('chapterStatus', () => {
  it('calls an unauthored chapter coming soon, not locked', () => {
    // "Not written yet" and "not started yet" are different states: telling
    // someone to come back later for an untouched chapter would be nonsense.
    expect(chapterStatus(unwritten!, EMPTY_LEARN_PROGRESS)).toBe('comingSoon');
  });

  it('calls an untouched authored chapter available', () => {
    expect(chapterStatus(chapterOne!, EMPTY_LEARN_PROGRESS)).toBe('available');
  });

  it('reports a part-finished chapter as in progress', () => {
    const progress = withChapterStep(EMPTY_LEARN_PROGRESS, 'meetTheKeyboard', 3);
    expect(chapterStatus(chapterOne!, progress)).toBe('inProgress');
    expect(chapterStep('meetTheKeyboard', progress)).toBe(3);
  });

  it('reports a finished chapter as completed even at step zero', () => {
    const progress = withChapterDone(EMPTY_LEARN_PROGRESS, 'meetTheKeyboard');
    expect(chapterStatus(chapterOne!, progress)).toBe('completed');
  });

  it('keeps the step when marking done, and the done flag when moving step', () => {
    const started = withChapterStep(EMPTY_LEARN_PROGRESS, 'meetTheKeyboard', 5);
    expect(withChapterDone(started, 'meetTheKeyboard').chapters.meetTheKeyboard).toEqual({
      step: 5,
      done: true,
    });
    const finished = withChapterDone(EMPTY_LEARN_PROGRESS, 'meetTheKeyboard');
    expect(withChapterStep(finished, 'meetTheKeyboard', 2).chapters.meetTheKeyboard).toEqual({
      step: 2,
      done: true,
    });
  });
});

describe('stars', () => {
  const ID = 'meetTheKeyboard';

  it('keeps the best of each step, and the very same record when nothing is won', () => {
    const two = withStepStars(EMPTY_LEARN_PROGRESS, ID, 'pressAnything', 2);
    expect(chapterStepStars(ID, two)).toEqual({ pressAnything: 2 });
    expect(withStepStars(two, ID, 'pressAnything', 1)).toBe(two);
    expect(withStepStars(two, ID, 'pressAnything', 2)).toBe(two);
    const three = withStepStars(two, ID, 'pressAnything', 3);
    expect(chapterStepStars(ID, three)).toEqual({ pressAnything: 3 });
  });

  it('keeps the best a chapter came to', () => {
    const three = withChapterDone(EMPTY_LEARN_PROGRESS, ID, 3);
    expect(withChapterDone(three, ID, 1).chapters[ID]?.rating).toBe(3);
    expect(withChapterDone(three, ID).chapters[ID]?.rating).toBe(3);
  });

  it('carries them through every other change to the record', () => {
    const starred = withStepStars(EMPTY_LEARN_PROGRESS, ID, 'pressAnything', 2);
    const later = withChapterStep(withChapterDone(starred, ID, 2), ID, 4);
    expect(later.chapters[ID]).toEqual({
      step: 4,
      done: true,
      stars: { pressAnything: 2 },
      rating: 2,
    });
  });
});

describe('learn progress repository', () => {
  beforeEach(async () => {
    await db.metadata.clear();
  });

  it('starts empty when nothing was ever saved', async () => {
    expect(await loadLearnProgress()).toEqual(EMPTY_LEARN_PROGRESS);
  });

  it('round-trips a record', async () => {
    const progress = withChapterStep(EMPTY_LEARN_PROGRESS, 'meetTheKeyboard', 4);
    await saveLearnProgress(progress);
    expect(await loadLearnProgress()).toEqual(progress);
  });

  it('loads a record from before there were stars, and saves one with them', async () => {
    const old = { v: 1, chapters: { meetTheKeyboard: { step: 9, done: true } } };
    await setMetadata(META_LEARN_PROGRESS, old);
    const loaded = await loadLearnProgress();
    expect(loaded).toEqual(old);
    const starred = withStepStars(loaded, 'meetTheKeyboard', 'pressAnything', 3);
    await saveLearnProgress(starred);
    expect(await loadLearnProgress()).toEqual(starred);
  });

  it('starts over rather than throwing on a corrupted record', async () => {
    // `getMetadata` does no validation, so the Zod parse is the only thing
    // between a bad row and a crash on the Learn tab.
    await setMetadata(META_LEARN_PROGRESS, { v: 99, chapters: 'nonsense' });
    expect(await loadLearnProgress()).toEqual(EMPTY_LEARN_PROGRESS);
  });

  it('rejects a record with a negative step', async () => {
    await setMetadata(META_LEARN_PROGRESS, {
      v: 1,
      chapters: { meetTheKeyboard: { step: -2, done: false } },
    });
    expect(await loadLearnProgress()).toEqual(EMPTY_LEARN_PROGRESS);
  });
});
