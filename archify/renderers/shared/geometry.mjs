import * as core from './geometry-core.mjs';
export * from './geometry-core.mjs';
export function cleanCrossingProblems(options) { return core.cleanCrossingProblems({ ...options, profile: options.profileIsAuthoritative ? options.profile : process.env.ARCHIFY_QUALITY_PROFILE || options.profile }); }
export function cleanAmbiguousCorridorProblems(options) { return core.cleanAmbiguousCorridorProblems({ ...options, profile: options.profileIsAuthoritative ? options.profile : process.env.ARCHIFY_QUALITY_PROFILE || options.profile }); }
export function cleanBorderRunProblems(options) { return core.cleanBorderRunProblems({ ...options, profile: options.profileIsAuthoritative ? options.profile : process.env.ARCHIFY_QUALITY_PROFILE || options.profile }); }
export function cleanRouteRhythmProblems(options) { return core.cleanRouteRhythmProblems({ ...options, profile: options.profileIsAuthoritative ? options.profile : process.env.ARCHIFY_QUALITY_PROFILE || options.profile }); }
export function cleanLabelRouteClearanceProblems(options) { return core.cleanLabelRouteClearanceProblems({ ...options, profile: options.profileIsAuthoritative ? options.profile : process.env.ARCHIFY_QUALITY_PROFILE || options.profile }); }
export function cleanLabelCanvasContainmentProblems(options) { return core.cleanLabelCanvasContainmentProblems({ ...options, profile: options.profileIsAuthoritative ? options.profile : process.env.ARCHIFY_QUALITY_PROFILE || options.profile }); }
