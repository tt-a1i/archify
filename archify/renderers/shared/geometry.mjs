import * as core from './geometry-core.mjs';
export * from './geometry-core.mjs';

function nodeGateOptions(options) {
  return {
    ...options,
    profile: options.profileIsAuthoritative
      ? options.profile
      : process.env.ARCHIFY_QUALITY_PROFILE || options.profile,
  };
}

export function cleanCrossingProblems(options) {
  return core.cleanCrossingProblems(nodeGateOptions(options));
}

export function cleanAmbiguousCorridorProblems(options) {
  return core.cleanAmbiguousCorridorProblems(nodeGateOptions(options));
}

export function cleanBorderRunProblems(options) {
  return core.cleanBorderRunProblems(nodeGateOptions(options));
}

export function cleanRouteRhythmProblems(options) {
  return core.cleanRouteRhythmProblems(nodeGateOptions(options));
}

export function cleanLabelRouteClearanceProblems(options) {
  return core.cleanLabelRouteClearanceProblems(nodeGateOptions(options));
}

export function cleanLabelCanvasContainmentProblems(options) {
  return core.cleanLabelCanvasContainmentProblems(nodeGateOptions(options));
}
