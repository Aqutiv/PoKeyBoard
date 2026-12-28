import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { audioEngine } from '@/audio/AudioEngine';
import {
  useLiveActiveNotes,
  useSampleLoadProgress,
  useSustainDown,
} from '@/app/hooks/useAudioEngine';
import { useMediaQuery } from '@/app/hooks/useMediaQuery';
import { useRouter } from '@/app/routerContext';
import { whiteKeyCount } from '@/features/keyboard/keyboardGeometry';
import { PianoKeyboard } from '@/features/keyboard/PianoKeyboard';
import { majorTonicName } from '@/features/notation/keySignature';
import { isBusyState } from '@/features/transport/transportMachine';
import { transportController } from '@/features/transport/transportController';
import { useI18n } from '@/i18n/i18nContext';
import type { Messages } from '@/i18n/types';
import { ChapterFinish } from './ChapterFinish';
import { CircleOfFifths } from './CircleOfFifths';
import { KeyboardDiagram } from './KeyboardDiagram';
import { QuizPanel } from './QuizPanel';
import { StaffSnippet } from './StaffSnippet';
import { StarRow } from './StarRow';
import { StepStars } from './StepStars';
import { FLOURISH, isRipple, RIPPLE_MS, rippleAt } from './celebration';
import { findLearnChapter, nextLearnChapter } from './chapters';
import { loadChapterProse } from './content';
import type { ChapterProse } from './content/types';
import { playPhrase, stopDemo, type ScheduledDemo } from './demo';
import { handoffTitle, openHandoff, revealHandoffInLibrary } from './handoff';
import type { DrillRound } from './drill';
import { noteLabel, playedKeyLabel } from './noteLabel';
import type { ExerciseSpec } from './exerciseSpec';
import type { TimedTally } from './timedRun';
import {
  dueNoteId,
  isOctavePinned,
  missedNoteIds,
  needsRangeShift,
  struckNoteIds,
  targetMidisFor,
  timedResult,
  WHOLE_PIANO,
  type MidiRange,
} from './exerciseMatcher';
import {
  chapterStep,
  chapterStepStars,
  withChapterDone,
  withChapterStep,
  withStepStars,
  type LearnProgress,
} from './progress';
import { getOpenPlace, setOpenPlace, type LessonPlace } from './session';
import { chapterStars, weakSteps } from './stars';
import type { LearnChapter, LearnChapterId, LearnPhrase, LearnStep } from './types';
import { useDemoLights } from './useDemoLights';
import { useDrill } from './useDrill';
import { useExercise } from './useExercise';
import { useLessonClick } from './useLessonClick';
import { useQuiz } from './useQuiz';

const DEFAULT_ANCHOR_MIDI = 60;
/** Every Learn phrase is written at this tempo, so the click matches them. */
const DEFAULT_LESSON_BPM = 60;
const LESSON_TIME_SIGNATURE = { numerator: 4, denominator: 4 } as const;
/** Enough that the bar line chosen for a demo is never already passing. */
const LISTEN_LEAD_S = 0.25;
const EMPTY_TARGETS: ReadonlySet<number> = new Set();
const NO_WRONG: ReadonlySet<number> = new Set();
const NO_STEPS: readonly LearnStep[] = [];
/** Lets the closing card land before the flourish does. */
const FLOURISH_AFTER_MS = 150;

/**
 * What a drill round asks for, in words. A reading round asks with its
 * picture, and so does a key round — but for its home note, not the note
 * shown, since it shows none. A switch, so a new kind of pool is a compile
 * error here rather than a round asked in another kind's words.
 */
function drillPrompt(round: DrillRound | null, m: Messages): string {
  if (!round) return '';
  switch (round.kind) {
    case 'readNote':
      return m.learn.playWhatYouSee;
    case 'keyTonic':
      return m.learn.playTonic;
    case 'namedChord': {
      if (!round.chord) return '';
      const quality = m.learn.chordQuality[round.chord.quality];
      const chord = m.learn.chordName({ note: noteLabel(round.chord.root), quality });
      return m.learn.playChord({ chord });
    }
    case 'scaleDegree':
      return m.learn.playDegree({ degree: round.degree ?? 1 });
    case 'keyDegree':
      return m.learn.playDegreeInKey({
        key: m.learn.majorKey({ note: majorTonicName(round.key ?? 0) }),
        degree: round.degree ?? 1,
      });
    case 'relativeMinor':
      return m.learn.playRelativeMinor({
        key: m.learn.majorKey({ note: majorTonicName(round.key ?? 0) }),
      });
    case 'namedKey':
      return m.learn.playNote({ note: round.label });
  }
}

/** How a run with the click went, in words, and how to try it again if it fell short. */
function timedResultText(tally: TimedTally, passed: boolean, m: Messages): string {
  const faults = [
    tally.early > 0 ? m.practice.early({ count: tally.early }) : null,
    tally.late > 0 ? m.practice.late({ count: tally.late }) : null,
    tally.missed > 0 ? m.practice.missed({ count: tally.missed }) : null,
    tally.stray > 0 ? m.learn.strayKeys({ count: tally.stray }) : null,
  ].filter((fault) => fault !== null);
  return [
    m.learn.timedResult({ done: tally.inTime, total: tally.total }),
    faults.length > 0 ? `${faults.join(', ')}.` : null,
    passed ? null : m.learn.comeInAgain,
  ]
    .filter((part) => part !== null)
    .join(' ');
}

/** What a wrong key was called, in the words of the step it was pressed in. */
function wrongKeyLabel(
  midi: number,
  step: LearnStep | undefined,
  round: DrillRound | null,
): string {
  if (step?.kind === 'drill') {
    // A drill that asks in flats answers in flats.
    if (step.drill.kind === 'namedKey') return noteLabel(midi, step.drill.spelling);
    return playedKeyLabel(midi, round?.signature ?? round?.key);
  }
  const phrase =
    step?.kind === 'exercise' && step.spec.kind === 'playAlong' ? step.spec.phrase : undefined;
  return playedKeyLabel(midi, phrase?.keySignature);
}

interface ChapterRunnerProps {
  chapterId: LearnChapterId;
  progress: LearnProgress;
  onProgress: (next: LearnProgress) => void;
  onClose: () => void;
  /** Go straight on to another chapter, from this one's closing card. */
  onOpenChapter: (id: LearnChapterId) => void;
}

/**
 * Runs one chapter full-screen: theory in a card, the keyboard docked beneath.
 *
 * Full-screen rather than a dialog over Play, because two mounted keyboards
 * would each attach their own computer-keyboard listener to `window` (doubling
 * every keypress into two voices under one source id) and the second unmount
 * would clear the first one's sustain. Never mounting them together is the
 * only fix that needs no changes to `PianoKeyboard`'s ownership model.
 */
export function ChapterRunner({
  chapterId,
  progress,
  onProgress,
  onClose,
  onOpenChapter,
}: ChapterRunnerProps) {
  const { m, language } = useI18n();
  const { navigate } = useRouter();
  const meta = findLearnChapter(chapterId);

  const sectionRef = useRef<HTMLElement | null>(null);
  const [chapter, setChapter] = useState<LearnChapter | null>(null);
  const [prose, setProse] = useState<ChapterProse | null>(null);
  // Held apart from `index` so the async load handler can close over a value
  // that never moves, without reading a ref during render.
  const [openingIndex] = useState(() => chapterStep(chapterId, progress));
  const [index, setIndex] = useState(openingIndex);
  // A finished chapter opens on how it went, not on its last page.
  const [place, setPlace] = useState<LessonPlace>(
    () => getOpenPlace() ?? (progress.chapters[chapterId]?.done ? 'card' : 'steps'),
  );
  const [anchorMidi, setAnchorMidi] = useState(DEFAULT_ANCHOR_MIDI);
  const [range, setRange] = useState<MidiRange>({ lowMidi: 60, highMidi: 72 });
  /** The exercise, or the drill round, that "Show me" was pressed for. */
  const [hintedSpec, setHintedSpec] = useState<ExerciseSpec | null>(null);
  const [demoPlaying, setDemoPlaying] = useState(false);
  /** The demo whose notes light as they sound; null for one only to be heard. */
  const [shownDemo, setShownDemo] = useState<ScheduledDemo | null>(null);
  const [settledStepId, setSettledStepId] = useState<string | null>(null);

  // Playback deliberately survives navigation, so a take can still be running
  // when a chapter opens. A lesson cannot compete with it.
  useEffect(() => {
    if (isBusyState(transportController.getState())) transportController.stop();
    // A lesson cannot compete with the Play metronome either, and that one
    // survives navigation whether or not the transport was busy — an idle
    // transport with the click left on is exactly the case the line above
    // does not cover. Two clicks at two tempi is unusable.
    transportController.setMetronomeOn(false);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const load = meta?.load;
    if (!load) return;
    void Promise.all([load(), loadChapterProse(chapterId, language)]).then(
      ([loadedChapter, loadedProse]) => {
        if (cancelled) return;
        setChapter(loadedChapter);
        setProse(loadedProse);
        // Settle the opening step here rather than letting the render-phase
        // reset below catch it. The keyboard is live while the chapter module
        // is still in flight, so a user who shifts the range in that window
        // would otherwise have it snapped back the moment the chapter landed.
        const opening = loadedChapter.steps[Math.min(openingIndex, loadedChapter.steps.length - 1)];
        if (opening) {
          setSettledStepId(opening.id);
          if (opening.anchorMidi !== undefined) setAnchorMidi(opening.anchorMidi);
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [chapterId, language, meta, openingIndex]);

  const steps = chapter?.steps ?? NO_STEPS;
  // The closing card is no step: nothing is asked, clicked or listened to on it.
  const onCard = place === 'card';
  const step: LearnStep | undefined = onCard ? undefined : steps[Math.min(index, steps.length - 1)];
  const spec = step?.kind === 'exercise' ? step.spec : null;

  const loadProgress = useSampleLoadProgress();
  // `noteOn` emits no input event when the pitch has no decoded sample, so an
  // exercise offered before the core pack lands would be quietly unwinnable.
  // Read before the exercise hooks because the click depends on it.
  const pianoReady = loadProgress.phase === 'core-ready' || loadProgress.phase === 'loading-extra';
  // Derived, with an override: a rhythm spec can never be authored without its
  // click, while a theory card can still start one early to introduce the pulse
  // before anything is asked of the reader.
  // A timed line is judged against the same click a rhythm is.
  const timedSpec = spec?.kind === 'rhythm' || (spec?.kind === 'playAlong' && !!spec.timed);
  const wantsClick = step?.click === true || timedSpec;
  // Each step clicks at its own tempo — a chapter about practice steps its
  // passage up from 60 to 100 — and at the tempo every earlier chapter used
  // unless it says otherwise.
  const tempo = step?.tempo ?? DEFAULT_LESSON_BPM;
  const click = useLessonClick(wantsClick && pianoReady, tempo, LESSON_TIME_SIGNATURE);

  const exercise = useExercise(spec, click.beatsAt, {
    listening: demoPlaying,
    hinted: spec !== null && hintedSpec === spec,
  });
  const quiz = useQuiz(step?.kind === 'quiz' ? step : null);
  const drill = useDrill(step?.kind === 'drill' ? step : null, hintedSpec);
  // The same hook the piano lights its own keys from, so the stave and the
  // keyboard under it agree by construction rather than by coincidence. It
  // excludes scheduled playback: a demo lights through `useDemoLights`, apart
  // from the user's own keys, as the matcher also refuses to credit one.
  const heldMidis = useLiveActiveNotes();
  const demoLights = useDemoLights(shownDemo);

  // Everything that resets when the step changes, adjusted during render
  // rather than in an effect — an effect would paint the new step once with
  // the previous one's hint still showing.
  if (step !== undefined && settledStepId !== step.id) {
    setSettledStepId(step.id);
    // Coming back to a step finds it unlit, though its exercise is the same.
    setHintedSpec(null);
    // Its sound is called off below, once this step has gone.
    setDemoPlaying(false);
    setShownDemo(null);
    // Park the keyboard where the step wants it without touching the persisted
    // Play-tab anchor; the ‹ › shifter still moves this local copy.
    if (step.anchorMidi !== undefined) setAnchorMidi(step.anchorMidi);
  }

  // A drill is a run of exercises, so everything downstream of "what is being
  // played right now" reads from whichever of the two is live.
  const isDrill = step?.kind === 'drill';
  const playing = isDrill ? drill.play : exercise;
  const playSpec = isDrill ? drill.spec : spec;
  const readout = isDrill ? drill.progress : exercise.progress;

  // Lit when asked for with "Show me", which lasts for the exercise or the one
  // round, and otherwise only while the player is stuck on a key.
  const showingHint = playSpec !== null && hintedSpec === playSpec;
  const lightsTargets = showingHint || playing.guideOn;
  const targetMidis = useMemo(() => {
    if (!playSpec || !lightsTargets) return EMPTY_TARGETS;
    // A key that can only be one key is lit wherever it is: the screen may not
    // show it, but a light-up keyboard under the hands does.
    return targetMidisFor(playSpec, playing.state, isOctavePinned(playSpec) ? WHOLE_PIANO : range);
  }, [playSpec, lightsTargets, playing.state, range]);

  const wantsShift = playSpec ? needsRangeShift(playSpec, playing.state, range) : false;

  // A written line lights by *position*: the heads played so far, not every
  // head of the pitch being held. `litMidis` stays for every other step.
  const alongSpec = spec?.kind === 'playAlong' ? spec : null;
  // A rhythm is a line too, lit by which note it is and not by which key is down.
  const lineSpec = alongSpec ?? (spec?.kind === 'rhythm' ? spec : null);
  const litNoteIds = useMemo(
    () => (lineSpec ? struckNoteIds(lineSpec, exercise.state) : undefined),
    [lineSpec, exercise.state],
  );
  const focusNoteId = lineSpec ? dueNoteId(lineSpec, exercise.state) : null;
  // How the last run with the click went. Said once it is over, and until the
  // player comes in again.
  const tally = timedSpec ? timedResult(exercise.state) : null;
  const passed = exercise.progress.satisfied;
  const timedText = tally
    ? timedResultText(tally, passed, m)
    : timedSpec && exercise.state.offBeat && exercise.state.timed === null
      ? m.learn.comeIn
      : null;
  const { wrongMidi, wrongOctave } = playing.state;
  const wrongMidis = useMemo(
    () => (wrongMidi === null ? NO_WRONG : new Set([wrongMidi])),
    [wrongMidi],
  );

  const onRangeChange = useCallback((next: MidiRange) => setRange(next), []);

  // A range the step needs shown whole: the keyboard narrows its keys to fit.
  const fitWhites = step?.fit ? whiteKeyCount(step.fit.lowMidi, step.fit.highMidi) : undefined;
  // …down to a floor. Past it, a phone held upright cannot show the range at a
  // playable width, and turning it sideways is the honest answer — asked for
  // instead of the shift hint, since no shift brings two hands on screen.
  const portrait = useMediaQuery('(orientation: portrait)');
  const fitCutShort =
    fitWhites !== undefined && whiteKeyCount(range.lowMidi, range.highMidi) < fitWhites;
  const askToRotate = fitCutShort && portrait;

  // A chord is in and waits on the pedal: say which way it has to go.
  const sustainDown = useSustainDown();

  // Said once, here, so the page and what a visit to another tab comes back
  // to can never disagree.
  const moveTo = useCallback((next: LessonPlace) => {
    setPlace(next);
    setOpenPlace(next);
  }, []);

  const goTo = useCallback(
    (next: number) => {
      setIndex(next);
      onProgress(withChapterStep(progress, chapterId, next));
    },
    [chapterId, onProgress, progress],
  );

  const isLast = steps.length > 0 && index >= steps.length - 1;
  const replaying = place === 'replay';

  // What this step earned just now, and the best each step ever has.
  const stars = exercise.stars ?? drill.stars ?? quiz.stars;
  const earned = chapterStepStars(chapterId, progress);
  const best = step ? earned[step.id] : undefined;
  const stepId = step?.id;
  useEffect(() => {
    if (stars === null || stepId === undefined) return;
    const next = withStepStars(progress, chapterId, stepId, stars);
    if (next !== progress) onProgress(next);
  }, [stars, stepId, progress, chapterId, onProgress]);

  // A switch, not a ternary chain ending in `true`: a new step kind that
  // nobody remembered to gate would otherwise be silently free to advance.
  const canAdvance = ((): boolean => {
    // Done before, and only being done better: nothing holds the player here.
    if (best !== undefined || replaying) return true;
    switch (step?.kind) {
      case 'exercise':
        return exercise.progress.satisfied || exercise.skipAvailable;
      case 'quiz':
        return quiz.satisfied;
      case 'drill':
        return drill.progress.satisfied || drill.play.skipAvailable;
      case 'theory':
      case undefined:
        return true;
    }
  })();

  const rating = progress.chapters[chapterId]?.rating;
  /** The chapter is done, for what its steps have earned. True if that is its best yet. */
  const complete = useCallback((): boolean => {
    const next = chapterStars(steps, earned);
    onProgress(withChapterDone(progress, chapterId, next));
    return next > (rating ?? 0);
  }, [chapterId, earned, onProgress, progress, rating, steps]);

  /** Done, and off to somewhere else: the closing card is there on the way back. */
  const finish = useCallback(() => {
    complete();
    onClose();
  }, [complete, onClose]);

  const handoff = chapter?.handoff;
  // Authored tracks and Classics scores alike: a title only the authored list
  // could find would drop a Classics hand-off to the plain button, silently.
  const handoffName = handoff ? handoffTitle(handoff.trackId) : undefined;
  const [handingOff, setHandingOff] = useState(false);

  // The open outlives the runner if the chapter is closed while it is still
  // in flight — Escape and the close button stay live throughout. Aborted on
  // unmount, as the Library page does with its own opens: a track that lands
  // after the user has gone must not finish the chapter and pull them to Play
  // from wherever they went instead.
  const handoffAbort = useRef<AbortController | null>(null);
  useEffect(() => () => handoffAbort.current?.abort(), []);

  const onHandoff = useCallback(() => {
    if (!handoff || handingOff) return;
    setHandingOff(true);
    const controller = new AbortController();
    handoffAbort.current = controller;
    // The track is opened before Play's settings are touched: a Training mode
    // switched on with nothing loaded would be a surprise on the next visit to
    // Play. The chapter is finished either way — it was — and a track that
    // would not open is left to be found in the Library by hand rather than on
    // an empty Play.
    // Left to be found in the Library, it is shown in its own folder — a
    // Classics score is fetched on first open, so offline it cannot load.
    void openHandoff(handoff, controller.signal).then(
      (opened) => {
        if (controller.signal.aborted) return;
        setHandingOff(false);
        finish();
        if (!opened) revealHandoffInLibrary(handoff.trackId);
        navigate(opened ? 'play' : 'library');
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        console.error('Opening the chapter hand-off failed:', error);
        setHandingOff(false);
        finish();
        revealHandoffInLibrary(handoff.trackId);
        navigate('library');
      },
    );
  }, [finish, handingOff, handoff, navigate]);

  // Published for the same reason as `data-piano-ready`: a timing-gated
  // exercise is otherwise raced rather than driven. Written to the DOM rather
  // than rendered, because the click's origin is a fact about a running
  // external system and mirroring it into React state would mean a setState
  // inside the effect that starts it.
  useEffect(() => {
    const section = sectionRef.current;
    if (!section) return;
    const origin = click.originMs();
    if (origin === null) section.removeAttribute('data-click-origin-ms');
    else section.setAttribute('data-click-origin-ms', String(origin));
  });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const listen = step?.listen;
  const demoTimer = useRef<number | undefined>(undefined);
  const demoAbort = useRef<AbortController | null>(null);
  // On a phone the staff can fill the card, with the words under it out of
  // sight: how a run went comes into view when it is said, and the line does
  // again when the next run begins.
  const cardRef = useRef<HTMLDivElement | null>(null);
  const shownResult = useRef({ stepId, shown: false });
  const resultShown = timedText !== null || stars !== null;
  useEffect(() => {
    const before = shownResult.current;
    shownResult.current = { stepId, shown: resultShown };
    const show = (selector: string): void =>
      cardRef.current?.querySelector(selector)?.scrollIntoView?.({ block: 'nearest' });
    if (resultShown) show(stars === null ? '.learn-exercise__result' : '.learn-done');
    else if (before.shown && before.stepId === stepId) show('.learn-staff__canvas');
  }, [stepId, resultShown, stars]);

  // A demo belongs to its step: leaving calls off what has not sounded yet, and
  // stops one still loading from starting over the next step.
  useEffect(
    () => () => {
      if (!demoAbort.current) return;
      demoAbort.current.abort();
      demoAbort.current = null;
      window.clearTimeout(demoTimer.current);
      stopDemo();
    },
    [stepId],
  );

  // Every demo goes through here — a step's Listen, "Show me", and an ear
  // quiz's Hear it — so all of them share the one lock.
  // Resolves whether the phrase was actually scheduled — an ear quiz counts a
  // round as heard only then, not on the click, since preparing a cold range
  // is async and can fail outright.
  // `show` lights its keys, and its notes on the staff, as they sound; an ear
  // quiz says no, since the lights would answer it.
  const playDemo = useCallback(
    (phrase: LearnPhrase, show: boolean): Promise<boolean> => {
      // Guarded here rather than only by the buttons' `disabled`, because the
      // "Show me" hint calls this too.
      if (demoPlaying) return Promise.resolve(false);
      // Claimed before the await, not after it. Preparing a cold range can take
      // seconds, and the button used to stay live for every one of them — each
      // extra click scheduling another copy over the first.
      setDemoPlaying(true);
      window.clearTimeout(demoTimer.current);
      const controller = new AbortController();
      demoAbort.current = controller;
      // Started on the next bar line whenever a click is running, so the demo is
      // heard *against* the beat rather than merely near it. A whole bar of lead
      // is deliberate: it doubles as the count-in.
      const startAt = click.nextBarAudioTime(audioEngine.currentTime + LISTEN_LEAD_S);
      return playPhrase(phrase, {
        startAtAudioTime: startAt ?? undefined,
        signal: controller.signal,
      }).then(
        (demo) => {
          if (!demo || controller.signal.aborted) return false;
          if (show) setShownDemo(demo);
          // The button simply waits the phrase out.
          demoTimer.current = window.setTimeout(() => {
            setDemoPlaying(false);
            setShownDemo(null);
          }, demo.remainingMs);
          return true;
        },
        (error: unknown) => {
          console.warn('Learn demo failed to play:', error);
          // Never strand the button: a demo that could not be prepared is a
          // demo that is not playing.
          if (!controller.signal.aborted) setDemoPlaying(false);
          return false;
        },
      );
    },
    [click, demoPlaying],
  );

  const onListen = useCallback(() => {
    if (listen) void playDemo(listen, true);
  }, [listen, playDemo]);
  const onHear = useCallback((phrase: LearnPhrase) => playDemo(phrase, false), [playDemo]);

  // A step done runs a light up the keys, on screen and on the piano. Not over
  // a demo still playing, and not for someone who asked for less motion.
  const calm = useMediaQuery('(prefers-reduced-motion: reduce)');
  const earnedNow = stars !== null;
  const ripples = useRef({ calm, demoPlaying });
  useEffect(() => {
    ripples.current = { calm, demoPlaying };
  });
  useEffect(() => {
    if (!earnedNow || ripples.current.calm || ripples.current.demoPlaying) return;
    const ripple = rippleAt(audioEngine.currentTime);
    const over = (): void => setShownDemo((shown) => (shown === ripple ? null : shown));
    setShownDemo(ripple);
    const id = window.setTimeout(over, RIPPLE_MS);
    return () => {
      window.clearTimeout(id);
      over();
    };
  }, [earnedNow, stepId]);

  const [celebrating, setCelebrating] = useState(false);
  useEffect(() => {
    if (!celebrating) return;
    const id = window.setTimeout(() => {
      setCelebrating(false);
      void playDemo(FLOURISH, true);
    }, FLOURISH_AFTER_MS);
    return () => window.clearTimeout(id);
  }, [celebrating, playDemo]);

  /** Onto the closing card, with a flourish if there is something to celebrate. */
  const toCard = (celebrate: boolean): void => {
    moveTo('card');
    setCelebrating(celebrate);
    setAnchorMidi(DEFAULT_ANCHOR_MIDI);
    // Whatever step comes next is come to afresh, the one just left included.
    setSettledStepId(null);
    // Now rather than on the way back in, when it would count against the step.
    setHintedSpec(null);
    setDemoPlaying(false);
    setShownDemo(null);
  };

  const advance = (): void => {
    if (replaying) toCard(complete());
    else if (isLast) {
      complete();
      toCard(true);
    } else goTo(index + 1);
  };
  const openStep = (next: number, how: LessonPlace): void => {
    setCelebrating(false);
    moveTo(how);
    goTo(next);
  };
  const nextChapter = nextLearnChapter(chapterId);

  const playAgain = (): void => {
    // What was shown last time has to be asked for again.
    setHintedSpec(null);
    if (isDrill) drill.reset();
    else exercise.reset();
  };

  const title = m.learn.chapterTitles[chapterId];
  const text = step ? prose?.[step.id] : undefined;

  // A switch, like `canAdvance`: a new kind of picture that nobody taught the
  // runner to draw would otherwise leave its step silently blank.
  const visual = step?.visual;
  // A demo of the very line on the staff lights it there too, note by note, in
  // place of the user's own until it is over. One of another phrase — a rhythm
  // heard on two pitches, say — has no written notes here to light.
  const staffDemo =
    visual?.kind === 'staff' && shownDemo?.phrase === visual.phrase ? demoLights : null;
  const picture = ((): ReactNode => {
    switch (visual?.kind) {
      case undefined:
        return null;
      case 'keyboard':
        return (
          <KeyboardDiagram
            lowMidi={visual.lowMidi}
            highMidi={visual.highMidi}
            highlight={visual.highlight}
            highlightSecondary={visual.highlightSecondary}
            labels={visual.labels}
            spelling={visual.spelling}
            labelText={visual.labelText}
            ariaLabel={m.learn.diagramLabel}
          />
        );
      case 'staff':
        return (
          <StaffSnippet
            phrase={visual.phrase}
            staves={visual.staves}
            showRests={visual.rests}
            chrome={visual.chrome}
            ariaLabel={m.learn.staffLabel}
            litMidis={heldMidis}
            litNoteIds={staffDemo?.noteIds ?? litNoteIds}
            missedNoteIds={staffDemo ? undefined : missedNoteIds(exercise.state)}
            focusNoteId={staffDemo ? ([...staffDemo.noteIds][0] ?? null) : focusNoteId}
          />
        );
      case 'circle':
        return (
          <CircleOfFifths
            highlight={visual.highlight}
            highlightSecondary={visual.highlightSecondary}
            relativeMinors={visual.relativeMinors}
            ariaLabel={m.learn.circleLabel}
          />
        );
    }
  })();

  return (
    <section
      className="page learn-runner"
      aria-label={title}
      data-piano-ready={pianoReady ? 'true' : 'false'}
      data-step-kind={step?.kind}
      ref={sectionRef}
    >
      <header className="learn-runner__bar">
        <div className="learn-runner__heading">
          <h1 className="learn-runner__title">{title}</h1>
          <p className="learn-runner__step">
            {steps.length === 0
              ? m.learn.loadingChapter
              : onCard
                ? m.learn.completed
                : m.learn.stepOf({ step: index + 1, steps: steps.length })}
            {best === undefined ? null : <StarRow stars={best} />}
          </p>
        </div>
        <button
          type="button"
          className="learn-runner__close"
          aria-label={m.learn.close}
          onClick={onClose}
        >
          <svg
            viewBox="0 0 24 24"
            aria-hidden="true"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          >
            <path d="M7 7l10 10M17 7 7 17" />
          </svg>
        </button>
      </header>

      <div className="learn-runner__card" ref={cardRef}>
        {onCard && chapter && prose ? (
          <ChapterFinish
            rating={rating}
            weak={weakSteps(steps, earned).map(({ id }) => ({
              id,
              heading: prose[id]?.heading ?? '',
              stars: earned[id] ?? 0,
            }))}
            onReplay={(id) =>
              openStep(
                steps.findIndex((candidate) => candidate.id === id),
                'replay',
              )
            }
            onRestart={() => openStep(0, 'steps')}
          />
        ) : text ? (
          <>
            <h2 className="learn-card__heading">{text.heading}</h2>
            {text.body.map((paragraph) => (
              <p key={paragraph} className="learn-card__body">
                {paragraph}
              </p>
            ))}
          </>
        ) : (
          <p className="learn-card__body">{m.learn.loadingChapter}</p>
        )}

        {picture}

        {listen ? (
          <button
            type="button"
            className="btn btn--small learn-card__listen"
            onClick={onListen}
            disabled={demoPlaying}
          >
            {m.learn.listen}
          </button>
        ) : null}

        {step?.kind === 'quiz' ? (
          <QuizPanel session={quiz} onHear={onHear} hearing={demoPlaying} />
        ) : null}

        {step?.kind === 'exercise' || isDrill ? (
          <div className="learn-exercise">
            {/* A reading round asks with a picture, so the staff stands where
                a spoken prompt otherwise would. */}
            {drill.round?.phrase ? (
              <StaffSnippet
                phrase={drill.round.phrase}
                staves={drill.round.staves}
                // A signature is said, as a key quiz says it: it is what is
                // drawn, and the key is still left to be worked out.
                ariaLabel={
                  drill.round.signature !== undefined
                    ? m.learn.keySignatureLabel({ fifths: drill.round.signature })
                    : m.learn.staffLabel
                }
                litMidis={heldMidis}
              />
            ) : null}
            {/* A drill's prompt changes every round, so it is announced; an
                exercise's is fixed prose and would only repeat itself. */}
            <p className="learn-exercise__prompt" role={isDrill ? 'status' : undefined}>
              {isDrill ? drillPrompt(drill.round, m) : text?.prompt}
            </p>
            {/* With the click this counts up on every beat, which a live region
                would talk over: only the result below is announced. A run that
                fell short says its own count there, so this one steps aside. */}
            <p
              className={
                readout.satisfied ? 'learn-exercise__progress is-done' : 'learn-exercise__progress'
              }
              role={timedSpec ? undefined : 'status'}
            >
              {!pianoReady
                ? m.learn.loadingPiano
                : readout.satisfied
                  ? m.learn.exerciseDone
                  : tally
                    ? null
                    : m.learn.progress({ done: readout.done, total: readout.total })}
            </p>
            {timedSpec ? (
              <p className="learn-exercise__result" role="status">
                {timedText}
              </p>
            ) : null}
            {/* Always there, so a screen reader hears what lands in it. */}
            <p className="learn-exercise__wrong" role={timedSpec ? undefined : 'status'}>
              {wrongMidi === null || readout.satisfied || tally
                ? null
                : wrongOctave
                  ? m.learn.wrongOctave
                  : m.learn.wrongKey({ note: wrongKeyLabel(wrongMidi, step, drill.round) })}
            </p>
            {isDrill && drill.repeating ? (
              <p className="learn-exercise__shift">{m.learn.drillAgain}</p>
            ) : null}
            {alongSpec?.pedal && exercise.state.along?.pedalOwed && !readout.satisfied ? (
              <p className="learn-exercise__pedal">
                {sustainDown ? m.learn.pedalChange : m.learn.pedalPress}
              </p>
            ) : null}
            {askToRotate && !readout.satisfied ? (
              <p className="learn-exercise__shift">{m.learn.rotateHint}</p>
            ) : wantsShift && pianoReady && !readout.satisfied ? (
              <p className="learn-exercise__shift">{m.learn.shiftHint}</p>
            ) : null}
            {stars === null ? null : <StepStars stars={stars} onAgain={playAgain} />}
            <div className="learn-exercise__actions">
              {/* In a drill the guide has already shown all there is to show. */}
              {playing.hintAvailable && !showingHint && !(isDrill && playing.guideOn) ? (
                <button
                  type="button"
                  className="btn btn--small"
                  onClick={() => {
                    setHintedSpec(playSpec);
                    if (listen) onListen();
                  }}
                >
                  {m.learn.showMe}
                </button>
              ) : null}
              {!isDrill && exercise.progress.done > 0 && !exercise.progress.satisfied ? (
                <button type="button" className="btn btn--small" onClick={exercise.reset}>
                  {m.learn.tryAgain}
                </button>
              ) : null}
              {playing.skipAvailable ? (
                <button type="button" className="btn btn--small" onClick={advance}>
                  {m.learn.skipStep}
                </button>
              ) : null}
            </div>
          </div>
        ) : null}

        {isLast && step !== undefined && !replaying ? (
          <div className="learn-card__outro">
            {handoff && handoffName ? (
              <>
                <p className="learn-card__body">
                  {handoff.speed !== undefined && handoff.loopBeats
                    ? m.learn.practiseOnPlayToolsHint({ speed: Math.round(handoff.speed * 100) })
                    : m.learn.practiseOnPlayHint}
                </p>
                <button
                  type="button"
                  className="btn btn--small"
                  onClick={onHandoff}
                  disabled={handingOff}
                >
                  {m.learn.practiseOnPlay({ title: handoffName })}
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn btn--small"
                onClick={() => {
                  // Closes as well as completes: the chapter is now finished, so
                  // coming back to Learn should land on the outline.
                  finish();
                  navigate('play');
                }}
              >
                {m.learn.tryOnPlay}
              </button>
            )}
          </div>
        ) : null}
      </div>

      <footer className="learn-runner__footer">
        {onCard ? (
          <>
            <button type="button" className="btn" onClick={onClose}>
              {m.learn.backToLessons}
            </button>
            {nextChapter ? (
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => onOpenChapter(nextChapter.id)}
              >
                {m.learn.nextChapter({ title: m.learn.chapterTitles[nextChapter.id] })}
              </button>
            ) : null}
          </>
        ) : (
          <>
            <button
              type="button"
              className="btn"
              onClick={() => goTo(Math.max(0, index - 1))}
              // One step was picked to play again: before it is the closing card.
              disabled={index === 0 || replaying}
            >
              {m.learn.back}
            </button>
            <button
              type="button"
              className="btn btn--primary"
              onClick={advance}
              disabled={!canAdvance || steps.length === 0}
            >
              {replaying ? m.learn.replayDone : isLast ? m.learn.finish : m.learn.next}
            </button>
          </>
        )}
      </footer>

      <div className="learn-runner__keyboard">
        <PianoKeyboard
          targetMidis={targetMidis}
          wrongMidis={wrongMidis}
          demoCues={demoLights?.keys ?? null}
          demoIsDecoration={isRipple(shownDemo)}
          anchorMidi={anchorMidi}
          onAnchorChange={setAnchorMidi}
          // Every step starts its letter rows where it is written: an octave
          // moved with Z/X ends with the step it was moved in.
          parkId={step?.id}
          onRangeChange={onRangeChange}
          minVisibleWhites={fitWhites}
        />
      </div>
    </section>
  );
}
