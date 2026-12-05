import { createDocumentI18n } from '../shared/i18n.mjs';
import { svgRootAttrs } from '../shared/diagram-core.mjs';
import { createWorkflowCompiler } from './workflow-compiler-core.mjs';

export const compileWorkflow = createWorkflowCompiler({
  createDocumentI18n,
  svgRootAttrs: (meta, qualityProfile, i18n) => svgRootAttrs(
    meta,
    qualityProfile || process.env.ARCHIFY_QUALITY_PROFILE,
    i18n,
  ),
  useDiagnosticMessageIndex: process.env.ARCHIFY_DIAGNOSTIC_FORMAT === 'json',
});
