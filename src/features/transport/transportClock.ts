import type { PlaybackLoop } from '@/domain/takeTypes';

/** A loop shorter than this is no passage at all, and is not played round. */
export const MIN_LOOP_MS = 100;

export interface ClockRun {
  /** Take milliseconds per audio millisecond: 0.5 plays at half speed. */
  rate?: number;
  /** The passage to play round and round, or none. */
  loop?: PlaybackLoop | null;
}

/**
 * How a run plays the take, from one moment on: a straight line through
 * `anchorTakeMs` at audio time `anchorAudioTime`, folded round its loop. It
 * never changes, so what is still to be heard of a run can be read from its
 * line once the clock itself has moved on; see `HeardRuns`.
 */
export class ClockLine {
  readonly anchorAudioTime: number;
  readonly anchorTakeMs: number;
  /** Take milliseconds per audio millisecond. */
  readonly rate: number;
  readonly loop: PlaybackLoop | null;

  constructor(
    anchorTakeMs: number,
    anchorAudioTime: number,
    rate = 1,
    loop: PlaybackLoop | null = null,
  ) {
    this.anchorTakeMs = anchorTakeMs;
    this.anchorAudioTime = anchorAudioTime;
    this.rate = rate;
    this.loop = loop;
  }

  /** The audio time the line reaches `virtualMs` at; see `TransportClock`. */
  audioTimeForVirtualMs(virtualMs: number): number {
    return this.anchorAudioTime + (virtualMs - this.anchorTakeMs) / 1000 / this.rate;
  }

  /** The virtual time the line is at, at an audio time. */
  virtualMsForAudioTime(audioTime: number): number {
    return this.anchorTakeMs + (audioTime - this.anchorAudioTime) * 1000 * this.rate;
  }

  /** The take time it plays there: virtual time past the loop's end, round again. */
  takeMsForAudioTime(audioTime: number): number {
    const virtualMs = this.virtualMsForAudioTime(audioTime);
    return this.loop ? foldIntoLoop(this.loop, virtualMs) : virtualMs;
  }

  /** The same line through another take time, at the same moment unless given one. */
  through(anchorTakeMs: number, anchorAudioTime = this.anchorAudioTime): ClockLine {
    return new ClockLine(anchorTakeMs, anchorAudioTime, this.rate, this.loop);
  }
}

/**
 * Maps between the audio-context clock (seconds) and take time (ms). The
 * audio clock is the single timing authority; React never owns time.
 *
 * A run can go slower or faster than the take (`rate`), and can repeat a
 * passage (`loop`). Looping makes take time fold back on itself, so this also
 * keeps the *unwrapped* timeline a run actually plays — virtual time, which
 * keeps growing through every pass. Virtual and take time agree until the
 * first time the run reaches the loop's end; pass `p` after that plays take
 * time `t` at virtual time `t + p × (end − start)`. Anything scheduling ahead
 * (notes, clicks) works in virtual time, where the future is never ambiguous.
 */
export class TransportClock {
  private runLine = new ClockLine(0, 0);
  private running = false;
  private readonly now: () => number;

  /** `now` returns the current audio-context time in seconds. */
  constructor(now: () => number) {
    this.now = now;
  }

  /**
   * Begin advancing from `takeMs`, anchored at audio time `atAudioTime`
   * (default: now). A loop only folds time from its end on, so a run that
   * starts before it plays into it; starting past its end is the caller's to
   * avoid.
   */
  start(takeMs: number, atAudioTime?: number, run: ClockRun = {}): void {
    this.runLine = new ClockLine(takeMs, atAudioTime ?? this.now(), run.rate, run.loop);
    this.running = true;
  }

  /**
   * Change the rate or the loop of a running clock from now on. The position
   * carries straight on; virtual time starts again from it, as if the run had
   * just started there.
   */
  retime(run: ClockRun): void {
    if (!this.running) return;
    const now = this.now();
    const { rate, loop } = this.runLine;
    this.runLine = new ClockLine(
      this.runLine.takeMsForAudioTime(now),
      now,
      run.rate ?? rate,
      run.loop === undefined ? loop : run.loop,
    );
  }

  /** Freeze at the current position. */
  pause(): void {
    if (!this.running) return;
    this.runLine = this.runLine.through(this.currentTakeMs());
    this.running = false;
  }

  /** Move the frozen position (invalid while running). */
  seek(takeMs: number): void {
    this.runLine = this.runLine.through(takeMs, this.running ? this.now() : undefined);
  }

  currentTakeMs(): number {
    if (!this.running) return this.runLine.anchorTakeMs;
    return this.runLine.takeMsForAudioTime(this.now());
  }

  /** Where the run is on its unwrapped timeline; see the class note. */
  currentVirtualMs(): number {
    if (!this.running) return this.runLine.anchorTakeMs;
    return this.runLine.virtualMsForAudioTime(this.now());
  }

  /** Audio-context time at which the run reaches `virtualMs` (while running). */
  audioTimeForVirtualMs(virtualMs: number): number {
    return this.runLine.audioTimeForVirtualMs(virtualMs);
  }

  /** The run's virtual time at an audio-context timestamp (while running). */
  virtualMsForAudioTime(audioTime: number): number {
    return this.runLine.virtualMsForAudioTime(audioTime);
  }

  /**
   * Audio-context time at which the given take time occurs (while running),
   * on its first pass: before a loop repeats anything, the only one there is.
   */
  audioTimeForTakeMs(takeMs: number): number {
    return this.audioTimeForVirtualMs(takeMs);
  }

  /** Take time corresponding to an audio-context timestamp (while running). */
  takeMsForAudioTime(audioTime: number): number {
    return this.runLine.takeMsForAudioTime(audioTime);
  }

  get isRunning(): boolean {
    return this.running;
  }

  get rate(): number {
    return this.runLine.rate;
  }

  get loop(): PlaybackLoop | null {
    return this.runLine.loop;
  }

  /** How the clock runs now, which a later `retime` or `pause` leaves as it was. */
  get line(): ClockLine {
    return this.runLine;
  }
}

/** Which pass of `loop` virtual time `virtualMs` falls in: 0 until its first end. */
export function loopPassAt(loop: PlaybackLoop, virtualMs: number): number {
  if (virtualMs < loop.endMs) return 0;
  return 1 + Math.floor((virtualMs - loop.endMs) / (loop.endMs - loop.startMs));
}

/** The take time virtual time `virtualMs` plays, folded round `loop`. */
export function foldIntoLoop(loop: PlaybackLoop, virtualMs: number): number {
  if (virtualMs < loop.endMs) return virtualMs;
  const length = loop.endMs - loop.startMs;
  return loop.startMs + ((virtualMs - loop.endMs) % length);
}
