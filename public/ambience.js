// Thin compatibility adapter delegating all 116-feature procedural ambience beds directly to Harmony (harmony-audio@0.6.0).
export {
  createGameAmbience as makeAmbience,
  createBufferMaker as maker,
  AMBIENCE_RECIPES,
  AMBIENCE_FEATURES,
  AMBIENCE_FEATURE_DOMAINS,
  evaluateAmbienceFeatures,
} from 'harmony-audio/game-ambience';
