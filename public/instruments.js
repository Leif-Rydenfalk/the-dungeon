// The game's instrument family. 3d-ui owns the physical parts and rendering.
// The host supplies room reflections, sound bindings and its pixel budget.
import { h, Dev, Screen } from '3d-ui/components';
import { environment } from '3d-ui/environment';
import { createSurface } from '3d-ui/surface';

const rooms = new WeakMap();
export function surround(renderer) {
  if (!rooms.has(renderer)) rooms.set(renderer, environment(renderer));
  return rooms.get(renderer);
}

export function Instrument({ children, ...props }) {
  return h(Dev, { skin: 'orbital', ...props }, children);
}

export function Readout(props) {
  return h(Screen, { glow: 1.65, floor: '#03090d', fat: .35, trim: [.45, .475, .48], ...props });
}

export function instrumentSurface(renderer, snd, weak, { down = .8, up = .55 } = {}) {
  const cues = { down: ['key', down], clack: ['key', 1], rocker: ['key', .75], up: ['keyup', up], touch: ['tick', .5], dead: ['no', .5] };
  const ui = createSurface(renderer, {
    env: surround(renderer), screenDim: .05, light: [-.85, .45, .64], direct: true, shadows: !weak, motion: true, quality: weak ? .5 : .8,
    sound: { play(event, gain = 1) {
      const cue = cues[event];
      if (cue) snd.sfx(cue[0], cue[1] * gain);
    } },
  });
  return {
    ...ui,
    resize(w, h) {
      const ratio = Math.max(1, globalThis.devicePixelRatio || 1) * (weak ? 1 : 1.25);
      const budget = Math.sqrt((weak ? .8e6 : 1.6e6) / (w * h));
      ui.resize(w, h, Math.min(weak ? 1.25 : 2, ratio, budget));
    },
  };
}
