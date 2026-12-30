import type { PlaybackLoop } from '@/domain/takeTypes';
import { loopPassAt, type ClockLine } from './transportClock';
import type { TransportState } from './transportMachine';

/**
 * What the player hears at this moment, which through Bluetooth headphones is
 * what the transport played a quarter of a second ago. Everything that shows
 * the music as it sounds — the lit keys, a light-up keyboard, the score, the
 * falling notes, the time readout, the beat dots — reads this, so that it
 * lands with the sound. What decides the music, or is measured against it —
 * scheduling, recording, holds, loops, seeks, where a pause parks — goes by
 * the transport itself (`TransportController.getPlayheadMs`).
 *
 * An output that reports no delay is heard as it is played, and this is then
 * the transport exactly.
 */
export interface HeardTransport {
  /** The transport's state, but still `playing` until the last of a run is heard. */
  readonly state: TransportState;
  /** The playhead, in take ms, where the sound is. */
  readonly playheadMs: number;
  /**
   * The playhead again, but on its way through a count-in rather than waiting
   * at the start: short of it, and drawing nearer. The falling notes come in
   * by it.
   */
  readonly approachMs: number;
  /**
   * A run is under way and none of it heard yet, so no key of the take's is
   * down: the playhead stands at the run's start.
   */
  readonly waiting: boolean;
  /** The clicks before a recording or a Keep-time run are what is heard. */
  readonly countingIn: boolean;
  /** Real ms until the count-in heard now ends; 0 outside one. */
  readonly countInRemainingMs: number;
  /** Take ms per real ms. */
  readonly rate: number;
  readonly loop: PlaybackLoop | null;
  /** Where the pass heard now began; see `TransportController.getPassStartMs`. */
  readonly passStartMs: number;
}

/** One straight stretch of a run: from its start, or a change of speed, to the next or its end. */
export interface RunStretch {
  readonly line: ClockLine;
  /** The audio time its music starts at, past any count-in and the lead every start has. */
  readonly fromAudioTime: number;
  /** Where in the take the run set off. */
  readonly runFromMs: number;
  /** The passes of its loop the run had come round before this stretch. */
  readonly passesBefore: number;
  /** The run was counted in, by a recording's count-in or a Keep-time run's. */
  readonly countedIn: boolean;
}

/** A stretch and when it stopped, which is never while it is the one playing. */
export interface PlayedStretch extends RunStretch {
  readonly untilAudioTime: number;
}

/** Where in the take `stretch` is at `audioTime`: at the run's start until its music begins. */
export function playheadIn(stretch: RunStretch, audioTime: number): number {
  if (audioTime < stretch.fromAudioTime) return stretch.runFromMs;
  return Math.max(0, stretch.line.takeMsForAudioTime(audioTime));
}

/** Where the pass `stretch` is in at `audioTime` began; see `TransportController.getPassStartMs`. */
export function passStartIn(stretch: RunStretch, audioTime: number): number {
  const { loop } = stretch.line;
  if (!loop || audioTime < stretch.fromAudioTime) return stretch.runFromMs;
  const passes =
    stretch.passesBefore + loopPassAt(loop, stretch.line.virtualMsForAudioTime(audioTime));
  return passes > 0 ? loop.startMs : stretch.runFromMs;
}

/**
 * The runs that may still be heard: the one playing, and those before it whose
 * sound is still on its way out. The transport tells it as each begins, changes
 * speed and ends, and asks it what is being heard, by audio time.
 */
export class HeardRuns {
  /** In the order they were played, the one playing, if any, last. */
  private stretches: PlayedStretch[] = [];

  /** A run has been set going. */
  begin(stretch: RunStretch): void {
    this.stretches.push({ ...stretch, untilAudioTime: Number.POSITIVE_INFINITY });
  }

  /** The run playing goes on from `audioTime` along another line, its loop `passesBefore` passes in. */
  retime(line: ClockLine, audioTime: number, passesBefore: number): void {
    const playing = this.playing;
    if (!playing) return;
    // Changed before any of it sounded, it sets off when the new line gets there.
    const fromAudioTime = Math.max(audioTime, line.audioTimeForVirtualMs(playing.runFromMs));
    const begun = audioTime > playing.fromAudioTime;
    this.end(audioTime);
    this.begin({
      ...playing,
      line,
      passesBefore,
      fromAudioTime: begun ? audioTime : fromAudioTime,
    });
  }

  /** The run playing stops at `audioTime`. One that had not begun was never heard at all. */
  end(audioTime: number): void {
    const playing = this.playing;
    if (!playing) return;
    this.stretches.pop();
    if (audioTime > playing.fromAudioTime) {
      this.stretches.push({ ...playing, untilAudioTime: audioTime });
    }
  }

  /** What has been played is not to be shown: the playhead is somewhere else now. */
  clear(): void {
    this.stretches = [];
  }

  /**
   * The stretch heard at `audioTime`, or the one to be heard next; null when
   * the last of them is over. Those already over are forgotten, so ask in order.
   */
  at(audioTime: number): PlayedStretch | null {
    while (this.stretches[0] && this.stretches[0].untilAudioTime <= audioTime) {
      this.stretches.shift();
    }
    return this.stretches[0] ?? null;
  }

  /** The audio time the last sound of all is played at; null while a run plays on, or with none. */
  get endAudioTime(): number | null {
    const last = this.stretches[this.stretches.length - 1];
    return last && Number.isFinite(last.untilAudioTime) ? last.untilAudioTime : null;
  }

  private get playing(): PlayedStretch | null {
    const last = this.stretches[this.stretches.length - 1];
    return last && !Number.isFinite(last.untilAudioTime) ? last : null;
  }
}
