// Browser shim for archify/renderers/shared/renderer-context.mjs (no Node process globals).
const EMPTY_ENV = Object.freeze({});
const stack = [];

export const rendererContext = () => (stack.length ? stack[stack.length - 1] : undefined);
export const rendererEnv = () => rendererContext()?.env ?? EMPTY_ENV;

export function withRendererContext(context, callback) {
  stack.push({ ...context, env: context?.env ?? EMPTY_ENV, outputGuards: new Map(), catalogs: new Map() });
  try {
    return callback();
  } finally {
    stack.pop();
  }
}
