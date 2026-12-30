import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { gotoAppReady, importTake, nav, openSettings, transport } from './helpers';

/**
 * What the player sees against what they hear, through an output that keeps
 * the sound back: a Bluetooth pair's delay, which the test gives the browser to
 * report. Every time is on the audio clock, taken in the page.
 */

/** What the page noted: each note's start, and each thing that showed one. */
interface Shown {
  /** The audio clock where the first note was started, for its own time and base latency. */
  context: AudioContext | null;
  /** When each piano voice was started for. */
  started: number[];
  keys: Array<{ key: string; at: number }>;
  /** Each time a head on the score lit, one after none. */
  heads: number[];
  /** Each time other keys had a falling note standing on them. */
  falling: Array<{ keys: string[]; at: number }>;
  /** Each frame of colours a light-up keyboard was sent. */
  lights: Array<{ bytes: number[]; at: number }>;
}

const DELAYS_MS = [0, 250];
/** C4, D4, E4, F4: a note on each of a light-up keyboard's own keys. */
const KEYS = ['C4', 'D4', 'E4', 'F4'];
const MIDIS = [60, 62, 64, 65];

const TAKE = {
  schemaVersion: 1,
  id: 'heard-playback',
  title: 'Four Notes',
  createdAt: '2026-12-30T10:00:00.000Z',
  updatedAt: '2026-12-30T10:00:00.000Z',
  durationMs: 1950,
  samplePackVersion: 'salamander-grand-v4',
  tempo: { bpm: 120, timeSignature: { numerator: 4, denominator: 4 }, countInBars: 0 },
  instrument: { id: 'grand-piano', masterVolume: 0.8, reverbMix: 0 },
  notes: MIDIS.map((midi, i) => ({
    id: `n${midi}`,
    midi,
    startMs: 400 + i * 450,
    // The last is over sooner than the delay: only heard out will it show.
    durationMs: 200,
    velocity: 0.7,
  })),
  pedalEvents: [],
  display: { quantization: '1/16', zoom: 1, playheadMs: 0 },
};

/** Before the app: the delay, a light-up keyboard on USB, and a note of all that shows. */
function watchWhatShows(delayMs: number): void {
  const shown: Shown = {
    context: null,
    started: [],
    keys: [],
    heads: [],
    falling: [],
    lights: [],
  };
  Object.assign(window, { __shown: shown });
  const now = () => shown.context?.currentTime ?? 0;

  Object.defineProperty(AudioContext.prototype, 'outputLatency', {
    configurable: true,
    get: () => delayMs / 1000,
  });
  const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (
    this: AudioBufferSourceNode,
    ...args: Parameters<AudioBufferSourceNode['start']>
  ) {
    // Not the silent blip that unlocks the audio, nor an offline render.
    if (this.context instanceof AudioContext && (this.buffer?.duration ?? 0) > 0.1) {
      shown.context = this.context;
      shown.started.push(args[0] ?? 0);
    }
    return start.apply(this, args);
  };

  const nameOf = (key: Element) => (key.getAttribute('aria-label') ?? '').replace(' key', '');
  new MutationObserver((records) => {
    for (const { target } of records) {
      const key = target as HTMLElement;
      if (key.dataset.playback) shown.keys.push({ key: nameOf(key), at: now() });
    }
  }).observe(document, { subtree: true, attributes: true, attributeFilter: ['data-playback'] });

  // On the score, a head under the playhead is filled in the colour of the
  // playhead's own cap: more than that one fill in a drawing is a head lit.
  const HEAD_LIT = '#f0b954';
  let fills = 0;
  let lit = false;
  const drawn = () => {
    if (fills > 1 && !lit) shown.heads.push(now());
    lit = fills > 1;
    fills = 0;
  };
  const fill = CanvasRenderingContext2D.prototype.fill;
  CanvasRenderingContext2D.prototype.fill = function (
    this: CanvasRenderingContext2D,
    ...args: unknown[]
  ) {
    if (String(this.fillStyle).toLowerCase() === HEAD_LIT) {
      if (fills === 0) queueMicrotask(drawn);
      fills += 1;
    }
    Reflect.apply(fill, this, args);
  };

  // The falling notes: which white keys have one at them, frame by frame.
  let standing = '';
  const look = () => {
    const canvas = document.querySelector<HTMLCanvasElement>('.waterfall__canvas');
    const ctx = canvas?.getContext('2d');
    if (canvas && ctx && canvas.width > 0) {
      const box = canvas.getBoundingClientRect();
      const row = ctx.getImageData(0, canvas.height - 3, canvas.width, 1).data;
      const keys = [...document.querySelectorAll('.piano-key--white')].filter((key) => {
        const { left, width } = key.getBoundingClientRect();
        const x = Math.round(((left + width / 2 - box.left) * canvas.width) / box.width) * 4;
        const apart = [0, 1, 2].map((c) => Math.abs((row[x + c] ?? 0) - (row[c] ?? 0)));
        return apart.reduce((sum, value) => sum + value, 0) > 90;
      });
      const names = keys.map(nameOf);
      if (names.join() !== standing) {
        standing = names.join();
        shown.falling.push({ keys: names, at: now() });
      }
    }
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);

  const port = (id: string, type: string, extra: object) =>
    Object.assign(new EventTarget(), {
      id,
      type,
      name: 'PartyKeys',
      state: 'connected',
      connection: 'open',
      open: () => Promise.resolve(),
      close: () => Promise.resolve(),
      ...extra,
    });
  const send = (data: Uint8Array) => shown.lights.push({ bytes: [...data], at: now() });
  const access = Object.assign(new EventTarget(), {
    sysexEnabled: true,
    inputs: new Map([['in', port('in', 'input', {})]]),
    outputs: new Map([['out', port('out', 'output', { send })]]),
  });
  Object.defineProperty(navigator, 'requestMIDIAccess', {
    configurable: true,
    value: () => Promise.resolve(access),
  });
  const query = navigator.permissions.query.bind(navigator.permissions);
  navigator.permissions.query = (descriptor) =>
    (descriptor.name as string) === 'midi'
      ? Promise.resolve(Object.assign(new EventTarget(), { state: 'granted' }) as PermissionStatus)
      : query(descriptor);
}

/** The keys a frame of colours lights, of a keyboard whose lowest is C3; none for another frame. */
function litBy(bytes: readonly number[]): number[] {
  if (bytes[7] !== 0x15) return [];
  const lit: number[] = [];
  let at = 9;
  for (let group = 0; group < (bytes[8] ?? 0); group += 1) {
    const dark = bytes.slice(at, at + 6).every((byte) => byte === 0);
    const count = bytes[at + 6] ?? 0;
    if (!dark) lit.push(...bytes.slice(at + 7, at + 7 + count).map((key) => 48 + key));
    at += 7 + count;
  }
  return lit;
}

/** Play the take, and give how late each note showed, in ms after it was heard. */
async function playAndWatch(page: Page, delayMs: number) {
  await transport(page).getByRole('button', { name: 'Play', exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() => (window as unknown as { __shown: Shown }).__shown.started.length),
    )
    .toBeGreaterThanOrEqual(MIDIS.length);
  await expect(transport(page).getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  // The delay again, for the last note to be heard and shown.
  await page.waitForTimeout(delayMs + 300);
  const { shown, baseLatency } = await page.evaluate(() => {
    const { context, ...rest } = (window as unknown as { __shown: Shown }).__shown;
    return { shown: rest, baseLatency: context?.baseLatency ?? 0 };
  });
  // A note may be more than one voice; each starts at the note's own time.
  const heard = [...new Set(shown.started.map((at) => at.toFixed(3)))]
    .map((at) => Number(at) + baseLatency + delayMs / 1000)
    .sort((a, b) => a - b);
  expect(heard).toHaveLength(MIDIS.length);
  const lateness = (times: Array<number | undefined>) => {
    expect(times).toHaveLength(heard.length);
    expect(times).not.toContain(undefined);
    return times.map((at, i) => ((at ?? 0) - (heard[i] ?? 0)) * 1000);
  };
  return { shown, lateness };
}

/** The middle one, which a frame the machine dropped does not move. */
function median(values: number[]): number {
  return [...values].sort((a, b) => a - b)[values.length >> 1] ?? Number.NaN;
}

/**
 * With the sound, a frame or two either way, and a few after on a machine slow
 * to draw them. Shown as they are played, all would be the whole delay early.
 */
function expectWithTheSound(lateMs: number[]): void {
  expect(median(lateMs)).toBeGreaterThan(-35);
  expect(median(lateMs)).toBeLessThan(100);
}

for (const delayMs of DELAYS_MS) {
  test.describe(`through an output ${delayMs} ms behind`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript(watchWhatShows, delayMs);
      await gotoAppReady(page);
      await openSettings(page, 'Playing');
      await page.getByLabel('Play with a MIDI keyboard').check();
      await nav(page).getByRole('button', { name: 'Play', exact: true }).click();
      await importTake(page, TAKE);
    });

    test('lights the keys, a light-up keyboard and the score as each note is heard', async ({
      page,
    }) => {
      const { shown, lateness } = await playAndWatch(page, delayMs);
      expectWithTheSound(lateness(KEYS.map((name) => shown.keys.find((k) => k.key === name)?.at)));
      expectWithTheSound(
        lateness(MIDIS.map((midi) => shown.lights.find((l) => litBy(l.bytes).includes(midi))?.at)),
      );
      expectWithTheSound(lateness(shown.heads));
      // The transport stands at the take's end, and nothing is left lit.
      await expect(page.locator('.piano-key[data-playback]')).toHaveCount(0);
      await expect(page.locator('.transport__time')).toContainText('0:01.9');
    });

    test('brings the falling notes to their keys as each is heard', async ({ page }) => {
      await page
        .getByRole('group', { name: 'View' })
        .getByRole('button', { name: 'Falling notes' })
        .click();
      const { shown, lateness } = await playAndWatch(page, delayMs);
      expectWithTheSound(
        lateness(KEYS.map((name) => shown.falling.find((f) => f.keys.includes(name))?.at)),
      );
      expectWithTheSound(lateness(KEYS.map((name) => shown.keys.find((k) => k.key === name)?.at)));
    });
  });
}
