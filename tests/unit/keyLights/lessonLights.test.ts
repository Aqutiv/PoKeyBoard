import { afterEach, describe, expect, it } from 'vitest';
import { keyLightsController } from '@/features/keyLights/keyLightsRuntime';
import {
  clearPictureMarks,
  clearScreenCues,
  publishPictureMarks,
  publishScreenCues,
} from '@/features/keyboard/screenCues';

const bed = Symbol('bed');
const picture = Symbol('picture');

afterEach(() => {
  clearScreenCues(bed);
  clearPictureMarks(picture);
});

describe('a lesson on the light-up keyboard', () => {
  it('lights the picture’s marks and the key asked for', () => {
    publishPictureMarks(picture, [60, 62], [64]);
    publishScreenCues(bed, new Set([67]), undefined);
    const scene = keyLightsController.scene();
    expect([...scene.targets.keys()]).toEqual([60, 62, 67]);
    expect([...scene.faint]).toEqual([64]);
    expect(scene.cues.size).toBe(0);
  });

  it('dims every mark while a demo plays, so the note playing stands out', () => {
    publishPictureMarks(picture, [60, 62], [64]);
    publishScreenCues(
      bed,
      new Set([67]),
      undefined,
      new Map([[62, { hand: 'left' as const, velocity: 0.7 }]]),
    );
    const scene = keyLightsController.scene();
    expect([...scene.cues]).toEqual([[62, { hand: 'left', velocity: 0.7 }]]);
    expect(scene.targets.size).toBe(0);
    expect([...scene.faint].sort()).toEqual([60, 62, 64, 67]);
  });

  it('keeps them dim through a rest in the demo, rather than flashing them back', () => {
    publishPictureMarks(picture, [60], undefined);
    publishScreenCues(bed, undefined, undefined, new Map());
    expect(keyLightsController.scene().targets.size).toBe(0);
    publishScreenCues(bed, undefined, undefined, null);
    expect([...keyLightsController.scene().targets.keys()]).toEqual([60]);
  });
});
