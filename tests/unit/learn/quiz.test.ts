import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { PitchClass } from '@/features/learn/exerciseSpec';
import type { LearnPhrase, QuizStep } from '@/features/learn/types';
import { phraseToNotes } from '@/features/learn/phrase';
import { QUIZ_BASE_MIDI, quizPitchClassAt, useQuiz } from '@/features/learn/useQuiz';

const WHITE: readonly PitchClass[] = [0, 2, 4, 5, 7, 9, 11];

const step: QuizStep = {
  id: 'nameTheKey',
  kind: 'quiz',
  rounds: 5,
  question: { kind: 'nameTheKey', pitchClasses: WHITE },
};

describe('quizPitchClassAt', () => {
  it('does not put the answer to round n on button n', () => {
    // Asking the pool in plain order would let the whole quiz be passed
    // left-to-right without ever looking at the keyboard.
    const asked = [0, 1, 2, 3].map((round) => quizPitchClassAt(WHITE, round));
    expect(asked).not.toEqual([WHITE[0], WHITE[1], WHITE[2], WHITE[3]]);
  });

  it('visits every entry before repeating', () => {
    const asked = WHITE.map((_, round) => quizPitchClassAt(WHITE, round));
    expect([...asked].sort((a, b) => a - b)).toEqual([...WHITE]);
  });

  it('still covers a pool whose size shares a factor with the stride', () => {
    // A pool of 12 with a stride of 3 would only ever ask four of them.
    const all = Array.from({ length: 12 }, (_, i) => i as PitchClass);
    const asked = all.map((_, round) => quizPitchClassAt(all, round));
    expect(new Set(asked).size).toBe(12);
  });

  it('is deterministic', () => {
    expect(quizPitchClassAt(WHITE, 3)).toBe(quizPitchClassAt(WHITE, 3));
  });

  it('survives an empty pool', () => {
    expect(quizPitchClassAt([], 4)).toBe(0);
  });
});

describe('useQuiz', () => {
  it('starts at zero of the required rounds', () => {
    const { result } = renderHook(() => useQuiz(step));
    expect(result.current.done).toBe(0);
    expect(result.current.total).toBe(5);
    expect(result.current.satisfied).toBe(false);
    expect(result.current.midi).toBe(QUIZ_BASE_MIDI + quizPitchClassAt(WHITE, 0));
  });

  it('advances on a correct answer', () => {
    const { result } = renderHook(() => useQuiz(step));
    act(() => result.current.answer(quizPitchClassAt(WHITE, 0)));
    expect(result.current.done).toBe(1);
    expect(result.current.wrong).toBeNull();
    expect(result.current.midi).toBe(QUIZ_BASE_MIDI + quizPitchClassAt(WHITE, 1));
  });

  it('holds the round and names the key on a wrong answer', () => {
    const { result } = renderHook(() => useQuiz(step));
    const correct = quizPitchClassAt(WHITE, 0);
    const wrong = WHITE.find((pc) => pc !== correct) as PitchClass;
    const asked = result.current.midi;

    act(() => result.current.answer(wrong));
    expect(result.current.done).toBe(0);
    expect(result.current.wrong).toBe(wrong);
    // Same question, so the user can act on being told the answer.
    expect(result.current.midi).toBe(asked);

    act(() => result.current.answer(correct));
    expect(result.current.done).toBe(1);
    expect(result.current.wrong).toBeNull();
  });

  it('is satisfied after the required number of correct answers', () => {
    const { result } = renderHook(() => useQuiz(step));
    for (let round = 0; round < 5; round += 1) {
      act(() => result.current.answer(quizPitchClassAt(WHITE, round)));
    }
    expect(result.current.satisfied).toBe(true);
    expect(result.current.done).toBe(5);
  });

  it('earns its stars by the rounds right first time, and can be asked again', () => {
    const { result } = renderHook(() => useQuiz(step));
    const right = (round: number) => quizPitchClassAt(WHITE, round);
    const answerAll = (slipped: readonly number[]) => {
      for (let round = 0; round < 5; round += 1) {
        const wrong = WHITE.filter((pc) => pc !== right(round));
        // Two wrong answers to one question are one question missed.
        if (slipped.includes(round)) {
          act(() => result.current.answer(wrong[0]!));
          act(() => result.current.answer(wrong[1]!));
        }
        expect(result.current.stars).toBeNull();
        act(() => result.current.answer(right(round)));
      }
    };
    answerAll([1]);
    expect(result.current.stars).toBe(2);
    act(() => result.current.reset());
    expect(result.current).toMatchObject({ done: 0, satisfied: false, stars: null });
    answerAll([]);
    expect(result.current.stars).toBe(3);
    act(() => result.current.reset());
    answerAll([0, 3]);
    expect(result.current.stars).toBe(1);
  });

  it('ignores answers once satisfied', () => {
    const { result } = renderHook(() => useQuiz(step));
    for (let round = 0; round < 5; round += 1) {
      act(() => result.current.answer(quizPitchClassAt(WHITE, round)));
    }
    act(() => result.current.answer(11));
    expect(result.current.done).toBe(5);
    expect(result.current.wrong).toBeNull();
  });

  it('resets when the step changes', () => {
    const other: QuizStep = { ...step, id: 'other' };
    const { result, rerender } = renderHook(({ s }: { s: QuizStep }) => useQuiz(s), {
      initialProps: { s: step },
    });
    act(() => result.current.answer(quizPitchClassAt(WHITE, 0)));
    expect(result.current.done).toBe(1);

    rerender({ s: other });
    expect(result.current.done).toBe(0);
  });

  it('reports nothing to do when there is no quiz step', () => {
    const { result } = renderHook(() => useQuiz(null));
    expect(result.current.total).toBe(0);
    expect(result.current.satisfied).toBe(false);
  });
});

describe('useQuiz reading rounds', () => {
  it('draws a bass question on the bass staff', () => {
    const bassStep: QuizStep = {
      id: 'whichBassNote',
      kind: 'quiz',
      rounds: 5,
      question: { kind: 'readNote', pitchClasses: [0, 2, 4, 5, 7], baseMidi: 48, staff: 'bass' },
    };
    const { result } = renderHook(() => useQuiz(bassStep));
    expect(result.current.staves).toBe('bass');
    expect(result.current.midi).toBeLessThan(60);
    expect(phraseToNotes(result.current.phrase!)[0]?.staff).toBe('bass');
  });

  it('leaves a question that says nothing on the treble staff', () => {
    const trebleStep: QuizStep = {
      id: 'whichNote',
      kind: 'quiz',
      rounds: 5,
      question: { kind: 'readNote', pitchClasses: [0, 2, 4, 5, 7], baseMidi: 60 },
    };
    const { result } = renderHook(() => useQuiz(trebleStep));
    expect(result.current.staves).toBe('treble');
    expect(phraseToNotes(result.current.phrase!)[0]?.staff).toBeUndefined();
  });

  it('draws nothing for a key-naming round', () => {
    const { result } = renderHook(() => useQuiz(step));
    expect(result.current.phrase).toBeNull();
    // The panel shows a keyboard diagram instead, so the mode is unread.
    expect(result.current.staves).toBe('treble');
  });
});

describe('useQuiz: a key signature', () => {
  /** Two sharps, one flat and none: asked D, C, F by the stride of two. */
  const keys: QuizStep = {
    id: 'nameTheKey',
    kind: 'quiz',
    rounds: 3,
    question: { kind: 'keySignature', signatures: [2, -1, 0] },
  };

  it('answers with each key’s home note, laid out in circle order', () => {
    const { result } = renderHook(() => useQuiz(keys));
    // Flats to sharps, whatever order the pool asks them in: F, C, D.
    expect(result.current.keys).toEqual([-1, 0, 2]);
    expect(result.current.choices).toEqual([5, 0, 2]);
  });

  it('draws the round’s signature alone, and asks for its key', () => {
    const { result } = renderHook(() => useQuiz(keys));
    expect(result.current.kind).toBe('keySignature');
    expect(result.current.signature).toBe(2);
    expect(result.current.correct).toBe(2);
    expect(result.current.phrase).toMatchObject({ keySignature: 2, events: [] });
    expect(result.current.hear).toBeNull();
    expect(result.current.needsHearing).toBe(false);
  });

  it('holds the round on a wrong key, and moves on with the right one', () => {
    const { result } = renderHook(() => useQuiz(keys));
    act(() => result.current.answer(5));
    expect(result.current.wrong).toBe(5);
    expect(result.current.done).toBe(0);
    act(() => result.current.answer(2));
    expect(result.current.done).toBe(1);
    expect(result.current.wrong).toBeNull();
    expect(result.current.signature).toBe(0);
  });

  it('keeps the picture and the buttons the same objects for as long as the round lasts', () => {
    const { result, rerender } = renderHook(() => useQuiz(keys));
    const { phrase, keys: laidOut } = result.current;
    rerender();
    expect(result.current.phrase).toBe(phrase);
    expect(result.current.keys).toBe(laidOut);
  });

  it('asks nothing of a key quiz with no keys', () => {
    const none: QuizStep = { ...keys, question: { kind: 'keySignature', signatures: [] } };
    const { result } = renderHook(() => useQuiz(none));
    expect(result.current.choices).toEqual([]);
    expect(result.current.phrase).toBeNull();
    expect(result.current.signature).toBeNull();
  });
});

describe('useQuiz: major or minor, by ear', () => {
  const EAR: QuizStep = {
    id: 'hearTheMood',
    kind: 'quiz',
    rounds: 3,
    question: {
      kind: 'chordQuality',
      chords: [
        { root: 0, quality: 'major' },
        { root: 9, quality: 'minor' },
        { root: 5, quality: 'major' },
      ],
    },
  };

  it('answers with the two qualities, whatever the chord', () => {
    const { result } = renderHook(() => useQuiz(EAR));
    expect(result.current.choices).toEqual(['major', 'minor']);
    expect(result.current.kind).toBe('chordQuality');
    // Heard, never drawn: a triad on a staff can be told apart by counting.
    expect(result.current.phrase).toBeNull();
  });

  it('plays the round’s chord in root position, all three notes at once', () => {
    const { result } = renderHook(() => useQuiz(EAR));
    const notes = phraseToNotes(result.current.hear!);
    expect(notes.map((note) => note.midi)).toEqual([60, 64, 67]);
    expect(new Set(notes.map((note) => note.startMs)).size).toBe(1);
  });

  it('keeps the chord the same object for as long as the round lasts', () => {
    const { result, rerender } = renderHook(() => useQuiz(EAR));
    const first = result.current.hear;
    rerender();
    expect(result.current.hear).toBe(first);
  });

  it('takes no answer until the round’s chord has been heard', () => {
    // Otherwise the whole quiz could be passed from a memorised answer order.
    const { result } = renderHook(() => useQuiz(EAR));
    expect(result.current.needsHearing).toBe(true);
    act(() => result.current.answer('major'));
    expect(result.current.done).toBe(0);
    act(() => result.current.markHeard());
    expect(result.current.needsHearing).toBe(false);
    act(() => result.current.answer('major'));
    expect(result.current.done).toBe(1);
    // A new round is a new chord: hearing the last one does not count.
    expect(result.current.needsHearing).toBe(true);
  });

  it('never asks to hear anything in a round that is not heard', () => {
    const { result } = renderHook(() => useQuiz(step));
    expect(result.current.needsHearing).toBe(false);
  });

  it('corrects a wrong answer to the chord’s quality and asks again', () => {
    const { result } = renderHook(() => useQuiz(EAR));
    act(() => result.current.markHeard());
    act(() => result.current.answer('minor'));
    expect(result.current.wrong).toBe('minor');
    expect(result.current.correct).toBe('major');
    expect(result.current.done).toBe(0);
    act(() => result.current.answer('major'));
    expect(result.current.done).toBe(1);
    expect(result.current.wrong).toBeNull();
  });

  it('is satisfied once every round is heard and named', () => {
    const { result } = renderHook(() => useQuiz(EAR));
    for (let round = 0; round < 3; round += 1) {
      act(() => result.current.markHeard());
      act(() => result.current.answer(result.current.correct));
    }
    expect(result.current.satisfied).toBe(true);
  });
});

describe('useQuiz: a minor scale, by ear', () => {
  const SCALES: QuizStep = {
    id: 'whichMinor',
    kind: 'quiz',
    rounds: 3,
    // Stride two over three: natural, melodic, harmonic.
    question: { kind: 'minorForm', tonic: 2, forms: ['natural', 'harmonic', 'melodic'] },
  };
  const heardMidis = (phrase: LearnPhrase | null) =>
    phraseToNotes(phrase!).map((note) => note.midi);

  it('offers the three forms in the order they are taught, and draws nothing', () => {
    const { result } = renderHook(() => useQuiz(SCALES));
    expect(result.current.kind).toBe('minorForm');
    expect(result.current.choices).toEqual(['natural', 'harmonic', 'melodic']);
    expect(result.current.phrase).toBeNull();
  });

  it('plays each round’s own form, up one octave from the home note above middle C', () => {
    const { result } = renderHook(() => useQuiz(SCALES));
    const heard = [];
    for (let round = 0; round < 3; round += 1) {
      heard.push([result.current.correct, heardMidis(result.current.hear)]);
      act(() => result.current.markHeard());
      act(() => result.current.answer(result.current.correct));
    }
    expect(heard).toEqual([
      ['natural', [62, 64, 65, 67, 69, 70, 72, 74]],
      ['melodic', [62, 64, 65, 67, 69, 71, 73, 74]],
      ['harmonic', [62, 64, 65, 67, 69, 70, 73, 74]],
    ]);
    expect(result.current.satisfied).toBe(true);
  });

  it('plays its notes one at a time, evenly, for one bar', () => {
    const { result } = renderHook(() => useQuiz(SCALES));
    const notes = phraseToNotes(result.current.hear!);
    expect(notes.map((note) => note.startMs)).toEqual([0, 500, 1000, 1500, 2000, 2500, 3000, 3500]);
    expect(new Set(notes.map((note) => note.durationMs))).toEqual(new Set([500]));
  });

  it('keeps the scale the same object for as long as the round lasts', () => {
    const { result, rerender } = renderHook(() => useQuiz(SCALES));
    const first = result.current.hear;
    rerender();
    expect(result.current.hear).toBe(first);
  });

  it('takes no answer until the scale has been heard, and corrects a wrong one', () => {
    const { result } = renderHook(() => useQuiz(SCALES));
    act(() => result.current.answer('natural'));
    expect(result.current.done).toBe(0);
    act(() => result.current.markHeard());
    act(() => result.current.answer('harmonic'));
    expect(result.current.wrong).toBe('harmonic');
    expect(result.current.correct).toBe('natural');
    act(() => result.current.answer('natural'));
    expect(result.current.done).toBe(1);
    expect(result.current.needsHearing).toBe(true);
  });

  it('asks nothing of a quiz with no forms', () => {
    const empty: QuizStep = { ...SCALES, question: { kind: 'minorForm', tonic: 2, forms: [] } };
    const { result } = renderHook(() => useQuiz(empty));
    expect(result.current.hear).toBeNull();
    expect(result.current.needsHearing).toBe(false);
  });
});
