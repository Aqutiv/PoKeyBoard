import { useMessages } from '@/i18n/i18nContext';
import { StarRow } from './StarRow';
import { MAX_STARS, type Stars } from './stars';

/** What a finished step earned, and the way to earn more of it. */
export function StepStars({ stars, onAgain }: { stars: Stars; onAgain: () => void }) {
  const m = useMessages();
  return (
    <div className="learn-done">
      <StarRow stars={stars} size="large" />
      {stars < MAX_STARS ? (
        <button type="button" className="btn btn--small" onClick={onAgain}>
          {m.learn.playAgain}
        </button>
      ) : null}
    </div>
  );
}
