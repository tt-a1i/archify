import { createHash } from 'node:crypto';
import { checkRenderOutputHtml } from '../scripts/check-render-output.mjs';
import { parseExplainer } from './parse.mjs';
import { computeExplainerRevision } from './revision.mjs';
import { unpackPageBundle } from './page-bundle.mjs';

export const isExplainerHtml = html => /<html\b[^>]*\bdata-archify-artifact\s*=\s*["']explainer["']/i.test(html) || (html.includes('archify-explainer-prepared') && scanHtml(html).scripts.some(s=>s.attrs.id==='archify-explainer-prepared'));
const hash = value => createHash('sha256').update(value).digest('hex');
const isPlainObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const decode = value => value.replace(/&(?:amp|lt|gt|quot|apos|#39|#x[0-9a-f]+|#\d+);/gi, token => {
  const names = {'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&apos;':"'",'&#39;':"'"};
  if (names[token.toLowerCase()]) return names[token.toLowerCase()];
  const n = token[2].toLowerCase() === 'x' ? parseInt(token.slice(3,-1),16) : Number(token.slice(2,-1));
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '\uFFFD';
});

// Bounded HTML token scanner: quoted attributes, comments, and raw-text elements
// are consumed together, so a JSON string containing markup is never a DOM ID.
export function scanHtml(html) {
  const elements = [];
  const scripts = [];
  const token = /<!--[\s\S]*?(?:-->|$)|<![^>]*>|<(\/?)([a-z][\w:-]*)(?=[\s/>])(?:[^>"']|"[^"]*"|'[^']*')*>/gi;
  let match, line = 1;
  let nextNewline = html.indexOf('\n');
  while ((match = token.exec(html))) {
    if (!match[2] || match[1]) continue;
    const tag = match[2].toLowerCase();
    const attrs = {};
    const attr = /([^\s=<>"'`/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
    const raw = match[0].slice(match[0].indexOf(match[2]) + match[2].length, -1);
    let a;
    while ((a = attr.exec(raw))) attrs[a[1].toLowerCase()] = decode(a[2] ?? a[3] ?? a[4] ?? '');
    // Advance once through the input, including skipped raw text, instead of
    // recounting every preceding line for each element of a large native SVG.
    while (nextNewline >= 0 && nextNewline < match.index) {
      line++;
      nextNewline = html.indexOf('\n', nextNewline + 1);
    }
    const element = {tag,attrs,line,index:match.index};
    elements.push(element);
    if (['script','style','textarea','title'].includes(tag)) {
      const end = new RegExp(`</${tag}\\s*>`,'gi');
      end.lastIndex = token.lastIndex;
      const closing = end.exec(html);
      const text = html.slice(token.lastIndex, closing?.index ?? html.length);
      if (tag === 'script') scripts.push({...element,text});
      token.lastIndex = closing ? end.lastIndex : html.length;
    }
  }
  return {elements,scripts};
}

const VOID_HTML_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr',
]);

// Bind images to their nearest authored block without feeding multi-megabyte
// base64 payloads or frozen JSON bundles through a full DOM parser.
function imagesByBlock(html, imageBlocks) {
  const images = new Map();
  const stack = [];
  let templateDepth = 0;
  const token = /<!--[\s\S]*?(?:-->|$)|<![^>]*>|<(\/?)([a-z][\w:-]*)(?=[\s/>])(?:[^>"']|"[^"]*"|'[^']*')*>/gi;
  let match;
  while ((match = token.exec(html))) {
    if (!match[2]) continue;
    const tag = match[2].toLowerCase();
    if (match[1]) {
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].tag !== tag) continue;
        if (tag !== 'template' && stack.slice(i + 1).some(entry => entry.tag === 'template')) break;
        for (let j = i; j < stack.length; j++) if (stack[j].tag === 'template') templateDepth--;
        stack.length = i;
        break;
      }
      continue;
    }
    if (['script', 'style', 'textarea', 'title'].includes(tag)) {
      const end = new RegExp(`</${tag}\\s*>`, 'gi');
      end.lastIndex = token.lastIndex;
      const closing = end.exec(html);
      token.lastIndex = closing ? end.lastIndex : html.length;
      continue;
    }
    if (tag === 'template') {
      templateDepth++;
      stack.push({ tag, owner: null });
      continue;
    }
    if (templateDepth > 0) {
      if (!VOID_HTML_TAGS.has(tag)) stack.push({ tag, owner: null });
      continue;
    }
    const raw = match[0].slice(match[0].indexOf(match[2]) + match[2].length, -1);
    const inherited = stack.length ? stack[stack.length - 1].owner : null;
    if (tag === 'img') {
      if (inherited !== null) {
        const attr = /([^\s=<>"'`/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
        let a, src;
        while ((a = attr.exec(raw))) {
          if (a[1].toLowerCase() === 'src') {
            const val = a[2] ?? a[3] ?? a[4] ?? '';
            src = val.includes('&') ? decode(val) : val;
            break;
          }
        }
        if (!images.has(inherited)) images.set(inherited, []);
        images.get(inherited).push(src);
      }
      continue;
    }
    if (VOID_HTML_TAGS.has(tag)) continue;
    let id = null, hasBlockType = false;
    if (/id|data-block-type/i.test(raw)) {
      const attr = /([^\s=<>"'`/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
      let a;
      while ((a = attr.exec(raw))) {
        const name = a[1].toLowerCase();
        if (name === 'id') id = decode(a[2] ?? a[3] ?? a[4] ?? '');
        else if (name === 'data-block-type') hasBlockType = true;
      }
    }
    const owner = imageBlocks.has(id) ? id : hasBlockType ? null : inherited;
    stack.push({ tag, owner });
  }
  return images;
}

const MAX_NATIVE_CHILD_HTML_BYTES = 16 * 1024 * 1024;

export function checkExplainerHtml(html, {
  file = '<html>', checkNative = true, completeNative = false,
  checkNativeChild = checkRenderOutputHtml,
  artifact = { sha256: hash(html), bytes: Buffer.byteLength(html) },
} = {}) {
  const {elements,scripts} = scanHtml(html);
  const diagnostics = [];
  const checks = [];
  const issue = (code,reason,example,element,component='document') => diagnostics.push({
    code:`explainer/${code}`,severity:'error',message:reason,
    subject:{input:file,line:element?.line || 1,component,...(element?.attrs?.id ? {id:element.attrs.id} : {})},
    evidence:{reason,example},supportedFixes:[example],
  });
  const add = (name, before, details=[]) => checks.push({name,ok:diagnostics.length===before,details});
  let before = diagnostics.length;
  if (elements.find(e=>e.tag==='html')?.attrs['data-archify-artifact']!=='explainer') issue('artifact-family','The document is missing its explainer family marker.','<html data-archify-artifact="explainer">');
  const ids = new Map();
  for (const e of elements) {
    if (e.attrs.id) {
      if (ids.has(e.attrs.id)) issue('duplicate-id',`Duplicate DOM ID: ${e.attrs.id}.`,'Give each panel, block, source and SVG preview a unique stable ID.',e);
      ids.set(e.attrs.id,e);
    }
    if (Object.keys(e.attrs).some(key=>/^on/.test(key))) issue('inline-handler','Inline event attributes are not permitted.','Use the packaged reader event handlers.',e);
    if (e.tag === 'script' && e.attrs.src) issue('external-runtime','The explainer runtime must be self-contained.','Embed the packaged reader script.',e);
    if (['iframe','object','embed'].includes(e.tag)) issue('external-frame','Frames must be created from immutable native payloads on demand.','Keep a static native SVG preview and the frozen child HTML payload.',e);
    for (const attr of ['href','src','xlink:href']) {
      const value=e.attrs[attr];
      if (!value) continue;
      if (/^(?:javascript|vbscript):/i.test(value)) issue('unsafe-url','An executable URL is not allowed.','Use an https URL or a stable #anchor.',e);
      if (value.startsWith('#') && !ids.has(decodeURIComponentSafe(value.slice(1)))) { /* resolved after all IDs */ }
    }
    if (e.tag==='img' && !/^data:image\/(?:png|jpeg|webp|gif);base64,/i.test(e.attrs.src || '')) issue('external-image','Images must contain their frozen local bytes.','Use a prepared local image with a data:image URL.',e,'image');
  }
  for (const e of elements) {
    if (e.attrs.href?.startsWith('#') && e.attrs.href.length>1 && !ids.has(decodeURIComponentSafe(e.attrs.href.slice(1)))) issue('unresolved-reference',`Unresolved anchor: ${e.attrs.href}.`,'Link to an existing panel, block or source ID.',e,'reference');
  }
  add('explainer_structure',before,[`${ids.size} unique DOM IDs`]);
  function payload(id) {
    const found=scripts.filter(s=>s.attrs.id===id);
    if (found.length!==1 || found[0].attrs.type!=='application/json') { issue('payload',`Expected one application/json payload: ${id}.`,`<script type="application/json" id="${id}">…</script>`,found[0]); return null; }
    if (/[<>&\u2028\u2029]/.test(found[0].text)) issue('payload-escaping',`Unsafe raw characters in ${id}.`,'Escape <, >, &, U+2028 and U+2029 as JSON Unicode escapes.',found[0]);
    let value;
    try { value = JSON.parse(found[0].text); } catch { issue('payload-json',`Invalid JSON payload: ${id}.`,'Re-render the validated source instead of editing embedded payloads.',found[0]); return null; }
    if (isPlainObject(value)) return value;
    issue('payload-shape', `Expected a JSON object in ${id}.`, 'Re-render the validated source to restore the object.', found[0]);
    return null;
  }
  before=diagnostics.length;
  let bundle=payload('archify-explainer-prepared');
  try { bundle=unpackPageBundle(bundle); } catch { issue('native-hash','A compressed native diagram payload cannot be inflated.','Re-render the native diagram and freeze its original HTML bytes.'); bundle=null; }
  const document=bundle?.document;
  const source=bundle ? {text:bundle.sourceText} : null;
  const manifest=payload('explainer-manifest');
  const children=bundle?.preparedDiagrams?.diagrams;
  const panels = Array.isArray(document?.panels) ? document.panels : [];
  const sources = Array.isArray(document?.sources) ? document.sources : [];
  if (bundle && (bundle.kind!=='archify-explainer-prepared' || bundle.schemaVersion!==1 || hash(JSON.stringify({...bundle,digest:undefined}))!==bundle.digest)) issue('bundle-hash','The canonical prepared bundle does not match its digest.','Re-prepare and render the original draft with immutable resources.');
  if (bundle && typeof bundle.sourceText==='string') {
    const parsed=parseExplainer(bundle.sourceText,{inputPath:bundle.sourcePath,output:document?.meta?.output});
    if (!parsed.document || parsed.diagnostics.some(d=>d.severity!=='warning') || JSON.stringify(parsed.document)!==JSON.stringify(document)) issue('source-document-binding','The canonical document differs from its embedded authored draft.','Re-parse the embedded draft and render its normalized document.');
    if (bundle.source?.sha256!==hash(bundle.sourceText) || bundle.source?.bytes!==Buffer.byteLength(bundle.sourceText)) issue('bundle-source-hash','The prepared source bytes do not match their identity.','Freeze the exact original UTF-8 draft bytes.');
  }
  if (bundle && manifest) {
    let invalidEnvelope = !isPlainObject(document) || document.diagram_type !== 'explainer' || document.schema_version !== 1
      || !Array.isArray(document.panels) || !Array.isArray(document.sources);
    if (isPlainObject(document)) {
      for (const panel of panels) {
        if (!isPlainObject(panel) || typeof panel.id !== 'string' || !Array.isArray(panel.blocks)
          || panel.blocks.some(block => !isPlainObject(block) || typeof block.id !== 'string')) invalidEnvelope = true;
      }
      for (const src of sources) {
        if (!isPlainObject(src) || typeof src.id !== 'string') invalidEnvelope = true;
      }
    }
    if (invalidEnvelope) issue('canonical-document','The canonical explainer envelope is invalid.','Use schema_version:1, diagram_type:"explainer", panels:[] and sources:[].');
    if (typeof source?.text !== 'string' || typeof manifest.sourceSha256 !== 'string' || hash(source.text) !== manifest.sourceSha256) issue('source-hash','The embedded source does not match its immutable source hash.','Re-render the original draft and retain its exact SHA-256 source hash.');
    try {
      if (manifest.revision!==computeExplainerRevision(bundle)) issue('content-revision','The content revision does not bind the draft and frozen resources.','Recompute the revision from the canonical draft, source locations, child diagrams and contained assets.');
    } catch {issue('content-revision','The content revision cannot be computed from invalid frozen resources.','Re-prepare the original draft and every declared resource.');}
    if (isPlainObject(document)) {
      if (hash(JSON.stringify(document))!==manifest.documentSha256) issue('document-hash','The canonical document does not match its manifest hash.','Re-render after changing the canonical document.');
      if (manifest.artifactId!==document.meta?.id || elements.find(e=>e.tag==='html')?.attrs['data-revision']!==manifest.revision) issue('artifact-identity','Artifact ID or revision disagrees with the manifest.','Use the renderer-generated identity and revision.');
    }
    for (const panel of panels) {
      if (!isPlainObject(panel)) continue;
      for (const item of [panel, ...(Array.isArray(panel.blocks) ? panel.blocks : [])]) {
        if (isPlainObject(item) && typeof item.id === 'string' && !ids.has(item.id)) issue('canonical-id',`Canonical ID is absent from the rendered document: ${item.id}.`,'Render every authored panel and block with its stable ID.');
      }
    }
    for (const src of sources) {
      if (isPlainObject(src) && typeof src.id === 'string' && !ids.has(`source-${src.id}`)) issue('source-target',`Source target is missing: ${src.id}.`,'Render every declared source in the source list.');
    }
  }
  add('explainer_payload_identity',before);
  before=diagnostics.length;
  const frozenDependencies = bundle?.dependencies;
  const dependencies = [];
  if (!Array.isArray(frozenDependencies)) {
    issue('dependency-manifest', 'The frozen dependency manifest must be an array.', 'Re-prepare the original page to restore its frozen dependencies.');
  } else {
    for (const [index, dependency] of frozenDependencies.entries()) {
      if (isPlainObject(dependency)) dependencies.push(dependency);
      else issue('dependency-shape', `Expected a frozen dependency object at dependencies[${index}].`, 'Re-prepare the original page to restore its frozen dependencies.');
    }
  }
  if (manifest && Object.hasOwn(manifest, 'dependencies') && (!Array.isArray(manifest.dependencies)
    || JSON.stringify(manifest.dependencies) !== JSON.stringify(dependencies.map(({ contentBase64, ...entry }) => entry)))) {
    issue('manifest-dependencies','The compact manifest disagrees with the canonical dependency identities.','Generate dependency metadata from the canonical prepared bundle.');
  }
  const depIds=new Set();
  for (const dep of dependencies) {
    if (typeof dep.kind !== 'string' || typeof dep.id !== 'string') {
      issue('dependency-shape', 'A frozen dependency must have a string kind and ID.', 'Re-prepare the original page to restore its frozen dependencies.');
      continue;
    }
    const key=`${dep.kind}:${dep.id}`;
    if (depIds.has(key)) issue('dependency-duplicate',`Duplicate dependency: ${key}.`,'Freeze each resource once.');
    depIds.add(key);
    const frozen=typeof dep.contentBase64==='string' ? Buffer.from(dep.contentBase64,'base64') : null;
    if (!frozen || frozen.toString('base64')!==dep.contentBase64 || !Number.isSafeInteger(dep.bytes) || dep.bytes!==frozen.length || hash(frozen)!==dep.sha256) issue('dependency-hash',`Frozen dependency identity is corrupt: ${key}.`,'Regenerate the dependency bytes, byte count and SHA-256 from the source.');
  }
  const authoredBlocks = panels.flatMap(panel => Array.isArray(panel?.blocks) ? panel.blocks : []);
  const imageBlocks = new Set(authoredBlocks
    .filter(block => block?.type === 'image' && typeof block.id === 'string').map(block => block.id));
  const ownedImages = imageBlocks.size ? imagesByBlock(html, imageBlocks) : null;
  for (const id of imageBlocks) {
    if (!isPlainObject(manifest?.assets) || !Object.hasOwn(manifest.assets, id)) issue('asset-binding', `Image block is missing its manifest entry: ${id}.`,
      'Render the original page with each image bound to its block.', ids.get(id), 'image');
  }
  if (manifest && Object.hasOwn(manifest, 'assets') && !isPlainObject(manifest.assets)) {
    issue('asset-binding', 'The compact manifest assets table must be an object.', 'Freeze image metadata keyed by block ID.');
  }
  for (const [id, asset] of Object.entries(isPlainObject(manifest?.assets) ? manifest.assets : {})) {
    if (!isPlainObject(asset) || typeof asset.mime !== 'string') {
      issue('asset-binding', `Image asset is not bound to its frozen dependency: ${id}.`, 'Freeze the image before rendering.');
      continue;
    }
    const dep=dependencies.find(d=>d.kind==='image' && d.id===id);
    if (!dep || dep.sha256!==asset.sha256 || dep.bytes!==asset.bytes) issue('asset-binding',`Image asset is not bound to its frozen dependency: ${id}.`,'Freeze the image before rendering.');
    const url = typeof dep?.contentBase64 === 'string' ? `data:${asset.mime};base64,${dep.contentBase64}` : null;
    const images = ownedImages?.get(id);
    if (imageBlocks.has(id)) {
      if (images?.length !== 1 || images[0] !== url) issue('asset-content',`Expected exactly one rendered image matching the frozen asset: ${id}.`,
        'Render one image with the frozen data URL inside its authored image block.', ids.get(id), 'image');
    } else if (!elements.some(e => e.tag === 'img' && e.attrs.src === url)) {
      issue('asset-content',`Rendered image bytes differ from the frozen asset: ${id}.`,'Render the frozen data URL without replacing its bytes.');
    }
  }
  const profile=bundle?.quality || document?.meta?.quality_profile || 'standard';
  const preparedSourcesTable = isPlainObject(bundle?.preparedSources?.sources) ? bundle.preparedSources.sources : null;
  if (profile === 'showcase') {
    for (const authored of sources) {
      if (!isPlainObject(authored) || typeof authored.id !== 'string') continue;
      const excerpt = preparedSourcesTable?.[authored.id];
      if (typeof excerpt?.text === 'string' && typeof authored.revision === 'string'
          && (typeof excerpt.revision !== 'string' || authored.revision.toLowerCase() !== excerpt.revision.toLowerCase())) {
        issue('source-revision', `The frozen excerpt for ${authored.id} differs from its authored revision.`,
          'Prepare the draft against the cited commit or retain the original citation without an excerpt.', ids.get(`source-${authored.id}`), 'source');
      }
    }
  }
  if (bundle && Object.hasOwn(bundle, 'preparedSources') && (!isPlainObject(bundle.preparedSources)
    || (Object.hasOwn(bundle.preparedSources, 'sources') && !preparedSourcesTable))) {
    issue('source-binding', 'The prepared sources table must be an object.', 'Resolve repository sources against a full Git commit before rendering.');
  }
  for (const [id, src] of Object.entries(preparedSourcesTable || {})) {
    if (!isPlainObject(src)) {
      issue('source-binding', `Code excerpt is missing pinned frozen bytes: ${id}.`, 'Resolve the repository source against a full Git commit before rendering.');
    } else if (typeof src.text === 'string') {
      const dep=dependencies.find(d=>d.kind==='repository' && d.id===id);
      if (!dep || dep.sha256 !== src.sha256 || dep.bytes !== src.bytes || typeof src.revision !== 'string'
        || !/^[0-9a-f]{40}$/.test(src.revision) || dep.revision !== src.revision) issue('source-binding',`Code excerpt is missing pinned frozen bytes: ${id}.`,'Resolve the repository source against a full Git commit before rendering.');
    }
  }
  add('explainer_dependencies',before,[`${dependencies.length} frozen dependencies`]);
  before=diagnostics.length;
  const childReceipts=[];
  const expected = authoredBlocks.filter(b => b?.type === 'diagram' && typeof b.id === 'string').map(b => b.id);
  if (!isPlainObject(children) || expected.length !== Object.keys(children).length || expected.some(id => !isPlainObject(children[id]))) issue('native-count','Native diagram payloads do not match canonical diagram blocks.','Embed one native payload per diagram block; zero diagrams is valid.');
  if (manifest && Object.hasOwn(manifest, 'children') && !isPlainObject(manifest.children)) {
    issue('native-hash', 'The compact manifest children table must be an object.', 'Re-render the native diagram and freeze its original HTML bytes.');
  }
  for (const [id, child] of Object.entries(isPlainObject(children) ? children : {})) {
    const binding = isPlainObject(manifest?.children) ? manifest.children[id] : null;
    if (!isPlainObject(child) || typeof child.html !== 'string' || hash(child.html) !== child.sha256
      || Buffer.byteLength(child.html) !== child.bytes || !isPlainObject(binding) || binding.sha256 !== child.sha256 || binding.bytes !== child.bytes) {
      issue('native-hash', `Native diagram payload is corrupt: ${id}.`, 'Re-render the native diagram and freeze its original HTML bytes.', ids.get(id), 'diagram');
      continue;
    }
    if (isExplainerHtml(child.html)) {issue('native-family',`Nested explainers are not native diagrams: ${id}.`,'Use an existing Archify native diagram type.',ids.get(id),'diagram');continue;}
    if (checkNative) {
      let receipt = null;
      if (child.bytes <= MAX_NATIVE_CHILD_HTML_BYTES) {
        try {
          receipt = checkNativeChild(child.html, {
            file: `<explainer:${id}>`, artifact: { sha256: child.sha256, bytes: child.bytes },
          });
        } catch {
          receipt = null;
        }
      }
      childReceipts.push({ id, receipt });
      const { issues, metrics } = receipt?.composition || {};
      const incomplete = completeNative && receipt?.composition?.profile === 'showcase'
        && (issues?.length !== 0 || metrics?.desktopReadabilityIssues !== 0 || metrics?.viewportHeightIssues !== 0);
      if (!receipt?.ok || receipt.artifact?.sha256 !== child.sha256
        || receipt.composition?.profile !== profile || incomplete) {
        issue('native-check', `Native diagram failed its existing composition checks: ${id}.`,
          'Fix the nested diagram using the native checker diagnostics.', ids.get(id), 'diagram');
      }
    }
  }
  add('explainer_native_diagrams',before,childReceipts.map(({id,receipt})=>`${id}: ${receipt?.ok ? 'pass':'fail'}`));
  if (profile === 'showcase') {
    before = diagnostics.length;
    for (const e of elements) {
      for (const attr of ['aria-labelledby', 'aria-describedby']) {
        const refs = (e.attrs[attr] || '').trim().split(/\s+/u).filter(Boolean);
        for (const ref of refs) {
          if (!ids.has(ref)) issue('unresolved-idref', `${attr} has a missing target: ${ref}`, 'Restore the named caption or description.', e);
        }
      }
    }
    add('explainer_caption_targets', before);
  }
  const errors=diagnostics.length;
  return {ok:errors===0,file,family:'explainer',artifact,checks,composition:{schemaVersion:1,profile,status:errors ? 'fail':'pass',summary:{errors,warnings:0},issues:diagnostics,nativeDiagrams:childReceipts},diagnostics};
}
function decodeURIComponentSafe(value) { try {return decodeURIComponent(value);} catch {return value;} }
