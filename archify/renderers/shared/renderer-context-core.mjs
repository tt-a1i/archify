// Pure JavaScript renderer invocation context stack (no node:* imports, no process globals).
const EMPTY_ENV = Object.freeze({});
const stack = [];

export const rendererContext = () => (stack.length ? stack[stack.length - 1] : undefined);
export const rendererEnv = () => rendererContext()?.env ?? EMPTY_ENV;

export function caseInsensitiveEnv(source) {
  const lower = new Map();
  for (const key of Object.keys(source)) lower.set(key.toLowerCase(), key);
  return new Proxy(source, {
    get(target, prop, receiver) {
      if (typeof prop === 'string' && !Object.hasOwn(target, prop)) {
        const actual = lower.get(prop.toLowerCase());
        if (actual !== undefined) return target[actual];
      }
      return Reflect.get(target, prop, receiver);
    },
    has(target, prop) {
      return Reflect.has(target, prop) || (typeof prop === 'string' && lower.has(prop.toLowerCase()));
    },
  });
}

export function withRendererContext(context, callback, { caseInsensitive = false } = {}) {
  const rawEnv = context?.env ?? EMPTY_ENV;
  const env = caseInsensitive ? caseInsensitiveEnv(rawEnv) : rawEnv;
  stack.push({ ...context, env, outputGuards: new Map(), catalogs: new Map() });
  try {
    return callback();
  } finally {
    stack.pop();
  }
}
