import { useMessages } from '@/i18n/i18nContext';
import { StarRow } from './StarRow';

interface ChapterFinishProps {
  /** The chapter's stars; undefined for one finished before there were any. */
  rating: number | undefined;
  /** The steps with the most to gain, weakest first. */
  weak: readonly { id: string; heading: string; stars: number }[];
  onReplay: (stepId: string) => void;
  onRestart: () => void;
}

/** How a chapter went, and what is worth another go: the last thing it shows. */
export function ChapterFinish({ rating, weak, onReplay, onRestart }: ChapterFinishProps) {
  const m = useMessages();
  return (
    <div className="learn-finish">
      <h2 className="learn-finish__heading">{m.learn.chapterDone}</h2>
      {rating === undefined ? null : <StarRow stars={rating} size="large" />}
      {weak.length > 0 ? (
        <>
          <p className="learn-finish__hint" id="learn-finish-weak">
            {m.learn.weakSteps}
          </p>
          <ul className="learn-finish__steps" aria-labelledby="learn-finish-weak">
            {weak.map((step) => (
              <li key={step.id}>
                <button
                  type="button"
                  className="learn-finish__step"
                  onClick={() => onReplay(step.id)}
                >
                  <span>{step.heading}</span>
                  <StarRow stars={step.stars} />
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <button type="button" className="btn btn--small" onClick={onRestart}>
        {m.learn.restartChapter}
      </button>
    </div>
  );
}
