import { useCallback, useEffect, useState } from 'react';
import { loadLearnProgress, saveLearnProgress } from '@/data/learnProgressRepository';
import { useMessages } from '@/i18n/i18nContext';
import { useSettingsStore } from '@/state/useSettingsStore';
import { SegmentedSwitch } from '@/ui/SegmentedSwitch';
import { ChapterRunner } from './ChapterRunner';
import { StarRow } from './StarRow';
import { findLearnChapter, LEARN_SECTIONS_BY_LEVEL } from './chapters';
import { LEARN_LEVEL_IDS } from './levels';
import { chapterStatus, EMPTY_LEARN_PROGRESS, type LearnProgress } from './progress';
import { getOpenChapter, setOpenChapter } from './session';
import type { LearnChapterId, LearnChapterMeta } from './types';
import './learn.css';

/** A course in playing: chapters of theory and exercises, beginner to advanced. */
export function LearnPage() {
  const m = useMessages();
  // Persisted, so the level the user was browsing is the one they come back to.
  const level = useSettingsStore((s) => s.learnLevel);
  const setLevel = useSettingsStore((s) => s.setLearnLevel);

  const [progress, setProgress] = useState<LearnProgress>(EMPTY_LEARN_PROGRESS);
  const [progressLoaded, setProgressLoaded] = useState(false);
  // Seeded from module state, so stepping over to another tab mid-lesson and
  // coming back returns to the chapter rather than the outline.
  const [openId, setOpenIdState] = useState<LearnChapterId | null>(getOpenChapter);

  const setOpenId = useCallback((id: LearnChapterId | null) => {
    setOpenChapter(id);
    setOpenIdState(id);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void loadLearnProgress()
      // A blank slate beats a Learn tab that never renders.
      .catch(() => EMPTY_LEARN_PROGRESS)
      .then((loaded) => {
        // A late arrival must not clobber progress made while it was in flight.
        if (cancelled) return;
        setProgress(loaded);
        setProgressLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const persist = useCallback((next: LearnProgress) => {
    setProgress(next);
    void saveLearnProgress(next).catch((error: unknown) => {
      // Losing a step marker is not worth interrupting a lesson for.
      console.error('Saving learn progress failed:', error);
    });
  }, []);

  // Nothing renders until progress is in. The runner reads the step to open on
  // exactly once, so mounting it against an empty record — which is what a
  // restored chapter would do — would silently restart the chapter.
  if (!progressLoaded) return null;

  if (openId !== null) {
    return (
      <ChapterRunner
        // A chapter opened from another's closing card begins afresh.
        key={openId}
        chapterId={openId}
        progress={progress}
        onProgress={persist}
        onClose={() => setOpenId(null)}
        onOpenChapter={(id) => {
          // The outline waits behind it at the level it belongs to.
          const next = findLearnChapter(id);
          if (next) setLevel(next.level);
          setOpenId(id);
        }}
      />
    );
  }

  const renderChapter = (chapter: LearnChapterMeta) => {
    const title = m.learn.chapterTitles[chapter.id];
    const status = chapterStatus(chapter, progress);
    const locked = status === 'comingSoon';
    const { step = 0, rating } = progress.chapters[chapter.id] ?? {};
    return (
      <li key={chapter.id} className={`learn-item is-${status}`}>
        <button
          type="button"
          className="learn-item__main"
          disabled={locked}
          aria-label={locked ? m.learn.lockedLabel({ title }) : m.learn.openLabel({ title })}
          onClick={() => setOpenId(chapter.id)}
        >
          <span className="learn-item__number">
            {m.learn.chapterNumber({ order: chapter.order })}
            {locked ? (
              <svg
                className="learn-item__lock"
                viewBox="0 0 24 24"
                aria-hidden="true"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <rect x="5" y="11" width="14" height="9" rx="2" />
                <path d="M8 11V7.5a4 4 0 0 1 8 0V11" />
              </svg>
            ) : null}
          </span>
          <span className="learn-item__title">{title}</span>
          <span className="learn-item__blurb">{m.learn.chapterBlurbs[chapter.id]}</span>
          <span className="learn-item__meta">
            {locked ? m.learn.comingSoon : null}
            {status === 'completed' ? m.learn.completed : null}
            {status === 'completed' && rating !== undefined ? <StarRow stars={rating} /> : null}
            {status === 'inProgress' ? m.learn.resumeAt({ step: step + 1 }) : null}
          </span>
        </button>
      </li>
    );
  };

  const sections = LEARN_SECTIONS_BY_LEVEL[level];
  const availableCount = sections.reduce(
    (count, section) => count + section.chapters.filter((c) => c.load !== null).length,
    0,
  );
  const renderSections = (upcoming: boolean) =>
    sections.map((section) => {
      const chapters = section.chapters.filter((chapter) => (chapter.load === null) === upcoming);
      if (!chapters.length) return null;
      const headingId = `learn-part-${section.part}-${upcoming ? 'upcoming' : 'available'}`;
      return (
        <section className="learn-part" key={section.part} aria-labelledby={headingId}>
          <h2 className="learn-part__heading" id={headingId}>
            {m.learn.partTitles[section.part]}
          </h2>
          <ul className="learn-list">{chapters.map(renderChapter)}</ul>
        </section>
      );
    });

  return (
    <section className="page" aria-label={m.learn.title}>
      <header className="page__header">
        <h1 className="page__title">{m.learn.title}</h1>
      </header>
      <p className="page__hint">{m.workflow.availableLessons({ count: availableCount })}</p>
      {/* Three levels at 320px leave ~92px each, and "Intermediate" needs
          ~88px at 14px, so the labels shrink. */}
      <SegmentedSwitch
        ariaLabel={m.learn.levelLabel}
        options={LEARN_LEVEL_IDS.map((id) => ({ value: id, label: m.learn.levels[id] }))}
        value={level}
        onChange={setLevel}
        shrink
      />
      {/* One scroller over all the parts, not one per part, so the headings
          can stick as their chapters pass beneath them. */}
      <div className="learn-scroll">
        {renderSections(false)}
        {sections.some((section) => section.chapters.some((chapter) => chapter.load === null)) && (
          <details className="learn-upcoming" key={level}>
            <summary>{m.workflow.upcoming}</summary>
            {renderSections(true)}
          </details>
        )}
      </div>
    </section>
  );
}
