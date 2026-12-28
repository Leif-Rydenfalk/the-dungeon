// The game's instrument family. 3d-ui@0.6.0 owns all physical PBR parts, shared
// geometry/env caches, tier LODs, idle dirty-flag skipping, and rendering.
import { h, Dev, Screen } from '3d-ui/components';
import { environment } from '3d-ui/environment';
import { createSurface } from '3d-ui/surface';
import { detectTier, tierProfile, resolveDpr } from '3d-ui/tier';

export function surround(renderer, compact = false) {
  return environment(renderer, { compact });
}

export function instrumentTier(weak, compact) {
  if (compact) return 'compact';
  if (weak) return 'standard';
  return detectTier();
}

export function Instrument({ children, ...props }) {
  return h(Dev, { skin: 'orbital', ...props }, children);
}

export function Readout(props) {
  return h(Screen, { glow: 1.65, floor: '#03090d', fat: .35, trim: [.45, .475, .48], ...props });
}

export function instrumentSurface(renderer, snd, weak, { down = .8, up = .55, compact = false, tier, onDemand = false, direct = true } = {}) {
  const resolvedTier = tier || (compact ? 'compact' : weak ? 'standard' : 'high');
  const profile = tierProfile(resolvedTier);
  const cues = { down: ['key', down], clack: ['key', 1], rocker: ['key', .75], up: ['keyup', up], touch: ['tick', .5], dead: ['no', .5], detent: ['tick', .45], turn: ['tick', .22] };
  const ui = createSurface(renderer, {
    tier: resolvedTier,
    env: surround(renderer, resolvedTier === 'compact'),
    screenDim: .05,
    light: [-.85, .45, .64],
    direct,
    onDemand,
    shadows: profile.shadows && !weak,
    motion: true,
    quality: profile.quality,
    sound: {
      play(event, gain = 1) {
        const cue = cues[event];
        if (cue) snd?.sfx?.(cue[0], cue[1] * gain);
      },
    },
  });
  return {
    ...ui,
    resize(w, h) {
      const dpr = resolveDpr(w, h, profile, globalThis.devicePixelRatio || 1);
      ui.resize(w, h, dpr);
    },
  };
}
