// Thin compatibility shim delegating rare 3D diegetic PA speaker music directly to Harmony (harmony-audio@0.7.0).
// ZERO non-diegetic background soundtrack — pure chamber ambience dominates 90%+ of gameplay;
// rare 3D ceiling PA speakers play haunting distant music.ce-net.com Blood WASM phrases through massive hall reverb.
export {
  createDiegeticSpeakerMusic,
  createDiegeticSpeakerMusic as makeMusic,
  DIEGETIC_SPEAKER_DEFAULTS,
  createGameMusic,
  MUSIC_THEMES,
} from './harmony-audio/game-music.js';
