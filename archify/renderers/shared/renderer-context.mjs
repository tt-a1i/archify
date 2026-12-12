import { AsyncLocalStorage } from 'node:async_hooks';

// A renderer can await brand capture while another invocation is running.
// Keep its process-like I/O, file guards and translation overrides together.
const invocations = new AsyncLocalStorage();
export const rendererContext = () => invocations.getStore();
export const rendererEnv = () => rendererContext()?.env ?? process.env;

export function withRendererContext(context, callback) {
  return invocations.run({ ...context, outputGuards: new Map(), catalogs: new Map() }, callback);
}
