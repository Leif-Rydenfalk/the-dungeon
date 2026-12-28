// Thin compatibility adapter delegating all procedural ambience beds directly to Harmony (harmony-audio).
export {
  createGameAmbience as makeAmbience,
  createBufferMaker as maker,
  AMBIENCE_RECIPES,
} from 'harmony-audio/game-ambience';
