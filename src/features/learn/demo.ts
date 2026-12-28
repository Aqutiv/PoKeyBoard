import { audioEngine } from '@/audio/AudioEngine';
import type { NoteEvent } from '@/domain/takeTypes';
import { phraseDurationMs, phraseToNotes } from './phrase';
import type { LearnPhrase } from './types';

/** Enough lead time for the scheduler to place the first note cleanly. */
const START_SLACK_S = 0.06;

/** A demo on its way out of the speakers: what plays, and when. */
export interface ScheduledDemo {
  phrase: LearnPhrase;
  /** The phrase's notes, sorted by start, in ms from `startAudioTime`. */
  notes: readonly NoteEvent[];
  /** When the phrase begins, on the audio clock, in seconds. */
  startAudioTime: number;
  /** How long until its last note ends, counting any wait before it begins. */
  remainingMs: number;
}

/**
 * Play a worked example.
 *
 * Uses `scheduleNote`, which deliberately emits no input events — so a demo
 * can never be mistaken by the exercise matcher for the user playing, and
 * pressing Listen can never complete a step for them.
 *
 * Resolves to what was scheduled, so the caller can light the keys as they
 * sound and keep its button disabled for the duration, or to null when
 * `signal` was aborted first: a cold range can take seconds to load, and the
 * lesson may have moved on by then.
 *
 * `startAtAudioTime` picks the moment the phrase begins. A rhythm lesson
 * passes the next bar line of its click, so the demo lands *on* the beats the
 * user is about to be graded against — played from wherever the button
 * happened to be pressed, the same phrase would drift against the click and
 * teach the opposite of the step. Omitted, it starts as soon as it safely can.
 */
export async function playPhrase(
  phrase: LearnPhrase,
  { startAtAudioTime, signal }: { startAtAudioTime?: number; signal?: AbortSignal } = {},
): Promise<ScheduledDemo | null> {
  const notes = phraseToNotes(phrase);
  if (notes.length > 0) {
    // Unlocked first, before anything that can take a while: transient user
    // activation expires, and fetching a cold range can outlive the click that
    // asked for it — leaving `resume()` to be refused and the demo scheduled
    // into a suspended context. `transportController.record` orders it the same
    // way. The app also unlocks on its first interaction, so this is the
    // second line of defence rather than the first.
    await audioEngine.unlockFromUserGesture();

    const midis = notes.map((note) => note.midi);
    // A demo can name notes well outside the visible window, and scheduleNote is
    // silent for any pitch with no decoded sample.
    await audioEngine.ensurePlayableRange(Math.min(...midis), Math.max(...midis), {
      remember: false,
    });
  }
  if (signal?.aborted) return null;

  // Never earlier than the slack allows, however stale the requested time is
  // by the time the range above finished loading.
  const now = audioEngine.currentTime;
  const startAudioTime = Math.max(now + START_SLACK_S, startAtAudioTime ?? 0);
  for (const note of notes) {
    audioEngine.scheduleNote(
      { midi: note.midi, velocity: note.velocity, durationMs: note.durationMs },
      startAudioTime + note.startMs / 1000,
      'learn',
    );
  }
  const remainingMs =
    notes.length === 0 ? 0 : (startAudioTime - now) * 1000 + phraseDurationMs(notes);
  return { phrase, notes, startAudioTime, remainingMs };
}

/**
 * Call off whatever of a demo has not sounded yet. A note already sounding
 * finishes as written, and the user's own keys are never touched.
 */
export function stopDemo(): void {
  audioEngine.cancelPending('learn', audioEngine.currentTime);
}
