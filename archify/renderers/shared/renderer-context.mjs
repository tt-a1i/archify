import { AsyncLocalStorage } from 'node:async_hooks';

// A renderer can await brand capture while another invocation is running.
// Keep its process-like I/O, file guards and translation overrides together.
const invocations = new AsyncLocalStorage();
export const rendererContext = () => invocations.getStore();
export const rendererEnv = () => rendererContext()?.env ?? process.env;

function caseInsensitiveEnv(source) {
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

export function withRendererContext(context, callback) {
  const env = context.env && process.platform === 'win32'
    ? caseInsensitiveEnv(context.env)
    : context.env;
  return invocations.run({ ...context, env, outputGuards: new Map(), catalogs: new Map() }, callback);
}
