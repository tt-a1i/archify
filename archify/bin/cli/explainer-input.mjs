import { prepareExplainer, readPreparedBundle } from '../../explainer/prepare.mjs';
import { cliEnv, diagnostic } from './runtime.mjs';

export {
  assertPreparedDependencies,
  declaredExplainerInputPaths,
  explainerDeliveryEvidence,
  writePreparedBundle,
} from '../../explainer/prepare.mjs';

export async function prepareExplainerInput(specification, inputPath, options = {}) {
  const text = specification.toString('utf8');
  if (!Buffer.from(text).equals(specification)) {
    const message = 'Explainer draft must contain valid UTF-8 bytes.';
    const example = 'Save the original draft as UTF-8 text.';
    throw Object.assign(new Error(message), {
      archifyDiagnostics: [diagnostic({
        code: 'explainer/source-encoding', message,
        subject: { input: inputPath, line: 1, component: 'document' },
        evidence: { reason: 'invalid-utf8', example },
        supportedFixes: [example],
      })],
    });
  }
  const prepared = cliEnv().ARCHIFY_EXPLAINER_PREPARED;
  return prepared
    ? readPreparedBundle(prepared, text, inputPath, { quality: options.quality, writingMode: options.writingMode || 'warn' })
    : prepareExplainer(text, { ...options, inputPath });
}
