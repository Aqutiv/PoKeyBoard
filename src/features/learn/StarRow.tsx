import { useMessages } from '@/i18n/i18nContext';
import { MAX_STARS } from './stars';

interface StarRowProps {
  /** How many of the stars are won. */
  stars: number;
  /** Large where they are the news: a step just finished, a chapter's close. */
  size?: 'small' | 'large';
}

/** Stars won, out of the most there are. */
export function StarRow({ stars, size = 'small' }: StarRowProps) {
  const m = useMessages();
  return (
    <span className={`star-row is-${size}`} role="img" aria-label={m.learn.stars({ stars })}>
      {Array.from({ length: MAX_STARS }, (_, index) => (
        <svg
          key={index}
          className={index < stars ? 'star-row__star is-won' : 'star-row__star'}
          viewBox="0 0 24 24"
          aria-hidden="true"
        >
          <path d="M12 2.6l2.9 5.9 6.5.95-4.7 4.6 1.1 6.45L12 17.45 6.2 20.5l1.1-6.45-4.7-4.6 6.5-.95z" />
        </svg>
      ))}
    </span>
  );
}
