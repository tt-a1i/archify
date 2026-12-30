import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { addVerifiedStepEdgeDeduplication, assertExplainerSourceBudget, parseValidatedExplainer, rebindPreparedBundle, replacementDiagnostic, validatePreparedTargets } from './prepare.mjs';
import { parseExplainer, withPriorAssessmentSpacing } from './parse.mjs';
import { findExplainerMarkup } from './check.mjs';
import { resolveExplainerSources, validateRetainedExplainerCharts } from './sources.mjs';
import { prepareExplainerDiagrams, retainedDiagramShowcaseDiagnostics } from './diagrams.mjs';
import { computeExplainerRevision } from './revision.mjs';
import { unpackPageBundle } from './page-bundle.mjs';
import { throwDiagnosticError } from '../renderers/shared/diagnostics.mjs';

function fail(reason, message, input, panelId, example) {
  throwDiagnosticError(message, [{code:`explainer/patch-${reason}`,severity:'error',message,
    subject:{input,panelId,line:1,component:'panel'},evidence:{reason,example},supportedFixes:[example]}]);
}
function embedded(html, id, input) {
  const view = findExplainerMarkup(html);
  if (view?.cloneBudgetExhausted) {
    fail('payload', 'Selected-content cloning exceeded the static DOM inspection budget (100,000 nodes or 16 MiB).', input, undefined, 'Reduce repeated <selectedcontent> targets or deeply populated <option> subtrees before patching.');
  }
  const matches = (view?.scripts ?? []).filter(script => script.attrs.id === id);
  if (matches.length !== 1 || matches[0].attrs.type !== 'application/json') {
    fail('payload', 'The artifact must contain one original draft and prepared resource payload.', input, undefined, 'Use an artifact produced by the formal explainer CLI.');
  }
  try { return JSON.parse(matches[0].text); } catch { fail('payload', 'Embedded draft payload is invalid.', input, undefined, 'Rebuild the artifact from its original draft.'); }
}

function matchesLiveDraft(sourcePath, sourceText) {
  if (!sourcePath) return false;
  const expected = Buffer.from(sourceText, 'utf8');
  let fd;
  try {
    const lstat = fs.lstatSync(sourcePath);
    if (!lstat.isFile() || lstat.size !== expected.length) return false;
    fd = fs.openSync(sourcePath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0));
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size !== expected.length) return false;
    const actual = Buffer.allocUnsafe(expected.length);
    return fs.readSync(fd, actual, 0, expected.length, 0) === expected.length && actual.equals(expected);
  } catch { return false; } finally { if (fd !== undefined) fs.closeSync(fd); }
}

// A trimmed page omits the draft text. The draft file next to the page is the
// only place to recover it from: a candidate counts only when its bytes hash
// to the retained draft identity.
function recoverSiblingDraft(artifactPath, previous) {
  const directory = path.dirname(artifactPath);
  const artifactStem = path.basename(artifactPath, path.extname(artifactPath));
  const stems = [previous.document?.meta?.id, artifactStem].filter((stem, index, list) => typeof stem === 'string' && stem && list.indexOf(stem) === index);
  const extensions = ['.archify.md', '.archify.json', '.md', '.json'];
  const searched = [];
  // The draft may live in the retained base directory rather than next to
  // the page (a page can be delivered and patched across directories), so
  // search the artifact directory first, then the base directory.
  const baseDirectory = typeof previous.baseDir === 'string' && previous.baseDir ? path.resolve(directory, previous.baseDir) : null;
  const directories = baseDirectory && baseDirectory !== directory ? [directory, baseDirectory] : [directory];
  for (const searchDirectory of directories) {
    const tried = new Set();
    for (const stem of stems) {
      for (const extension of extensions) {
        const candidate = path.join(searchDirectory, `${stem}${extension}`);
        searched.push(path.basename(candidate));
        tried.add(path.basename(candidate));
        let bytes;
        try {
          const stat = fs.lstatSync(candidate);
          if (!stat.isFile() || stat.size > 16 * 1024 * 1024) continue;
          bytes = fs.readFileSync(candidate);
        } catch { continue; }
        if (createHash('sha256').update(bytes).digest('hex') !== previous.source?.sha256) continue;
        return {sourceText: bytes.toString('utf8'), sourcePath: candidate};
      }
    }
    // Fall back to a content-addressed scan: the draft may live under any
    // name next to the page, so match it by its immutable source hash.
    const draftExtensions = new Set(extensions);
    let entries;
    try {
      entries = fs.readdirSync(searchDirectory);
    } catch {
      entries = [];
    }
    for (const entry of entries) {
      if (tried.has(entry)) continue;
      if (![...draftExtensions].some((extension) => entry.toLowerCase().endsWith(extension))) continue;
      const candidate = path.join(searchDirectory, entry);
      searched.push(entry);
      let bytes;
      try {
        const stat = fs.lstatSync(candidate);
        if (!stat.isFile() || stat.size > 16 * 1024 * 1024) continue;
        bytes = fs.readFileSync(candidate);
      } catch { continue; }
      if (createHash('sha256').update(bytes).digest('hex') !== previous.source?.sha256) continue;
      return {sourceText: bytes.toString('utf8'), sourcePath: candidate};
    }
  }
  return {searched};
}

// Pages made before lists kept their first number have no `start` in their
// document, but their draft now parses with one.
function withoutUnrecordedStarts(document, recorded) {
  const comparable = structuredClone(document);
  comparable.panels.forEach((panel, panelIndex) => panel.blocks.forEach((block, blockIndex) => {
    if (block.type === 'list' && recorded?.panels?.[panelIndex]?.blocks?.[blockIndex]?.start === undefined) delete block.start;
  }));
  return comparable;
}

/** Replace an authored stable panel while retaining immutable resources outside that panel. */
export async function preparePanelPatch(options) {
  return preparePanelPatchCandidate(options);
}

async function preparePanelPatchCandidate(options, replacementOverride) {
  const {artifactPath,panelId,replacementPath,repoRoot,quality,writingMode,expectedArtifact}=options;
  const artifactBytes=fs.readFileSync(artifactPath);
  if(expectedArtifact && (artifactBytes.length!==expectedArtifact.bytes || createHash('sha256').update(artifactBytes).digest('hex')!==expectedArtifact.sha256)) fail('artifact-changed','The original artifact changed after validation.',artifactPath,panelId,'Finish other writes to the artifact and retry the panel patch.');
  const html = artifactBytes.toString('utf8');
  let previous;
  try { previous = unpackPageBundle(embedded(html,'archify-explainer-prepared',artifactPath)); } catch (error) { if (error.archifyDiagnostics || error.diagnostics) throw error; fail('payload','Embedded native diagram payload cannot be inflated.',artifactPath,panelId,'Rebuild the original artifact before patching.'); }
  // The page names local files relative to itself; resolve them before reading or re-preparing.
  const near = value => typeof value === 'string' ? path.resolve(path.dirname(artifactPath), value) : value;
  const draft = {...previous,sourcePath:near(previous.sourcePath)};
  if (typeof draft.sourceText !== 'string' && previous.draftOmitted === true) {
    // A trimmed page omits the draft text. Re-read it from the draft file
    // next to the page; only a file whose bytes hash to the retained draft
    // identity is accepted.
    const recovered = recoverSiblingDraft(artifactPath, previous);
    if (typeof recovered.sourceText === 'string') {
      draft.sourceText = recovered.sourceText;
      draft.sourcePath = recovered.sourcePath;
    } else {
      fail('payload', 'The trimmed page omits the draft text and no matching draft file was found next to it.', artifactPath, panelId, `Keep one of these draft files next to the page and retry: ${recovered.searched.join(', ')}.`);
    }
  }
  if (previous.draftOmitted === true) {
    // A trimmed page omits the draft text, so there is no embedded sourceText
    // to compare against. Bind the recovered draft by its hash to the retained
    // draft identity and check the trimmed bundle digest instead.
    if (typeof draft.sourceText !== 'string'
      || createHash('sha256').update(draft.sourceText).digest('hex') !== previous.source?.sha256
      || createHash('sha256').update(JSON.stringify({...previous,digest:undefined})).digest('hex') !== previous.digest) {
      fail('payload','The embedded original draft is not bound to the prepared resources.',artifactPath,panelId,'Rebuild the original artifact before patching.');
    }
  } else if(typeof draft.sourceText !== 'string' || draft.sourceText !== previous.sourceText
    || createHash('sha256').update(draft.sourceText).digest('hex') !== previous.source?.sha256
    || createHash('sha256').update(JSON.stringify({...previous,digest:undefined})).digest('hex') !== previous.digest) {
    fail('payload','The embedded original draft is not bound to the prepared resources.',artifactPath,panelId,'Rebuild the original artifact before patching.');
  }
  // The original snapshot establishes the patch range, including drafts saved
  // before the current quality checks. Validate the assembled draft below.
  const oldParsed = parseValidatedExplainer(draft.sourceText,{inputPath:draft.sourcePath || artifactPath,writingMode:'off',quality:'standard'});
  if(JSON.stringify(withoutUnrecordedStarts(withPriorAssessmentSpacing(oldParsed.document,previous.document),previous.document))!==JSON.stringify(previous.document)) fail('payload','The original draft and normalized document disagree.',artifactPath,panelId,'Rebuild the original artifact before patching.');
  const index = oldParsed.document.panels.findIndex(panel=>panel.id===panelId);
  if(index<0) fail('target','The requested panel does not exist.',artifactPath,panelId,'Choose a stable panel id from the original artifact.');
  const range=oldParsed.sourceMap[`/panels/${index}`];
  if(!Number.isInteger(range?.start)||!Number.isInteger(range?.end)) fail('range','The original draft has no replaceable panel range.',artifactPath,panelId,'Rebuild the artifact using the current parser.');
  const replacementBytes = replacementOverride === undefined ? fs.readFileSync(replacementPath) : Buffer.from(replacementOverride);
  const replacementText = replacementBytes.toString('utf8');
  if(!Buffer.from(replacementText).equals(replacementBytes)) fail('source-encoding','Panel replacement must contain valid UTF-8 bytes.',replacementPath,panelId,'Save the replacement panel as UTF-8 text.');
  const prefix = draft.sourceText.slice(0, range.start);
  const suffix = draft.sourceText.slice(range.end);
  const sourceText = prefix + replacementText + suffix;
  assertExplainerSourceBudget(sourceText, replacementPath);
  const startLine = prefix.split('\n').length;
  // A final newline belongs to the replacement, but the line it starts belongs to the suffix.
  const endLine = startLine + (replacementText.slice(0, -1).match(/\n/gu)?.length || 0);
  const firstLineColumnOffset = prefix.length - prefix.lastIndexOf('\n') - 1;
  const replacementSpan = { startLine, endLine, firstLineColumnOffset, sourcePath: replacementPath,
    pointerPrefix: `/panels/${index}`, panelId, format: oldParsed.format };
  const replacementParsed = parseExplainer(replacementText, { inputPath: replacementPath });
  if ((oldParsed.format === 'json' || replacementParsed.format === 'json')
      && (!replacementParsed.document || replacementParsed.diagnostics.some(entry => entry.severity !== 'warning'))) {
    throwDiagnosticError('Explainer draft could not be parsed.', replacementParsed.diagnostics);
  }
  const replacementMap = replacementParsed.format === 'json' ? replacementParsed.sourceMap
    : Object.fromEntries(Object.entries(replacementParsed.sourceMap)
      .filter(([pointer]) => pointer.startsWith('/panels/0/blocks/'))
      .map(([pointer, location]) => [pointer.slice('/panels/0'.length), location]));
  const diagramOrigins = new Map();
  for (const pointer of Object.keys(replacementMap)) {
    if (/^\/blocks\/\d+$/u.test(pointer)) {
      diagramOrigins.set(replacementSpan.pointerPrefix + pointer, { pointer, sourcePath: replacementPath, sourceMap: replacementMap });
    }
  }
  const selectedQuality=quality || previous.quality || 'standard';
  const parseOptions={inputPath:draft.sourcePath || artifactPath,writingMode:writingMode || previous.writingMode || 'warn',diagramOrigins,replacementSpan,quality:selectedQuality};
  let parsed;
  try {
    parsed=parseValidatedExplainer(sourceText,parseOptions);
  } catch (error) {
    if (replacementOverride === undefined && error.archifyDiagnostics?.length) {
      await addVerifiedStepEdgeDeduplication(sourceText,error.archifyDiagnostics,{
        ...parseOptions,
        async prepareCandidate(candidate) {
          if (!candidate.startsWith(prefix) || !candidate.endsWith(suffix) || candidate.length < prefix.length + suffix.length) return;
          const corrected = candidate.slice(prefix.length,candidate.length - suffix.length);
          return (await preparePanelPatchCandidate(options,corrected)).bundle;
        },
      });
    }
    throw error;
  }
  if(parsed.document.panels.length!==oldParsed.document.panels.length || parsed.document.panels[index]?.id!==panelId) {
    fail('identity','A panel replacement must retain the target stable id and panel count.',replacementPath,panelId,oldParsed.format==='json'?'{"id":"'+panelId+'","title":"Question?","blocks":[...]}':'## Question? {#'+panelId+'}\n\nReplacement content.');
  }
  const expected=structuredClone(oldParsed.document);
  expected.panels[index]=parsed.document.panels[index];
  if(JSON.stringify(expected)!==JSON.stringify(parsed.document)) fail('scope','The replacement changes content outside the selected panel.',replacementPath,panelId,'Replace only the target panel; preserve document metadata, sources and other panels.');
  const oldBlocks=new Map(oldParsed.document.panels[index].blocks.map(block=>[block.id,block]));
  const changed=parsed.document.panels[index].blocks.filter(block=>JSON.stringify(oldBlocks.get(block.id))!==JSON.stringify(block));
  // Already verified immutable code excerpts remain usable after the original checkout disappears,
  // unless an explicit authored revision disagrees with a stale optional excerpt.
  const authoredSourcesById = new Map((parsed.document.sources || []).map(source => [source.id, source]));
  const reusableCodeExcerpt = sourceId => {
    const retained = previous.preparedSources?.sources?.[sourceId];
    if (typeof retained?.text !== 'string') return false;
    const authored = authoredSourcesById.get(sourceId);
    return !(typeof authored?.revision === 'string'
      && authored.revision.toLowerCase() !== String(retained.revision || '').toLowerCase());
  };
  const changedCodeIds=new Set(changed.filter(block=>block.type==='code' && !reusableCodeExcerpt(block.source)).map(block=>block.source));
  const qualityChanged=selectedQuality !== previous.quality;
  const liveDraftMatches = matchesLiveDraft(draft.sourcePath, draft.sourceText);
  const oldDiagramBlocks = new Map();
  for (const [panelIndex, panel] of oldParsed.document.panels.entries()) {
    for (const [blockIndex, block] of panel.blocks.entries()) {
      if (block.type !== 'diagram') continue;
      const pointer = `/panels/${panelIndex}/blocks/${blockIndex}`;
      const origin = liveDraftMatches ? { pointer, sourcePath: draft.sourcePath, sourceMap: oldParsed.sourceMap }
        : { pointer, sourcePath: artifactPath, frozenPanel: panel.id };
      oldDiagramBlocks.set(block.id, { block, origin });
      if (panelIndex !== index) diagramOrigins.set(pointer, origin);
    }
  }
  const reusedDiagramSources=new Map();
  const originalDiagramDependencies=new Map((previous.dependencies || [])
    .filter(dep=>dep.kind==='diagram-spec').map(dep=>[dep.id,dep]));
  const frozenDiagramInput=block=>{
    const oldDiagram = oldDiagramBlocks.get(block.id);
    if(block.type==='diagram' && block.source && oldDiagram?.block.source===block.source && previous.preparedDiagrams?.diagrams?.[block.id]?.spec) {
      const original=originalDiagramDependencies.get(block.id);
      if(!original) fail('payload','The original diagram has no frozen specification evidence.',artifactPath,panelId,'Rebuild the original artifact before patching.');
      const source=near(original.path);
      reusedDiagramSources.set(block.id,{path:source,editable:false,origin:oldDiagram.origin});
      return {...block,source:undefined,spec:previous.preparedDiagrams.diagrams[block.id].spec};
    }
    return block;
  };
  const partial={...parsed.document,panels:[{...parsed.document.panels[index],blocks:changed.filter(block=>
    (block.type!=='code'||changedCodeIds.has(block.source))
    && !(block.type==='image' && oldBlocks.get(block.id)?.path===block.path && previous.preparedSources?.assets?.[block.id])
    && !(block.type==='chart' && block.data && JSON.stringify(oldBlocks.get(block.id)?.data)===JSON.stringify(block.data) && previous.preparedSources?.charts?.[block.id]))
    .map(frozenDiagramInput)}],sources:parsed.document.sources.filter(source=>changedCodeIds.has(source.id))};
  const common={repoRoot,baseDir:previous.baseDir===null ? null : near(previous.baseDir) || path.dirname(draft.sourcePath || artifactPath),sourceMap:parsed.sourceMap,sourcePath:draft.sourcePath || artifactPath,quality:selectedQuality};
  const partialMap={...parsed.sourceMap};
  const blockPointers=new Map();
  for(const [partialIndex,block] of partial.panels[0].blocks.entries()) {
    const originalIndex=parsed.document.panels[index].blocks.findIndex(entry=>entry.id===block.id);
    const originalPrefix=`/panels/${index}/blocks/${originalIndex}`;
    blockPointers.set(block.id,originalPrefix);
    for(const [pointer,location] of Object.entries(parsed.sourceMap)) if(pointer===originalPrefix || pointer.startsWith(`${originalPrefix}/`)) partialMap[`/panels/0/blocks/${partialIndex}${pointer.slice(originalPrefix.length)}`]=location;
  }
  for(const [partialIndex,source] of partial.sources.entries()) {
    const originalIndex=parsed.document.sources.findIndex(entry=>entry.id===source.id);
    const originalPrefix=`/sources/${originalIndex}`;
    for(const [pointer,location] of Object.entries(parsed.sourceMap)) if(pointer===originalPrefix || pointer.startsWith(`${originalPrefix}/`)) partialMap[`/sources/${partialIndex}${pointer.slice(originalPrefix.length)}`]=location;
  }
  const newSources=await resolveExplainerSources(partial,{...common,sourceMap:partialMap});
  if (qualityChanged) {
    validateRetainedExplainerCharts(parsed.document, {
      dependencies: previous.dependencies,
      rebuiltIds: new Set(Object.keys(newSources.charts || {})),
      quality: selectedQuality,
      sourceMap: parsed.sourceMap,
      sourcePath: liveDraftMatches ? draft.sourcePath : artifactPath,
      locateDiagnostic: entry => {
        if (entry.subject?.path === replacementSpan.pointerPrefix || entry.subject?.path?.startsWith(`${replacementSpan.pointerPrefix}/`)) {
          return replacementDiagnostic(entry, replacementSpan);
        }
        return liveDraftMatches ? entry : { ...entry, subject: { ...entry.subject, line: 1, column: undefined } };
      },
    });
  }
  // A profile change needs fresh native validation for every child, including
  // untouched panels. Frozen original specs keep this independent of old files.
  const diagramDocument=qualityChanged ? {...parsed.document,panels:parsed.document.panels.map(panel=>({...panel,blocks:panel.blocks.map(frozenDiagramInput)}))} : partial;
  const newDiagrams=await prepareExplainerDiagrams(diagramDocument,{...common,
    blockPointers:qualityChanged ? undefined : blockPointers,diagramOrigins,retainedDiagramSources:reusedDiagramSources,
    targetDocument:parsed.document});
  if (selectedQuality === 'showcase') {
    const diagnostics = [];
    for (const [panelIndex, panel] of parsed.document.panels.entries()) {
      for (const [blockIndex, block] of panel.blocks.entries()) {
        if (block.type !== 'diagram' || Object.hasOwn(newDiagrams.diagrams, block.id)) continue;
        const spec = previous.preparedDiagrams?.diagrams?.[block.id]?.spec;
        const pointer = `/panels/${panelIndex}/blocks/${blockIndex}`;
        const original = originalDiagramDependencies.get(block.id);
        const context = { pointer, panelId: panel.id, sourceMap: parsed.sourceMap, sourcePath: common.sourcePath,
          ...(panelIndex !== index ? diagramOrigins.get(pointer) : {}),
          ...(block.source ? { external: { path: near(original?.path) || block.source, editable: false } } : {}) };
        for (const entry of retainedDiagramShowcaseDiagnostics(block, spec, context)) {
          diagnostics.push(panelIndex === index ? replacementDiagnostic(entry, replacementSpan) : entry);
        }
      }
    }
    if (diagnostics.length) {
      const message = diagnostics.some(entry => entry.code === 'explainer/diagram-schema')
        ? 'Native diagram validation failed.' : 'Retained native diagrams contain malformed text.';
      throwDiagnosticError(message, diagnostics);
    }
  }
  newDiagrams.dependencies=newDiagrams.dependencies.map(entry=>{
    if(!reusedDiagramSources.has(entry.id)) return entry;
    const original=originalDiagramDependencies.get(entry.id);
    newDiagrams.diagrams[entry.id].specification=previous.preparedDiagrams.diagrams[entry.id].specification;
    return {...original,path:reusedDiagramSources.get(entry.id).path,retained:true};
  });
  const preparedSources={...previous.preparedSources,sources:{...previous.preparedSources.sources,...newSources.sources},assets:{...previous.preparedSources.assets,...newSources.assets},charts:{...previous.preparedSources.charts,...newSources.charts}};
  const preparedDiagrams={...previous.preparedDiagrams,diagrams:{...previous.preparedDiagrams.diagrams,...newDiagrams.diagrams}};
  const activeBlocks=parsed.document.panels.flatMap(panel=>panel.blocks);
  const activeCodeIds=new Set(activeBlocks.filter(block=>block.type==='code').map(block=>block.source));
  const droppedExcerptIds=new Set();
  if (selectedQuality === 'showcase') {
    for (const authored of parsed.document.sources || []) {
      const retained = preparedSources.sources?.[authored.id];
      if (!activeCodeIds.has(authored.id) && typeof retained?.text === 'string' && typeof authored.revision === 'string'
          && authored.revision.toLowerCase() !== String(retained.revision || '').toLowerCase()) {
        droppedExcerptIds.add(authored.id);
        preparedSources.sources[authored.id] = Object.freeze({
          id: authored.id, title: authored.title,
          ...(authored.url ? { url: authored.url } : {}),
          ...(authored.path ? { path: authored.path } : {}),
          ...(authored.lines ? { lines: [...authored.lines] } : {}),
          ...(authored.revision ? { revision: authored.revision } : {}),
        });
      }
    }
    if (droppedExcerptIds.size && Array.isArray(preparedSources.dependencies)) {
      preparedSources.dependencies = preparedSources.dependencies.filter(
        entry => !(entry.kind === 'repository' && droppedExcerptIds.has(entry.id)),
      );
    }
  }
  const imageIds=new Set(activeBlocks.filter(block=>block.type==='image').map(block=>block.id));
  const diagramIds=new Set(activeBlocks.filter(block=>block.type==='diagram').map(block=>block.id));
  const dataChartIds=new Set(activeBlocks.filter(block=>block.type==='chart'&&block.data).map(block=>block.id));
  preparedSources.assets=Object.fromEntries(Object.entries(preparedSources.assets).filter(([id])=>imageIds.has(id)));
  preparedSources.charts=Object.fromEntries(Object.entries(preparedSources.charts).filter(([id])=>dataChartIds.has(id)));
  if(!Object.keys(preparedSources.charts).length)delete preparedSources.charts;
  preparedDiagrams.diagrams=Object.fromEntries(Object.entries(preparedDiagrams.diagrams).filter(([id])=>diagramIds.has(id)));
  validatePreparedTargets(parsed.document,preparedDiagrams.diagrams,common);
  const dependencyKey=entry=>`${entry.kind}:${entry.id}`;
  const newDependencies=[...(newSources.dependencies||[]),...(newDiagrams.dependencies||[])];
  const preparedIds=new Set(newDependencies.map(dependencyKey));
  const localDependency=(entry,baseDir)=>({...entry,...(entry.kind==='repository'||entry.inline||!entry.path?{}:{path:path.resolve(baseDir,entry.path)})});
  const dependencies=[...(previous.dependencies||[]).filter(entry=>!preparedIds.has(dependencyKey(entry)) && !(entry.kind==='repository'&&droppedExcerptIds.has(entry.id)) && (entry.kind!=='image'||imageIds.has(entry.id)) && (entry.kind!=='data'||dataChartIds.has(entry.id)) && (entry.kind!=='diagram-spec'||diagramIds.has(entry.id))).map(entry=>localDependency(entry,path.dirname(artifactPath))),
    ...newDependencies.map(entry=>localDependency(entry,common.baseDir))];
  // Old dependencies are embedded immutable bytes. Only newly prepared resources are reread/verified.
  const bundle=rebindPreparedBundle({...previous,sourcePath:common.sourcePath,baseDir:common.baseDir,preparedSources,preparedDiagrams,dependencies,quality:selectedQuality,writingMode:writingMode || previous.writingMode || 'warn'},parsed);
  bundle.dependencies = dependencies.map(entry => ({...entry, retained: entry.retained===true || !preparedIds.has(dependencyKey(entry))}));
  return {bundle:rebindPreparedBundle(bundle,parsed),sourceText,sourcePath:draft.sourcePath || artifactPath,previousRevision:computeExplainerRevision(previous),previousSourceSha256:previous.source.sha256,panelId};
}
