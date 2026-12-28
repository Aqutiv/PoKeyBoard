import { scorePlayAlong, type Press, type TimedNote } from '@/features/practice/playAlongScorer';

/**
 * A line played with the lesson's click, as a pure state machine.
 *
 * The music runs on, whatever the player does: a run comes in on a bar line,
 * its notes fall due one after another, and at the end it is scored as a
 * whole. Nothing here stops at a slip, because music does not.
 *
 * Every time is in beats of the click's grid. The scorer is Play's own
 * (`playAlongScorer.ts`), which thinks in seconds; handing it a beat as a
 * second makes its windows a share of the beat, the same at any tempo.
 */

/** One note of the line, `beat` counted from the bar line a run comes in on. */
export interface LineNote {
  id: string;
  midi: number;
  beat: number;
}

export interface TimedLine {
  /** In the order they fall due, the first on a bar line or within the bar. */
  notes: readonly LineNote[];
  barBeats: number;
  /** Any key will do: the point is when, not what. */
  anyKey: boolean;
  /** How far off the beat still counts as in time. */
  toleranceBeats: number;
}

/**
 * How a run went, counted in moments: every note that falls due on one beat.
 * A chord with one note missing is a chord missed.
 */
export interface TimedTally {
  total: number;
  inTime: number;
  early: number;
  late: number;
  missed: number;
  /** Presses that played nothing, a key struck twice for one note among them. */
  stray: number;
}

export interface TimedRun {
  /** Grid beat of the bar line this run came in on. */
  origin: number;
  presses: readonly Press[];
  /** Grid beat it has been judged up to. */
  heardUntil: number;
  /** Grid beat at which time alone next changes something; Infinity when over. */
  nextAt: number;
  /** Notes played in time, and notes that went by, by id. */
  inTimeIds: ReadonlySet<string>;
  missedIds: ReadonlySet<string>;
  /** The notes still to be judged. */
  open: readonly LineNote[];
  tally: TimedTally;
  over: boolean;
  passed: boolean;
  /**
   * The line begun again, where that cannot be told from this run going on:
   * after a silence, on a bar line where the line has its opening note anyway.
   * The first press that fits only one of the two settles it.
   */
  again: TimedRun | null;
}

/**
 * How far off a note's beat its key still plays it, early or late. Half a beat
 * either side, so the notes of a line played well behind the click are told
 * that they are late, rather than that they are wrong.
 */
export const REACH_BEATS = 0.5;

/** Every key is this one on a line that takes any. */
const ANY_KEY = 0;

export interface TimedStep {
  run: TimedRun | null;
  /** The press was a key the line does not have there. */
  wrong: boolean;
  /** The press could have begun the line, but not where in the bar it fell. */
  offBeat: boolean;
}

/** Enough in time, and little enough besides: pressing every key is not playing. */
export function passes({ inTime, total, stray }: TimedTally): boolean {
  return inTime * 5 >= total * 4 && stray * 5 <= total;
}

/** A key went down at `at`, in grid beats; null while no click runs. */
export function pressTimed(
  line: TimedLine,
  run: TimedRun | null,
  midi: number,
  at: number | null,
): TimedStep {
  // No click, nothing to be in time with — the runner never offers a timed
  // line without one, so this is a guard rather than a state anyone meets.
  if (at === null) return { run, wrong: false, offBeat: false };
  const key = line.anyKey ? ANY_KEY : midi;
  const press: Press = { midi: key, audioTime: at };
  const entered = enter(line, press);

  // A press that carries on the line begun again, and not the run it was
  // taken for, says which of the two this has been.
  const next = run && !run.over ? played(line, run, press) : null;
  const again = run?.again ? played(line, run.again, press) : null;
  const goesOn = run !== null && next !== null && next.inTimeIds.size > run.inTimeIds.size;
  const goesOnAgain = !!run?.again && !!again && again.inTimeIds.size > run.again.inTimeIds.size;
  if (goesOnAgain && !goesOn) return { run: again, wrong: false, offBeat: false };

  if (run === null || next === null) {
    if (entered) return { run: entered, wrong: false, offBeat: false };
    const wrong = !firstNotes(line).some((note) => note.midi === key);
    return { run, wrong, offBeat: !wrong };
  }

  // The opening note again, nearer its beat, and nothing else played yet: the
  // first press was a key tried on the way in, and the run starts here.
  const beat = firstBeat(line);
  if (
    entered?.origin === run.origin &&
    run.presses.every((earlier) => earlier.midi === key) &&
    Math.abs(at - run.origin - beat) < nearestEntry(run, beat)
  ) {
    return { run: entered, wrong: false, offBeat: false };
  }

  const due = line.notes.some(
    (note) => note.midi === key && Math.abs(at - run.origin - note.beat) <= REACH_BEATS,
  );
  // Coming in again: on a bar line, with the line's first note, where this run
  // is lost — it was left some notes ago, or this very press ends it badly.
  const left = wasLeft(line, run);
  const onTheBar =
    entered !== null &&
    entered.origin > run.origin &&
    Math.abs(at - entered.origin - beat) <= line.toleranceBeats;
  if (onTheBar && !goesOn && ((next.over && !next.passed) || (left && !due))) {
    return { run: entered, wrong: false, offBeat: false };
  }
  // The key the line is waiting for, played long before its beat, is a stray
  // and not a mistake of pitch. On a line of one key that is any time at all.
  const awaited =
    line.notes.every((note) => note.midi === key) ||
    dueNotes(line, next).some((note) => note.midi === key);
  return {
    run: { ...next, again: goesOnAgain ? again : onTheBar && left ? entered : null },
    wrong: !due && !awaited,
    offBeat: false,
  };
}

/** Time has reached `at`, in grid beats: notes nobody played go by. */
export function tickTimed(
  line: TimedLine,
  run: TimedRun | null,
  at: number | null,
): TimedRun | null {
  if (run === null || run.over || at === null || at < run.nextAt) return run;
  return { ...judge(line, run.origin, run.presses, at), again: run.again };
}

/** The notes due next: the line's first while it waits to be played. */
export function dueNotes(line: TimedLine, run: TimedRun | null): readonly LineNote[] {
  const from = run === null || run.over ? line.notes : run.open;
  const beat = from[0]?.beat;
  return from.filter((note) => note.beat === beat);
}

const firstBeat = (line: TimedLine): number => line.notes[0]?.beat ?? 0;
const firstNotes = (line: TimedLine): readonly LineNote[] => dueNotes(line, null);

/** How near its beat the opening note has been struck so far. */
function nearestEntry(run: TimedRun, beat: number): number {
  return Math.min(...run.presses.map((press) => Math.abs(press.audioTime - run.origin - beat)));
}

/** The run with one more press in it. */
function played(line: TimedLine, run: TimedRun, press: Press): TimedRun {
  const heardUntil = Math.max(press.audioTime, run.heardUntil);
  return judge(line, run.origin, [...run.presses, press], heardUntil);
}

/** A run begun by this press, if it is the line's first note and near a bar line. */
function enter(line: TimedLine, press: Press): TimedRun | null {
  if (!firstNotes(line).some((note) => note.midi === press.midi)) return null;
  const at = press.audioTime;
  const origin = barOriginFor(at, firstBeat(line), line.barBeats, REACH_BEATS);
  return origin === null ? null : judge(line, origin, [press], at);
}

/** Two notes or more have gone by since the last one played: the player stopped. */
function wasLeft(line: TimedLine, run: TimedRun): boolean {
  let gone = 0;
  for (const note of line.notes) {
    if (run.missedIds.has(note.id)) gone += 1;
    else if (!run.open.includes(note)) gone = 0;
  }
  return gone >= 2;
}

/**
 * The bar line a press at `at` would come in from, if it lands within
 * `tolerance` of `entryBeat` in that bar — or `null`.
 *
 * The grid's beat 0 is a downbeat by construction (`constantClickGrid` accents
 * `index % numerator === 0`), so bar lines are whole multiples of `barBeats`
 * and this is arithmetic rather than a search.
 */
function barOriginFor(
  at: number,
  entryBeat: number,
  barBeats: number,
  tolerance: number,
): number | null {
  // Nothing can begin before the click has made a sound: the grid starts a
  // moment after the step opens, and a press in that lead would otherwise snap
  // to beat 0 and be credited against a beat nobody heard.
  if (at < 0) return null;
  // Subtract the entry offset *before* snapping. Snapping first would pick the
  // wrong bar for any press in the first half of one whenever the entry beat
  // is not itself 0.
  const origin = Math.round((at - entryBeat) / barBeats) * barBeats;
  if (origin < 0) return null;
  return Math.abs(at - (origin + entryBeat)) <= tolerance ? origin : null;
}

/** Score `presses` against the line begun at `origin`, as far as beat `heardUntil`. */
function judge(
  line: TimedLine,
  origin: number,
  presses: readonly Press[],
  heardUntil: number,
): TimedRun {
  const heard = scoreUntil(line, origin, presses, heardUntil);
  // A whole bar of silence, counted from the first note it let go by, ends the
  // run: nobody should have to sit out a line they have stopped playing.
  const lastPress = presses[presses.length - 1]?.audioTime ?? origin;
  const abandoned = line.notes.find(
    (note) => heard.missedIds.has(note.id) && origin + note.beat > lastPress,
  );
  const leftAt = abandoned ? origin + abandoned.beat + line.barBeats : Number.POSITIVE_INFINITY;
  const left = heard.open.length > 0 && heardUntil >= leftAt;
  // Everything it never got to is missed, and says so on the staff.
  const judged = left ? scoreUntil(line, origin, presses, Number.POSITIVE_INFINITY) : heard;
  const over = judged.open.length === 0;
  const nextAt = over
    ? Number.POSITIVE_INFINITY
    : Math.min(leftAt, ...judged.open.map((note) => closesAt(line, origin, note)));
  return {
    ...judged,
    origin,
    presses,
    heardUntil,
    nextAt,
    over,
    passed: over && passes(judged.tally),
    again: null,
  };
}

type Scored = Pick<TimedRun, 'inTimeIds' | 'missedIds' | 'open' | 'tally'>;

function scoreUntil(
  line: TimedLine,
  origin: number,
  presses: readonly Press[],
  heardUntil: number,
): Scored {
  const due = line.notes.map(({ id, midi, beat }): TimedNote => ({
    id,
    midi: line.anyKey ? ANY_KEY : midi,
    atMs: beat * 1000,
    runMs: beat * 1000,
    pass: 0,
    dueAudioTime: origin + beat,
  }));
  const score = scorePlayAlong(due, presses, {
    matchMs: REACH_BEATS * 1000,
    onTimeMs: line.toleranceBeats * 1000,
    heardUntil,
  });
  const verdicts = new Map(score.outcomes.map((note) => [note.id, note.verdict]));
  const idsOf = (verdict: string): ReadonlySet<string> =>
    new Set(score.outcomes.filter((note) => note.verdict === verdict).map((note) => note.id));

  const tally: TimedTally = {
    total: 0,
    inTime: 0,
    early: 0,
    late: 0,
    missed: 0,
    // The scorer lets a second strike of one key off; here it is a stray, or
    // a line that takes any key could be passed by drumming on one.
    stray: presses.length - score.hits,
  };
  for (const moment of momentsIn(line)) {
    tally.total += 1;
    const said = moment.map((note) => verdicts.get(note.id));
    if (said.includes('missed')) tally.missed += 1;
    else if (said.includes(undefined)) continue;
    else if (said.includes('late')) tally.late += 1;
    else if (said.includes('early')) tally.early += 1;
    else tally.inTime += 1;
  }
  return {
    inTimeIds: idsOf('onTime'),
    missedIds: idsOf('missed'),
    open: line.notes.filter((note) => !verdicts.has(note.id)),
    tally,
  };
}

/** The line's notes, grouped by the beat they fall due on. */
function momentsIn(line: TimedLine): readonly (readonly LineNote[])[] {
  const byBeat = new Map<number, LineNote[]>();
  for (const note of line.notes) {
    const moment = byBeat.get(note.beat) ?? [];
    moment.push(note);
    byBeat.set(note.beat, moment);
  }
  return [...byBeat.values()];
}

/** When a note can no longer be played: as the scorer has it, for the timer. */
function closesAt(line: TimedLine, origin: number, note: LineNote): number {
  const next = line.notes.find(
    (other) => other.beat > note.beat && (line.anyKey || other.midi === note.midi),
  );
  const due = origin + note.beat;
  const end = due + REACH_BEATS;
  return next ? Math.min(end, (due + (origin + next.beat)) / 2) : end;
}
