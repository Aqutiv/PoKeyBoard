import { useCallback, useEffect, useRef, useState } from 'react';
import { subscribeFrame } from '@/app/frameClock';
import { audioEngine } from '@/audio/AudioEngine';
import {
  initExercise,
  progressOf,
  reduceExercise,
  targetMidisFor,
  timedResult,
  WHOLE_PIANO,
  type ExerciseInput,
  type ExerciseProgress,
  type ExerciseState,
} from './exerciseMatcher';
import type { ExerciseSpec } from './exerciseSpec';
import { starsForFaults, starsForTally, type Stars } from './stars';

/** Long enough to think, short enough not to feel abandoned. */
const HINT_AFTER_MS = 15_000;
/**
 * When the next key lights by itself, as a guide: after `slips` wrong keys, or
 * `pauseMs` without getting any further. Until the first key is pressed it is
 * `openingMs` instead, since someone still reading the step is not stuck.
 */
export interface GuidePatience {
  slips: number;
  pauseMs: number;
  openingMs: number;
}
/** A line to play: finding the key is not the point, so help comes at once. */
export const LINE_PATIENCE: GuidePatience = {
  slips: 1,
  pauseMs: 5_000,
  openingMs: HINT_AFTER_MS,
};
/** A key to find: the light is the answer, so it takes longer to give. */
export const FIND_PATIENCE: GuidePatience = {
  slips: 2,
  pauseMs: 10_000,
  openingMs: HINT_AFTER_MS,
};

/** How soon an exercise's guide lights. A switch, so a new kind has to say. */
export function guidePatienceFor(spec: ExerciseSpec): GuidePatience {
  switch (spec.kind) {
    case 'sequence':
    case 'playAlong':
    case 'rhythm':
      return LINE_PATIENCE;
    case 'distinctKeys':
    case 'risingLeap':
    case 'pitchClass':
    case 'exactKeys':
    case 'interval':
    case 'blackKeyGroup':
    case 'chord':
      return FIND_PATIENCE;
  }
}
/** Nobody should be trapped on step one of a beginner course. */
const SKIP_AFTER_MS = 30_000;

const IDLE_PROGRESS: ExerciseProgress = { done: 0, total: 0, satisfied: false };

/**
 * The moment of the click the player was hearing at `audioTime`. Through
 * Bluetooth headphones that is well behind the clock, and playing to what they
 * heard would otherwise read as playing late.
 */
function heardAt(audioTime: number): number {
  return audioTime - audioEngine.getOutputLatencyMs() / 1000;
}

export interface ExerciseGuideOptions {
  /** When the guide lights; the kind of exercise decides unless this does. */
  patience?: GuidePatience;
  /** A demo is playing: listening is not being stuck, so the guide waits. */
  listening?: boolean;
  /** The player asked to be shown: every key due is lit until it is played. */
  hinted?: boolean;
}

export interface ExerciseSession {
  state: ExerciseState;
  progress: ExerciseProgress;
  /** The player is stuck: light the next key until it is played. */
  guideOn: boolean;
  hintAvailable: boolean;
  skipAvailable: boolean;
  /** What it earned, once it is done. */
  stars: Stars | null;
  reset: () => void;
}

const LIT: ExerciseInput = { kind: 'lit' };

/**
 * Drive one exercise from live keyboard input.
 *
 * Matching lives entirely in the pure reducer; this hook owns only the
 * subscription, the held-note bookkeeping the engine does not do for us, and
 * the patience timers. Idle time is counted in ticks rather than read off
 * a clock, so nothing here is impure at render time.
 */
export function useExercise(
  spec: ExerciseSpec | null,
  /** Converts an audio-clock time to fractional click beats; `null` when no
   *  click is running. Must be referentially stable — see `LessonClick`. */
  beatsAt?: (audioTimeSeconds: number) => number | null,
  { patience: givenPatience, listening = false, hinted = false }: ExerciseGuideOptions = {},
): ExerciseSession {
  const guide = givenPatience ?? (spec ? guidePatienceFor(spec) : FIND_PATIENCE);
  const [state, setState] = useState<ExerciseState>(initExercise);
  /**
   * How far the player's patience has run since it was last renewed (`epoch`):
   * 0, then 1 once a hint is due, 2 once a skip is. Two timers move it on, so a
   * lesson renders when help is offered rather than every second until then.
   */
  const [patience, setPatience] = useState({ epoch: 0, stage: 0 });
  const renewPatience = useCallback(
    () => setPatience((previous) => ({ epoch: previous.epoch + 1, stage: 0 })),
    [],
  );
  const heldRef = useRef<Set<number>>(new Set());

  const reset = useCallback(() => {
    setState(initExercise());
    renewPatience();
  }, [renewPatience]);

  // Dropping state when a prop changes belongs in render, not an effect: an
  // effect would paint the new step once against the old step's progress.
  //
  // `current` matters as much as the reset. Reading `state` here would report
  // the *previous* spec's progress for one render — harmless when a step
  // changes on a click, but a drill hands over a new spec the instant a round
  // is satisfied, and a stale "satisfied" would make it skip a round.
  const [activeSpec, setActiveSpec] = useState(spec);
  // The furthest this step has got, so patience runs out on someone going
  // round in circles as surely as on someone doing nothing.
  const [bestDone, setBestDone] = useState(0);
  let current = state;
  if (activeSpec !== spec) {
    current = initExercise();
    setActiveSpec(spec);
    setState(current);
    renewPatience();
    setBestDone(0);
  }

  useEffect(() => {
    if (!spec) return;
    // Keys already down when the step opens must not be credited, but their
    // eventual release still has to balance the held set.
    heldRef.current = new Set(audioEngine.getActiveNotes());

    // The pedal as one pedal: whichever of the on-screen button, Space or a
    // MIDI pedal moved it. The per-source `sustain` input events below would
    // report a second source going down as a press while the first still
    // held the dampers up — no change at all to the ear, so none to the
    // lesson. The engine's combined state reports only real changes, and
    // also a panic reset, which emits no input event at all.
    const stopPedal = audioEngine.subscribeSustain((down) => {
      const audioTime = audioEngine.currentTime;
      const input: ExerciseInput = {
        kind: 'pedal',
        down,
        atMs: audioTime * 1000,
        atBeats: beatsAt?.(heardAt(audioTime)) ?? null,
      };
      setState((current) => reduceExercise(spec, current, input));
    });

    const stopKeys = audioEngine.subscribeInput((event) => {
      if (event.type === 'sustain') return;
      const atMs = event.audioTime * 1000;
      // From seconds, not from `atMs`: the grid speaks audio-clock seconds, so
      // routing through the rounded millisecond value would lose precision for
      // nothing.
      const atBeats = beatsAt?.(heardAt(event.audioTime)) ?? null;
      const held = heldRef.current;
      let input: ExerciseInput;

      if (event.type === 'on') {
        // A repeated note-on with no note-off between is the shape a doubled
        // keyboard would take; ignoring it costs nothing and immunizes us.
        if (held.has(event.midi)) return;
        held.add(event.midi);
        input = { kind: 'press', midi: event.midi, atMs, atBeats, held: new Set(held) };
      } else {
        // `AudioEngine.noteOff` emits unconditionally, even for a note that
        // never sounded because no sample was decoded for it.
        if (!held.delete(event.midi)) return;
        input = { kind: 'release', midi: event.midi, atMs, atBeats, held: new Set(held) };
      }

      // The reducer is pure, so a double invocation under StrictMode is safe.
      setState((current) => reduceExercise(spec, current, input));
    });
    return () => {
      stopPedal();
      stopKeys();
    };
    // `beatsAt` must be referentially stable — `useLessonClick` returns a
    // ref-backed callback for exactly this reason. An unstable one would
    // resubscribe on every render and drop the held set with each rebuild.
  }, [spec, beatsAt]);

  const progress = spec ? progressOf(spec, current) : IDLE_PROGRESS;

  // A run with the click goes on whether or not a key is pressed, so while one
  // is going the clock is read each frame. The reducer hands the same state
  // back until a note goes by, so nothing renders in between.
  const running = current.timed !== null && !current.timed.over;
  useEffect(() => {
    if (!spec || !beatsAt || !running) return;
    return subscribeFrame(() => {
      const input: ExerciseInput = {
        kind: 'tick',
        atBeats: beatsAt(heardAt(audioEngine.currentTime)),
      };
      setState((current) => reduceExercise(spec, current, input));
    });
  }, [spec, beatsAt, running]);

  // Only getting further than ever before buys more patience. Resetting on any
  // change meant a timed line — where every slip sends the readout back to
  // nothing — never offered help to the person retrying it hardest.
  if (progress.done > bestDone) {
    setBestDone(progress.done);
    renewPatience();
  }

  const satisfied = progress.satisfied;
  const { epoch } = patience;
  useEffect(() => {
    if (!spec || satisfied) return;
    const runOutTo = (stage: number) => () =>
      setPatience((previous) =>
        previous.epoch === epoch ? { epoch, stage: Math.max(previous.stage, stage) } : previous,
      );
    const hint = window.setTimeout(runOutTo(1), HINT_AFTER_MS);
    const skip = window.setTimeout(runOutTo(2), SKIP_AFTER_MS);
    return () => {
      window.clearTimeout(hint);
      window.clearTimeout(skip);
    };
  }, [spec, satisfied, epoch]);

  // The place the player last ran out of time at. Moving on from it puts the
  // guide out by itself, so each light lasts for one key and no longer.
  const [pausedAt, setPausedAt] = useState<{ spec: ExerciseSpec; done: number } | null>(null);
  const { done } = progress;
  const pauseMs = current.started ? guide.pauseMs : guide.openingMs;
  useEffect(() => {
    if (!spec || satisfied || listening) return;
    const id = window.setTimeout(() => setPausedAt({ spec, done }), pauseMs);
    return () => window.clearTimeout(id);
  }, [spec, satisfied, listening, done, pauseMs]);
  // For good: coming back to the same count, after "Try again", is a new wait.
  if (pausedAt !== null && (pausedAt.spec !== spec || pausedAt.done !== done)) setPausedAt(null);
  const outOfTime = pausedAt !== null && pausedAt.spec === spec && pausedAt.done === done;

  const guideOn =
    spec !== null && !satisfied && !listening && (current.stuck >= guide.slips || outOfTime);

  // A note shown is not a note found, and costs the step's third star. Except
  // the one a line opens on, lit because the player was still reading: help
  // that came before they began says nothing of how they played.
  const stillReading = !current.started && guide === LINE_PATIENCE;
  if (
    spec !== null &&
    !satisfied &&
    !current.faulted &&
    (hinted || (guideOn && !stillReading)) &&
    // A step that takes any key has none to light.
    targetMidisFor(spec, current, WHOLE_PIANO).size > 0
  ) {
    setState((latest) => reduceExercise(spec, latest, LIT));
  }

  const tally = timedResult(current);
  const stars = !satisfied
    ? null
    : tally
      ? starsForTally(tally)
      : starsForFaults(current.faults, progress.total);

  return {
    state: current,
    progress,
    guideOn,
    stars,
    hintAvailable: !satisfied && patience.stage >= 1,
    skipAvailable: !satisfied && patience.stage >= 2,
    reset,
  };
}
