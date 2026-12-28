import { majorTonicName } from '@/features/notation/keySignature';
import { useMessages } from '@/i18n/i18nContext';
import type { Messages } from '@/i18n/types';
import { KeyboardDiagram } from './KeyboardDiagram';
import { StaffSnippet } from './StaffSnippet';
import { StepStars } from './StepStars';
import { noteLabel } from './noteLabel';
import type { LearnPhrase } from './types';
import { QUIZ_HIGH_MIDI, QUIZ_LOW_MIDI, type QuizSession } from './useQuiz';

interface QuizPanelProps {
  session: QuizSession;
  /**
   * Play an ear round's chord or scale. The runner's demo player, lock and all: a
   * scheduled note cannot be unscheduled, so a second press while the first
   * is still sounding must be refused rather than stacked on top.
   */
  onHear: (phrase: LearnPhrase) => Promise<boolean>;
  /** A demo is sounding; the Hear button waits for it. */
  hearing: boolean;
}

/*
 * Each of these is exhaustive, like the runner's `canAdvance` — the prompt over
 * the question's kind, the other two over the kinds of answer. A new one is a
 * compile error here rather than a round quietly asked in another kind's words.
 */

/** What the round asks, in words. */
function promptFor(session: QuizSession, m: Messages): string {
  switch (session.kind) {
    case 'nameTheKey':
      return m.learn.quizPrompt;
    case 'readNote':
      return m.learn.readNotePrompt;
    case 'chordQuality':
      return m.learn.chordQualityPrompt;
    case 'minorForm':
      return m.learn.minorFormPrompt;
    case 'keySignature':
      return m.learn.keySignaturePrompt;
  }
}

/** Answer button `index`'s words: a note's name, a key's, or what the ear is asked for. */
function choiceLabel(session: QuizSession, index: number, m: Messages): string {
  // By the key, not the home note: F♯ major and G♭ major share one.
  if (session.keys) return majorTonicName(session.keys[index] ?? 0);
  const choice = session.choices[index] ?? 0;
  switch (choice) {
    case 'major':
    case 'minor':
      return m.learn.chordQualityAnswer[choice];
    case 'natural':
    case 'harmonic':
    case 'melodic':
      return m.learn.minorFormAnswer[choice];
    default:
      return noteLabel(choice, session.spelling);
  }
}

/** What a wrong answer is corrected to. */
function correctionFor(session: QuizSession, m: Messages): string {
  // The round's own key, never a note built from `midi`: a signature round
  // draws no key to build one from.
  if (session.signature !== null) {
    return m.learn.keySignatureWrong({
      key: m.learn.majorKey({ note: majorTonicName(session.signature) }),
    });
  }
  switch (session.correct) {
    case 'major':
    case 'minor':
      return m.learn.chordQualityWrong({ answer: m.learn.chordQuality[session.correct] });
    case 'natural':
    case 'harmonic':
    case 'melodic':
      return m.learn.minorFormWrong({ answer: m.learn.minorForm[session.correct] });
    default:
      return m.learn.quizWrong({ answer: noteLabel(session.midi, session.spelling) });
  }
}

/**
 * A recognition round: the app shows — or plays — something, and the user
 * names it.
 *
 * Rendered inline in the chapter card and deliberately **not** a dialog. The
 * computer-keyboard input layer ignores every keystroke while
 * `[aria-modal="true"]` exists anywhere on the page, so making this a modal
 * would silently kill note input for the whole lesson.
 */
export function QuizPanel({ session, onHear, hearing }: QuizPanelProps) {
  const m = useMessages();
  const byEar = session.kind === 'chordQuality' || session.kind === 'minorForm';

  return (
    <div className="learn-quiz">
      {byEar ? (
        // Nothing to look at on purpose: a chord or a scale drawn on a staff can
        // be told by counting, and this question is about the sound.
        <button
          type="button"
          className="btn btn--small learn-quiz__hear"
          disabled={hearing || session.hear === null || session.satisfied}
          onClick={() => {
            if (!session.hear) return;
            const { markHeard } = session;
            // Heard once it is actually scheduled, not on the click: loading a
            // cold range takes time and can fail, and answers unlocked on the
            // click would open the round with nothing played.
            void onHear(session.hear).then((played) => {
              if (played) markHeard();
            });
          }}
        >
          {m.learn.hearIt}
        </button>
      ) : session.phrase ? (
        // The staff is the question. For a note, the label stays generic on
        // purpose — naming the note would announce the answer, and for the
        // same reason no `litMidis` is passed: lighting the head when the
        // matching key is pressed would let the quiz be brute-forced. A
        // signature is different: saying "two sharps" is saying what is drawn,
        // and leaves the key to be worked out, so it is said.
        <StaffSnippet
          phrase={session.phrase}
          staves={session.staves}
          ariaLabel={
            session.signature !== null
              ? m.learn.keySignatureLabel({ fifths: session.signature })
              : m.learn.staffLabel
          }
        />
      ) : (
        <KeyboardDiagram
          lowMidi={QUIZ_LOW_MIDI}
          highMidi={QUIZ_HIGH_MIDI}
          highlight={[session.midi]}
          spelling={session.spelling}
          ariaLabel={m.learn.diagramLabel}
        />
      )}
      <p className="learn-quiz__prompt">{promptFor(session, m)}</p>
      <div className="learn-quiz__choices">
        {session.choices.map((choice, index) => {
          const label = choiceLabel(session, index, m);
          return (
            <button
              key={String(choice)}
              type="button"
              className="learn-quiz__choice"
              aria-label={m.learn.quizAnswerLabel({ note: label })}
              disabled={session.satisfied || session.needsHearing}
              onClick={() => session.answer(choice)}
            >
              {label}
            </button>
          );
        })}
      </div>
      <p
        className={session.satisfied ? 'learn-quiz__status is-done' : 'learn-quiz__status'}
        role="status"
      >
        {session.satisfied
          ? m.learn.exerciseDone
          : session.wrong !== null
            ? correctionFor(session, m)
            : m.learn.progress({ done: session.done, total: session.total })}
      </p>
      {session.stars ? <StepStars stars={session.stars} onAgain={session.reset} /> : null}
    </div>
  );
}
