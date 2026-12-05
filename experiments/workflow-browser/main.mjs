import { createBrowserWorkflowCompiler } from 'archify/renderers/workflow/workflow-compiler-browser.mjs';
import { previewSvg } from './preview.mjs';
import './style.css';

const compileWorkflow = createBrowserWorkflowCompiler({ useDiagnosticMessageIndex: true });

const source = document.querySelector('#source');
const image = document.querySelector('#preview');
const status = document.querySelector('#status');
const diagnostics = document.querySelector('#diagnostics');
let documentId = 'example';
let generation = 0;
let timer;
let imageUrl;

export function fixture(size = 3) {
  return {
    schema_version: 2, diagram_type: 'workflow',
    meta: { title: 'Offline workflow', output: 'preview.html', quality_profile: 'standard', legend: { mode: 'hidden' } },
    lanes: [{ id: 'main', label: 'Main' }],
    nodes: Array.from({ length: size }, (_, i) => ({ id: `n${i}`, lane: 'main', col: i, type: 'backend', label: `Step ${i + 1}` })),
    edges: Array.from({ length: size - 1 }, (_, i) => ({ id: `e${i}`, from: `n${i}`, to: `n${i + 1}` })),
  };
}

function clearPreview() {
  image.removeAttribute('src');
  if (imageUrl) URL.revokeObjectURL(imageUrl);
  imageUrl = undefined;
}

function render(id, revision, editedAt = performance.now()) {
  const started = performance.now();
  let result;
  let compileMs;
  try {
    const workflow = JSON.parse(source.value);
    const compilationStarted = performance.now();
    result = compileWorkflow({ workflow });
    compileMs = performance.now() - compilationStarted;
  } catch (error) {
    result = { ok: false, diagnostics: [{
      code: error instanceof SyntaxError ? 'json/syntax' : 'internal/unclassified', message: error.message,
    }] };
  }
  if (id !== documentId || revision !== generation) return;
  diagnostics.textContent = JSON.stringify([
    ...(result.diagnostics || result.receipt?.diagnostics || []),
    ...(result.notices || []),
  ], null, 2);
  if (!result.ok) {
    clearPreview();
    status.textContent = 'Invalid input. No current preview.';
    return;
  }
  const nextUrl = URL.createObjectURL(new Blob([previewSvg(result.svg)], { type: 'image/svg+xml' }));
  image.onload = () => {
    if (id !== documentId || revision !== generation) return;
    status.textContent = `Valid. Compile ${compileMs.toFixed(1)} ms.`;
    status.dataset.compileMs = String(compileMs);
    status.dataset.displayMs = String(performance.now() - started);
    status.dataset.editMs = String(performance.now() - editedAt);
  };
  image.onerror = () => {
    if (id !== documentId || revision !== generation) return;
    status.textContent = 'Invalid SVG image. No current preview.';
    clearPreview();
  };
  clearPreview();
  imageUrl = nextUrl;
  image.src = nextUrl;
}

source.addEventListener('input', () => {
  clearTimeout(timer);
  const revision = ++generation;
  const id = documentId;
  const editedAt = performance.now();
  clearPreview();
  status.textContent = 'Updating…';
  timer = setTimeout(() => render(id, revision, editedAt), 150);
});

export function openDocument(id, workflow) {
  clearTimeout(timer);
  documentId = id;
  generation += 1;
  clearPreview();
  diagnostics.textContent = '';
  source.value = JSON.stringify(workflow, null, 2);
  render(id, generation);
}

openDocument('example', fixture());
