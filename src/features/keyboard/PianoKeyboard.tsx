import { TooltipButton } from '@/ui/TooltipButton';
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { subscribeFrame } from '@/app/frameClock';
import { useLiveKeyVelocities, useSustainDown } from '@/app/hooks/useAudioEngine';
import { audioEngine } from '@/audio/AudioEngine';
import type { Hand, KeyCue } from '@/domain/hands';
import type { PedalEvent } from '@/domain/takeTypes';
import { contributeRange } from '@/audio/playableRange';
import {
  isPedalDownIn,
  sustainIntervals,
  type SustainInterval,
} from '@/features/transport/sustainPedal';
import { transportController } from '@/features/transport/transportController';
import { useTakeStore } from '@/state/useTakeStore';
import { useMessages } from '@/i18n/i18nContext';
import { useSettingsStore } from '@/state/useSettingsStore';
import { midiToNoteName } from '@/utils/midi';
import { BASE_SPAN_SEMITONES, BaseOctave } from './baseOctave';
import { ComputerKeyboardInput, isModalOpen, isTextInput } from './computerKeyboard';
import { GamepadInput } from './gamepadInput';
import {
  FOLLOW_LOOKAHEAD_MS,
  FOLLOW_MANUAL_HOLD_MS,
  FOLLOW_MIN_INTERVAL_MS,
  followAnchor,
} from './keyboardFollow';
import {
  anchorToReveal,
  BLACK_KEY_HEIGHT,
  computeVisibleWhites,
  FULL_RANGE_HIGH,
  FULL_RANGE_LOW,
  hitTestKey,
  isWhiteKey,
  layoutKeyboard,
  maxLowMidiFor,
  snapToWhite,
  stepWhites,
  touchVelocity,
  type KeyboardLayout,
} from './keyboardGeometry';
import { keyShade } from './keyShading';
import { cuesMove, NO_KEYS, takeCuesAt } from './playbackCues';
import { KeyboardPointerTracker } from './pointerTracker';
import { clearScreenCues, publishScreenCues } from './screenCues';
import { SoundingNotes } from './soundingNotes';
import { registerMidiKeyboard } from './useMidiInput';
import './keyboard.css';

/**
 * How deep a key is lit, as a share of its hand's full colour (keyShading.ts),
 * for keyboard.css to mix. Two properties, one per channel: the take's is
 * written straight onto the key by the frame loop and the player's is
 * rendered, and React, which rewrites only the style properties it rendered,
 * would otherwise take the take's away whenever the player let a key go.
 */
const TAKE_SHADE = '--take-shade';
type KeyStyle = CSSProperties & { '--live-shade'?: string; '--take-shade'?: string };

/** Whether two sets of lit keys light the same keys, by the same hands, as deep. */
function sameCues(a: ReadonlyMap<number, KeyCue>, b: ReadonlyMap<number, KeyCue>): boolean {
  if (a === b) return true;
  if (a.size !== b.size) return false;
  for (const [midi, cue] of a) {
    const other = b.get(midi);
    if (!other || other.hand !== cue.hand || other.velocity !== cue.velocity) return false;
  }
  return true;
}

/** Set or clear a boolean data attribute, touching the DOM only on a change. */
function setFlag(element: HTMLElement, name: string, on: boolean): void {
  if (on === name in element.dataset) return;
  if (on) element.dataset[name] = '';
  else delete element.dataset[name];
}

/**
 * Mark a key pressed while it is lit, by the player's hand (`is-active`,
 * rendered) or by the take (`data-playback`, drawn by the frame loop), so a
 * screen reader is told what the eye is shown. Touches the DOM only on a change.
 */
function syncPressed(element: HTMLElement): void {
  const pressed = String(element.classList.contains('is-active') || 'playback' in element.dataset);
  if (element.getAttribute('aria-pressed') === pressed) return;
  element.setAttribute('aria-pressed', pressed);
}

interface PianoKeyProps {
  midi: number;
  black: boolean;
  /** Place and width on the bed, as CSS percentages. */
  left: string;
  width: string;
  ariaLabel: string;
  /** The name printed on a white key, or null. */
  name: string | null;
  active: boolean;
  /** How deep a key the player holds is lit (`--live-shade`), or undefined. */
  liveShade: string | undefined;
  target: boolean;
  wrong: boolean;
  /**
   * The hand a demo plays this key with, and how deep it lights, or undefined.
   * Rendered under the names the frame loop writes for a take, so the two look
   * alike; a key bed shows one or the other, never both.
   */
  demoHand: Hand | undefined;
  demoShade: string | undefined;
  register: (midi: number, element: HTMLDivElement | null) => void;
}

/**
 * One key. Memoised on plain values, so a key played re-renders that key and
 * not the other eighty-seven: on a slow machine that is the difference between
 * a note lighting at once and a frame late.
 */
const PianoKey = memo(function PianoKey({
  midi,
  black,
  left,
  width,
  ariaLabel,
  name,
  active,
  liveShade,
  target,
  wrong,
  demoHand,
  demoShade,
  register,
}: PianoKeyProps) {
  const ref = useCallback(
    (element: HTMLDivElement | null) => register(midi, element),
    [register, midi],
  );
  const style: KeyStyle = { left, width };
  if (liveShade !== undefined) style['--live-shade'] = liveShade;
  if (demoShade !== undefined) style[TAKE_SHADE] = demoShade;
  return (
    <div
      ref={ref}
      role="button"
      tabIndex={-1}
      aria-label={ariaLabel}
      className={`piano-key piano-key--${black ? 'black' : 'white'}${active ? ' is-active' : ''}${
        target ? ' is-target' : ''
      }${wrong ? ' is-wrong' : ''}`}
      data-target={target ? 'true' : undefined}
      data-playback={demoHand}
      style={style}
    >
      {name === null ? null : (
        <span className="piano-key__label" aria-hidden="true">
          {name}
        </span>
      )}
    </div>
  );
});

interface PianoKeyboardProps {
  /**
   * Light the keys the take plays under the moving playhead — playback, an
   * overdub's backing, a scrub — each in the shade of the hand that plays it,
   * as deep as it is played, and the pedal cue with them. Drawn on the frame
   * clock straight onto the keys, so a fast run lights every note without
   * rendering React at all.
   */
  playbackCues?: boolean;
  /**
   * Slide the key bed to where playback is playing, and mark the edges when
   * it plays past them; see `followAnchor`. Needs `playbackCues`.
   */
  followPlayback?: boolean;
  /** Extra controls rendered between the range shifter and Sustain. */
  controlsExtra?: ReactNode;
  /**
   * Keys the user is being asked to press, styled apart from the ones they are
   * holding: a target is a request, an active key is a fact.
   */
  targetMidis?: ReadonlySet<number>;
  /**
   * Keys the user pressed that were not the ones being asked for. Flashed
   * apart from both, so a wrong note reads as wrong rather than as progress.
   */
  wrongMidis?: ReadonlySet<number>;
  /**
   * Keys a lesson's demo is playing, lit as a take's are; null while no demo
   * plays. Not for a key bed with `playbackCues`, which draws a take there.
   */
  demoCues?: ReadonlyMap<number, KeyCue> | null;
  /** Its keys past an edge are no notes to miss, so the edge stays dark. */
  demoIsDecoration?: boolean;
  /**
   * Slide the key bed so a target off the visible window comes into view.
   * Training needs it — a hold on a key the user cannot see is a dead end —
   * while Learn keeps its own anchor and must not be moved.
   */
  revealTargets?: boolean;
  /**
   * Park this keyboard here instead of at the persisted `keyboardAnchorMidi`.
   * Pass `onAnchorChange` alongside it, or the range shifter has nothing to
   * move. Learn uses this so a lesson never relocates the Play keyboard.
   */
  anchorMidi?: number;
  onAnchorChange?: (midi: number) => void;
  /**
   * With `anchorMidi`: a new value re-parks the letter rows' octave on the
   * anchor even when the anchor itself has not moved. Learn passes the step's
   * id, so an octave moved with Z/X lasts for the step it was moved in —
   * G major needs one to reach its top notes — and the next step's keys play
   * where its prose says they do.
   */
  parkId?: string;
  /** Reported whenever the visible window changes, including on first layout. */
  onRangeChange?: (range: { lowMidi: number; highMidi: number }) => void;
  /**
   * Show at least this many white keys, narrowing them to fit — down to a
   * floor; see `computeVisibleWhites`. Learn asks for it when a step's line
   * spans more than a phone shows, since a scale cannot pause for a shift.
   */
  minVisibleWhites?: number;
}

export const PianoKeyboard = memo(function PianoKeyboard({
  playbackCues = false,
  followPlayback = false,
  controlsExtra,
  targetMidis,
  wrongMidis,
  demoCues = null,
  demoIsDecoration = false,
  revealTargets = false,
  anchorMidi: anchorMidiOverride,
  onAnchorChange,
  parkId,
  onRangeChange,
  minVisibleWhites,
}: PianoKeyboardProps) {
  const m = useMessages();
  const keysRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState(0);

  const liveVelocities = useLiveKeyVelocities();
  const velocityShading = useSettingsStore((s) => s.velocityShading);
  const velocityMode = useSettingsStore((s) => s.velocityMode);
  const fixedVelocity = useSettingsStore((s) => s.fixedVelocity);
  const touchSensitivity = useSettingsStore((s) => s.touchSensitivity);
  const showNoteLabels = useSettingsStore((s) => s.showNoteLabels);
  const gamepadEnabled = useSettingsStore((s) => s.gamepadInput);
  // Both selectors run unconditionally; the override is chosen afterwards.
  const storeAnchorMidi = useSettingsStore((s) => s.keyboardAnchorMidi);
  const storeSetAnchorMidi = useSettingsStore((s) => s.setKeyboardAnchorMidi);
  const anchorMidi = anchorMidiOverride ?? storeAnchorMidi;
  const setAnchorMidi = onAnchorChange ?? storeSetAnchorMidi;
  // Both pedal sources — the button's own latch and a held Space — live in the
  // engine, so the button shows the damper's real state.
  const pedalDown = useSustainDown();

  useEffect(
    () => () => {
      audioEngine.setSustain(false, 'ui-pedal');
    },
    [],
  );

  useEffect(() => {
    const element = keysRef.current;
    if (!element) return;
    // Measure immediately so the first paint fits, then track resizes.
    setContainerWidth(element.clientWidth);
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0;
      setContainerWidth(width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const element = keysRef.current;
    if (!element) return;
    // iPadOS WebKit can still show its loupe over non-selectable content.
    // The key bed already owns this gesture, so cancel touchstart natively.
    const preventLoupe = (event: TouchEvent) => event.preventDefault();
    element.addEventListener('touchstart', preventLoupe, { passive: false });
    return () => element.removeEventListener('touchstart', preventLoupe);
  }, []);

  const visibleWhites = useMemo(
    () => computeVisibleWhites(containerWidth, minVisibleWhites),
    [containerWidth, minVisibleWhites],
  );

  const layout: KeyboardLayout = useMemo(() => {
    const anchor = snapToWhite(Math.max(FULL_RANGE_LOW, Math.min(anchorMidi, FULL_RANGE_HIGH)), 1);
    // Clamp so the whole window fits below C8 — the view never shrinks/stretches.
    const low = Math.min(anchor, maxLowMidiFor(visibleWhites));
    const high = stepWhites(low, visibleWhites, 1);
    return layoutKeyboard(low, high);
  }, [anchorMidi, visibleWhites]);

  // Shared by both input sources so Z/X and the bumpers can never disagree
  // about the octave. Held outside the effects below, which re-run whenever the
  // velocity or the toggle changes and would otherwise reset it to C4.
  const [baseOctave] = useState(() => new BaseOctave());

  // Where the anchor is driven from outside — a Learn lesson parking the
  // keyboard on the register it is teaching — follow it into that register, so
  // the letter rows reach what is on screen rather than wherever Z/X last left
  // them. Without this a lesson pitched below middle C is quietly unplayable
  // from a computer keyboard: `A` sounds C4, the written note stays dark, and
  // `needsRangeShift` says nothing, because it only fires when *no* target is
  // on screen — one reachable note silences it for the other.
  //
  // Snapped **down to a C**, not to the anchor itself. `KEY_TO_SEMITONE` is
  // chromatic from the base with the black keys on the upper row, so a base
  // that is not a C puts the black row on white keys and reads as a different
  // instrument from the one on screen. A lesson anchored at E4 therefore keeps
  // the base at C4, exactly as before.
  //
  // Play passes no override — it persists its own anchor — so this is inert
  // there, and Z/X keep their absolute meaning outside a lesson.
  //
  // `parkId` re-runs it where the anchor alone would not: two steps parked on
  // the same key share an anchor, so an octave moved with Z/X in the first
  // would otherwise carry into the second. It is not read, only listened to.
  useEffect(() => {
    if (anchorMidiOverride === undefined) return;
    baseOctave.set(Math.floor(layout.lowMidi / 12) * 12);
  }, [anchorMidiOverride, layout.lowMidi, baseOctave, parkId]);

  // Load any sample roots the playable registers need: the visible range, plus
  // wherever Z/X and the bumpers have moved the base. Those notes are off
  // screen, so nothing else asks for them, and a root more than nine semitones
  // away leaves getSample empty-handed — the note would just not sound. MIDI
  // input contributes its own register alongside this one; the engine is told
  // the union of the two.
  useEffect(() => {
    const load = () => {
      const base = baseOctave.get();
      contributeRange(
        'keyboard',
        Math.min(layout.lowMidi, base),
        Math.max(layout.highMidi, base + BASE_SPAN_SEMITONES),
      );
    };
    load();
    return baseOctave.subscribe(load);
  }, [layout.lowMidi, layout.highMidi, baseOctave]);

  // Learn recomputes which keys to highlight from the window on screen.
  useEffect(() => {
    onRangeChange?.({ lowMidi: layout.lowMidi, highMidi: layout.highMidi });
  }, [layout.lowMidi, layout.highMidi, onRangeChange]);

  // A target below or above the window would be asked for and never shown.
  // Anchored on the lowest, so a chord that spans more than the window at
  // least starts where the hand does.
  useEffect(() => {
    if (!revealTargets || !targetMidis || targetMidis.size === 0) return;
    let lowest = Infinity;
    let anyOutside = false;
    for (const midi of targetMidis) {
      lowest = Math.min(lowest, midi);
      if (midi < layout.lowMidi || midi > layout.highMidi) anyOutside = true;
    }
    if (!anyOutside) return;
    const next = anchorToReveal(lowest, layout.lowMidi, visibleWhites);
    if (next !== layout.lowMidi) setAnchorMidi(next);
  }, [revealTargets, targetMidis, layout.lowMidi, layout.highMidi, visibleWhites, setAnchorMidi]);

  // A light-up keyboard shows the keys asked for and the wrong ones too.
  const [cueOwner] = useState(() => Symbol('PianoKeyboard'));
  useEffect(() => {
    publishScreenCues(cueOwner, targetMidis, wrongMidis, demoCues);
  }, [cueOwner, targetMidis, wrongMidis, demoCues]);
  useEffect(() => () => clearScreenCues(cueOwner), [cueOwner]);

  const [tracker] = useState(
    () =>
      new KeyboardPointerTracker({
        noteOn: (midi, velocity, pointerId) =>
          audioEngine.noteOn(midi, velocity, `pointer:${pointerId}`),
        noteOff: (midi, pointerId) => audioEngine.noteOff(midi, `pointer:${pointerId}`),
      }),
  );

  // Never leave sounding keys behind when the layout shifts or we unmount.
  useEffect(() => () => tracker.releaseAll(), [tracker, layout.lowMidi, layout.highMidi]);

  /** Each key on the bed, by pitch, for the cues drawn straight onto it. */
  const keyElements = useRef(new Map<number, HTMLDivElement>());
  const sustainRef = useRef<HTMLButtonElement | null>(null);
  /** When the player last moved the bed themselves; following waits a while after. */
  const manualShiftAtRef = useRef(Number.NEGATIVE_INFINITY);
  // What the frame loop reads, kept current without restarting it.
  const frameInputs = useRef({
    layout,
    visibleWhites,
    followPlayback,
    setAnchorMidi,
    liveCount: 0,
    velocityShading,
  });
  useEffect(() => {
    frameInputs.current = {
      layout,
      visibleWhites,
      followPlayback,
      setAnchorMidi,
      liveCount: liveVelocities.size,
      velocityShading,
    };
  });

  // A key's `aria-pressed` is written, here and by the frame loop, and never
  // rendered. The take presses keys between renders, where a rendered value
  // cannot follow; and React, which rewrites a prop only when its own value
  // changes, would put a key the player lets go of back up while the take
  // still plays it. A layout effect, so it lands before paint as a prop would.
  // Only the player's own presses (`is-active`), a demo's and new keys change
  // it here.
  useLayoutEffect(() => {
    for (const element of keyElements.current.values()) syncPressed(element);
  }, [liveVelocities, demoCues, layout]);

  useEffect(() => {
    if (!playbackCues) return;
    const sounding = new SoundingNotes();
    let pedalSource: readonly PedalEvent[] | null = null;
    let pedalIntervals: readonly SustainInterval[] = [];
    const pedalDownAt = (pedals: readonly PedalEvent[], ms: number): boolean => {
      if (pedals.length === 0) return false;
      if (pedals !== pedalSource) {
        pedalSource = pedals;
        pedalIntervals = sustainIntervals(pedals);
      }
      return isPedalDownIn(pedalIntervals, ms);
    };
    let followedAt = Number.NEGATIVE_INFINITY;
    /**
     * What the keys were last drawn showing. Most frames of a performance light
     * the same keys as the frame before, and then the eighty-eight keys need not
     * be visited at all. A new layout makes new keys, which show nothing yet.
     */
    let shown: {
      cues: ReadonlyMap<number, KeyCue>;
      pedalDown: boolean;
      followsVelocity: boolean;
      layout: KeyboardLayout;
    } | null = null;

    const show = (cues: ReadonlyMap<number, KeyCue>, pedalDown: boolean) => {
      const { velocityShading: followsVelocity, layout: currentLayout } = frameInputs.current;
      if (
        shown &&
        shown.pedalDown === pedalDown &&
        shown.followsVelocity === followsVelocity &&
        shown.layout === currentLayout &&
        sameCues(shown.cues, cues)
      ) {
        return;
      }
      shown = { cues, pedalDown, followsVelocity, layout: currentLayout };
      for (const [midi, element] of keyElements.current) {
        const cue = cues.get(midi);
        // Read back from the key rather than remembered, as the hand is: a key
        // the layout has just made anew carries neither.
        const shade = cue ? keyShade(cue.velocity, followsVelocity) : '';
        if (element.style.getPropertyValue(TAKE_SHADE) !== shade) {
          if (shade) element.style.setProperty(TAKE_SHADE, shade);
          else element.style.removeProperty(TAKE_SHADE);
        }
        const hand = cue?.hand;
        if (element.dataset.playback === hand) continue;
        if (hand) element.dataset.playback = hand;
        else delete element.dataset.playback;
        syncPressed(element);
      }
      const { lowMidi, highMidi } = frameInputs.current.layout;
      let below = false;
      let above = false;
      for (const midi of cues.keys()) {
        if (midi < lowMidi) below = true;
        else if (midi > highMidi) above = true;
      }
      if (keysRef.current) {
        setFlag(keysRef.current, 'offscreenLow', below);
        setFlag(keysRef.current, 'offscreenHigh', above);
      }
      if (sustainRef.current) setFlag(sustainRef.current, 'cue', pedalDown);
    };

    const onFrame = (now: number) => {
      // The keys go down as their notes are heard, not as they are played.
      const heard = transportController.getHeard();
      const { state, playheadMs: ms } = heard;
      const take = useTakeStore.getState().take;
      const cues = takeCuesAt(
        sounding,
        heard,
        transportController.heardNotes(take.notes),
        transportController.getTrainingTargets(),
      );
      show(cues, pedalDownAt(take.pedalEvents, ms));
      if (state === 'scrubbing') return;

      const inputs = frameInputs.current;
      if (
        state !== 'playing' ||
        !inputs.followPlayback ||
        now - followedAt < FOLLOW_MIN_INTERVAL_MS ||
        now - manualShiftAtRef.current < FOLLOW_MANUAL_HOLD_MS ||
        // Never slide the keys out from under a hand playing along.
        inputs.liveCount > 0 ||
        tracker.activePointerCount > 0
      ) {
        return;
      }
      const next = followAnchor(
        { now: [...cues.keys()], soon: sounding.startingWithin(ms, FOLLOW_LOOKAHEAD_MS) },
        inputs.layout.lowMidi,
        inputs.visibleWhites,
      );
      if (next === null) return;
      followedAt = now;
      inputs.setAnchorMidi(next);
    };

    let stopFrames: (() => void) | null = null;
    const sync = () => {
      const moving = cuesMove(transportController.getHeard().state);
      if (moving && !stopFrames) {
        stopFrames = subscribeFrame(onFrame);
      } else if (!moving && stopFrames) {
        stopFrames();
        stopFrames = null;
        show(NO_KEYS, false);
      }
    };
    sync();
    const unsubscribe = transportController.subscribeState(sync);
    return () => {
      unsubscribe();
      stopFrames?.();
      show(NO_KEYS, false);
    };
  }, [playbackCues, tracker]);

  // Desktop computer-keyboard input.
  useEffect(() => {
    const input = new ComputerKeyboardInput(baseOctave);
    input.setVelocity(fixedVelocity);
    return input.attach({
      noteOn: (midi, velocity) => audioEngine.noteOn(midi, velocity, 'kbd'),
      noteOff: (midi) => audioEngine.noteOff(midi, 'kbd'),
      setSustain: (down) => audioEngine.setSustain(down, 'kbd-pedal'),
    });
  }, [fixedVelocity, baseOctave]);

  // Game-controller input. Its own source ids keep held notes and the pedal
  // independent of the computer keyboard's.
  useEffect(() => {
    if (!gamepadEnabled) return;
    const input = new GamepadInput(baseOctave);
    input.setVelocity(fixedVelocity);
    return input.attach({
      noteOn: (midi, velocity) => audioEngine.noteOn(midi, velocity, 'gamepad'),
      noteOff: (midi) => audioEngine.noteOff(midi, 'gamepad'),
      setSustain: (down) => audioEngine.setSustain(down, 'gamepad-pedal'),
    });
  }, [fixedVelocity, gamepadEnabled, baseOctave]);

  const locate = useCallback(
    (event: React.PointerEvent): { midi: number | null; velocity: number } => {
      const element = keysRef.current;
      if (!element) return { midi: null, velocity: 0 };
      const rect = element.getBoundingClientRect();
      const xUnits = ((event.clientX - rect.left) / rect.width) * layout.whiteCount;
      const yFraction = (event.clientY - rect.top) / rect.height;
      const midi = hitTestKey(layout, xUnits, yFraction);
      if (midi === null) return { midi: null, velocity: 0 };
      if (velocityMode === 'fixed') return { midi, velocity: fixedVelocity };
      const withinKey = isWhiteKey(midi) ? yFraction : yFraction / BLACK_KEY_HEIGHT;
      return { midi, velocity: touchVelocity(withinKey, touchSensitivity) };
    },
    [layout, velocityMode, fixedVelocity, touchSensitivity],
  );

  const onPointerDown = useCallback(
    (event: React.PointerEvent) => {
      event.preventDefault();
      keysRef.current?.setPointerCapture(event.pointerId);
      const { midi, velocity } = locate(event);
      tracker.down(event.pointerId, midi, velocity);
    },
    [locate, tracker],
  );

  const onPointerMove = useCallback(
    (event: React.PointerEvent) => {
      const { midi, velocity } = locate(event);
      tracker.move(event.pointerId, midi, velocity);
    },
    [locate, tracker],
  );

  const onPointerEnd = useCallback(
    (event: React.PointerEvent) => {
      tracker.up(event.pointerId);
    },
    [tracker],
  );

  /**
   * A step is one white key, because the bed always starts and ends on a
   * whole one — `stepWhites` counts its white start, so 2 is the next along.
   * Black keys still come into view as the window slides.
   */
  const shiftRange = useCallback(
    (direction: 1 | -1, step: 'key' | 'octave') => {
      tracker.releaseAll();
      manualShiftAtRef.current = performance.now();
      const next =
        step === 'octave'
          ? layout.lowMidi + direction * 12
          : stepWhites(layout.lowMidi, 2, direction);
      setAnchorMidi(Math.min(maxLowMidiFor(visibleWhites), Math.max(FULL_RANGE_LOW, next)));
    },
    [layout.lowMidi, setAnchorMidi, tracker, visibleWhites],
  );

  // Arrow and page keys mirror the on-screen shift buttons.
  useEffect(() => {
    const RANGE_KEYS: Record<string, [1 | -1, 'key' | 'octave']> = {
      ArrowLeft: [-1, 'key'],
      ArrowRight: [1, 'key'],
      PageDown: [-1, 'octave'],
      PageUp: [1, 'octave'],
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isTextInput(event.target)) return;
      // The dialog's own scrollable body wants the page keys.
      if (isModalOpen()) return;
      const shift = RANGE_KEYS[event.key];
      if (!shift) return;
      // Otherwise the browser scrolls the page out from under the keyboard.
      event.preventDefault();
      shiftRange(...shift);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [shiftRange]);

  /**
   * The on-screen half of MIDI input. The MIDI device itself is owned by the
   * app shell so it plays on every tab; these two only make sense while a key
   * bed is mounted, so they are lent for as long as this one is.
   */
  useEffect(
    () =>
      registerMidiKeyboard({
        reveal: (midi) => {
          const next = anchorToReveal(midi, layout.lowMidi, visibleWhites);
          if (next === layout.lowMidi) return;
          // The keys are about to move out from under any held pointer,
          // exactly as they do when the shift buttons are used. It is the
          // player's own move, too: following waits, as it does after those.
          tracker.releaseAll();
          manualShiftAtRef.current = performance.now();
          setAnchorMidi(next);
        },
        shiftOctave: (direction) => shiftRange(direction, 'octave'),
      }),
    [layout.lowMidi, visibleWhites, setAnchorMidi, tracker, shiftRange],
  );

  // Toggling against the engine rather than a local latch means a panic reset
  // that dropped the pedal is recovered by the very next click.
  const toggleSustain = useCallback(() => {
    audioEngine.setSustain(!audioEngine.isSustainDown(), 'ui-pedal');
  }, []);

  const registerKey = useCallback((midi: number, element: HTMLDivElement | null) => {
    if (element) keyElements.current.set(midi, element);
    else keyElements.current.delete(midi);
  }, []);

  /** What each key shows that only the layout and language decide, worked out once. */
  const keyFaces = useMemo(() => {
    const whiteWidthPercent = 100 / layout.whiteCount;
    const faces = layout.keys.map((key) => {
      const name = midiToNoteName(key.midi);
      return {
        midi: key.midi,
        black: key.isBlack,
        left: `${key.x * whiteWidthPercent}%`,
        width: `${key.width * whiteWidthPercent}%`,
        name,
        ariaLabel: m.piano.keyLabel({ note: name }),
      };
    });
    // White keys first, so the black ones sit over them.
    return [...faces.filter((face) => !face.black), ...faces.filter((face) => face.black)];
  }, [layout, m]);

  // A demo playing past an edge of the bed glows there, as a take does.
  const demoMidis = demoCues && !demoIsDecoration ? [...demoCues.keys()] : [];
  const demoBelow = demoMidis.some((midi) => midi < layout.lowMidi);
  const demoAbove = demoMidis.some((midi) => midi > layout.highMidi);

  return (
    <div className="piano">
      <div className="piano__controls">
        <TooltipButton
          type="button"
          className="piano__shift"
          onClick={() => shiftRange(-1, 'octave')}
          disabled={layout.lowMidi <= FULL_RANGE_LOW}
          aria-label={m.piano.shiftDown}
        >
          ‹‹
        </TooltipButton>
        <TooltipButton
          type="button"
          className="piano__shift"
          onClick={() => shiftRange(-1, 'key')}
          disabled={layout.lowMidi <= FULL_RANGE_LOW}
          aria-label={m.piano.shiftDownKey}
        >
          ‹
        </TooltipButton>
        <span className="piano__range" aria-live="polite">
          {midiToNoteName(layout.lowMidi)} – {midiToNoteName(layout.highMidi)}
        </span>
        <TooltipButton
          type="button"
          className="piano__shift"
          onClick={() => shiftRange(1, 'key')}
          disabled={layout.highMidi >= FULL_RANGE_HIGH}
          aria-label={m.piano.shiftUpKey}
        >
          ›
        </TooltipButton>
        <TooltipButton
          type="button"
          className="piano__shift"
          onClick={() => shiftRange(1, 'octave')}
          disabled={layout.highMidi >= FULL_RANGE_HIGH}
          aria-label={m.piano.shiftUp}
        >
          ››
        </TooltipButton>
        {controlsExtra}
        <button
          ref={sustainRef}
          type="button"
          className={`piano__sustain${pedalDown ? ' is-on' : ''}`}
          // Playback lights the button as a cue but never presses it, so it is
          // kept out of this. Holding Space is the user working the pedal for
          // real, so it reports as pressed and reverts on release.
          aria-pressed={pedalDown}
          onClick={toggleSustain}
        >
          {m.piano.sustain}
        </button>
      </div>
      <div
        ref={keysRef}
        className="piano__keys"
        data-offscreen-low={demoBelow ? '' : undefined}
        data-offscreen-high={demoAbove ? '' : undefined}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onLostPointerCapture={onPointerEnd}
        onContextMenu={(event) => event.preventDefault()}
      >
        {keyFaces.map((face) => {
          // A key the user is holding. Keys the take plays wear `data-playback`
          // instead, set by the frame loop above; where both apply, the user's
          // own wins — a key they hold shows the plain active colour, whichever
          // hand the take has, as deep as they struck it.
          const velocity = liveVelocities.get(face.midi);
          const demo = demoCues?.get(face.midi);
          return (
            <PianoKey
              key={face.midi}
              midi={face.midi}
              black={face.black}
              left={face.left}
              width={face.width}
              ariaLabel={face.ariaLabel}
              name={showNoteLabels && !face.black ? face.name : null}
              active={velocity !== undefined}
              liveShade={velocity === undefined ? undefined : keyShade(velocity, velocityShading)}
              target={targetMidis?.has(face.midi) ?? false}
              wrong={wrongMidis?.has(face.midi) ?? false}
              demoHand={demo?.hand}
              demoShade={demo ? keyShade(demo.velocity, velocityShading) : undefined}
              register={registerKey}
            />
          );
        })}
      </div>
    </div>
  );
});
