import { spellingsFor } from '@/features/notation/keySignature';

/** Which name a black key is shown under. White keys read the same either way. */
export type NoteSpelling = 'sharp' | 'flat';

/**
 * Keys whose spelling tables give every black key the wanted accidental while
 * leaving all seven white keys bare: C major, and D♭ major — whose own scale
 * *is* the five black keys, so all five are diatonic there rather than coming
 * from the fallback rules.
 *
 * The usable windows are `[0, 5]` for sharps and `[-5, -1]` for flats. Past
 * either end the table starts spelling white keys as B♯/E♯ or C♭/F♭, which
 * would quietly rename a lesson's keys — hence the pinned test.
 */
const FIFTHS_FOR: Record<NoteSpelling, number> = { sharp: 0, flat: -5 };

const LETTERS = 'CDEFGAB';
/** Indexed by `alter + 1`; the spelling table never emits a double accidental. */
const SIGNS = ['♭', '', '♯'];

/**
 * How a black key is most often written when nothing around it says: C♯, E♭,
 * F♯, A♭ and B♭, which are the names the keys nearest C major give them.
 */
const USUAL_SPELLING: Readonly<Record<number, NoteSpelling>> = {
  1: 'sharp',
  3: 'flat',
  6: 'sharp',
  8: 'flat',
  10: 'flat',
};

/**
 * The name to give a key the player pressed by mistake, which no lesson spelled:
 * as the key signature there would write it, past one sharp or flat, and else
 * by its usual name. D minor's one flat must not make its C♯ a D♭.
 */
export function playedKeyLabel(midi: number, fifths = 0): string {
  if (Math.abs(fifths) >= 2) return noteLabel(midi, fifths > 0 ? 'sharp' : 'flat');
  return noteLabel(midi, USUAL_SPELLING[((midi % 12) + 12) % 12]);
}

/**
 * A note's name without its octave: "C", "D♯", "E♭".
 *
 * Takes a midi number or a bare pitch class — both call sites already hold one
 * or the other. Learn-owned rather than added to the notation module, because
 * "show this as a sharp" is a teaching choice, and a chapter author should
 * never have to know that −5 means D♭ major.
 */
export function noteLabel(midiOrPitchClass: number, spelling: NoteSpelling = 'sharp'): string {
  const pitchClass = ((midiOrPitchClass % 12) + 12) % 12;
  const spelled = spellingsFor(FIFTHS_FOR[spelling])[pitchClass];
  if (!spelled) return '';
  return (LETTERS[spelled.letter] ?? '') + (SIGNS[spelled.alter + 1] ?? '');
}
