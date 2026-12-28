import { useEffect, useState } from 'react';
import { subscribeFrame } from '@/app/frameClock';
import { audioEngine } from '@/audio/AudioEngine';
import type { ScheduledDemo } from './demo';
import { DemoLightReader, NO_DEMO_LIGHTS, type DemoLights } from './demoCues';

/**
 * What `demo` lights as it plays, or null while none does. Read from the audio
 * clock on the display's frames, and rendered only when a key goes on or off.
 */
export function useDemoLights(demo: ScheduledDemo | null): DemoLights | null {
  const [shown, setShown] = useState<{ demo: ScheduledDemo; lights: DemoLights } | null>(null);

  useEffect(() => {
    if (!demo) return;
    const reader = new DemoLightReader(demo.notes);
    return subscribeFrame(() => {
      const lights = reader.at((audioEngine.currentTime - demo.startAudioTime) * 1000);
      setShown((previous) =>
        previous?.demo === demo && previous.lights === lights ? previous : { demo, lights },
      );
    });
  }, [demo]);

  if (!demo) return null;
  // Another demo's last lights say nothing about this one.
  return shown?.demo === demo ? shown.lights : NO_DEMO_LIGHTS;
}
