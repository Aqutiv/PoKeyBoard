import { subscribeFrame } from '@/app/frameClock';
import { audioEngine } from '@/audio/AudioEngine';
import type { Hand } from '@/domain/hands';
import { getScreenCues, subscribeScreenCues } from '@/features/keyboard/screenCues';
import { practiceHandFor, practiceStyleOf } from '@/features/transport/modes';
import { transportController } from '@/features/transport/transportController';
import { useSettingsStore } from '@/state/useSettingsStore';
import { useTakeStore } from '@/state/useTakeStore';
import { NO_KEYS } from '@/features/keyboard/playbackCues';
import { KeyLightsController, type KeyLightExtras } from './keyLightsController';
import { watchLightLinks } from './lightLinks';
import { comingNotes, holdTargetHands } from './practiceLights';

const NOT_COMING: ReadonlyMap<number, Hand> = new Map();

/**
 * Beyond the take: the keys a hold waits for, in their hands (read from the
 * transport itself, so they light on any tab), the keys a lesson asks for or
 * pictures, the wrong ones and those its demo plays (as the screen marks
 * them), and, while a hand is practised, its next notes.
 */
function practiceScene(): KeyLightExtras {
  const screen = getScreenCues();
  const notes = useTakeStore.getState().take.notes;
  const state = transportController.getState();
  const held = transportController.getTrainingTargets();
  const mode = useSettingsStore.getState().playbackMode;
  const hand = practiceHandFor(mode);
  const playheadMs = transportController.getPlayheadMs();
  // Music that waits asks for a key the moment it stops for it, whatever is
  // still to be heard. Music that does not is played along with as it is heard.
  const heard = practiceStyleOf(mode) === 'playAlong' ? transportController.getHeard() : null;

  const targets = new Map<number, Hand | null>();
  // A demo's keys light in much the same gold as a lesson's marks, so for as
  // long as it plays the marks step back: a scale pictured whole would
  // otherwise hide the very note being played.
  const demoPlays = screen.played !== null;
  const marked = [...screen.pictured, ...screen.targets];
  if (!demoPlays) for (const midi of marked) targets.set(midi, null);
  const faint = demoPlays ? new Set([...marked, ...screen.picturedSecond]) : screen.picturedSecond;
  if (hand !== null) {
    for (const [midi, from] of holdTargetHands(notes, held, playheadMs, hand)) {
      targets.set(midi, from);
    }
  }

  // Practice plays (Keep time counts in while playing, too) or holds. A
  // recording's count-in is `countIn`, and asks nothing of a practised hand.
  const practising = hand !== null && (state === 'playing' || held.size > 0);
  const coming = practising
    ? comingNotes(notes, heard?.playheadMs ?? playheadMs, hand, {
        speed: transportController.getSpeed(),
        loop: transportController.getLoop(),
        atHold: held.size > 0,
        // Counting in, the playhead waits at the run's start until the count ends.
        waitMs: heard?.countInRemainingMs ?? 0,
      })
    : NOT_COMING;
  return { targets, wrong: screen.wrong, coming, faint, played: screen.played ?? NO_KEYS };
}

function listen(target: EventTarget, type: string, listener: () => void): () => void {
  target.addEventListener(type, listener);
  return () => target.removeEventListener(type, listener);
}

/** The app's one key-lights controller, reading the app's own state. Started by `useKeyLights`. */
export const keyLightsController = new KeyLightsController({
  now: () => performance.now(),
  setTimer: (callback, ms) => setTimeout(callback, ms),
  clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  watchLinks: watchLightLinks,
  enabled: () => {
    const settings = useSettingsStore.getState();
    return settings.keyLights && settings.midiInput;
  },
  followsVelocity: () => useSettingsStore.getState().velocityShading,
  subscribeSettings: (listener) => useSettingsStore.subscribe(listener),
  heard: () => transportController.getHeard(),
  notes: () => transportController.heardNotes(useTakeStore.getState().take.notes),
  asked: () => transportController.getTrainingTargets(),
  subscribeTransport: (listener) => transportController.subscribeState(listener),
  subscribeInput: (listener) => audioEngine.subscribeInput(listener),
  subscribeFrames: (listener) => subscribeFrame(() => listener()),
  subscribeBackgroundTicks: (listener) => audioEngine.subscribeSchedulerTick(listener),
  hidden: () => document.visibilityState === 'hidden',
  backgroundPlayback: () => useSettingsStore.getState().backgroundPlayback,
  subscribeVisibility: (listener) => listen(document, 'visibilitychange', listener),
  subscribePageHide: (listener) => listen(window, 'pagehide', listener),
  extras: practiceScene,
  subscribeExtras: subscribeScreenCues,
});
