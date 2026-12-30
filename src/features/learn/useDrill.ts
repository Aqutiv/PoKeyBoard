import { useEffect, useMemo, useState } from 'react';
import { drillRoundAt, type DrillRound } from './drill';
import type { ExerciseProgress } from './exerciseMatcher';
import type { ExerciseSpec } from './exerciseSpec';
import { starsForFaults, type Stars } from './stars';
import type { DrillStep } from './types';
import {
  FIND_PATIENCE,
  useExercise,
  type ExerciseSession,
  type GuidePatience,
} from './useExercise';

const IDLE_PROGRESS: ExerciseProgress = { done: 0, total: 0, satisfied: false };

/** Long enough to see the note you just found light up, short enough to keep
 *  a five-round drill feeling brisk. */
const HOLD_MS = 500;

/** Only a drill's first round comes with a card to read. */
const NEXT_ROUND_PATIENCE: GuidePatience = { ...FIND_PATIENCE, openingMs: FIND_PATIENCE.pauseMs };

/** The rounds a drill asks to begin with, by number. */
function roundsOf(step: DrillStep | null): readonly number[] {
  return Array.from({ length: step?.rounds ?? 0 }, (_, round) => round);
}

export interface DrillSession {
  /** The current round's spec, or null once every round is done. */
  spec: ExerciseSpec | null;
  round: DrillRound | null;
  /** Live matching for the current round — hints, timers and all. */
  play: ExerciseSession;
  /** Counted in rounds, not notes: "3 of 6". */
  progress: ExerciseProgress;
  /** The rounds asked first are done, and it is asking the slipped ones again. */
  repeating: boolean;
  /** What it earned, by the rounds right first time, once it is done. */
  stars: Stars | null;
  /** Ask it all again, from the first round. */
  reset: () => void;
}

/**
 * Run a drill: ask for a note, wait for it to be played, ask for the next.
 *
 * Almost none of this is new machinery. Each round is an ordinary
 * `ExerciseSpec` handed to `useExercise`, which already resets everything it
 * owns whenever the spec identity changes — so a new round arrives clean, with
 * its own patience timers and its own hint, for free.
 *
 * A round with a wrong key in it is asked once more after the rest. The right
 * key always counts, so nobody is held up, but pressing every key until one
 * works doubles the drill rather than finishing it.
 */
export function useDrill(
  step: DrillStep | null,
  /** The round "Show me" was pressed for, by its exercise. */
  hintedSpec: ExerciseSpec | null = null,
): DrillSession {
  /** The rounds to ask, by number: the drill's own, then those that slipped. */
  const [asked, setAsked] = useState(() => roundsOf(step));
  /** Where in `asked` the drill has got to. */
  const [round, setRound] = useState(0);
  /** The round whose answer is being held on screen; -1 when none is. */
  const [scored, setScored] = useState(-1);
  /** Rounds that took a wrong key or a light, the first time they were asked. */
  const [faults, setFaults] = useState(0);

  // Same render-phase reset the other Learn hooks use: an effect would paint
  // the new step once against the previous one's score.
  const [activeStep, setActiveStep] = useState(step);
  const reset = () => {
    setAsked(roundsOf(step));
    setRound(0);
    setScored(-1);
    setFaults(0);
  };
  if (activeStep !== step) {
    setActiveStep(step);
    reset();
  }

  const total = asked.length;
  const satisfied = total > 0 && round >= total;

  // Memoized so the identity holds *within* a round; a fresh identity is
  // precisely what starts the next one.
  const question = asked[round];
  const current = useMemo(
    () => (step && question !== undefined ? drillRoundAt(step.drill, question) : null),
    // `round` too: a question asked twice running is a new round each time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [step, question, round],
  );
  const repeating = step !== null && round >= step.rounds;

  const play = useExercise(current?.spec ?? null, undefined, {
    patience: round === 0 ? FIND_PATIENCE : NEXT_ROUND_PATIENCE,
    hinted: hintedSpec !== null && hintedSpec === current?.spec,
  });

  // Mark the round answered in render, so the readout ticks on the same frame
  // the note lands. Advancing happens later — see below.
  const holding = scored === round && !satisfied;
  if (play.progress.satisfied && !satisfied && scored !== round) {
    setScored(round);
    if (play.state.faults > 0 && !repeating) setFaults(faults + 1);
    // Once, not until it is clean: a drill has to end.
    if (play.state.slips > 0 && !repeating && question !== undefined) {
      setAsked([...asked, question]);
    }
  }

  // Hold the answer on screen before moving on. Advancing straight away — as
  // this did — replaced the question in the same render that satisfied it, so
  // the moment being celebrated never painted: the note the user just found
  // never got to light up. The timeout is cancelled by leaving the step or
  // unmounting, so a drill can never advance into a chapter it has left.
  useEffect(() => {
    if (scored !== round) return;
    const id = window.setTimeout(() => setRound((current) => current + 1), HOLD_MS);
    return () => window.clearTimeout(id);
  }, [scored, round]);

  return {
    spec: current?.spec ?? null,
    round: current,
    play,
    progress: step
      ? { done: Math.min(round + (holding ? 1 : 0), total), total, satisfied }
      : IDLE_PROGRESS,
    repeating: repeating && !satisfied,
    stars: step && satisfied ? starsForFaults(faults, step.rounds) : null,
    reset,
  };
}
