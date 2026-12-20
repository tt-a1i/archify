import fs from 'node:fs';
import path from 'node:path';
import { containedBy } from '../renderers/shared/path-semantics.mjs';
import { runGit } from '../renderers/shared/repository-evidence.mjs';
import { layoutReportFromSvg } from '../renderers/shared/layout-report.mjs';
import {
  badgeTextWidth, pillCoversArrowhead, pillOverlapsText,
} from '../story/component-stage.mjs';
import { failPrPack } from './errors.mjs';
import { assertNoRiskVerdict } from './markdown.mjs';

export const BADGE_FONT_SIZE = { en: 9.5, zh: 10.5 };

export const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function parseAttributes(tag) {
  const attrs = {};
  for (const match of tag.matchAll(/([a-zA-Z_:][-a-zA-Z0-9_:.]*)="([^"]*)"/g)) attrs[match[1]] = match[2];
  return attrs;
}

export function findBalancedTag(source, attrName, attrValue, tag = 'g') {
  const start = new RegExp(`<${tag}\\b[^>]*\\b${escapeRegex(attrName)}="${escapeRegex(attrValue)}"[^>]*>`).exec(source);
  if (!start) return null;
  if (start[0].endsWith('/>')) return { start: start.index, end: start.index + start[0].length, svg: start[0] };
  const tokens = new RegExp(`<${tag}\\b|</${tag}>`, 'g');
  tokens.lastIndex = start.index;
  let depth = 0;
  for (let match = tokens.exec(source); match; match = tokens.exec(source)) {
    depth += match[0].startsWith('</') ? -1 : 1;
    if (depth === 0) {
      const end = match.index + match[0].length;
      return { start: start.index, end, svg: source.slice(start.index, end) };
    }
  }
  return null;
}

const splitSourceLines = (content) => (content === '' ? [] : String(content).replace(/\r?\n$/, '').split(/\r?\n/));

// Resolves omitted step timestamps evenly between explicitly timed neighbors.
export function resolveStorySteps(steps, duration) {
  if (!Array.isArray(steps) || !steps.length || steps.every((s) => typeof s?.at === 'number')) {
    return steps;
  }
  const resolved = steps.map((step) => ({ ...step }));
  if (resolved[0].at === undefined) resolved[0].at = 0;
  let i = 0;
  while (i < resolved.length) {
    if (resolved[i].at !== undefined) {
      i += 1;
      continue;
    }
    const leftIdx = i - 1;
    const leftAt = Number(resolved[leftIdx].at);
    let rightIdx = i;
    while (rightIdx < resolved.length && resolved[rightIdx].at === undefined) rightIdx += 1;
    const rightAt = rightIdx < resolved.length ? Number(resolved[rightIdx].at) : Number(duration);
    const span = rightIdx - leftIdx;
    for (let k = i; k < rightIdx; k += 1) {
      resolved[k].at = Math.round((leftAt + ((k - leftIdx) / span) * (rightAt - leftAt)) * 100) / 100;
    }
    i = rightIdx;
  }
  return resolved;
}

function assertCleanRepoPath(filePath, manifestField, subjectPath = filePath) {
  const parts = typeof filePath === 'string' ? filePath.split('/') : [];
  if (
    typeof filePath !== 'string'
    || !filePath.trim()
    || path.isAbsolute(filePath)
    || filePath.includes('\\')
    || parts.some((segment) => segment === '' || segment === '.' || segment === '..')
    || /[\0\r\n:]/.test(filePath)
  ) {
    failPrPack('pr-story/invalid-source-path', 'manifest', `Invalid ${manifestField} "${filePath}".`, {
      subject: { path: subjectPath },
      supportedFixes: ['use a clean POSIX repository-relative path without "." or ".."'],
    });
  }
}

function readLocalSource(manifestDir, filePath, missingCode = 'pr-story/source-not-found') {
  const candidate = path.resolve(manifestDir, filePath);
  if (containedBy(manifestDir, candidate).status !== 'match') {
    failPrPack(missingCode, 'views', `Cannot verify that story.detail target "${filePath}" is inside the manifest directory.`, {
      subject: { path: filePath },
      supportedFixes: ['cite a local file inside the manifest directory or pass --repo-root'],
    });
  }
  if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
    const content = fs.readFileSync(candidate, 'utf8');
    if (content.includes('\0')) {
      failPrPack(missingCode, 'views', `story.detail target "${filePath}" is a binary file.`, {
        subject: { path: filePath },
        supportedFixes: ['cite a text source file'],
      });
    }
    return content;
  }
  return null;
}

function parseUnifiedDiff(diffText) {
  const entries = [];
  let inHunk = false;
  let oldLine = 0;
  let newLine = 0;
  for (const rawLine of String(diffText || '').split(/\r?\n/)) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(rawLine);
    if (hunk) {
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      inHunk = true;
      continue;
    }
    if (!inHunk || rawLine.startsWith('\\')) continue;
    if (rawLine.startsWith('-')) {
      entries.push({ kind: 'del', oldLine, newLine: null, text: rawLine.slice(1) });
      oldLine += 1;
    } else if (rawLine.startsWith('+')) {
      entries.push({ kind: 'add', oldLine: null, newLine, text: rawLine.slice(1) });
      newLine += 1;
    } else if (rawLine.startsWith(' ')) {
      entries.push({ kind: 'ctx', oldLine, newLine, text: rawLine.slice(1) });
      oldLine += 1;
      newLine += 1;
    }
  }
  return entries;
}

// Validates source path(s) and loads excerpt lines or Git-verified diff entries.
export function loadDetailModel(detail, { revisions, manifestDir, requireSource = false } = {}) {
  const mode = detail?.mode || 'excerpt';
  assertCleanRepoPath(detail?.path, 'story.detail.path', '/story/detail/path');

  if (mode === 'excerpt') {
    if (!Array.isArray(detail.lines) || !detail.lines.length) {
      failPrPack('pr-story/invalid-detail', 'manifest', 'story.detail in excerpt mode requires at least one line in lines[].', {
        subject: { path: '/story/detail/lines' },
        supportedFixes: ['add detail.lines or set detail.mode to "diff"'],
      });
    }
    let content = null;
    if (revisions?.repoRoot) {
      const sha = detail.revision === 'base' ? revisions.baseSha : revisions.headSha;
      if (!sha) {
        failPrPack('pr-story/source-not-found', 'views', `Cannot read ${detail.path} at ${detail.revision || 'head'}: missing commit SHA.`, {
          subject: { path: detail.path, revision: detail.revision || 'head' },
          supportedFixes: ['declare baseSha/headSha or baseRef/headRef in the manifest'],
        });
      }
      const result = runGit(revisions.repoRoot, ['show', '--no-textconv', `${sha}:${detail.path}`]);
      if (result.status !== 0) {
        failPrPack('pr-story/source-not-found', 'views', `Could not read ${detail.path} at ${sha.slice(0, 7)}: ${(result.stderr || '').trim() || 'missing file'}.`, {
          subject: { path: detail.path, revision: sha },
          supportedFixes: ['cite an existing file path at that revision'],
        });
      }
      content = result.stdout;
    } else if (manifestDir) {
      content = readLocalSource(manifestDir, detail.path);
    }

    if (content === null) {
      if (requireSource) {
        failPrPack('pr-story/source-repo-required', 'revisions', `story.detail cites "${detail.path}", which requires --repo-root <path> to read source lines cleanly.`, {
          subject: { path: detail.path },
          supportedFixes: ['pass --repo-root with the matching Git checkout'],
        });
      }
      return { mode, entries: null };
    }
    if (content.includes('\0')) {
      failPrPack('pr-story/source-not-found', 'views', `story.detail target "${detail.path}" is a binary file.`, {
        subject: { path: detail.path },
        supportedFixes: ['cite a text source file'],
      });
    }
    const fileLines = splitSourceLines(content);
    const checkLine = (line, where) => {
      if (!Number.isInteger(line) || line < 1 || line > fileLines.length) {
        failPrPack('pr-story/source-line-out-of-range', 'views', `story.detail ${where} line ${line} is outside "${detail.path}" (1..${fileLines.length}).`, {
          subject: { path: detail.path, line, maxLine: fileLines.length },
          supportedFixes: [`cite line numbers between 1 and ${fileLines.length}`],
        });
      }
    };
    for (const line of detail.lines) checkLine(line, 'lines');
    for (const line of detail.highlight || []) checkLine(line, 'highlight');
    for (const [si, sel] of (detail.selections || []).entries()) {
      for (const line of sel.lines || []) checkLine(line, `selections/${si}/lines`);
    }
    return {
      mode,
      entries: detail.lines.map((num) => ({ kind: 'ctx', oldLine: null, newLine: num, text: fileLines[num - 1] ?? '' })),
    };
  }

  // Diff mode compares baseSha:basePath against headSha:path using Git.
  const basePath = detail.basePath || detail.path;
  if (detail.basePath) assertCleanRepoPath(basePath, 'story.detail.basePath', '/story/detail/basePath');
  if (!revisions?.repoRoot) {
    if (requireSource) {
      failPrPack('pr-story/source-repo-required', 'revisions', `story.detail (mode: diff) for "${detail.path}" requires --repo-root <path>.`, {
        subject: { path: detail.path },
        supportedFixes: ['pass --repo-root with the matching Git checkout'],
      });
    }
    return { mode, entries: null };
  }
  if (!revisions.baseSha || !revisions.headSha) {
    failPrPack('pr-story/source-not-found', 'revisions', `story.detail (mode: diff) requires both baseSha and headSha.`, {
      subject: { path: detail.path },
      supportedFixes: ['declare baseRef/headRef or baseSha/headSha in the manifest'],
    });
  }
  const baseShow = runGit(revisions.repoRoot, ['show', '--no-textconv', `${revisions.baseSha}:${basePath}`]);
  const headShow = runGit(revisions.repoRoot, ['show', '--no-textconv', `${revisions.headSha}:${detail.path}`]);
  const hasBase = baseShow.status === 0;
  const hasHead = headShow.status === 0;
  if (!hasBase && !hasHead) {
    failPrPack('pr-story/source-not-found', 'views', `Could not find "${detail.path}" at base ${revisions.baseSha.slice(0, 7)} or head ${revisions.headSha.slice(0, 7)}.`, {
      subject: { path: detail.path },
      supportedFixes: ['cite a modified, added, or removed file present in baseSha or headSha'],
    });
  }
  if (!hasBase && (detail.basePath || detail.baseLines?.length || (detail.selections || []).some((s) => s.baseLines?.length))) {
    failPrPack('pr-story/source-not-found', 'views', `story.detail cites base lines for "${basePath}", which does not exist at ${revisions.baseSha.slice(0, 7)}.`, {
      subject: { path: basePath, revision: revisions.baseSha },
      supportedFixes: ['remove baseLines for newly added files or verify basePath'],
    });
  }
  if (!hasHead && (detail.lines?.length || detail.highlight?.length || (detail.selections || []).some((s) => s.lines?.length))) {
    failPrPack('pr-story/source-not-found', 'views', `story.detail cites head lines for "${detail.path}", which does not exist at ${revisions.headSha.slice(0, 7)}.`, {
      subject: { path: detail.path, revision: revisions.headSha },
      supportedFixes: ['remove lines[] for deleted files and use baseLines[] instead'],
    });
  }
  if ((hasBase && baseShow.stdout.includes('\0')) || (hasHead && headShow.stdout.includes('\0'))) {
    failPrPack('pr-story/source-not-found', 'views', `story.detail diff target "${detail.path}" contains binary data.`, {
      subject: { path: detail.path },
      supportedFixes: ['cite a text source file'],
    });
  }

  const baseRawLines = hasBase ? splitSourceLines(baseShow.stdout) : [];
  const headRawLines = hasHead ? splitSourceLines(headShow.stdout) : [];
  const checkBound = (line, max, targetPath, where) => {
    if (!Number.isInteger(line) || line < 1 || line > max) {
      failPrPack('pr-story/source-line-out-of-range', 'views', `story.detail ${where} line ${line} is outside "${targetPath}" (1..${max}).`, {
        subject: { path: targetPath, line, maxLine: max },
        supportedFixes: [`cite line numbers between 1 and ${max}`],
      });
    }
  };
  for (const line of detail.baseLines || []) checkBound(line, baseRawLines.length, basePath, 'baseLines');
  for (const line of detail.lines || []) checkBound(line, headRawLines.length, detail.path, 'lines');
  for (const line of detail.highlight || []) checkBound(line, headRawLines.length, detail.path, 'highlight');
  for (const [si, sel] of (detail.selections || []).entries()) {
    for (const line of sel.baseLines || []) checkBound(line, baseRawLines.length, basePath, `selections/${si}/baseLines`);
    for (const line of sel.lines || []) checkBound(line, headRawLines.length, detail.path, `selections/${si}/lines`);
  }

  const hasExplicitLines = Boolean(detail.baseLines?.length || detail.lines?.length);
  let stream;
  if (hasBase && hasHead) {
    const context = hasExplicitLines ? '-U999999' : '-U1';
    const diffRes = runGit(revisions.repoRoot, [
      'diff', '--no-color', '--no-ext-diff', context,
      `${revisions.baseSha}:${basePath}`, `${revisions.headSha}:${detail.path}`,
    ]);
    if (diffRes.status !== 0 && diffRes.status !== 1) {
      failPrPack('pr-story/source-not-found', 'views', `Git diff failed for "${detail.path}": ${(diffRes.stderr || '').trim()}`, {
        subject: { path: detail.path },
        supportedFixes: ['verify baseSha and headSha refer to valid commits in --repo-root'],
      });
    }
    stream = parseUnifiedDiff(diffRes.stdout);
  } else if (hasHead) {
    stream = headRawLines.map((text, idx) => ({ kind: 'add', oldLine: null, newLine: idx + 1, text }));
  } else {
    stream = baseRawLines.map((text, idx) => ({ kind: 'del', oldLine: idx + 1, newLine: null, text }));
  }

  let entries;
  if (hasExplicitLines) {
    const baseSet = new Set(detail.baseLines || []);
    const headSet = new Set(detail.lines || []);
    entries = stream.filter((entry) => (
      (entry.kind === 'del' && baseSet.has(entry.oldLine))
      || (entry.kind === 'add' && headSet.has(entry.newLine))
      || (entry.kind === 'ctx' && (baseSet.has(entry.oldLine) || headSet.has(entry.newLine)))
    ));
  } else {
    entries = stream.slice(0, detail.maxLines || 12);
  }

  if (!entries.some((entry) => entry.kind === 'add' || entry.kind === 'del')) {
    failPrPack('pr-story/empty-diff', 'views', `story.detail (mode: diff) for "${detail.path}" has no changed (+/−) lines in the selected range.`, {
      subject: { path: detail.path },
      supportedFixes: ['cite changed lines in baseLines/lines or omit them to auto-select the diff hunk'],
    });
  }
  return { mode, entries };
}

function checkNoRiskVerdict(text, field) {
  if (!text) return;
  try {
    assertNoRiskVerdict(text, field);
  } catch (error) {
    if (error.code === 'pr-pack/risk-verdict') {
      failPrPack('pr-pack/risk-verdict', 'manifest', error.message, {
        subject: { field },
        evidence: { verdict: error.verdict },
        supportedFixes: ['replace the verdict with objective counts or evidence'],
      });
    }
    throw error;
  }
}

function checkTimestamp(value, duration, label) {
  if (!Number.isFinite(value) || value < 0 || value > duration) {
    failPrPack('pr-story/invalid-timing', 'manifest', `story ${label} (${value}) must be between 0 and duration (${duration}).`, {
      subject: { path: `/story/${label}` },
      evidence: { value, duration },
      supportedFixes: [`set ${label} within 0..${duration}`],
    });
  }
}

export function validatePrStory(story, pack, { revisions, manifestDir, requireDetailSource = false } = {}) {
  if (!story) return null;
  const resolvedSteps = resolveStorySteps(story.steps, story.duration);

  checkNoRiskVerdict(story.title, 'story/title');
  checkNoRiskVerdict(story.caption, 'story/caption');
  for (const [index, step] of resolvedSteps.entries()) {
    checkNoRiskVerdict(step.title, `story/steps/${index}/title`);
    checkNoRiskVerdict(step.body, `story/steps/${index}/body`);
  }
  if (story.detail) {
    checkNoRiskVerdict(story.detail.title, 'story/detail/title');
    checkNoRiskVerdict(story.detail.note, 'story/detail/note');
  }

  const declaredViews = new Set((pack.views || []).map((v) => v.id));
  const ensureDeclared = (viewId, field) => {
    if (!declaredViews.has(viewId)) {
      failPrPack('pr-story/unknown-view', 'manifest', `story ${field} references unknown view "${viewId}".`, {
        subject: { view: viewId, field },
        supportedFixes: ['declare the view id under manifest.views or update the reference'],
      });
    }
  };

  for (const [i, stage] of story.stages.entries()) ensureDeclared(stage.view, `stages/${i}/view`);
  const stageViews = new Set(story.stages.map((s) => s.view));
  const ensureStaged = (viewId, field) => {
    ensureDeclared(viewId, field);
    if (!stageViews.has(viewId)) {
      failPrPack('pr-story/unknown-view', 'manifest', `story ${field} references view "${viewId}", which is not listed in story.stages.`, {
        subject: { view: viewId, field },
        supportedFixes: [`add { "view": "${viewId}" } to story.stages`],
      });
    }
  };

  if (story.pair) {
    ensureStaged(story.pair.before, 'pair/before');
    ensureStaged(story.pair.after, 'pair/after');
    if (story.pair.before === story.pair.after) {
      failPrPack('pr-story/invalid-timing', 'manifest', 'story.pair.before and story.pair.after must name different views.', {
        subject: { view: story.pair.before },
        supportedFixes: ['assign separate before and after views'],
      });
    }
  }
  for (const [i, op] of (story.relabel || []).entries()) ensureStaged(op.view, `relabel/${i}/view`);
  for (const [i, op] of (story.enter || []).entries()) ensureStaged(op.view, `enter/${i}/view`);
  for (const [i, op] of (story.connect || []).entries()) ensureStaged(op.view, `connect/${i}/view`);
  for (const [i, op] of (story.fade || []).entries()) ensureStaged(op.view, `fade/${i}/view`);
  for (const [i, op] of (story.focus || []).entries()) ensureStaged(op.view, `focus/${i}/view`);
  for (const [i, op] of (story.traces || []).entries()) ensureStaged(op.view, `traces/${i}/view`);
  for (const [i, op] of (story.metrics || []).entries()) ensureStaged(op.view, `metrics/${i}/view`);
  if (story.detail) ensureStaged(story.detail.view, 'detail/view');

  const duration = story.duration;
  let prevAt = -1;
  for (const [i, step] of resolvedSteps.entries()) {
    checkTimestamp(step.at, duration, `steps/${i}/at`);
    if (step.at >= duration) {
      failPrPack('pr-story/invalid-timing', 'manifest', `story step ${i} at=${step.at} must be strictly less than duration ${duration}.`, {
        subject: { path: `/story/steps/${i}/at` },
        supportedFixes: ['place every step start before story.duration'],
      });
    }
    if (step.at <= prevAt) {
      failPrPack('pr-story/invalid-timing', 'manifest', `story.steps timestamps must increase strictly (step ${i} at=${step.at} <= ${prevAt}).`, {
        subject: { path: `/story/steps/${i}/at` },
        supportedFixes: ['sort steps in strictly ascending order of at'],
      });
    }
    prevAt = step.at;
  }

  for (const [i, stage] of story.stages.entries()) {
    const start = stage.start ?? 0;
    const end = stage.end ?? duration;
    checkTimestamp(start, duration, `stages/${i}/start`);
    checkTimestamp(end, duration, `stages/${i}/end`);
    if (start >= end) {
      failPrPack('pr-story/invalid-timing', 'manifest', `story stage "${stage.view}" start (${start}) must be less than end (${end}).`, {
        subject: { path: `/story/stages/${i}` },
        supportedFixes: ['set stage.start strictly earlier than stage.end'],
      });
    }
  }

  if (story.pair) {
    checkTimestamp(story.pair.at, duration, 'pair/at');
    const until = story.pair.until ?? duration;
    checkTimestamp(until, duration, 'pair/until');
    if (story.pair.at >= until) {
      failPrPack('pr-story/invalid-timing', 'manifest', `story.pair.at (${story.pair.at}) must be less than until (${until}).`, {
        subject: { path: '/story/pair' },
        supportedFixes: ['set pair.at strictly earlier than pair.until'],
      });
    }
  }

  for (const [i, op] of (story.relabel || []).entries()) checkTimestamp(op.at, duration, `relabel/${i}/at`);
  for (const [i, op] of (story.enter || []).entries()) checkTimestamp(op.at, duration, `enter/${i}/at`);
  for (const [i, op] of (story.connect || []).entries()) checkTimestamp(op.at, duration, `connect/${i}/at`);
  for (const [i, op] of (story.fade || []).entries()) checkTimestamp(op.at, duration, `fade/${i}/at`);
  for (const [i, op] of (story.focus || []).entries()) checkTimestamp(op.at, duration, `focus/${i}/at`);
  for (const [i, op] of (story.metrics || []).entries()) checkTimestamp(op.at, duration, `metrics/${i}/at`);

  for (const [i, trace] of (story.traces || []).entries()) {
    if (trace.edges.length !== trace.times.length) {
      failPrPack('pr-story/trace-mismatch', 'manifest', `story trace ${i} has ${trace.edges.length} edge(s) but ${trace.times.length} timestamp(s).`, {
        subject: { path: `/story/traces/${i}` },
        supportedFixes: ['give every trace edge one matching timestamp in times[]'],
      });
    }
    for (const [ti, time] of trace.times.entries()) checkTimestamp(time, duration, `traces/${i}/times/${ti}`);
    if (trace.end !== undefined) {
      checkTimestamp(trace.end, duration, `traces/${i}/end`);
      if (trace.end <= Math.max(...trace.times)) {
        failPrPack('pr-story/invalid-timing', 'manifest', `story trace ${i} end (${trace.end}) must follow all hop timestamps.`, {
          subject: { path: `/story/traces/${i}/end` },
          supportedFixes: ['set trace.end after the last hop time'],
        });
      }
    }
  }

  let detailModel = null;
  if (story.detail) {
    checkTimestamp(story.detail.start, duration, 'detail/start');
    checkTimestamp(story.detail.end, duration, 'detail/end');
    if (story.detail.start >= story.detail.end) {
      failPrPack('pr-story/invalid-timing', 'manifest', `story.detail.start (${story.detail.start}) must be less than end (${story.detail.end}).`, {
        subject: { path: '/story/detail' },
        supportedFixes: ['set detail.start strictly before detail.end'],
      });
    }
    for (const [si, sel] of (story.detail.selections || []).entries()) {
      checkTimestamp(sel.at, duration, `detail/selections/${si}/at`);
      if (!(sel.lines?.length || sel.baseLines?.length)) {
        failPrPack('pr-story/invalid-detail', 'manifest', `story.detail.selections[${si}] must declare lines[] or baseLines[].`, {
          subject: { path: `/story/detail/selections/${si}` },
          supportedFixes: ['cite lines[] or baseLines[] for each selection'],
        });
      }
    }
    detailModel = loadDetailModel(story.detail, { revisions, manifestDir, requireSource: requireDetailSource });
  }

  return { steps: resolvedSteps, detailModel };
}

function nodeTextBoxes(groupSvg) {
  const boxes = [];
  for (const match of groupSvg.matchAll(/<text\b([^>]*)>([\s\S]*?)<\/text>/g)) {
    const attrs = parseAttributes(match[1]);
    if ((attrs.class || '').includes('t-change-badge')) continue;
    const x = Number(attrs.x);
    const y = Number(attrs.y);
    const fontSize = Number(attrs['font-size']) || 12;
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const textLength = Number(attrs.textLength);
    const width = Number.isFinite(textLength) && textLength > 0
      ? textLength
      : badgeTextWidth(match[2].replace(/<[^>]+>/g, ''), fontSize);
    const anchor = attrs['text-anchor'] || 'start';
    const left = anchor === 'middle' ? x - width / 2 : anchor === 'end' ? x - width : x;
    boxes.push({ x: left, y: y - fontSize * 0.75, width, height: fontSize });
  }
  return boxes;
}

function arrowheadPoints(svg) {
  const points = [];
  for (const match of svg.matchAll(/<path\b([^>]*)>/g)) {
    const attrs = parseAttributes(match[1]);
    if (!attrs['marker-end']) continue;
    const pairs = [...(attrs['data-composition-points'] || '').matchAll(/(-?\d*\.?\d+)\s*,\s*(-?\d*\.?\d+)/g)];
    if (pairs.length) {
      const last = pairs[pairs.length - 1];
      points.push({ x: Number(last[1]), y: Number(last[2]) });
      continue;
    }
    const coords = (attrs.d || '').match(/-?\d*\.?\d+/g)?.map(Number) || [];
    if (coords.length >= 2) points.push({ x: coords[coords.length - 2], y: coords[coords.length - 1] });
  }
  return points;
}

// Upgrades node-level 18x13 change badges into labeled pills while leaving 14x12 row badges untouched.
export function upgradeSvgNodeBadges(svg, diagramType, { isZh = false, mode = 'labeled', layout } = {}) {
  if (mode === 'compact') return svg;
  const resolvedLayout = layout || layoutReportFromSvg(svg, diagramType);
  const viewBoxMatch = svg.match(/\bviewBox="([^"]+)"/);
  const vb = viewBoxMatch ? viewBoxMatch[1].trim().split(/[\s,]+/).map(Number) : [];
  const [vx, vy, vw, vh] = vb.length === 4 && vb.every(Number.isFinite) ? vb : [0, 0, Infinity, Infinity];
  const labels = isZh
    ? { added: '+ 新增', modified: '~ 修改', removed: '− 删除' }
    : { added: '+ Added', modified: '~ Modified', removed: '− Removed' };
  const pillW = isZh ? 54 : 68;
  const pillH = 18;
  const fontSize = isZh ? BADGE_FONT_SIZE.zh : BADGE_FONT_SIZE.en;
  const minNodeWidth = isZh ? 104 : 116;
  const round1 = (n) => Math.round(n * 10) / 10;

  const arrowheads = arrowheadPoints(svg);
  let result = svg;
  for (const node of resolvedLayout.nodes) {
    if (!node.width || node.width < minNodeWidth) continue;
    const group = findBalancedTag(result, 'data-node-id', node.id);
    if (!group) continue;
    const head = group.svg.slice(0, group.svg.indexOf('>') + 1);
    const state = /\bdata-change="(added|modified|removed)"/.exec(head)?.[1];
    if (!state) continue;
    const badges = [...group.svg.matchAll(new RegExp(`<g\\b[^>]*data-change-badge="${state}"[^>]*>[\\s\\S]*?</g>`, 'g'))]
      .filter((m) => /\bwidth="18"/.test(m[0]) && !/\bdata-story-node-badge=/.test(m[0]));
    const badge = badges.at(-1);
    if (!badge) continue;
    const rectMatch = /<rect\b[^>]*\bx="([^"]+)"[^>]*\by="([^"]+)"[^>]*\bwidth="([^"]+)"/.exec(badge[0]);
    if (!rectMatch) continue;
    const rawX = Number(rectMatch[1]) + Number(rectMatch[3]) - pillW;
    const rawY = Number(rectMatch[2]) - 2.5;
    const maxX = Number.isFinite(vw) ? vx + vw - pillW - 2 : Infinity;
    const maxY = Number.isFinite(vh) ? vy + vh - pillH - 1.5 : Infinity;
    const x = round1(Math.max(vx + 2, Math.max(node.x + 6, Math.min(maxX, rawX))));
    let y = round1(Math.max(vy + 1.5, Math.min(maxY, rawY)));
    const textBoxes = nodeTextBoxes(group.svg);
    if (Number(rectMatch[2]) >= node.y
      && pillOverlapsText({ x, y, width: pillW, height: pillH }, textBoxes)) {
      y = round1(Math.max(vy + 1.5, Math.min(maxY, node.y - pillH / 2)));
    }
    const pill = { x, y, width: pillW, height: pillH };
    if (pillOverlapsText(pill, textBoxes, 0) || pillCoversArrowhead(pill, arrowheads)) continue;
    const revised = `<g data-change-badge="${state}" data-story-node-badge="" pointer-events="none"><rect x="${x}" y="${y}" width="${pillW}" height="${pillH}" rx="6" class="c-mask"/><rect x="${x}" y="${y}" width="${pillW}" height="${pillH}" rx="6" class="c-change-badge-${state}" stroke-width="1"/><text x="${round1(x + pillW / 2)}" y="${round1(y + 12.5)}" class="t-change-badge-${state}" font-size="${fontSize}" font-weight="600" text-anchor="middle">${labels[state]}</text></g>`;
    const updated = group.svg.slice(0, badge.index) + revised + group.svg.slice(badge.index + badge[0].length);
    result = result.slice(0, group.start) + updated + result.slice(group.end);
  }
  return result;
}
