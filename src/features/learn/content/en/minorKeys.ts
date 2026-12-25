import type { ChapterProse } from '../types';

/**
 * Intermediate chapter 4 in English. Assumes chapters 2 and 3 of this level:
 * what a key signature says, the circle, and D and F major by heart. Calls the
 * tonic "home", as the course does throughout. The circle prints minor keys as
 * "Am", which chapter 9 never wrote, so step 2 says what the letter m means.
 */
export const minorKeysEn: ChapterProse = {
  sameNotesNewHome: {
    heading: 'Same notes, new home',
    body: [
      'Play C major’s white keys, but start and finish on A: A, B, C, D, E, F, G, A. Every note is one of C major’s, yet the scale sounds darker and more serious.',
      'That is A minor. What has changed is home — the note the music leans towards and comes to rest on. A minor’s home is painted here, and C major’s is ringed.',
      'Listen: C major climbs first, then A minor.',
    ],
  },

  relativeMinor: {
    heading: 'Two keys, one signature',
    body: [
      'So every key signature has two homes: a major key, and a minor key with the same notes. That minor key is called the major key’s relative minor.',
      'Its home is the sixth step of the major scale. The quick way to it is three half steps down from the major home: from C, that is B, B flat, A.',
      'On this circle each key’s relative minor stands just inside it, with a small m: Am is A minor, beside C. F is ringed because its relative, D minor, is the key you will play in this chapter.',
      'A signature alone cannot tell you which of its two keys a piece is in. Look at the last low note: it is nearly always home.',
    ],
  },

  findTheRelative: {
    heading: 'Find the relative minor',
    body: [
      'Each round names a major key. Play the home note of its relative minor — any octave will do.',
      'Start on the major home and count three half steps down, black keys included. One of the answers is a black key.',
    ],
  },

  naturalMinor: {
    heading: 'D minor, the natural way',
    body: [
      'F major has one flat, and so does D minor, its relative. Play F major’s notes from D to D and you have the natural minor scale: D, E, F, G, A, B flat, C, D.',
      'From home, the steps go whole, half, whole, whole, half, whole, whole. The one black key is B flat, ringed here.',
      'The fingers are C major’s again: 1, 2, 3 on D, E and F, thumb under to G, then 1, 2, 3, 4, 5. B flat falls under finger 3.',
    ],
  },

  playNatural: {
    heading: 'Natural minor by heart',
    body: [
      'Play D natural minor up one octave, from D to D, with no page to read it from.',
      'Every note has to climb: a note back down, or a white B where B flat belongs, starts the scale again.',
    ],
    prompt: 'Play D natural minor up, from D to D.',
  },

  parallelMinor: {
    heading: 'D major beside D minor',
    body: [
      'D minor has a second relation: D major. Their signatures differ — two sharps against one flat — but home is the same note. A major and a minor key with the same home are called parallel.',
      'Side by side, four notes match: D, E, G and A. The other three, the third, sixth and seventh, sit a half step lower in the minor. D minor’s F, B flat and C are painted here; D major’s F sharp, B and C sharp are ringed.',
      'Listen to D major, then D minor. The third does most of the work, just as it did in your major and minor chords.',
    ],
  },

  leadingTone: {
    heading: 'The note that leads home',
    body: [
      'D major’s seventh note, C sharp, sits a half step under home and pulls strongly up into it. That is why it is called the leading tone.',
      'Natural minor gives that up. Its seventh, C, is a whole step below home, and pulls much less.',
      'Listen to the top of D minor climb home twice, first through C and then through C sharp. The second time, D sounds like an arrival. So minor keys often borrow that C sharp.',
    ],
  },

  harmonicMinor: {
    heading: 'Harmonic minor: raise the seventh',
    body: [
      'Raise D minor’s seventh by a half step and you have the harmonic minor scale: D, E, F, G, A, B flat, C sharp, D. The raised note is ringed here.',
      'The signature does not change: D minor still has its one flat. Instead, the sharp is written beside the C each time it is wanted. A sign like that beside the seventh note is a good clue that a piece is in a minor key.',
      'Raising the C leaves a wide gap below it, three half steps up from B flat, and that gap gives the scale its sound. The fingers stay the same: 3 on B flat, then 4 on C sharp.',
    ],
  },

  playHarmonic: {
    heading: 'Harmonic minor by heart',
    body: [
      'The same climb, with the seventh raised: B flat, a wide step to C sharp, then home.',
      'A plain C this time starts the scale again.',
    ],
    prompt: 'Play D harmonic minor up, from D to D.',
  },

  melodicMinor: {
    heading: 'Melodic minor: close the gap',
    body: [
      'That wide gap is awkward to sing. So on the way up, the melodic minor scale raises the sixth note as well: D, E, F, G, A, B, C sharp, D. Its top half is D major’s, and only the F still says minor.',
      'Coming down, nothing has to lead up to home, so both notes go back: D, C, B flat, A, G, F, E, D. That is the natural minor again.',
      'On the page, a natural sign beside the B sets aside the flat in the signature, and a sharp raises the C. Both last only until the bar line, so the C and the B flat on the way down need no sign.',
    ],
  },

  readMelodic: {
    heading: 'Melodic minor from the page',
    body: [
      'Play it up and back down, with no click to hurry you. The fingers are the same as before.',
      'Take care around the top: B and C sharp going up, C and B flat coming down.',
    ],
    prompt: 'Play D melodic minor up and back down.',
  },

  whichMinor: {
    heading: 'Which minor is it?',
    body: [
      'Press “Hear it” and a D minor scale climbs one octave. Was it natural, harmonic or melodic?',
      'They all start the same, so listen to the last few notes. A whole step into home is natural. A wide gap and then a half step is harmonic. A smooth climb that ends like D major is melodic.',
    ],
  },

  melodicInTime: {
    heading: 'Melodic minor in time',
    body: ['The same line against the click: one note to a beat, and the last D held for two.'],
    prompt: 'Play D melodic minor up and back down in time with the click.',
  },

  chapterComplete: {
    heading: 'That is chapter four',
    body: [
      'Every signature belongs to two keys: a major one, and its relative minor three half steps below. And one minor scale comes in three forms: natural, with the signature’s own notes; harmonic, with the seventh raised to lead home; and melodic, with the sixth raised too on the way up.',
      'The button below opens Beethoven’s Für Elise on Play, waiting for your right hand. It is in A minor, so its signature is empty. The G sharp in the fourth bar is A minor’s raised seventh, written beside the note just as your C sharp was. The D sharp it opens with belongs to no A minor scale: it is there only to decorate the E.',
      'Next: intervals — the distance between two notes, by eye and by ear.',
    ],
  },
};
