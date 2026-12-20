import { AsyncLocalStorage } from 'node:async_hooks';
import { caseInsensitiveEnv } from './renderer-context-core.mjs';

// A renderer can await brand capture while another invocation is running.
// Keep its process-like I/O, file guards and translation overrides together.
const invocations = new AsyncLocalStorage();
export const rendererContext = () => invocations.getStore();
export const rendererEnv = () => rendererContext()?.env ?? process.env;

export function withRendererContext(context, callback) {
  const env = context.env && process.platform === 'win32'
    ? caseInsensitiveEnv(context.env)
    : context.env;
  return invocations.run({ ...context, env, outputGuards: new Map(), catalogs: new Map() }, callback);
}
