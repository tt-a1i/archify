import { createDocumentI18n } from '../shared/i18n.mjs';
import { createWorkflowCompiler } from './workflow-compiler-core.mjs';
export const compileWorkflow = createWorkflowCompiler({
  createDocumentI18n,
  useDiagnosticMessageIndex: process.env.ARCHIFY_DIAGNOSTIC_FORMAT === 'json',
});
