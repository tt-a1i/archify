// Experimental data-only entry for bundlers. API stability is outside this spike.
import { createDocumentI18n } from '../shared/i18n-browser.mjs';
import { createWorkflowCompiler } from './workflow-compiler-core.mjs';

// Experimental configuration; diagnostic lookup can affect feedback and repairs.
export function createBrowserWorkflowCompiler({ useDiagnosticMessageIndex = false } = {}) {
  const compile = createWorkflowCompiler({ createDocumentI18n, useDiagnosticMessageIndex });
  return function compileWorkflow({ workflow, qualityProfile } = {}) {
    const hasGitEvidence = workflow?.meta?.repository
      || (Array.isArray(workflow?.nodes) && workflow.nodes.some(node =>
        Array.isArray(node?.sources) && node.sources.length));
    const notices = hasGitEvidence
      ? [{ code: 'browser/git-evidence-unverified', message: 'Git repository evidence has not been verified.' }]
      : [];
    const diagnostics = Array.isArray(workflow?.nodes)
      ? workflow.nodes.flatMap((node, index) => {
        if (!node || !Object.hasOwn(node, 'brand')) return [];
        return [{
          code: 'browser/unsupported-brand',
          severity: 'error',
          message: 'Brand resolution is not supported by the browser spike.',
          subject: { diagramType: 'workflow', path: `/nodes/${index}/brand` },
          evidence: {},
          supportedFixes: ['Remove the brand specification for this preview.'],
        }];
      })
      : [];
    if (diagnostics.length) {
      return {
        ok: false,
        error: diagnostics.map(entry => entry.message).join('\n'),
        diagnostics,
        receipt: {
          contract: workflow.schema_version === 2 ? 'readable-v2' : 'fixed-v1',
          ok: false,
          diagnostics,
        },
        ...(notices.length ? { notices } : {}),
      };
    }
    const result = compile({ workflow, qualityProfile });
    return notices.length ? { ...result, notices } : result;
  };
}

export const compileWorkflow = createBrowserWorkflowCompiler();
