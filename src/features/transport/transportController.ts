import { audioEngine, type InputNoteEvent, type KeySpan } from '@/audio/AudioEngine';
import type { PianoInstrumentId } from '@/audio/instruments';
import {
  constantClickGrid,
  gridForTake,
  MetronomeEngine,
  type ClickGrid,
} from '@/audio/MetronomeEngine';
import { forkLibraryTake, isLibraryTakeId } from '@/domain/libraryTakes';
import {
  computeTakeDurationMs,
  isSilentNote,
  lowerBoundByStart,
  sortStrikes,
} from '@/domain/noteEvents';
import {
  MAX_NOTE_DURATION_MS,
  MAX_PLAYBACK_SPEED,
  MAX_TAKE_MS,
  MIN_PLAYBACK_SPEED,
  type NoteEvent,
  type PedalEvent,
  type PlaybackLoop,
  type TempoSettings,
} from '@/domain/takeTypes';
import { beatStartedOn, countInMsAt, createTakeTempoMap, openingBeatMsAt } from '@/domain/tempoMap';
import {
  askedNotes,
  CHORD_WINDOW_MS,
  EARLY_PRESS_MS,
  nextTrainingGate,
  playAlongMutedIds,
  type TrainingGate,
} from '@/domain/trainingGate';
import { useSettingsStore } from '@/state/useSettingsStore';
import { useTakeStore } from '@/state/useTakeStore';
import { newId } from '@/utils/ids';
import { clamp } from '@/utils/timing';
import {
  keepTimeCountInMs,
  practiceHandFor,
  practiceStyleOf,
  trainingHandFor,
  type RecordMode,
} from './modes';
import { HeardRuns, passStartIn, playheadIn, type HeardTransport } from './heardRuns';
import type { PracticeEvent, PracticeRun, RunEndReason, RunEvent } from './practiceEvents';
import { applySustainToNotes, effectivePlaybackDurationMs } from './sustainPedal';
import { playableLoop, playFromMs } from './practiceLoop';
import { foldIntoLoop, loopPassAt, TransportClock, type ClockRun } from './transportClock';
import {
  canTransition,
  transition,
  type TransportEvent,
  type TransportState,
} from './transportMachine';

const SCHEDULER_INTERVAL_MS = 25;
const SCHEDULE_AHEAD_MS = 150;
const START_SLACK_S = 0.06;
/**
 * The lead when a training hold lets playback go. The player has just struck
 * the key it waited for, so the other hand comes in with their note rather
 * than audibly after it. The first tick queues what follows at once, so a
 * short lead is enough.
 */
const RESUME_SLACK_S = 0.02;
/** Lead-in before the first practice click, so it is never scheduled late. */
const PRACTICE_CLICK_LEAD_S = 0.05;
/** How long a key the user got wrong stays lit; matches the scrub flash. */
const WRONG_FLASH_MS = 260;
/** A playback speed the transport will run at. */
export function clampPlaybackSpeed(speed: number): number {
  return Number.isFinite(speed)
    ? Math.min(MAX_PLAYBACK_SPEED, Math.max(MIN_PLAYBACK_SPEED, speed))
    : 1;
}

const EMPTY_MIDIS: ReadonlySet<number> = new Set();
const EMPTY_IDS: ReadonlySet<string> = new Set();

interface OpenNote {
  id: string;
  midi: number;
  velocity: number;
  startMs: number;
}

/** A fresh Keep-time run counting the player in; see `TransportController.isCountingIn`. */
interface PreRoll {
  /** When the run sets off: the clock's anchor, where it reaches the run's start. */
  readonly anchorAudioTime: number;
  /** The count-in's steady clicks, from the first; see `clicksUntil`. */
  readonly clicks: ClickGrid;
}

/** Float tolerance, in beats: a click this near where a grid ends, or this far past a beat. */
const CLICK_EPSILON_BEATS = 1e-6;

/** A grid taken up partway: its clicks from `from` on. */
interface ClicksFrom {
  readonly grid: ClickGrid;
  readonly from: number;
}

/**
 * `first`'s clicks before `endAudioTime`, then those of `then`, or none without
 * it: a count-in, and the take's own beat once the run it counts in sets off.
 * It lives here rather than beside the grids it joins, and reads them lazily,
 * click by click as the metronome asks: a test that stands in for the
 * metronome's module then needs nothing new of it, and its stand-in grids are
 * never read.
 */
function clicksUntil(first: ClickGrid, endAudioTime: number, then: ClicksFrom | null): ClickGrid {
  /** How many of `first`'s clicks come before the end. */
  const countOfFirst = () =>
    Math.max(0, Math.ceil(first.indexAt(endAudioTime) - CLICK_EPSILON_BEATS));
  /** The grid click `index` is on, and which of its clicks it is; null for none. */
  const locate = (index: number): readonly [ClickGrid, number] | null => {
    const count = countOfFirst();
    if (index < count) return [first, index];
    return then ? [then.grid, then.from + index - count] : null;
  };
  return {
    audioTimeAt: (index) => {
      const at = locate(index);
      return at ? at[0].audioTimeAt(at[1]) : Number.POSITIVE_INFINITY;
    },
    isAccent: (index) => {
      const at = locate(index);
      return at ? at[0].isAccent(at[1]) : false;
    },
    beatInBar: (index) => {
      const at = locate(index);
      return at ? at[0].beatInBar(at[1]) : first.beatInBar(index);
    },
    indexAt: (audioTime) => {
      if (!then) return first.indexAt(audioTime);
      // The click the run starts on can fall a hair before it does, and is
      // `then`'s from that moment: read as the last of `first`'s, it would be
      // still to come, and so sound again.
      const handover = Math.min(endAudioTime, then.grid.audioTimeAt(then.from));
      if (audioTime < handover) return first.indexAt(audioTime);
      return countOfFirst() + then.grid.indexAt(audioTime) - then.from;
    },
    numerator: first.numerator,
  };
}

/** `grid`, the click for its `beat` heard at `heardAudioTime` rather than where the beat falls. */
function clicksAfter(grid: ClickGrid, beat: number, heardAudioTime: number): ClickGrid {
  return {
    ...grid,
    indexAt: (audioTime) => {
      const index = grid.indexAt(audioTime);
      return audioTime < heardAudioTime ? index : Math.max(beat + CLICK_EPSILON_BEATS, index);
    },
  };
}

/**
 * Orchestrates the transport: the state machine, the audio-clock transport
 * clock, lookahead playback scheduling, recording capture, and the
 * metronome. A module singleton — React components subscribe to snapshots
 * and issue commands; time never lives in React state.
 */
export class TransportController {
  readonly metronome = new MetronomeEngine();
  readonly clock = new TransportClock(() => audioEngine.currentTime);

  private state: TransportState = 'idle';
  private readonly stateListeners = new Set<() => void>();
  private errorMessage: string | null = null;

  private metronomeOn = false;
  /**
   * The metronome is on because a Keep-time run had nothing else to keep the
   * beat (see `beginPracticeRun`), not because the player switched it on: it
   * goes off again when that run ends, unless the player touches the switch
   * first and makes it theirs.
   */
  private metronomeForRun = false;
  private pausedPlayheadMs = 0;
  private scrubTimeMs = 0;
  private scrubReturnState: 'idle' | 'paused' = 'idle';

  // Recording
  private recordStartMs = 0;
  private recordAnchorAudioTime = 0;
  private readonly openNotes = new Map<string, OpenNote>();
  private recordedPedals: PedalEvent[] = [];
  private passNoteIds: string[] = [];
  private inputUnsub: (() => void) | null = null;
  private countInTimer: ReturnType<typeof setTimeout> | null = null;

  // Playback
  private schedulerTimer: ReturnType<typeof setInterval> | null = null;
  private schedulerTickUnsub: (() => void) | null = null;
  private playNotes: NoteEvent[] = [];
  private playCursor = 0;
  private playDurationMs = 0;
  /** The passage this run repeats; none while recording. */
  private playLoop: PlaybackLoop | null = null;
  /** Which pass of the loop the scheduler's cursor is in; see `TransportClock`. */
  private schedulePass = 0;
  /** Where the run now playing started; see `getPassStartMs`. */
  private runFromMs = 0;
  /**
   * The passes of its loop the run had come round before its clock's
   * unwrapped timeline last started again from the playhead; see `retimeRun`.
   */
  private loopPassesBefore = 0;
  /**
   * The notes handed to the engine that have not begun, in the order they were
   * walked: where each sits in the walk, and the audio time it starts at.
   */
  private queuedNotes: Array<{ pass: number; index: number; audioTime: number }> = [];
  /** A fresh Keep-time run counting the player in, while it does; see `isCountingIn`. */
  private preRoll: PreRoll | null = null;

  // What is heard, once the sound has come out; see `getHeard`
  private readonly heardRuns = new HeardRuns();
  /** The audio time last said to be heard, which never runs backward. */
  private lastHeardAudioTime = Number.NEGATIVE_INFINITY;
  /** Waits for the last of a run that has stopped to be heard. */
  private lastHeardTimer: ReturnType<typeof setTimeout> | null = null;
  /** The notes `heardNotes` was last asked about, and its answer. */
  private backingHeard: { of: readonly NoteEvent[]; backing: readonly NoteEvent[] } | null = null;

  // Training playback
  private trainingGate: TrainingGate | null = null;
  /** Where the gate falls on the run's unwrapped timeline; see `TransportClock`. */
  private trainingGateVirtualMs = 0;
  private trainingWaiting = false;
  /**
   * Where the pass a training hold stopped in began, kept while it waits: the
   * hold is a pause, but the pass it paused is still the one at the keys.
   */
  private trainingPassStartMs = 0;
  /**
   * The keys played for the gate that is armed, at its hold or on the way to
   * it; see `EARLY_PRESS_MS`.
   */
  private readonly trainingSatisfied = new Set<number>();
  /** Listens to the keys from when a gate is armed until it is dropped. */
  private trainingInputUnsub: (() => void) | null = null;
  /** Wrong keys pressed at a wait point, midi → when the flash expires. */
  private readonly trainingWrong = new Map<number, number>();
  private wrongExpiryTimer: ReturnType<typeof setTimeout> | null = null;
  /**
   * Notes the user has just played live, so the take must not echo them. They
   * are keyed by the pass of the run they fall in (see `TransportClock`), since
   * a loop asks for them again every time round.
   */
  private readonly trainingSkips = new Map<number, Set<string>>();

  // Practice runs
  private readonly practiceListeners = new Set<(event: PracticeEvent) => void>();
  /**
   * The practice run under way, if any: from when playback under a practice
   * mode begins until something ends it. Its holds, and the resumes from them,
   * are all part of it; see `beginPracticeRun`.
   */
  private practiceRun: PracticeRun | null = null;
  /** How many practice runs have started, which numbers the next. */
  private practiceRunCount = 0;
  /**
   * The notes playback leaves to the player while a run keeps time: its hand's,
   * and their hidden copies (`playAlongMutedIds`). None once the run ends, so
   * playback that carries on without it plays the take whole.
   */
  private playAlongMuted: ReadonlySet<string> = EMPTY_IDS;

  /** Callbacks fired when a recording pass has been finalized (autosave). */
  readonly onRecordingFinalized = new Set<() => void>();

  // ----------------------------------------------------------- state --

  getState(): TransportState {
    return this.state;
  }

  getError(): string | null {
    return this.errorMessage;
  }

  /** A new piano is decoding while the previous one plays on. */
  isPianoSwitching(): boolean {
    return audioEngine.isSwitching();
  }

  /** The piano playing can play: all that playback, and a resume, need. */
  isPianoPlayable(): boolean {
    return audioEngine.bank.isCoreReady();
  }

  /**
   * The piano chosen is the one playing, and ready. Recording waits for it, so
   * a pass is played on one piano from its first note.
   */
  isPianoReady(): boolean {
    return !audioEngine.isSwitching() && audioEngine.bank.isCoreReady();
  }

  /**
   * Change piano without stopping: the one playing plays on while the new one
   * decodes, and the new one takes over from the next note (see
   * `AudioEngine.setInstrument`). Resolves true once the chosen piano is the
   * one playing — false if another choice overtook it, or it failed to load.
   */
  async selectPiano(id: PianoInstrumentId): Promise<boolean> {
    if (
      id === useSettingsStore.getState().pianoInstrument ||
      (this.state !== 'idle' && this.state !== 'paused' && this.state !== 'playing')
    )
      return false;
    // Before the store changes, whose subscribers ask for the same switch
    // without knowing what the take needs: every note it plays must sound on
    // the new piano from the moment it takes over.
    const switching = audioEngine.setInstrument(id, { cover: this.takeKeySpan() });
    useSettingsStore.getState().setPianoInstrument(id);
    try {
      await switching;
    } catch {
      // Optional range samples can fail after the core has decoded. Progress
      // still exposes the error, but the usable core must remain available.
    }
    return audioEngine.soundingInstrument.id === id && audioEngine.bank.isCoreReady();
  }

  /** The keys the loaded take's played notes span, or null for a take with none. */
  private takeKeySpan(): KeySpan | null {
    let low = Infinity;
    let high = -Infinity;
    for (const note of useTakeStore.getState().take.notes) {
      if (isSilentNote(note)) continue;
      low = Math.min(low, note.midi);
      high = Math.max(high, note.midi);
    }
    return low <= high ? { low, high } : null;
  }

  subscribeState(listener: () => void): () => void {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  }

  /**
   * Hear how practice runs go; see `PracticeEvent`. Listeners are told
   * synchronously, from inside the command each event comes from, so they
   * take note and leave the transport alone. One that throws is reported and
   * passed over: nothing a listener does stops the transport finishing what
   * it started.
   */
  subscribePractice(listener: (event: PracticeEvent) => void): () => void {
    this.practiceListeners.add(listener);
    return () => this.practiceListeners.delete(listener);
  }

  private send(event: TransportEvent): boolean {
    const next = transition(this.state, event);
    if (next === null) return false;
    this.state = next;
    for (const listener of this.stateListeners) listener();
    return true;
  }

  /** Export flow (task: audio export) drives these transitions. */
  sendExportEvent(
    event: Extract<
      TransportEvent,
      'EXPORT_START' | 'RENDER_DONE' | 'ENCODE_DONE' | 'DISMISS_AUDIO' | 'EXPORT_CANCEL' | 'FAIL'
    >,
  ): boolean {
    return this.send(event);
  }

  /** Sheet/PDF export flow drives these transitions. */
  sendSheetExportEvent(
    event: Extract<
      TransportEvent,
      'SHEET_EXPORT_START' | 'SHEET_EXPORT_DONE' | 'SHEET_EXPORT_CANCEL'
    >,
  ): boolean {
    return this.send(event);
  }

  /**
   * Drive the transport out of any export state back to idle. Safe to call
   * from anywhere the export dialog closes — a no-op unless an export is in
   * progress — so a dismissed dialog can never wedge the next export.
   */
  releaseExport(): void {
    switch (this.state) {
      case 'renderingAudio':
      case 'encodingAudio':
        this.send('EXPORT_CANCEL');
        return;
      case 'renderingSheet':
        this.send('SHEET_EXPORT_CANCEL');
        return;
      case 'audioReady':
        this.send('DISMISS_AUDIO');
        return;
      case 'error':
        this.send('RESET');
        return;
      default:
        return;
    }
  }

  fail(message: string): void {
    this.errorMessage = message;
    this.endPracticeRun('failed');
    this.stopEverything();
    this.send('FAIL');
  }

  reset(): void {
    this.errorMessage = null;
    this.send('RESET');
  }

  // -------------------------------------------------------- playhead --

  /**
   * Current playhead in take-ms. Live from the audio clock while moving: where
   * the sound being *made* is. What shows the player the music wants where the
   * sound they *hear* is, which is `getHeard`.
   */
  getPlayheadMs(): number {
    if (this.state === 'playing' || this.state === 'recording') {
      // A count-in holds the playhead where the run starts, while the clock
      // runs toward it.
      if (this.preRoll) return Math.max(this.clock.currentTakeMs(), this.runFromMs);
      return Math.max(0, this.clock.currentTakeMs());
    }
    if (this.state === 'countIn') return this.recordStartMs;
    if (this.state === 'scrubbing') return this.scrubTimeMs;
    return this.pausedPlayheadMs;
  }

  // ----------------------------------------------------------- heard --

  /**
   * The audio time of what is coming out of the speakers or headphones now:
   * the audio clock, less the delay the output reports. That estimate wavers
   * for a moment as an output starts and jumps when another takes over, so
   * where it would step back, it waits instead.
   */
  heardAudioTime(): number {
    const now = audioEngine.currentTime;
    const delayS = Math.max(0, audioEngine.getOutputLatencyMs()) / 1000;
    // Later than now, it was read from a context since replaced.
    const last = this.lastHeardAudioTime <= now ? this.lastHeardAudioTime : -Infinity;
    this.lastHeardAudioTime = Math.max(now - delayS, last);
    return this.lastHeardAudioTime;
  }

  /** What the player hears now, for whatever shows it to them; see `HeardTransport`. */
  getHeard(): HeardTransport {
    const heardAt = this.heardAudioTime();
    const stretch = heardAt < audioEngine.currentTime ? this.heardRuns.at(heardAt) : null;
    if (!stretch) return this.heardAtOnce();
    const { line, fromAudioTime, untilAudioTime, countedIn } = stretch;
    // Only playback is heard out; what else ends a run moves the playhead away.
    const state = Number.isFinite(untilAudioTime) ? 'playing' : this.state;
    const begun = heardAt >= fromAudioTime;
    const countingIn = countedIn && !begun;
    const playheadMs = playheadIn(stretch, heardAt);
    return {
      state,
      playheadMs,
      approachMs: countingIn ? line.takeMsForAudioTime(heardAt) : playheadMs,
      // A Keep-time count-in shows the chord it leads to, as it always has.
      waiting: !begun && !(countedIn && state === 'playing'),
      countingIn,
      countInRemainingMs: countingIn ? (fromAudioTime - heardAt) * 1000 : 0,
      rate: line.rate,
      loop: line.loop,
      passStartMs: passStartIn(stretch, heardAt),
    };
  }

  /** The transport as it stands: with no delay to speak of, or nothing on its way out. */
  private heardAtOnce(): HeardTransport {
    const state = this.getState();
    const countingIn = state === 'countIn' || this.isCountingIn();
    const playheadMs = this.getPlayheadMs();
    return {
      state,
      playheadMs,
      approachMs: countingIn ? this.clock.currentTakeMs() : playheadMs,
      waiting: false,
      countingIn,
      countInRemainingMs: this.countInRemainingMs(),
      rate: this.clock.rate,
      loop: this.clock.loop,
      passStartMs: this.getPassStartMs(),
    };
  }

  /**
   * `notes`, the take's, less what the pass being recorded has just added.
   * The player's own notes show as they are played; heard a moment later, as
   * the rest of the take is, each would light its key again once let go.
   */
  heardNotes(notes: readonly NoteEvent[]): readonly NoteEvent[] {
    if (this.state !== 'recording' || this.passNoteIds.length === 0) return notes;
    if (this.heardAudioTime() >= audioEngine.currentTime) return notes;
    if (this.backingHeard?.of !== notes) {
      const ids = new Set(this.passNoteIds);
      this.backingHeard = { of: notes, backing: notes.filter((note) => !ids.has(note.id)) };
    }
    return this.backingHeard.backing;
  }

  /** The clock has been started on a run from `runFromMs`, whose music begins at `fromAudioTime`. */
  private beginHeardRun(runFromMs: number, fromAudioTime: number, countedIn: boolean): void {
    this.cancelLastHeard();
    this.heardRuns.begin({
      line: this.clock.line,
      fromAudioTime,
      runFromMs,
      passesBefore: 0,
      countedIn,
    });
  }

  /**
   * The run playing stops at `audioTime`, on the audio clock. Its last sound
   * is still on its way out, and `getHeard` follows it there; then everyone is
   * told again, for the keys to go up and the frames to stop.
   */
  private endHeardRun(audioTime: number): void {
    this.heardRuns.end(audioTime);
    this.cancelLastHeard();
    const end = this.heardRuns.endAudioTime;
    const leftMs = end === null ? 0 : (end - this.heardAudioTime()) * 1000;
    if (leftMs <= 0) {
      this.heardRuns.clear();
      return;
    }
    // A timer, for an audio clock that has stopped: a page put away suspends it.
    this.lastHeardTimer = setTimeout(() => {
      this.lastHeardTimer = null;
      this.heardRuns.clear();
      for (const listener of this.stateListeners) listener();
    }, leftMs);
  }

  /** The playhead is moving elsewhere, so nothing still on its way out is to be shown. */
  private dropHeard(): void {
    this.cancelLastHeard();
    this.heardRuns.clear();
  }

  private cancelLastHeard(): void {
    if (this.lastHeardTimer !== null) clearTimeout(this.lastHeardTimer);
    this.lastHeardTimer = null;
  }

  // ------------------------------------------------------- scrubbing --

  /** Enter scrubbing from idle/paused. The scrub controller drives times. */
  beginScrub(): boolean {
    if (!canTransition(this.state, 'SCRUB_START')) return false;
    this.scrubReturnState = this.state === 'paused' ? 'paused' : 'idle';
    this.endPracticeRun('seek');
    this.clearTrainingGate();
    this.dropHeard();
    this.scrubTimeMs = this.pausedPlayheadMs;
    return this.send('SCRUB_START');
  }

  setScrubTime(takeMs: number): void {
    if (this.state !== 'scrubbing') return;
    this.scrubTimeMs = clamp(takeMs, 0, this.takeDurationMs());
  }

  /** Restore the pre-scrub state at the chosen position without starting playback. */
  endScrub(finalTakeMs: number): void {
    if (this.state !== 'scrubbing') return;
    const duration = this.takeDurationMs();
    this.pausedPlayheadMs = clamp(Math.round(finalTakeMs), 0, duration);
    this.clock.seek(this.pausedPlayheadMs);
    useTakeStore.getState().setPlayheadMs(this.pausedPlayheadMs);
    this.send(this.scrubReturnState === 'idle' ? 'SCRUB_END_IDLE' : 'SCRUB_END');
  }

  seek(takeMs: number): void {
    if (this.state === 'playing' || this.state === 'recording' || this.state === 'countIn') return;
    this.endPracticeRun('seek');
    this.clearTrainingGate();
    this.dropHeard();
    const duration = this.takeDurationMs();
    this.pausedPlayheadMs = clamp(Math.round(takeMs), 0, duration);
    this.clock.seek(this.pausedPlayheadMs);
    useTakeStore.getState().setPlayheadMs(this.pausedPlayheadMs);
    for (const listener of this.stateListeners) listener();
  }

  returnToStart(): void {
    if (this.state === 'playing') this.pause();
    if (this.state === 'recording' || this.state === 'countIn') this.stop();
    this.seek(0);
  }

  // ------------------------------------------------------- metronome --

  isMetronomeOn(): boolean {
    return this.metronomeOn;
  }

  /**
   * Switch the metronome on or off. A switch the player throws makes it
   * theirs: the run that turned it on leaves it as they set it when it ends.
   */
  setMetronomeOn(on: boolean): void {
    this.metronomeOn = on;
    this.metronomeForRun = false;
    if (this.preRoll) {
      // A count-in clicks either way: the switch says only whether the take's
      // own beat carries on once the run sets off. The clicks still to come
      // are placed again, so the first of the take's, where the run starts on
      // a beat, is queued ahead to land with the music.
      if (this.metronome.isRunning) this.metronome.retime(this.preRollGrid(this.preRoll));
    } else if (!on && this.state !== 'countIn') {
      this.metronome.stop();
    } else if (on) {
      this.configureMetronome();
      if (this.state === 'playing' || this.state === 'recording') {
        this.metronome.start(this.takeGrid());
      } else if (this.state === 'idle' || this.state === 'paused') {
        this.metronome.start(this.practiceGrid());
      }
    }
    for (const listener of this.stateListeners) listener();
  }

  private configureMetronome(): void {
    const context = audioEngine.getAudioContext();
    if (context) this.metronome.attach(context, audioEngine.getOutputDestination() ?? undefined);
    this.metronome.configure({ volume: useSettingsStore.getState().metronomeVolume });
  }

  /**
   * The take's own beat grid, tied to the transport clock as it runs now:
   * clicks land where the notation draws its beats, tempo changes and all. A
   * clock that changes speed needs a new one, and leaves this one as it was,
   * for the beats still to be heard on it.
   */
  private takeGrid(): ClickGrid {
    return gridForTake(useTakeStore.getState().take.tempo, this.clock.line);
  }

  /**
   * A steady click for practising while stopped, at the tempo playback would
   * set off in from the playhead — parked in a slower closing bar, that is what
   * you hear.
   */
  private practiceGrid(): ClickGrid {
    const tempo = useTakeStore.getState().take.tempo;
    const map = createTakeTempoMap(tempo);
    const beatMs = openingBeatMsAt(map, tempo.timeSignature, this.getPlayheadMs());
    const startAudioTime = audioEngine.currentTime + PRACTICE_CLICK_LEAD_S;
    // At the speed playback will run, so the click is the one to practise to.
    return constantClickGrid(
      startAudioTime,
      beatMs / this.getSpeed(),
      tempo.timeSignature.numerator,
    );
  }

  /**
   * What the metronome clicks while a run counts in: the count-in, then, with
   * the metronome on, the take's own beat from where the run sets off.
   */
  private preRollGrid({ clicks, anchorAudioTime }: PreRoll): ClickGrid {
    if (!this.metronomeOn) return clicksUntil(clicks, anchorAudioTime, null);
    const { tempo } = useTakeStore.getState().take;
    const map = createTakeTempoMap(tempo);
    // The beat the run starts on, though the start be rounded a little past it,
    // or the next one where it starts between two.
    const from =
      beatStartedOn(map, tempo.timeSignature, this.runFromMs) ??
      Math.ceil(map.beatAtMs(this.runFromMs));
    return clicksUntil(clicks, anchorAudioTime, { grid: this.takeGrid(), from });
  }

  /**
   * The take's own beat as a recording sets off, its count-in's last click on
   * that very moment. Where the recording starts on a beat, that click is the
   * beat's, which can fall a hair later and must not click again.
   */
  private countedInGrid(): ClickGrid {
    const { tempo } = useTakeStore.getState().take;
    const grid = this.takeGrid();
    const beat = beatStartedOn(createTakeTempoMap(tempo), tempo.timeSignature, this.recordStartMs);
    return beat === null ? grid : clicksAfter(grid, beat, this.recordAnchorAudioTime);
  }

  /** Re-apply tempo/volume changes while running. */
  refreshMetronomeConfig(): void {
    this.configureMetronome();
    if (!this.metronome.isRunning) return;
    // A count-in's grid is fixed once it starts, a recording's or a run's;
    // everything else re-reads the take so an edit is heard on the next click.
    if (this.state === 'countIn' || this.preRoll) return;
    if (this.state === 'playing' || this.state === 'recording') {
      this.metronome.setGrid(this.takeGrid());
    } else {
      this.metronome.setGrid(this.practiceGrid());
    }
  }

  // ------------------------------------------------------- recording --

  async record(mode: RecordMode = 'overdub'): Promise<void> {
    if (!this.isPianoReady() || !canTransition(this.state, 'RECORD')) return;
    this.endPracticeRun('record');
    this.clearTrainingGate();
    await audioEngine.unlockFromUserGesture();
    if (!this.isPianoReady() || !canTransition(this.state, 'RECORD')) return;

    // A library track is read-only: fork it into a fresh user take before
    // any capture so the pass lands there. The fork starts clean (not
    // dirty) — stopping during the count-in therefore saves nothing, and
    // the pristine library take comes back on its next open.
    const activeTake = useTakeStore.getState().take;
    if (isLibraryTakeId(activeTake.id)) {
      useTakeStore.getState().setTake(forkLibraryTake(activeTake), { dirty: false });
    }

    const takeState = useTakeStore.getState();
    const tempo = takeState.take.tempo;
    const startPlayheadMs = clamp(this.pausedPlayheadMs, 0, MAX_TAKE_MS - 1);

    if (mode === 'replace') {
      takeState.updateTake((take) => {
        const notes = take.notes.flatMap((note) => {
          if (note.startMs >= startPlayheadMs) return [];
          const endMs = note.startMs + note.durationMs;
          return endMs > startPlayheadMs
            ? [{ ...note, durationMs: Math.max(1, startPlayheadMs - note.startMs) }]
            : [note];
        });
        const earlierPedals = take.pedalEvents.filter((event) => event.atMs < startPlayheadMs);
        let pedalDown = false;
        for (const event of [...earlierPedals].sort((a, b) => a.atMs - b.atMs)) {
          pedalDown = event.down;
        }
        const pedalEvents = pedalDown
          ? [...earlierPedals, { atMs: startPlayheadMs, down: false }]
          : earlierPedals;
        const durationMs = computeTakeDurationMs(notes);
        return {
          ...take,
          notes,
          pedalEvents,
          durationMs,
          display: { ...take.display, playheadMs: Math.min(startPlayheadMs, durationMs) },
        };
      });
    }

    this.configureMetronome();
    // The count-in beats at the tempo the recording will start in, so the
    // player is counted in at the speed they are about to play.
    const map = createTakeTempoMap(tempo);
    const countMs = countInMsAt(map, tempo.timeSignature, tempo.countInBars, startPlayheadMs);
    const beat0 = audioEngine.currentTime + START_SLACK_S;
    this.recordStartMs = startPlayheadMs;
    this.recordAnchorAudioTime = beat0 + countMs / 1000;
    // Recording always runs at the take's own speed, straight through.
    this.playLoop = null;
    this.clock.start(startPlayheadMs, this.recordAnchorAudioTime);
    this.beginHeardRun(startPlayheadMs, this.recordAnchorAudioTime, countMs > 0);

    if (countMs > 0 || this.metronomeOn) {
      // Count-in clicks are steady and end exactly on the record anchor; the
      // take's own grid takes over from there.
      this.metronome.start(
        countMs > 0
          ? constantClickGrid(
              beat0,
              openingBeatMsAt(map, tempo.timeSignature, startPlayheadMs),
              tempo.timeSignature.numerator,
            )
          : this.takeGrid(),
      );
    }

    this.send('RECORD');

    // Overdub: sound the already-recorded take as backing so the player can
    // play in time with it. Snapshotting here fixes the backing to the
    // pre-existing notes; notes recorded during this pass are heard live and
    // are never in the backing. In replace mode the kept notes are all before
    // the playhead, so nothing schedules forward — a natural no-op.
    const current = useTakeStore.getState().take;
    const backing = sortStrikes(applySustainToNotes(current.notes, current.pedalEvents));
    this.beginPlaybackScheduler(backing, startPlayheadMs);

    const begin = () => {
      if (this.state !== 'countIn') return; // stopped during count-in
      // Without the metronome, the count-in's last click, due on the anchor
      // itself, still sounds.
      if (this.metronomeOn) this.metronome.setGrid(this.countedInGrid());
      else this.metronome.finish();
      this.beginCapture();
      this.send('COUNT_IN_DONE');
    };
    if (countMs === 0) {
      begin();
    } else {
      this.countInTimer = setTimeout(() => {
        this.countInTimer = null;
        begin();
      }, countMs);
    }
  }

  private beginCapture(): void {
    this.openNotes.clear();
    this.recordedPedals = [];
    this.passNoteIds = [];
    useTakeStore.getState().beginRecordingPass();
    this.inputUnsub = audioEngine.subscribeInput((event) => this.onInput(event));
  }

  private onInput(event: InputNoteEvent): void {
    if (this.state !== 'recording') return;
    // Count-in presses never reach here (the state guard above filters
    // them). A press in the tiny scheduling gap before the audio-clock
    // anchor is a real performance note — clamp it to the start instead of
    // dropping it, or the first eager note after tapping record is lost.
    const rawMs = this.recordStartMs + (event.audioTime - this.recordAnchorAudioTime) * 1000;
    if (rawMs >= MAX_TAKE_MS) {
      this.stop();
      return;
    }
    const takeMs = clamp(Math.round(rawMs), this.recordStartMs, MAX_TAKE_MS - 1);

    if (event.type === 'on') {
      const key = `${event.sourceId}:${event.midi}`;
      this.openNotes.set(key, {
        id: newId(),
        midi: event.midi,
        velocity: event.velocity,
        startMs: takeMs,
      });
      return;
    }
    if (event.type === 'off') {
      const key = `${event.sourceId}:${event.midi}`;
      const open = this.openNotes.get(key);
      if (!open) return;
      this.openNotes.delete(key);
      this.commitNote(open, takeMs);
      return;
    }
    this.recordedPedals.push({ atMs: takeMs, down: event.down });
  }

  private commitNote(open: OpenNote, endMs: number): void {
    const boundedEndMs = Math.min(
      MAX_TAKE_MS,
      open.startMs + MAX_NOTE_DURATION_MS,
      Math.max(open.startMs + 1, endMs),
    );
    const note: NoteEvent = {
      id: open.id,
      midi: open.midi,
      startMs: open.startMs,
      durationMs: boundedEndMs - open.startMs,
      velocity: open.velocity,
    };
    this.passNoteIds = [...this.passNoteIds, note.id];
    useTakeStore.getState().appendRecordedNotes([note], [], this.passNoteIds);
  }

  /** In-progress (held) notes, for prompt score display while recording. */
  getOpenRecordingNotes(): Array<{
    midi: number;
    startMs: number;
    durationMs: number;
    velocity: number;
  }> {
    if (this.state !== 'recording') return [];
    const nowMs = Math.min(MAX_TAKE_MS, this.clock.currentTakeMs());
    return [...this.openNotes.values()].map((open) => ({
      midi: open.midi,
      startMs: open.startMs,
      durationMs: Math.min(MAX_NOTE_DURATION_MS, Math.max(1, Math.round(nowMs - open.startMs))),
      velocity: open.velocity,
    }));
  }

  // -------------------------------------------------------- playback --

  play(): void {
    if (!this.isPianoPlayable()) return;
    // Pressing Play at a training wait point lets that note through rather
    // than fighting the hold: the take sounds it, since the user did not.
    if (this.trainingWaiting && this.trainingGate) {
      const gateMs = this.trainingGate.atMs;
      this.endTrainingWait();
      this.tellPractice({
        type: 'hold-cleared',
        skipped: true,
        audioTime: audioEngine.currentTime,
      });
      this.startPlayback({ skipNoteIds: null, gateFromMs: gateMs + CHORD_WINDOW_MS + 1 });
      return;
    }
    this.startPlayback(null);
  }

  private startPlayback(
    resume: { skipNoteIds: ReadonlySet<string> | null; gateFromMs: number } | null,
  ): void {
    // Not `isPianoReady`: a loop edit, or a resume from a training hold, runs
    // through here mid-playback and must carry on through a change of piano.
    if (!this.isPianoPlayable() || !canTransition(this.state, 'PLAY')) return;
    void audioEngine.unlockFromUserGesture();

    const take = useTakeStore.getState().take;
    const notes = sortStrikes(applySustainToNotes(take.notes, take.pedalEvents));
    this.playDurationMs = effectivePlaybackDurationMs(take);

    const loop = playableLoop(take);
    const fromMs = playFromMs(loop, this.pausedPlayheadMs);
    this.playLoop = loop;
    this.runFromMs = fromMs;
    this.loopPassesBefore = 0;
    const rate = this.getSpeed();
    const startAudioTime = audioEngine.currentTime + (resume ? RESUME_SLACK_S : START_SLACK_S);
    // A fresh run that keeps time counts the player in, as a recording does:
    // the music will not wait for them, so they come in on a beat they have
    // heard. Only a run that waits resumes, from a hold, and a loop's passes
    // are all one run.
    const countInMs =
      resume === null &&
      !this.practiceRun &&
      practiceStyleOf(useSettingsStore.getState().playbackMode) === 'playAlong' &&
      fromMs < this.playDurationMs
        ? keepTimeCountInMs(take.tempo, fromMs, rate)
        : 0;
    const anchorAudioTime = startAudioTime + countInMs / 1000;
    this.clock.start(fromMs, anchorAudioTime, { rate, loop });
    this.beginHeardRun(fromMs, anchorAudioTime, countInMs > 0);
    if (countInMs > 0) {
      this.beginPreRoll(take.tempo, fromMs, rate, startAudioTime, anchorAudioTime);
    } else if (this.metronomeOn) {
      this.configureMetronome();
      this.metronome.start(this.takeGrid());
    }
    this.send('PLAY');
    // A practice run goes on through every hold it stops at, so a resume from
    // one is not a new run. It starts before its first hold is armed, so that
    // nothing in it can come before its start.
    if (!this.practiceRun) this.beginPracticeRun(notes, fromMs, anchorAudioTime, countInMs);
    // What the player has just played at a hold is theirs, in the pass the
    // run resumes in.
    this.trainingSkips.clear();
    if (resume?.skipNoteIds) this.trainingSkips.set(0, new Set(resume.skipNoteIds));
    // A resumed run looks for its next hold past the chord just cleared, but
    // not past the loop's end, or the next pass would skip the notes at its top.
    const gateFromMs = Math.min(resume?.gateFromMs ?? fromMs, loop?.endMs ?? Infinity);
    this.beginPlaybackScheduler(notes, fromMs, gateFromMs);
  }

  /**
   * Count a fresh Keep-time run in, from `startAudioTime` until it sets off at
   * `anchorAudioTime`: steady clicks at the tempo it sets off in and the speed
   * it will play. Playback is under way meanwhile, the clock running
   * toward the run's start, while the playhead waits there (`getPlayheadMs`)
   * for the first tick past it to hand over (`endPreRoll`).
   */
  private beginPreRoll(
    tempo: TempoSettings,
    fromMs: number,
    rate: number,
    startAudioTime: number,
    anchorAudioTime: number,
  ): void {
    const map = createTakeTempoMap(tempo);
    this.preRoll = {
      anchorAudioTime,
      clicks: constantClickGrid(
        startAudioTime,
        openingBeatMsAt(map, tempo.timeSignature, fromMs) / rate,
        tempo.timeSignature.numerator,
      ),
    };
    this.configureMetronome();
    this.metronome.start(this.preRollGrid(this.preRoll));
  }

  /**
   * The run has set off. The metronome goes by its switch from here: on, it
   * clicks the take's own grid, which carries on from the clicks already
   * queued; off, it lets those sound and queues no more.
   */
  private endPreRoll(): void {
    this.preRoll = null;
    if (this.metronomeOn) this.metronome.setGrid(this.takeGrid());
    else this.metronome.finish();
    for (const listener of this.stateListeners) listener();
  }

  /**
   * A fresh Keep-time run is counting the player in: playing, its clock
   * running toward where the run starts, the playhead held there.
   */
  isCountingIn(): boolean {
    return this.preRoll !== null;
  }

  /**
   * How long, in real ms, a Keep-time count-in has still to run before the
   * playhead sets off from where it waits; 0 once it has, or with none.
   */
  countInRemainingMs(): number {
    if (!this.preRoll) return 0;
    return Math.max(0, (this.preRoll.anchorAudioTime - audioEngine.currentTime) * 1000);
  }

  /**
   * Start (or restart) the look-ahead scheduler that plays `notes` from
   * `fromMs`. Used by playback and by overdub recording (to sound the
   * already-recorded take as backing). The clock must already be started.
   */
  private beginPlaybackScheduler(notes: NoteEvent[], fromMs: number, gateFromMs?: number): void {
    this.clearScheduler();
    this.playNotes = notes;
    this.playCursor = lowerBoundByStart(notes, fromMs);
    this.schedulePass = 0;
    this.queuedNotes = [];
    // The gate must exist before the first tick. A note at the playhead sits
    // inside the lookahead, so an unarmed tick would queue the very note the
    // hold is about to ask for — the prompt would arrive after the answer.
    if (gateFromMs !== undefined) this.armTrainingGate(gateFromMs);
    this.scheduleTick();
    this.schedulerTickUnsub = audioEngine.subscribeSchedulerTick(() => {
      this.scheduleTick();
      this.metronome.topUpSchedule();
    });
    this.schedulerTimer = setInterval(() => this.scheduleTick(), SCHEDULER_INTERVAL_MS);
  }

  private scheduleTick(): void {
    // Runs during playback and while recording/counting-in (overdub backing).
    if (this.state !== 'playing' && this.state !== 'recording' && this.state !== 'countIn') {
      return;
    }
    if (this.state === 'recording' && this.clock.currentTakeMs() >= MAX_TAKE_MS) {
      this.stop();
      return;
    }
    // A count-in is over once the audio clock passes the run's start. The tick
    // notices, rather than a timeout of its own: in a background tab, timers
    // are held back, and the engine's render clock still ticks.
    if (this.preRoll && audioEngine.currentTime >= this.preRoll.anchorAudioTime) {
      this.endPreRoll();
    }
    // Everything here is on the run's unwrapped timeline (virtual time), where
    // a loop's next pass is simply further on; see `TransportClock`.
    const nowMs = this.clock.currentVirtualMs();
    // Training: stop dead on the gate rather than wherever this 25ms tick
    // landed, so the playhead parks exactly on the note being asked for.
    const gateMs = this.trainingGate ? this.trainingGateVirtualMs : null;
    if (gateMs !== null && nowMs >= gateMs) {
      this.beginTrainingWait();
      return;
    }
    // The look-ahead is audio time; at half speed it covers half as much take.
    const horizonMs = Math.min(
      nowMs + SCHEDULE_AHEAD_MS * this.clock.rate,
      gateMs === null ? Infinity : gateMs - 1,
    );
    const loop = this.playLoop;
    const passMs = loop ? loop.endMs - loop.startMs : 0;
    // Skips for a pass behind the playhead are spent: nothing walks back there.
    if (loop && this.trainingSkips.size > 0) {
      const playheadPass = loopPassAt(loop, nowMs);
      for (const pass of this.trainingSkips.keys()) {
        if (pass < playheadPass) this.trainingSkips.delete(pass);
      }
    }
    // A note that has begun is past calling off.
    const audioNow = audioEngine.currentTime;
    this.queuedNotes = this.queuedNotes.filter((queued) => queued.audioTime > audioNow);
    for (;;) {
      const note = this.playNotes[this.playCursor];
      if (note && (!loop || note.startMs < loop.endMs)) {
        const atMs = note.startMs + this.schedulePass * passMs;
        if (atMs > horizonMs) break;
        this.playCursor += 1;
        // The notes the player played at a hold, or just before one, were
        // played once, in their own pass, not every time round.
        if (this.trainingSkips.get(this.schedulePass)?.has(note.id)) continue;
        // Written, not played: nothing to hear, though a hold still asks for it.
        if (isSilentNote(note)) continue;
        // The player's to play, in a run that keeps time.
        if (this.playAlongMuted.has(note.id)) continue;
        // A loop lets every key go at its end, as hands leave the keys to
        // start the passage again, rather than ringing on over its top.
        const durationMs = loop
          ? Math.min(note.durationMs, loop.endMs - note.startMs)
          : note.durationMs;
        const audioTime = this.clock.audioTimeForVirtualMs(atMs);
        audioEngine.scheduleNote(
          { midi: note.midi, velocity: note.velocity, durationMs: durationMs / this.clock.rate },
          audioTime,
          'playback',
        );
        this.queuedNotes.push({ pass: this.schedulePass, index: this.playCursor - 1, audioTime });
        continue;
      }
      // This pass is scheduled; the next starts at the loop's end, once that
      // comes inside the look-ahead.
      if (!loop || loop.endMs + this.schedulePass * passMs > horizonMs) break;
      this.schedulePass += 1;
      this.playCursor = lowerBoundByStart(this.playNotes, loop.startMs);
    }
    // Auto-pause at the end applies to normal playback only; an overdub pass
    // keeps recording past the end of the existing take, and a loop never ends.
    if (this.state === 'playing' && !loop) {
      const durationMs = this.playDurationMs;
      if (this.playCursor >= this.playNotes.length && this.clock.currentTakeMs() >= durationMs) {
        this.pauseInternal(durationMs, {
          ringOut: true,
          reason: 'end',
          atAudioTime: this.clock.audioTimeForTakeMs(durationMs),
        });
      }
    }
  }

  // -------------------------------------------------------- training --

  /** True while playback is holding for the user to play the lit keys. */
  isWaitingForTraining(): boolean {
    return this.trainingWaiting;
  }

  /** The keys being asked for, empty unless a training wait is holding. */
  getTrainingTargets(): ReadonlySet<number> {
    if (!this.trainingWaiting || !this.trainingGate) return EMPTY_MIDIS;
    return this.trainingGate.midis;
  }

  /** Keys pressed at a wait point that were not being asked for. */
  getTrainingWrongMidis(): ReadonlySet<number> {
    if (this.trainingWrong.size === 0) return EMPTY_MIDIS;
    const now = Date.now();
    for (const [midi, expiry] of this.trainingWrong) {
      if (expiry <= now) this.trainingWrong.delete(midi);
    }
    if (this.trainingWrong.size === 0) return EMPTY_MIDIS;
    return new Set(this.trainingWrong.keys());
  }

  /**
   * Flash `midi` as a wrong key, as a hold flashes one, while the music plays
   * on. A run that keeps time has no hold to notice a key it never asked for:
   * the practice session that judges its notes calls this, from the press.
   */
  flashWrongKey(midi: number): void {
    this.trainingWrong.set(midi, Date.now() + WRONG_FLASH_MS);
    this.armWrongExpiry();
    for (const listener of this.stateListeners) listener();
  }

  /**
   * Re-read the playback mode. Called when the user changes it, so a switch
   * mid-flight takes effect at once: from one hand that waits to another, or
   * to none, without stopping; to or from Keep time, by pausing. Modelled on
   * `refreshMetronomeConfig`: the setting is read here, never pushed in.
   */
  refreshTrainingMode(): void {
    const mode = useSettingsStore.getState().playbackMode;
    const run = this.practiceRun;
    if (practiceStyleOf(mode) === 'playAlong' || run?.style === 'playAlong') {
      // Keep time sets off counted in, the hand it leaves to the player muted,
      // and neither can change under music already moving: another style or
      // another hand pauses where playback is, for Play to start it afresh.
      // A hold, which only a run that waits has, is dropped rather than let
      // through, so the player is not rushed into the new run. The same mode
      // chosen again carries the run on.
      const changed =
        practiceHandFor(mode) !== (run?.hand ?? null) ||
        practiceStyleOf(mode) !== (run?.style ?? null);
      if (!changed) return;
      this.endPracticeRun('mode');
      if (this.trainingWaiting) {
        this.clearTrainingGate();
        for (const listener of this.stateListeners) listener();
      } else if (this.state === 'playing') {
        this.pauseInternal(this.playingAtMs());
      }
      return;
    }
    // A practice run trains one hand. Choosing another, or none, ends it;
    // choosing the same one again carries it on.
    const hand = trainingHandFor(mode);
    const handChanged = hand !== (run?.hand ?? null);
    if (this.trainingWaiting) {
      // Changing the mode at a hold is as good as saying "carry on": let that
      // moment through and run on under the new mode. Clearing the gate alone
      // would strip the targets and the status but leave the transport parked,
      // which is not what changing a mode mid-playback promises. Another hand
      // starts its own run, from the hold.
      if (handChanged) this.endPracticeRun('mode');
      this.play();
      return;
    }
    if (this.state !== 'playing') return;
    if (handChanged) {
      this.endPracticeRun('mode');
      this.beginPracticeRun(
        this.playNotes,
        Math.round(this.clock.currentTakeMs()),
        audioEngine.currentTime,
      );
    }
    // Notes inside the lookahead are already scheduled and will sound; a gate
    // on one of them would stop after it had been heard.
    this.armTrainingGate(this.clock.currentVirtualMs() + SCHEDULE_AHEAD_MS * this.clock.rate);
    for (const listener of this.stateListeners) listener();
  }

  /** Arm the next hold at or after `fromMs` on the run's unwrapped timeline. */
  private armTrainingGate(fromMs: number): void {
    // A key counts toward one hold only: what was played for the last is spent.
    this.trainingSatisfied.clear();
    this.placeTrainingGate(fromMs);
    this.syncTrainingInput();
  }

  private placeTrainingGate(fromMs: number): void {
    this.trainingGate = null;
    // Only ever gates plain playback: an overdub pass sounds its backing
    // through the same scheduler and must never stop to ask for a note.
    if (this.state !== 'playing') return;
    const hand = trainingHandFor(useSettingsStore.getState().playbackMode);
    if (hand === null) return;
    const loop = this.playLoop;
    if (!loop) {
      this.trainingGate = nextTrainingGate(this.playNotes, Math.max(0, fromMs), hand);
      this.trainingGateVirtualMs = this.trainingGate?.atMs ?? 0;
      return;
    }
    // Round a loop: the next hold this time round, or else the first of the
    // next, where the passage starts again.
    let pass = loopPassAt(loop, fromMs);
    let takeMs = foldIntoLoop(loop, fromMs);
    for (let tries = 0; tries < 2; tries += 1) {
      const gate = nextTrainingGate(this.playNotes, Math.max(0, takeMs), hand, loop.endMs);
      if (gate) {
        this.trainingGate = gate;
        this.trainingGateVirtualMs = gate.atMs + pass * (loop.endMs - loop.startMs);
        return;
      }
      pass += 1;
      takeMs = loop.startMs;
    }
  }

  /**
   * Listen to the keys while a gate is armed, on the way to its hold as well
   * as at it, and not otherwise. Inside an input event this only ever keeps or
   * drops the listener: the engine would hand a new one the very press it is
   * delivering.
   */
  private syncTrainingInput(): void {
    if (this.trainingGate && !this.trainingInputUnsub) {
      this.trainingInputUnsub = audioEngine.subscribeInput((event) => this.onTrainingInput(event));
    } else if (!this.trainingGate && this.trainingInputUnsub) {
      this.trainingInputUnsub();
      this.trainingInputUnsub = null;
    }
  }

  private beginTrainingWait(): void {
    const gate = this.trainingGate;
    if (!gate) return;
    // Taken while still playing, before the pause below parks the playhead
    // and stops the clock that knows when the gate's notes fell due.
    this.trainingPassStartMs = this.getPassStartMs();
    const dueAudioTime = this.clock.audioTimeForVirtualMs(this.trainingGateVirtualMs);
    this.trainingWaiting = true;
    // Only the flashes start afresh: the keys already played for this hold on
    // the way to it still count.
    this.trainingWrong.clear();
    // An ordinary pause, parked exactly on the gate: no new transport state,
    // so nothing that switches on one has to learn about training. It lets
    // what is sounding ring rather than cutting it: the keys the player holds
    // are theirs, and the take's own notes end where they were written to.
    this.pauseInternal(gate.atMs, { ringOut: true, atAudioTime: dueAudioTime });
    this.tellPractice({ type: 'hold', atMs: gate.atMs, midis: [...gate.midis], dueAudioTime });
    for (const listener of this.stateListeners) listener();
  }

  private onTrainingInput(event: InputNoteEvent): void {
    const gate = this.trainingGate;
    if (!gate || event.type !== 'on') return;
    if (this.trainingWaiting) {
      const wanted = gate.midis.has(event.midi);
      if (wanted) {
        // Presses accumulate rather than having to land together: a mouse is
        // one pointer and physically cannot hold a chord.
        this.trainingSatisfied.add(event.midi);
      } else {
        // Wrong keys sound and are flagged, but never block the way forward.
        this.trainingWrong.set(event.midi, Date.now() + WRONG_FLASH_MS);
        this.armWrongExpiry();
      }
      // Told before the hold clears, when this is the key that clears it.
      this.tellPractice({ type: 'hold-key', midi: event.midi, wanted, audioTime: event.audioTime });
      for (const listener of this.stateListeners) listener();
      if (this.trainingSatisfied.size >= gate.midis.size) {
        this.resumeFromTrainingGate(gate, event.audioTime);
      }
      return;
    }
    // On the way to the hold, a key it asks for counts from a moment before
    // its note is due, and from then until the hold catches up. Any other key
    // is simply played: nothing has asked for anything yet.
    if (this.state !== 'playing' || !gate.midis.has(event.midi)) return;
    const dueAt = this.clock.audioTimeForVirtualMs(this.trainingGateVirtualMs);
    if (event.audioTime < dueAt - EARLY_PRESS_MS / 1000) return;
    this.trainingSatisfied.add(event.midi);
    if (this.trainingSatisfied.size >= gate.midis.size) this.passTrainingGate(gate);
  }

  /**
   * Tell listeners when the next wrong-key flash runs out, so the keys can go
   * back without anything polling for it every frame of a wait.
   */
  private armWrongExpiry(): void {
    if (this.wrongExpiryTimer !== null) clearTimeout(this.wrongExpiryTimer);
    this.wrongExpiryTimer = null;
    if (this.trainingWrong.size === 0) return;
    const next = Math.min(...this.trainingWrong.values());
    this.wrongExpiryTimer = setTimeout(
      () => {
        this.wrongExpiryTimer = null;
        for (const listener of this.stateListeners) listener();
        // The listeners have read the flashes, dropping the ones run out.
        this.armWrongExpiry();
      },
      Math.max(0, next - Date.now()) + 1,
    );
  }

  /** Let playback go on from a hold the player has played, by a key at `audioTime`. */
  private resumeFromTrainingGate(gate: TrainingGate, audioTime: number): void {
    this.endTrainingWait();
    this.tellPractice({ type: 'hold-cleared', skipped: false, audioTime });
    this.startPlayback({
      skipNoteIds: gate.noteIds,
      gateFromMs: gate.atMs + CHORD_WINDOW_MS + 1,
    });
  }

  /**
   * Every key a hold asks for was played before playback reached it, so there
   * is nothing to wait for. The take leaves those notes to the player, as it
   * does after a hold, and runs straight on to the next.
   */
  private passTrainingGate(gate: TrainingGate): void {
    // Told first: the tick below may already reach the next hold.
    this.tellPractice({ type: 'step', atMs: gate.atMs, midis: [...gate.midis] });
    const loop = this.playLoop;
    const passMs = loop ? loop.endMs - loop.startMs : 0;
    const pass = loop ? Math.round((this.trainingGateVirtualMs - gate.atMs) / passMs) : 0;
    const skips = this.trainingSkips.get(pass) ?? new Set<string>();
    for (const id of gate.noteIds) skips.add(id);
    this.trainingSkips.set(pass, skips);
    // Past the chord just played, as a resumed run looks, but not past the
    // loop's end, or the next pass would skip the notes at its top.
    const nextFromMs = Math.min(gate.atMs + CHORD_WINDOW_MS + 1, loop?.endMs ?? Infinity);
    this.armTrainingGate(nextFromMs + pass * passMs);
    // What the hold held back, the other hand's notes under it, goes out now
    // and on time rather than on the next tick.
    this.scheduleTick();
  }

  private endTrainingWait(): void {
    this.trainingWaiting = false;
    this.trainingSatisfied.clear();
    this.trainingWrong.clear();
    this.armWrongExpiry();
  }

  private clearTrainingGate(): void {
    // A practice run is its holds: with them gone, it is over. Everything that
    // drops them ends it first, for its own reason; this is the backstop.
    this.endPracticeRun('stop');
    this.endTrainingWait();
    this.trainingGate = null;
    this.trainingSkips.clear();
    this.syncTrainingInput();
  }

  // --------------------------------------------------- practice runs --

  /**
   * Start a practice run, when the playback mode practises a hand and there is
   * take left to play: from `fromMs`, which the run's clock reaches at
   * `anchorAudioTime` after a count-in of `countInMs`, asking for that hand's
   * notes among `notes` (the take's, as playback strikes them).
   *
   * A run that keeps time leaves those notes to the player, and so may leave
   * playback nothing to sound — the hand of a piece written for one hand, or
   * both hands. Then nothing would keep the beat for the player but the
   * metronome, so it comes on, as its switch shows, for them to turn off; and
   * goes off again with the run, unless they have switched it themselves.
   */
  private beginPracticeRun(
    notes: readonly NoteEvent[],
    fromMs: number,
    anchorAudioTime: number,
    countInMs = 0,
  ): void {
    const mode = useSettingsStore.getState().playbackMode;
    const hand = practiceHandFor(mode);
    const style = practiceStyleOf(mode);
    if (hand === null || style === null || fromMs >= this.playDurationMs) return;
    const take = useTakeStore.getState().take;
    this.practiceRunCount += 1;
    this.practiceRun = {
      runId: this.practiceRunCount,
      takeId: take.id,
      style,
      hand,
      fromMs,
      loop: this.playLoop,
      speed: this.clock.rate,
      anchorAudioTime,
      countInMs,
      durationMs: this.playDurationMs,
      tempo: take.tempo,
      asked: askedNotes(notes, hand),
      noteCount: take.notes.length,
      takeDurationMs: take.durationMs,
    };
    if (style === 'playAlong') this.playAlongMuted = playAlongMutedIds(notes, hand);
    this.tellPractice({ type: 'run-start', run: this.practiceRun });
    if (style === 'playAlong' && !this.metronomeOn && !this.soundsAnything(notes, fromMs)) {
      this.setMetronomeOn(true);
      this.metronomeForRun = true;
    }
  }

  /**
   * Whether playback has anything to sound from `fromMs`: a note played, and
   * not left to the player. Round a loop, the passes after the first play the
   * whole of it.
   */
  private soundsAnything(notes: readonly NoteEvent[], fromMs: number): boolean {
    const loop = this.playLoop;
    const startMs = loop ? loop.startMs : fromMs;
    const endMs = loop ? loop.endMs : Number.POSITIVE_INFINITY;
    return notes.some(
      (note) =>
        note.startMs >= startMs &&
        note.startMs < endMs &&
        !isSilentNote(note) &&
        !this.playAlongMuted.has(note.id),
    );
  }

  /**
   * End the practice run under way, if there is one, for `reason`: the first
   * reason given is the one that counts. It is gone before its listeners hear,
   * so nothing they do can end it twice.
   */
  private endPracticeRun(reason: RunEndReason): void {
    const run = this.practiceRun;
    if (!run) return;
    this.practiceRun = null;
    // Whatever plays on now plays the take whole: a run ended by a change of
    // page leaves plain playback behind it, as one that waits leaves its holds.
    this.playAlongMuted = EMPTY_IDS;
    // And without the metronome the run turned on for itself.
    if (this.metronomeForRun) {
      this.metronomeForRun = false;
      this.setMetronomeOn(false);
    }
    // A run that keeps time ends at a moment in its music. One that waits may
    // end at a hold, where its music stands still, so it names none.
    const audioTime = run.style === 'playAlong' ? audioEngine.currentTime : null;
    this.tellPractice({ type: 'run-end', reason, audioTime }, run);
  }

  /** Tell the practice listeners what happened in `run`, the one under way unless named. */
  private tellPractice(event: RunEvent, run = this.practiceRun): void {
    if (!run) return;
    const told: PracticeEvent = { runId: run.runId, ...event };
    for (const listener of this.practiceListeners) {
      try {
        listener(told);
      } catch (error) {
        console.error('A practice listener failed:', error);
      }
    }
  }

  // ------------------------------------------------- speed and loop --

  /** How fast playback runs, 1 being the take's own speed. */
  getSpeed(): number {
    return clampPlaybackSpeed(useTakeStore.getState().take.display.speed ?? 1);
  }

  /**
   * Play slower or faster, from this moment if playback is running: the note
   * under way carries on and the rest follow at the new speed. Recording is
   * unaffected — a pass always runs at the take's own speed.
   */
  setSpeed(speed: number): void {
    const next = clampPlaybackSpeed(speed);
    // The speed already in force, chosen again, changes nothing, and must not
    // look like a change: during a count-in, that would start the run again.
    if (next === this.getSpeed()) return;
    useTakeStore.getState().setPlaybackSpeed(next);
    if (this.preRoll) {
      // A count-in counts the beat the run will play to, so at a new speed the
      // run starts again from its start, counted in afresh.
      this.endPracticeRun('restart');
      this.pauseInternal(this.runFromMs);
      this.startPlayback(null);
    } else if (this.state === 'playing') {
      this.retimeRun({ rate: next });
    } else if (this.metronome.isRunning && (this.state === 'idle' || this.state === 'paused')) {
      this.metronome.setGrid(this.practiceGrid());
    }
    // A run waiting at a hold goes on at the new speed once it resumes; one
    // playing has been told by `retimeRun`, from the moment it took effect.
    if (this.state !== 'playing') {
      this.tellPractice({ type: 'speed', speed: next, audioTime: null });
    }
    for (const listener of this.stateListeners) listener();
  }

  /** The passage playback repeats, or null; see `playableLoop`. */
  getLoop(): PlaybackLoop | null {
    return playableLoop(useTakeStore.getState().take);
  }

  /**
   * Where the pass now playing began: where the run started, the first time
   * through, and the loop's top once it has come round; where the recording
   * started, for its backing; at a training hold, where the pass it holds
   * began; otherwise, where Play would start. Playback strikes the notes that
   * start from there on, so a note held across it does not sound: nor, on a
   * loop's later passes, one held into the loop.
   */
  getPassStartMs(): number {
    if (this.state === 'recording' || this.state === 'countIn') return this.recordStartMs;
    if (this.trainingWaiting) return this.trainingPassStartMs;
    if (this.state !== 'playing') return playFromMs(this.getLoop(), this.pausedPlayheadMs);
    const loop = this.playLoop;
    if (loop && this.loopPassesBefore + loopPassAt(loop, this.clock.currentVirtualMs()) > 0) {
      return loop.startMs;
    }
    return this.runFromMs;
  }

  /**
   * Repeat a passage, or stop repeating one. Mid-playback the run starts again
   * from where it is — or from the top of the new loop, when that is outside it.
   */
  setLoop(loop: PlaybackLoop | null): void {
    // A practice run plays the passage it started on, so another is another
    // run, even one set at a hold.
    this.endPracticeRun('loop');
    useTakeStore.getState().setPlaybackLoop(loop);
    if (this.state === 'playing') {
      this.pauseInternal(this.playingAtMs());
      const next = playableLoop(useTakeStore.getState().take);
      if (next && (this.pausedPlayheadMs < next.startMs || this.pausedPlayheadMs >= next.endMs)) {
        this.pausedPlayheadMs = next.startMs;
      }
      this.startPlayback(null);
    }
    for (const listener of this.stateListeners) listener();
  }

  /** Carry a running playback on from here under a new rate. */
  private retimeRun(run: ClockRun): void {
    // Notes already handed to the engine were timed at the old rate. Those
    // still to begin are called off and walked again, for the next tick to
    // queue on the new clock; those sounding let go where the new rate puts
    // their end.
    const now = audioEngine.currentTime;
    const firstPending = this.queuedNotes.find((queued) => queued.audioTime > now);
    if (firstPending) {
      this.schedulePass = firstPending.pass;
      this.playCursor = firstPending.index;
    }
    this.queuedNotes = [];
    audioEngine.cancelPending('playback', now);
    const stretch = this.clock.rate / (run.rate ?? this.clock.rate);
    audioEngine.retimeReleases(
      'playback',
      now,
      (releaseTime) => now + (releaseTime - now) * stretch,
    );
    // The clock's unwrapped timeline starts again from here, so everything
    // already placed on it by pass keeps its place relative to the playhead:
    // the scheduler may be into the loop's next pass, and so may the next hold.
    const loop = this.playLoop;
    const passMs = loop ? loop.endMs - loop.startMs : 0;
    const playheadPass = loop ? loopPassAt(loop, this.clock.currentVirtualMs()) : 0;
    const gatePass =
      loop && this.trainingGate
        ? Math.round((this.trainingGateVirtualMs - this.trainingGate.atMs) / passMs)
        : 0;
    this.clock.retime(run);
    this.schedulePass = Math.max(0, this.schedulePass - playheadPass);
    this.loopPassesBefore += playheadPass;
    this.heardRuns.retime(this.clock.line, now, this.loopPassesBefore);
    // The notes left to the player keep their passes, counted from here now.
    // Any in a pass behind the playhead are behind it for good.
    if (playheadPass > 0) {
      const skips = [...this.trainingSkips];
      this.trainingSkips.clear();
      for (const [pass, ids] of skips) {
        if (pass >= playheadPass) this.trainingSkips.set(pass - playheadPass, ids);
      }
    }
    if (loop && this.trainingGate) {
      this.trainingGateVirtualMs = this.trainingGate.atMs + (gatePass - playheadPass) * passMs;
    }
    if (this.metronome.isRunning) this.metronome.retime(this.takeGrid());
    if (run.rate !== undefined) {
      this.tellPractice({ type: 'speed', speed: run.rate, audioTime: now });
    }
  }

  pause(): void {
    if (this.state !== 'playing') return;
    this.pauseInternal(this.playingAtMs());
  }

  /** Where playback is, to the millisecond: during a count-in, where the run will set off. */
  private playingAtMs(): number {
    return this.preRoll ? this.runFromMs : Math.round(this.clock.currentTakeMs());
  }

  /**
   * `ringOut` leaves what is sounding to ring rather than cutting it.
   *
   * A take that has played to its end has let every note go by then, so all
   * that still sounds is strings dying away, for seconds where a key has no
   * damper. They are left to, as in an export, unless the player stops.
   *
   * At a training hold the music waits for the player rather than stopping on
   * them. The keys they hold keep sounding. The take's notes end where they
   * were written to: nothing past the hold was queued, so every key-up still to
   * come is already scheduled.
   *
   * Any other pause ends the practice run under way, for `reason`.
   *
   * `atAudioTime` is when the music reached `atMs`, where that is a moment
   * before the tick that noticed.
   */
  private pauseInternal(
    atMs: number,
    {
      ringOut = false,
      reason = 'pause',
      atAudioTime = audioEngine.currentTime,
    }: { ringOut?: boolean; reason?: RunEndReason; atAudioTime?: number } = {},
  ): void {
    // A training wait is a pause that keeps its gate, and its run; every other
    // pause drops both, so resuming by hand never lands back on the same hold.
    if (!this.trainingWaiting) {
      this.endPracticeRun(reason);
      this.clearTrainingGate();
    }
    this.preRoll = null;
    this.clearScheduler();
    this.metronome.stop();
    if (!ringOut) audioEngine.allNotesOff();
    this.clock.pause();
    this.endHeardRun(atAudioTime);
    const duration = this.takeDurationMs();
    this.pausedPlayheadMs = clamp(atMs, 0, duration);
    useTakeStore.getState().setPlayheadMs(this.pausedPlayheadMs);
    this.send('PAUSE');
  }

  stop(): void {
    this.endPracticeRun('stop');
    switch (this.state) {
      case 'countIn': {
        if (this.countInTimer !== null) {
          clearTimeout(this.countInTimer);
          this.countInTimer = null;
        }
        this.clearScheduler();
        this.metronome.stop();
        audioEngine.allNotesOff();
        this.clock.pause();
        this.dropHeard();
        this.pausedPlayheadMs = clamp(this.recordStartMs, 0, this.takeDurationMs());
        this.clock.seek(this.pausedPlayheadMs);
        useTakeStore.getState().setPlayheadMs(this.pausedPlayheadMs);
        this.send('STOP');
        return;
      }
      case 'recording': {
        this.finalizeRecording();
        this.send('STOP');
        return;
      }
      case 'playing':
      case 'paused':
      case 'scrubbing': {
        this.stopEverything();
        this.send('STOP');
        return;
      }
      default:
        this.send('STOP');
    }
  }

  private finalizeRecording(): void {
    const endMs = clamp(Math.round(this.clock.currentTakeMs()), this.recordStartMs, MAX_TAKE_MS);
    this.clearScheduler();
    this.inputUnsub?.();
    this.inputUnsub = null;
    for (const open of this.openNotes.values()) {
      this.commitNote(open, endMs);
    }
    this.openNotes.clear();
    if (this.recordedPedals.length > 0) {
      useTakeStore.getState().appendRecordedNotes([], this.recordedPedals, this.passNoteIds);
      this.recordedPedals = [];
    }
    this.metronome.stop();
    // Stop backing-playback voices (and any still-ringing live notes).
    audioEngine.allNotesOff();
    this.clock.pause();
    this.dropHeard();
    this.pausedPlayheadMs = endMs;
    useTakeStore.getState().setPlayheadMs(endMs);
    for (const callback of this.onRecordingFinalized) callback();
  }

  /** Hard cleanup used by stop, failures, and lifecycle interruptions. */
  private stopEverything(): void {
    this.clearTrainingGate();
    this.preRoll = null;
    this.clearScheduler();
    if (this.countInTimer !== null) {
      clearTimeout(this.countInTimer);
      this.countInTimer = null;
    }
    if (this.inputUnsub) {
      // Interrupted mid-recording: finalize so nothing is lost.
      this.finalizeRecording();
    }
    this.metronome.stop();
    audioEngine.allNotesOff();
    this.clock.pause();
    this.dropHeard();
  }

  /** Called by the lifecycle layer when the page hides mid-activity. */
  handleInterruption(): void {
    this.endPracticeRun('interrupted');
    this.clearTrainingGate();
    if (this.state === 'recording' || this.state === 'countIn') {
      this.stop();
    } else if (this.state === 'playing') {
      this.pause();
    } else if (this.state === 'scrubbing') {
      this.endScrub(this.scrubTimeMs);
    }
  }

  /**
   * Called when the user navigates between app tabs. Playback deliberately
   * survives the route change; recording does not, because its UI is gone.
   */
  handleNavigation(): void {
    // A wait left armed on another route would resume playback from a
    // keypress the user meant for that page's keyboard. Playback carries on
    // without its holds, or its muting, so the practice run ends here.
    const muted = this.playAlongMuted.size > 0;
    this.endPracticeRun('navigation');
    this.clearTrainingGate();
    if (this.state === 'recording' || this.state === 'countIn') {
      this.stop();
    } else if (this.state === 'scrubbing') {
      this.endScrub(this.scrubTimeMs);
    } else if (this.state === 'playing' && muted) {
      // The whole take plays on, the player's notes too: those the schedule
      // has already passed over unqueued, as far as it looks ahead, are queued
      // after all.
      this.rescheduleFromNow();
    }
  }

  /**
   * Walk the schedule again from where playback is: what was queued and has
   * not begun is called off, as `retimeRun` calls it off, and queued again
   * along with whatever the walk passed over. Nothing that has begun is walked
   * again, so nothing is heard twice.
   */
  private rescheduleFromNow(): void {
    audioEngine.cancelPending('playback', audioEngine.currentTime);
    this.queuedNotes = [];
    const loop = this.playLoop;
    if (this.preRoll) {
      // Counting in, nothing of the run has begun: it walks from its start.
      this.schedulePass = 0;
      this.playCursor = lowerBoundByStart(this.playNotes, this.runFromMs);
    } else {
      const nowMs = this.clock.currentVirtualMs();
      const takeMs = loop ? foldIntoLoop(loop, nowMs) : nowMs;
      this.schedulePass = loop ? loopPassAt(loop, nowMs) : 0;
      // From the first note still to begin: one due this very moment has begun.
      let cursor = lowerBoundByStart(this.playNotes, takeMs);
      while ((this.playNotes[cursor]?.startMs ?? Number.POSITIVE_INFINITY) <= takeMs) cursor += 1;
      this.playCursor = cursor;
    }
    this.scheduleTick();
  }

  private clearScheduler(): void {
    this.schedulerTickUnsub?.();
    this.schedulerTickUnsub = null;
    if (this.schedulerTimer !== null) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
  }

  /** Restore a playhead position (e.g. when a take is loaded). */
  restorePlayhead(takeMs: number): void {
    this.dropHeard();
    this.pausedPlayheadMs = clamp(Math.round(takeMs), 0, this.takeDurationMs());
    this.clock.seek(this.pausedPlayheadMs);
    for (const listener of this.stateListeners) listener();
  }

  /** Clamp both controller and stored playheads after destructive edits. */
  clampPlayheadToTake(): void {
    const duration = this.takeDurationMs();
    this.dropHeard();
    this.pausedPlayheadMs = clamp(this.pausedPlayheadMs, 0, duration);
    this.clock.seek(this.pausedPlayheadMs);
    useTakeStore.getState().setPlayheadMs(this.pausedPlayheadMs);
    for (const listener of this.stateListeners) listener();
  }

  private takeDurationMs(): number {
    return effectivePlaybackDurationMs(useTakeStore.getState().take);
  }
}

export const transportController = new TransportController();
