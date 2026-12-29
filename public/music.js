// Thin compatibility shim delegating all adaptive procedural music directly to Harmony (harmony-audio@0.6.0).
export {
  createGameMusic,
  createGameMusic as makeMusic,
  MUSIC_THEMES,
} from './harmony-audio/game-music.js';
