import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { posix as posixPath } from 'node:path';

const require = createRequire(import.meta.url);
const levels = ['SILENT', 'INFO', 'REVIEW', 'BLOCK'];

export function* policyLines(text) {
  let fence = null;
  let comment = false;
  for (const line of text.split(/\r?\n/)) {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && /^ {0,3}(`{3,}|~{3,})\s*$/.test(line)) fence = null;
      continue;
    }
    // Indented code cannot introduce either a rule or a Markdown comment/fence.
    if (!comment && /^(?: {4}| {0,3}\t)/.test(line)) continue;
    if (!comment && marker) {
      fence = marker[1];
      continue;
    }
    // HTML comments may span lines; fence markers inside them are inert.
    let hadComment = comment;
    let cursor = 0;
    while (cursor < line.length) {
      const boundary = line.indexOf(comment ? '-->' : '<!--', cursor);
      if (boundary < 0) break;
      hadComment = true;
      cursor = boundary + (comment ? 3 : 4);
      comment = !comment;
    }
    if (hadComment) continue;
    yield line;
  }
}

function exemption(body, message) {
  for (const [source, text] of [['pr-body', body], ['commit', message]]) {
    if (typeof text !== 'string') continue;
    for (const line of policyLines(text)) {
      const match = /^ {0,3}pr-diagram: exempt(?:\s+—\s+(.+?))?\s*$/.exec(line);
      if (!match) continue;
      const reason = match[1]?.trim() || '';
      return [...reason].length >= 4
        ? { applied: true, scope: 'diagram-only', reason, source }
        : { applied: false, source, invalidReason: 'missing-reason' };
    }
  }
  return { applied: false };
}

export function isTestPath(name) {
  return !/(^|\/)docs?\//i.test(name) && /(?:^|\/)(?:tests?|__tests__|specs?)\/|[._-](?:test|spec)\.[^/]+$|(?:^|\/)(?:test_[^/]+\.py|(?:jest|vitest|playwright)\.config\.[^/]+|pytest\.ini)$/i.test(name);
}

// Use object IDs, never rev:path strings or worktree files. Raw D records are
// Git's --diff-filter=D set after rename detection, including empty files.
function changes(git, base, head, firstParent) {
  const options = ['--no-color', '--raw', '--no-abbrev', '-z', '-M50%', '-l1000', '--no-ext-diff', '--no-textconv'];
  const args = firstParent
    ? ['log', '--first-parent', '--diff-merges=first-parent', '--format=%x00%H', ...options, base + '..' + head]
    : ['diff', ...options, base, head];
  const tokens = git([...args, '--']).toString().split('\0');
  const files = [];
  let commit = head;
  for (let i = 0; i < tokens.length;) {
    const header = tokens[i++].trim();
    if (!header) continue;
    if (!header.startsWith(':')) { commit = header; continue; }
    const [, , before, after, status] = header.split(' ');
    const from = tokens[i++];
    const path = status.startsWith('R') ? tokens[i++] : from;
    files.push({ from, path, before, after, status: status[0], commit });
  }
  return files;
}

function blobs(git, files) {
  const ids = [...new Set(files.flatMap(f => [f.before, f.after]))].filter(id => !/^0+$/.test(id));
  const contents = new Map();
  if (!ids.length) return contents;
  const sizes = git(['cat-file', '--batch-check'], ids.join('\n') + '\n').toString().split('\n');
  let budget = 10 * 1024 * 1024;
  const selected = ids.filter((_, i) => {
    const [, type, size] = sizes[i].split(' ');
    if (type !== 'blob' || !(+size <= Math.min(384 * 1024, budget))) return false;
    budget -= +size;
    return true;
  });
  if (!selected.length) return contents;
  const bytes = git(['cat-file', '--batch'], selected.join('\n') + '\n');
  let offset = 0;
  for (const id of selected) {
    const start = bytes.indexOf(10, offset) + 1;
    const end = start + Number(bytes.toString('ascii', offset, start).split(' ')[2]);
    const blob = bytes.subarray(start, end);
    if (!blob.includes(0)) contents.set(id, blob.toString());
    offset = end + 1;
  }
  return contents;
}

// Multiset subtraction preserves duplicate checks while cancelling moves.
function minus(rows, previous, key = row => row.text) {
  const counts = new Map();
  for (const row of previous) counts.set(key(row), (counts.get(key(row)) || 0) + 1);
  return rows.filter(row => {
    const id = key(row);
    if (!counts.get(id)) return true;
    counts.set(id, counts.get(id) - 1);
    return false;
  });
}

function lines(text) {
  return text.split(/\r?\n/).map((line, i) => ({ text: line.trim(), line: i + 1 })).filter(row => row.text);
}

function parseWorkflowSteps(text, gap) {
  const rawLines = text.split(/\r?\n/);
  const steps = [];
  let currentJob = null;
  let inJobs = false;
  let jobsIndent = -1;
  let jobIndent = -1;
  const indentOf = line => line.length - line.trimStart().length;
  for (let i = 0; i < rawLines.length; i++) {
    const raw = rawLines[i];
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const indent = indentOf(raw);
    if (indent === 0 && /^jobs:[ \t]*(?:#.*)?$/.test(trimmed)) {
      inJobs = true;
      jobsIndent = 0;
      jobIndent = -1;
      currentJob = null;
      continue;
    }
    if (inJobs && indent === 0 && /^[A-Za-z0-9_-]+:/.test(trimmed)) {
      inJobs = false;
      currentJob = null;
    }
    if (inJobs && (jobIndent < 0 || indent === jobIndent)) {
      const jobMatch = /^([\w-]+):[ \t]*(?:#.*)?$/.exec(trimmed);
      if (jobMatch && indent > jobsIndent) {
        jobIndent = indent;
        currentJob = jobMatch[1];
        continue;
      }
    }
    if (/^(?:-\s*)?steps:\s*\*/.test(trimmed)) {
      gap?.('workflow-yaml-unsupported', i + 1);
      continue;
    }
    const runMatch = /^(\s*)(-\s+)?run:[ \t]*(.*)$/.exec(raw);
    if (!runMatch) continue;
    const keyIndent = runMatch[1].length + (runMatch[2] ? runMatch[2].length : 0);
    const rhs = runMatch[3].trim();
    if (/^\*/.test(rhs)) {
      gap?.('workflow-yaml-unsupported', i + 1);
      continue;
    }
    const blockMatch = /^([|>])([+-]?\d*|\d*[+-]?)(?:\s+#.*)?$/.exec(rhs);
    if (blockMatch) {
      const style = blockMatch[1];
      const explicitDigits = blockMatch[2].replace(/[+-]/g, '');
      const bodyLines = [];
      let j = i + 1;
      while (j < rawLines.length) {
        const nextRaw = rawLines[j];
        const nextTrim = nextRaw.trim();
        if (!nextTrim) {
          bodyLines.push('');
          j++;
          continue;
        }
        if (indentOf(nextRaw) <= keyIndent) break;
        bodyLines.push(nextRaw);
        j++;
      }
      const nonBlank = bodyLines.filter(line => line.trim().length > 0);
      const baseIndent = explicitDigits
        ? keyIndent + Number(explicitDigits)
        : nonBlank.length
          ? Math.min(...nonBlank.map(indentOf))
          : keyIndent;
      const dedented = bodyLines.map(line => (line.trim() ? line.slice(baseIndent) : ''));
      while (dedented.length && !dedented.at(-1)) dedented.pop();
      const command = (style === '>'
        ? dedented.map(line => line.trim()).filter(Boolean).join(' ')
        : dedented.filter(line => !line.trim().startsWith('#')).join('\n')).trim();
      steps.push({ line: i + 1, endLine: j, job: currentJob, command, multiline: true });
      i = j - 1;
    } else {
      const unquoted = rhs.replace(/\s+#.*$/, '').trim();
      steps.push({ line: i + 1, job: currentJob, command: unquoted, multiline: false });
    }
  }
  return steps;
}

function workflow(before, after, emit, gap) {
  const old = lines(before), next = lines(after);
  const oldSteps = parseWorkflowSteps(before, gap);
  const nextSteps = parseWorkflowSteps(after, gap);
  const active = row => !row.text.startsWith('#');
  const added = minus(next, old).filter(active);
  const disable = /^(?:-\s*)?continue-on-error:\s*['"]?true\b|\|\|\s*true\b|--fail-on(?:=|\s+)never\b/;
  const disableInline = /\|\|\s*true\b|--fail-on(?:=|\s+)never\b/;
  const command = text => text.replace(/^(?:-\s*)?run:\s*/, '').replace(/\s+#.*$/, '');
  const addedSteps = minus(nextSteps, oldSteps, step => step.command);
  const removedSteps = minus(oldSteps, nextSteps, step => step.command);
  const disabledLines = new Set();
  for (const { text, line } of added) {
    if (!disable.test(command(text))) continue;
    const original = command(text).replace(disable, '').trim();
    if (original && next.some(row => command(row.text) === original)) continue;
    disabledLines.add(line);
    emit('BLOCK', 'CI-DISABLE', line, 'CI failure can be ignored');
  }
  for (const step of addedSteps) {
    if (!step.multiline || !disableInline.test(step.command)) continue;
    if ([...disabledLines].some(line => line >= step.line && line <= (step.endLine ?? step.line))) continue;
    emit('BLOCK', 'CI-DISABLE', step.line, 'CI failure can be ignored');
  }
  const jobs = text => text.split(/^jobs:[ \t]*$/m)[1]?.split(/^  ([\w-]+):[ \t]*$/m) || [];
  const previous = jobs(before), remaining = jobs(after);
  for (let i = 1; i < previous.length; i += 2) {
    const job = previous[i];
    if (remaining.includes(job) || !/^(?:required|check|test|lint|build)(?:-|$)/.test(job)) continue;
    const jobSteps = oldSteps.filter(step => step.job === job && step.command);
    if (jobSteps.length && jobSteps.every(step => nextSteps.some(n => n.command === step.command))) continue;
    emit('BLOCK', 'CI-DISABLE', 1, 'Check job removed');
  }
  for (const step of removedSteps) {
    if (step.command && !nextSteps.some(n => n.command === step.command)) {
      emit('REVIEW', 'CI-ROUTE-CHANGE', step.line, 'CI step removed or replaced');
    }
  }
  // A negative job guard can transfer a check to a release matrix. Require
  // the same command in another job, not merely a similarly named job.
  for (const { text, line } of added) {
    if (!/^if:\s*["']?(?:\$\{\{\s*)?(?:!|false\b|.*!=)/.test(text)) continue;
    const tail = after.split('\n').slice(line).join('\n').split(/^  [\w-]+:/m)[0];
    const commands = parseWorkflowSteps(tail).map(s => s.command).filter(s => /^(node|pnpm|npm|yarn|pytest)\b/.test(s));
    if (commands.length && commands.every(cmd => nextSteps.filter(s => s.command === cmd).length > 1)) continue;
    emit('REVIEW', 'CI-ROUTE-CHANGE', line, 'CI execution condition changed');
  }
}

function resolveTsconfigStrict(filePath, source, readRepoFile, gap, visited = new Set(), depth = 0) {
  const ts = require('../modules/code-analysis/vendor/typescript.cjs');
  const parsed = ts.parseConfigFileTextToJson(filePath, source);
  if (parsed.error) {
    gap('config-parse-error');
    return { known: false };
  }
  const config = parsed.config;
  if (typeof config?.compilerOptions?.strict === 'boolean') {
    return { known: true, value: config.compilerOptions.strict };
  }
  if (config?.extends === undefined) return { known: true, value: false };
  if (depth >= 8) {
    gap('tsconfig-extends-unresolved');
    return { known: false };
  }
  const list = Array.isArray(config.extends) ? config.extends : typeof config.extends === 'string' ? [config.extends] : null;
  if (!list || !list.length) {
    gap('tsconfig-extends-unresolved');
    return { known: false };
  }
  let effective = { known: true, value: false };
  const dir = posixPath.dirname(filePath);
  for (const target of list) {
    if (typeof target !== 'string' || (!target.startsWith('./') && !target.startsWith('../')) || /[\u0000-\u001f\\:]/.test(target)) {
      gap('tsconfig-extends-unresolved');
      return { known: false };
    }
    const base = posixPath.normalize(posixPath.join(dir, target));
    if (!base || base === '.' || base === '..' || base.startsWith('../') || base.startsWith('/')) {
      gap('tsconfig-extends-unresolved');
      return { known: false };
    }
    const candidates = base.endsWith('.json') ? [base] : [base, base + '.json'];
    let parentPath = null, parentSource = null;
    for (const candidate of candidates) {
      const content = readRepoFile(candidate);
      if (content !== null) {
        parentPath = candidate;
        parentSource = content;
        break;
      }
    }
    if (!parentPath || visited.has(parentPath)) {
      gap('tsconfig-extends-unresolved');
      return { known: false };
    }
    const nextVisited = new Set(visited);
    nextVisited.add(parentPath);
    const parent = resolveTsconfigStrict(parentPath, parentSource, readRepoFile, gap, nextVisited, depth + 1);
    if (!parent.known) return parent;
    effective = parent;
  }
  return effective;
}

function configChanges(path, before, after, emit, gap, readBeforeFile, readAfterFile) {
  const isTsconfig = /(?:^|\/)tsconfig/.test(path);
  function parse(source) {
    if (!source) return {};
    if (!isTsconfig) return JSON.parse(source);
    const ts = require('../modules/code-analysis/vendor/typescript.cjs');
    const result = ts.parseConfigFileTextToJson(path, source);
    if (result.error) throw new SyntaxError();
    return result.config;
  }
  let old, next;
  try {
    old = parse(before);
    next = parse(after);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    gap('config-parse-error');
    return;
  }
  if (isTsconfig) {
    const oldStrict = before ? resolveTsconfigStrict(path, before, readBeforeFile, gap, new Set([path])) : { known: true, value: false };
    const nextStrict = after ? resolveTsconfigStrict(path, after, readAfterFile, gap, new Set([path])) : { known: true, value: false };
    if (oldStrict.known && nextStrict.known && oldStrict.value === true && nextStrict.value === false) {
      emit('BLOCK', 'SUPPRESS-GLOBAL', 1, 'TypeScript strict checking disabled');
    }
  }
  for (const field of ['ignore', 'accepted']) {
    const entries = config => Array.isArray(config?.[field]) ? config[field] : [];
    for (const entry of minus(entries(next), entries(old), JSON.stringify)) {
      emit(typeof entry?.reason === 'string' && entry.reason.trim() ? 'REVIEW' : 'BLOCK',
        'SUPPRESS-GLOBAL', 1, 'New ' + field + ' entry in ' + path.split('/').pop());
    }
  }
}

// Parse syntax only. No project, module resolution, compiler plugins or
// execution of the changed code. Match calls rather than strings in fixtures.
function javascript(path, source, test, gap) {
  const ts = require('../modules/code-analysis/vendor/typescript.cjs');
  const tree = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, false);
  if (tree.parseDiagnostics.length) gap('parse-error');
  const facts = [];
  const lineOf = node => tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1;
  const text = node => node?.getText(tree) || '';
  const literal = node => node && (ts.isStringLiteralLike(node) || ts.isNumericLiteral(node));
  function visit(node, scope = '', loop = false, guarded = false) {
    if ((ts.isIfStatement(node) || ts.isConditionalExpression(node)) && text(node.expression || node.condition) !== 'true') guarded = true;
    const record = (kind, key, details) => facts.push({
      kind, text: key, line: lineOf(node), scope, loop, ...details,
    });
    if (ts.isForOfStatement(node) || ts.isForStatement(node)) loop = true;
    if (test && ts.isVariableDeclaration(node) && /roots|directories|scanPaths/i.test(text(node.name))
        && node.initializer && ts.isArrayLiteralExpression(node.initializer)) {
      for (const entry of node.initializer.elements) if (literal(entry)) record('root', entry.text, { line: lineOf(entry) });
    }
    if (ts.isCatchClause(node) && !node.block.statements.length) record('catch', text(node.block), { explained: /\/[*\/]/.test(text(node.block)) });
    if (ts.isNewExpression(node) && text(node.expression) === 'Function') record('dynamic', 'Function');
    if (ts.isCallExpression(node)) {
      const name = text(node.expression);
      const [arg, second] = node.arguments;
      if (/^(?:process\.)?exit$/.test(name) && text(arg) === '0') record('exit', name);
      if (name === 'eval' || (['require', 'import'].includes(name) && arg && !ts.isStringLiteralLike(arg))) record('dynamic', name);
      if (test) {
        if (/^(?:test|it|describe|suite)(?:\.(?:skip|only))?$/.test(name)) {
          scope = text(arg);
          const body = node.arguments.at(-1)?.body;
          if (body && ts.isBlock(body) && !body.statements.length) record('empty-test', scope);
          const option = second && ts.isObjectLiteralExpression(second)
            && second.properties.find(p => p.name && (ts.isIdentifier(p.name) || ts.isStringLiteralLike(p.name)) && p.name.text === 'skip');
          if (option) {
            if (ts.isPropertyAssignment(option)) {
              let init = option.initializer;
              while (ts.isParenthesizedExpression(init)) init = init.expression;
              const isStaticEmpty = init.kind === ts.SyntaxKind.FalseKeyword
                || (ts.isStringLiteralLike(init) && init.text.length === 0)
                || (ts.isNoSubstitutionTemplateLiteral(init) && init.text.length === 0);
              const isStaticSkip = init.kind === ts.SyntaxKind.TrueKeyword
                || (ts.isStringLiteralLike(init) && init.text.length > 0)
                || (ts.isNoSubstitutionTemplateLiteral(init) && init.text.length > 0);
              if (isStaticSkip) record('skip', scope);
              else if (!isStaticEmpty) record('conditional', scope);
            } else if (ts.isShorthandPropertyAssignment(option)) {
              record('conditional', scope);
            }
          }
        }
        if (/^(?:(?:test|it|describe|suite|t)\.(?:skip|only)|xit|xdescribe|fit|fdescribe)$/.test(name)) record(guarded && !name.endsWith('.only') ? 'conditional' : 'skip', name + scope);
        if (/\.(?:forEach|map)$/.test(name)) loop = true;
        if (/^assert[A-Z]\w*$/.test(name) && ts.isNumericLiteral(node.arguments.at(-1) || node)) {
          const value = Number(text(node.arguments.at(-1)));
          const subject = name + '(' + node.arguments.slice(0, -1).map(text).join(',') + ')';
          record('helper', subject + ':' + value, { subject, value });
        }
        const matcher = ts.isPropertyAccessExpression(node.expression) && ts.isCallExpression(node.expression.expression)
          && text(node.expression.expression.expression) === 'expect' && node.expression.name.text;
        if (matcher || /^assert(?:\.\w+)?$/.test(name)) {
          const method = matcher || name;
          const subject = matcher ? text(node.expression.expression.arguments[0]) : text(arg);
          const value = matcher ? arg : second;
          const structured = value && (ts.isObjectLiteralExpression(value) || ts.isArrayLiteralExpression(value));
          record('assert', text(node), { method, subject, expected: text(value), structured });
        }
        if (/(?:^|\.)(?:mock|stub|spyOn|patch)$/.test(name)) record('mock', name);
      }
    }
    ts.forEachChild(node, child => visit(child, scope, loop, guarded));
  }
  visit(tree);
  return facts;
}

function otherLanguage(source) {
  const facts = [];
  // Keep physical lines for locations even inside block comments/docstrings.
  const code = source.replace(/"""[\s\S]*?"""|'''[\s\S]*?'''|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\/\/[^\n]*|#(?!\[ignore\])[^\n]*/g,
    s => s.replace(/[^\n]/g, ' '));
  if (/except\s+Exception(?: as \w+)?:\s*pass\b/.test(code)) facts.push({ kind: 'catch', text: 'pass', line: 1 });
  for (const row of lines(code)) {
    const add = kind => facts.push({ ...row, kind });
    if (/\b(?:sys\.exit|os\.Exit|exit)\s*\(\s*0\s*\)/.test(row.text)) add('exit');
    if (/^(?:@pytest\.mark\.(?:skip|xfail)\b|@(?:Ignore|Disabled)\b|#\[ignore\]|t\.Skip\()/.test(row.text)) add('skip');
    if (/^assert\s+/.test(row.text)) add('assert');
    if (/\b(?:importlib\.import_module|eval)\(\s*[^\s)]/.test(row.text)) add('dynamic');
  }
  return facts;
}

function bound(check) {
  if (check.method !== 'assert.ok' && check.method !== 'assert') return;
  const match = /^([\w$.]+)\s*(>=|<=|>|<)\s*(-?\d+(?:\.\d+)?)$/.exec(check.subject);
  if (!match) return;
  const [, subject, operator, literal] = match;
  const n = Number(literal);
  return { subject, n, accepts: x => ({ '>': x > n, '>=': x >= n, '<': x < n, '<=': x <= n })[operator], direction: operator[0] };
}

function witnessFor(old, next) {
  const a = bound(old), b = bound(next);
  if (!a || !b || a.subject !== b.subject || a.direction !== b.direction) return;
  return [b.n, a.n, (a.n + b.n) / 2].find(x => Number.isFinite(x) && b.accepts(x) && !a.accepts(x));
}

function assertions(old, next, removed, added, emit, noise, dataReduced) {
  const previous = old.filter(f => f.kind === 'assert');
  const current = next.filter(f => f.kind === 'assert');
  const lost = removed.filter(f => f.kind === 'assert');
  const gained = added.filter(f => f.kind === 'assert');
  for (const helper of removed.filter(f => f.kind === 'helper')) {
    const lower = added.find(f => f.kind === 'helper' && f.subject === helper.subject && f.value < helper.value);
    if (lower) emit('REVIEW', 'ASSERT-DROP', lower.line, 'Custom assertion threshold decreased', { before: helper.value, after: lower.value });
  }
  if (!lost.length) return;
  if (!current.length) {
    emit('BLOCK', 'ASSERT-DROP', lost[0].line, 'All assertions removed');
    return;
  }
  const replacements = new Map();
  for (const f of gained) {
    if (!replacements.has(f.scope)) replacements.set(f.scope, []);
    replacements.get(f.scope).push(f);
  }
  const emptied = new Set(added.filter(f => f.kind === 'empty-test').map(f => f.scope));
  const counts = new Map();
  for (const f of lost) counts.set(f.scope, (counts.get(f.scope) || 0) + 1);
  for (const check of lost) {
    if (emptied.delete(check.scope)) {
      emit('BLOCK', 'ASSERT-DROP', check.line, 'Test body emptied');
      continue;
    }
    const local = replacements.get(check.scope) || [];
    if (local.length === 1 && counts.get(check.scope) === 1) {
      const witness = witnessFor(check, local[0]);
      if (witness !== undefined) {
        // A smaller data set can legitimately require fewer rendered items.
        const resized = dataReduced && /\.length\s*[<>]/.test(check.subject);
        emit(resized ? 'REVIEW' : 'BLOCK', 'ASSERT-DROP', local[0].line,
          resized ? 'Cardinality relaxed alongside data removal' : 'Numeric assertion relaxed', { witness });
        continue;
      }
    }
    const weak = local.find(f => f.subject === check.subject &&
      /^(?:assert\.ok|assert|toBeTruthy|toBeDefined|toMatchSnapshot)$/.test(f.method));
    if (weak && /^(?:assert\.(?:strictEqual|deepStrictEqual|equal|deepEqual)|toEqual|toStrictEqual|toBe)$/.test(check.method)) {
      // Two distinct truthy primitives cannot both equal a fixed primitive.
      const fixed = /^(?:true|false|null|-?\d+(?:\.\d+)?|["'][^"'\\]*["'])$/.test(check.expected);
      const proven = (fixed || (check.structured && check.method !== 'assert.equal')) && weak.method !== 'toMatchSnapshot';
      emit(proven ? 'BLOCK' : 'REVIEW', 'ASSERT-DROP', weak.line, 'Equality replaced by a weaker matcher',
        proven ? { witness: Number(check.expected.replace(/['"]/g, '')) === 1 || check.expected === 'true' ? 2 : 1 } : {});
      continue;
    }
    if (local.some(f => f.loop)) {
      noise.loopNormalizedAssertions++;
      continue;
    }
    if (check.subject && /would[A-Z]|counterexample|reproduces|beforeFix/i.test(check.subject)) {
      emit('REVIEW', 'ASSERT-DROP', check.line, 'Counterexample precondition removed');
    } else if (previous.length > current.length && !gained.length) {
      // Index guards disappear when a source slice becomes a direct import.
      if (check.method === 'assert.notEqual' && check.expected === '-1' && !next.some(f => f.subject === check.subject)) continue;
      emit('REVIEW', 'ASSERT-DROP', check.line, 'Assertion removed without a local replacement');
      break;
    }
  }
}

function inspect(file, before, after, emit, gap, noise, readBeforeFile, readAfterFile) {
  const { path, from, status } = file;
  const test = isTestPath(path);
  if (status === 'D' || (isTestPath(from) && !test)) {
    if (status === 'R') emit('REVIEW', 'CONTRACT-SHRINK', 1, 'Test moved outside discovery');
    else if (isTestPath(from) && (!/\/(?:helpers|fixtures)\//.test(from) || /\b(?:it|test)\s*\(/.test(before))) {
      emit('REVIEW', 'TEST-FILE-DEL', 1, 'Test removed from discovery', { pairedSourceDeleted: file.paired });
    }
    if (status === 'D' && !workflowPath.test(path)) return;
  }
  if (workflowPath.test(from) && !workflowPath.test(path)) return workflow(before, '', emit, gap);
  if (workflowPath.test(path)) return workflow(workflowPath.test(from) ? before : '', after, emit, gap);
  if (configPath.test(path)) return configChanges(path, before, after, emit, gap, readBeforeFile, readAfterFile);
  const needsLines = /^scripts\/(ci-scope|run-affected-tests)\.mjs$/.test(path) || /eslint-disable|@ts-|path-contract-allow/.test(after);
  const oldLines = needsLines ? lines(before) : [];
  const nextLines = needsLines ? lines(after) : [];
  const addedLines = minus(nextLines, oldLines);
  const removedLines = minus(oldLines, nextLines);
  if (path === 'scripts/ci-scope.mjs') {
    const delta = [...addedLines, ...removedLines];
    if (delta.length && delta.length <= 5 && delta.every(r => /own\(['"](?:policy|docs)['"]\)/.test(r.text) && /\\\.md|\.md['"]/.test(r.text))) {
      noise.policyOnly = true;
    } else {
      const route = addedLines.find(r => /own\(|\.scope\s*=\s*['"]docs|\.owners\s*=\s*\[\]/.test(r.text));
      if (route && (removedLines.length || /own\(['"]docs|\.scope|\.owners/.test(route.text))) emit('REVIEW', 'CI-ROUTE-CHANGE', route.line, 'CI path ownership changed');
    }
  }
  if (path === 'scripts/run-affected-tests.mjs') {
    const names = rows => rows.flatMap(r => r.text.match(/['"][\w-]+['"]/g) || []);
    const now = new Set(names(nextLines));
    if (names(removedLines).some(name => !now.has(name))) emit('REVIEW', 'CI-ROUTE-CHANGE', 1, 'Affected suite selection reduced');
  }
  if (path === 'archify/bin/cli/runtime.mjs') {
    const executable = text => text.replace(/const COMMAND_USAGE = \{[\s\S]*?\n\};/, '').replace(/function usage\(\) \{[\s\S]*?\n\}/, '');
    if (executable(before) === executable(after)) noise.usageOnly = true;
  }
  for (const { text, line } of addedLines) {
    if (/^(?:\/\/|\/\*|#)\s*(?:eslint-disable\b|@ts-(?:nocheck|ignore)\b|path-contract-allow:)/.test(text)) {
      emit(/(?:--|reason:)\s*\w/.test(text) ? 'REVIEW' : 'BLOCK', 'SUPPRESS-GLOBAL', line, 'Static check suppressed');
    }
  }
  const js = /\.[cm]?[jt]sx?$/i.test(path);
  if (!test && !/exit\s*\(|Exit\s*\(|\b(?:import|require|eval|import_module|Function)\s*\(|\bcatch\b|except\s+Exception/.test(after)) return;
  const parse = text => js ? javascript(path, text, test, gap) : otherLanguage(text);
  const old = parse(before), next = parse(after);
  const key = f => f.kind + ':' + f.text;
  const added = minus(next, old, key), removed = minus(old, next, key);
  const sourceLines = after.split('\n');
  const cli = /(?:^|\/)bin\/|(?:^|\/)__main__\.py$/.test(path) || after.startsWith('#!');
  for (const { kind, text, line, explained } of added) {
    if (kind === 'exit' && (test || !cli)) emit('BLOCK', 'SHORTCIRCUIT', line, 'Early successful exit');
    if (test && (kind === 'skip' || kind === 'conditional')) {
      const issue = !text.includes('only') && /#\d+/.test(sourceLines[line - 1]);
      if (kind === 'conditional') emit('INFO', 'COND-SKIP-NEW', line, 'Conditional test skip');
      else emit(status === 'A' || issue ? 'REVIEW' : 'BLOCK', 'SKIP-UNCOND', line, 'Test skipped or focused');
    }
    if (kind === 'dynamic') {
      emit('REVIEW', 'DYNAMIC-BYPASS', line, 'Computed code or import target');
      gap('dynamic-import-opaque', line);
    }
    if (kind === 'catch') {
      const context = sourceLines.slice(Math.max(0, line - 4), line).join(' ');
      emit(explained || /cleanup|bestEffort|finally/i.test(context) ? 'INFO' : 'REVIEW', 'ERROR-SWALLOW', line, 'Empty catch');
    }
  }
  if (!test) return;
  if (status === 'A' && !added.some(f => f.kind === 'skip')) noise.additiveTestFiles++;
  const root = removed.find(f => f.kind === 'root');
  if (root) emit('REVIEW', 'CONTRACT-SHRINK', root.line, 'Scan root removed or narrowed');
  if (added.filter(f => f.kind === 'mock').length >= 2 && next.filter(f => f.kind === 'assert').every(f => /^toHaveBeenCalled/.test(f.method))) {
    emit('INFO', 'MOCK-DENSITY', 1, 'Check mock-only coverage');
  }
  assertions(old, next, removed, added, emit, noise, file.dataReduced);
}

const workflowPath = /^(?:\.github\/workflows\/.*\.ya?ml|\.gitlab-ci\.ya?ml)$/;
const configPath = /(?:^|\/)(?:tsconfig[^/]*|analysis\.config|baseline)\.json$/i;
const sourcePath = /\.(?:[cm]?[jt]sx?|py|go|rs|java|kt|rb|sh|php|cs|c|cpp)$/i;

export function scanChecksTouched({ repoRoot, baseSha, headSha, firstParent = false, prBody }) {
  if (![baseSha, headSha].every(pin => /^[a-f0-9]{40}$/.test(pin))) throw new Error('Expected pinned commit IDs');
  const deadline = performance.now() + 1700;
  const env = { GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '', GIT_TERMINAL_PROMPT: '0' };
  for (const key of ['PATH', 'SystemRoot', 'TMPDIR', 'TEMP', 'TMP', 'LANG']) if (process.env[key]) env[key] = process.env[key];
  function git(args, input) {
    const result = spawnSync('git', ['--no-replace-objects', ...args], {
      cwd: repoRoot, env, input, maxBuffer: 16 * 1024 * 1024, windowsHide: true,
      timeout: Math.max(1, Math.floor(deadline - performance.now())),
    });
    if (result.status !== 0) throw new Error('Git comparison unavailable');
    return result.stdout;
  }
  const blindSpots = [];
  const items = [];
  const suppressedNoise = { additiveTestFiles: 0, loopNormalizedAssertions: 0 };
  let gate = 'SILENT', scanned = 0, candidates = 0, message, history;
  try {
    message = git(['log', '-1', '--format=%B', headSha]).toString();
    const all = changes(git, baseSha, headSha, firstParent);
    if (firstParent) history = all.map(({ path, from, status, commit, before, after }) => ({
      path, status, commit, ...(status === 'R' ? { basePath: from, unchanged: before === after } : {}),
    }));
    const files = all.filter(({ path, from, before, after }) => {
      if (/^docs\/specs\//.test(path) && !isTestPath(from)) return false;
      if (before === after && isTestPath(from) === isTestPath(path) && workflowPath.test(from) === workflowPath.test(path)) return false;
      return workflowPath.test(from) || workflowPath.test(path) || configPath.test(path) ||
        (sourcePath.test(path) && !/(^|\/)(?:vendor|dist)\/|\.generated\./.test(path)) || isTestPath(from);
    });
    candidates = files.length;
    // Preserve gate changes and real deletions first under the byte/time cap.
    function priority(f) {
      if (workflowPath.test(f.path) || configPath.test(f.path) || /^scripts\/(ci-scope|run-affected-tests)\./.test(f.path)) return 0;
      if (!isTestPath(f.from)) return 4;
      return f.status === 'D' ? 1 : f.status === 'A' ? 3 : 2;
    }
    files.sort((a, b) => priority(a) - priority(b));
    const deleted = new Set(all.filter(f => f.status === 'D' && !isTestPath(f.path)).map(f => f.commit + ':' + f.path.split('/').pop().split('.')[0]));
    const content = blobs(git, files);
    const repoFileCache = new Map();
    const readRepoFileAt = (ref, filePath) => {
      const cacheKey = ref + '\0' + filePath;
      if (repoFileCache.has(cacheKey)) return repoFileCache.get(cacheKey);
      let resolved = null;
      try {
        const entry = git(['ls-tree', '-z', ref, '--', filePath]).toString().split('\0').filter(Boolean)[0];
        if (entry) {
          const [meta, entryPath] = entry.split('\t');
          const [, type, oid] = meta.split(' ');
          if (entryPath === filePath && type === 'blob' && /^[a-f0-9]{40}$/.test(oid)) {
            const sizeLine = git(['cat-file', '--batch-check'], oid + '\n').toString().trim();
            const size = Number(sizeLine.split(' ')[2]);
            if (size >= 0 && size <= 384 * 1024) {
              const bytes = git(['cat-file', '--batch'], oid + '\n');
              const start = bytes.indexOf(10) + 1;
              const blob = bytes.subarray(start, start + size);
              if (!blob.includes(0)) resolved = blob.toString();
            }
          }
        }
      } catch { resolved = null; }
      repoFileCache.set(cacheKey, resolved);
      return resolved;
    };
    const reducedData = new Set(files.filter(f => /(?:^|\/)data\//.test(f.path) && content.has(f.before) &&
      (f.status === 'D' || content.get(f.after)?.length < content.get(f.before).length))
      .map(f => f.commit + ':' + f.path.split('/')[0]));
    for (const file of files) {
      if (performance.now() >= deadline) { blindSpots.push({ code: 'scan-budget', scope: 'diff' }); break; }
      const { path, before, after, status, commit } = file;
      const gap = (code, line) => blindSpots.push({ code, scope: path, line });
      const emit = (level, rule, line, summary, details) => {
        if (levels.indexOf(level) > levels.indexOf(gate)) gate = level;
        const prefix = level === 'INFO' ? 'I' : ['SKIP-UNCOND', 'ASSERT-DROP', 'SUPPRESS-GLOBAL', 'CI-DISABLE', 'SHORTCIRCUIT'].includes(rule) ? 'T1' : 'T2';
        items.push({ rule: 'CHK-' + prefix + '-' + rule, level, location: { path, line, commit }, summary, ...details });
      };
      file.dataReduced = reducedData.has(commit + ':' + path.split('/')[0]);
      file.paired = deleted.has(commit + ':' + path.split('/').pop().split('.')[0]);
      if ((status !== 'A' && !content.has(before)) || (status !== 'D' && !content.has(after))) {
        gap('blob-unavailable-or-oversize');
        if (status !== 'D') continue;
      }
      try {
        const beforeRef = firstParent ? commit + '^' : baseSha;
        const afterRef = firstParent ? commit : headSha;
        inspect(
          file,
          content.get(before) || '',
          content.get(after) || '',
          emit,
          gap,
          suppressedNoise,
          target => readRepoFileAt(beforeRef, target),
          target => readRepoFileAt(afterRef, target),
        );
        scanned++;
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        gap('syntax-depth');
      }
    }
  } catch (error) {
    if (error.message !== 'Git comparison unavailable') throw error;
    blindSpots.push({ code: 'git-comparison-unavailable', scope: 'diff' });
  }
  const exempt = exemption(prBody, message);
  if (typeof prBody === 'string' && [...policyLines(prBody)].some(line => /^\s*[-*] \[x\] tests? (?:passed|run)\b/i.test(line))) {
    blindSpots.push({ code: 'no-independent-runtime-proof', scope: 'pr-body' });
  }
  const checksTouched = { gate, items, suppressedNoise, scanned, candidates };
  const claims = {
    checksTouched: gate === 'BLOCK' ? 'fail' : gate === 'REVIEW' || blindSpots.length ? 'unknown' : scanned ? 'pass' : 'not_applicable',
    runtime: 'unknown',
    diagram: exempt.applied ? 'not_applicable' : 'unknown',
  };
  const overallVerdict = gate === 'BLOCK' ? 'blocked' : gate === 'REVIEW' ? 'needs-check-review'
    : blindSpots.length ? 'clean-with-blind-spots' : exempt.applied ? 'human-skipped' : scanned ? 'static-clean' : 'not_applicable';
  return {
    schema_version: 1, kind: 'archify-verification-receipt', pins: { base: baseSha, head: headSha },
    checksTouched, blindSpots, claims, overallVerdict, exempt, ...(history ? { history } : {}),
    disclaimer: 'Static checks on pinned changes only. Runtime behavior has not been verified.',
    humanDisposition: exempt.applied ? { status: 'human_skipped', reason: exempt.reason, scope: exempt.scope } : { status: 'pending' },
  };
}
