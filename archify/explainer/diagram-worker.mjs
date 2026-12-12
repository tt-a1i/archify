import { parentPort, workerData } from 'node:worker_threads';
import { checkerPath, runInlineStage } from '../renderers/shared/artifact-stages.mjs';

const { renderer, input, output, cwd, maxBuffer } = workerData;
const options = { env: process.env, cwd, maxBuffer };
const render = await runInlineStage([renderer, input, output], options);
if (render?.status !== 0) {
  parentPort.postMessage(render);
} else {
  parentPort.postMessage('diagram-check');
  parentPort.postMessage(await runInlineStage([checkerPath, output], options));
}
