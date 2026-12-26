import { architectureDeltaChangeRows } from '../../../archify/delta/architecture-delta.mjs';
import { validateArtifactHtmlUrl, validateArtifactName } from '../../../archify/shared/github-artifacts.mjs';
import { escapeHtml, renderImage } from '../../../archify/shared/markdown.mjs';

// Even inside a Markdown table or an HTML details block, authored strings
// must not produce links, mentions, raw HTML, or additional table rows.
function code(value) {
  const text = String(value).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ');
  const short = text.length > 140 ? text.slice(0, 139) + '…' : text;
  return `<code>${escapeHtml(short).replace(/[@#|`\[\]!*_~\\]/g, c => `&#${c.charCodeAt(0)};`)}</code>`;
}

function findings(check) {
  const lines = check.drift.map(reason => `- **Drift** · ${reason}`);
  if (check.failure) {
    lines.push(`- **${check.failure.command} failed** during ${code(check.failure.stage)}`);
    for (const { code: rule, side, path } of check.failure.diagnostics.slice(0, 3)) {
      lines.push(`  - ${code(rule)} ${code([side, path].filter(Boolean).join(' ') || 'input')}`);
    }
  }
  return lines.length ? [...lines, ''] : [];
}

function comparison(result) {
  const { summary, validation, proofLevel, artifact } = result;
  const { components: c, connections: e, boundaries: b } = summary;
  const rows = architectureDeltaChangeRows(result);
  const counts = ['semantic', 'topology', 'geometry', 'scope', 'evidence'].map(kind =>
    `${kind} **${rows.filter(row => row.classifications.includes(kind)).length}**`);
  const lines = [
    '| Element | + Added | ~ Changed | − Removed | Geometry only | Evidence only |',
    '| :-- | --: | --: | --: | :-- | :-- |',
    `| Components | ${c.added} | ${c.changed} | ${c.removed} | ${c.moved} moved | ${c.evidenceChanged} |`,
    `| Connections | ${e.added} | ${e.changed} | ${e.removed} | ${e.rerouted} rerouted | — |`,
    `| Boundaries | ${b.added} | ${b.changed} | ${b.removed} | ${b.geometryChanged} resized | — |`, '',
    counts.join(' · ') + ' (categories can overlap)',
    '', `Presentation ${summary.presentationChanged ? 'changed' : 'unchanged'} · Provenance ${summary.provenanceChanged ? 'changed' : 'unchanged'}`, '',
  ];
  if (rows.length) {
    lines.push(`<details><summary>${rows.length} authored changes</summary>`, '',
      '| Subject | Change | Classification | Fields |', '| :-- | :-- | :-- | :-- |');
    for (const row of rows.slice(0, 25)) {
      const subject = `${row.kind} ${code(row.id)}`;
      const fields = row.changedFields.length ? code(row.changedFields.join(', ')) : '—';
      lines.push(`| ${subject} | ${row.status} | ${row.classifications.join(', ')} | ${fields} |`);
    }
    if (rows.length > 25) lines.push('', 'Showing the first 25 changes. See the JSON receipt for all changes.');
    lines.push('', '</details>', '');
  }
  lines.push(`**Verification** · ${validation.checksPassed}/${validation.checkCount} checks · ${proofLevel} · HTML SHA-256 ${code(artifact.sha256.slice(0, 12))}`, '');
  return lines;
}

function diagramSection(diagram, { preview, preset }) {
  const { basePath, headPath, comparison: result, svg } = diagram;
  const title = basePath && headPath && basePath !== headPath ? `${code(basePath)} → ${code(headPath)}` : code(headPath || basePath);
  const lines = [`### ${title}`, '', ...findings(diagram)];
  if (result) lines.push(...comparison(result), `Open ${code(diagram.html)} to switch between Before, Delta and After.`, '');
  if (!basePath) lines.push('New diagram. No base snapshot is available.', '');
  const url = output => output && (preview ? `${preview}/${output.path}` : output.path);
  if (svg.light || svg.dark) {
    const image = renderImage({ platform: 'github', light: url(svg.light), dark: url(svg.dark), alt: 'Head architecture' });
    const caption = `Head architecture · ${preset} · Camo checks passed`;
    if (preview) lines.push(caption, '', image, '');
    else lines.push(`<details><summary>${caption}</summary>`, '',
      'The SVGs are local artifacts. To embed them, place this markup next to the hosted files.', '',
      '```markdown', image, '```', '', '</details>', '');
  }
  return lines.join('\n');
}

function analysisSection(analysis) {
  const { scope, language, changedSources, before, after, comparison, componentDrift, impact } = analysis;
  const lines = [`### Code Analysis · ${code(scope)} (${language})`, '', ...findings(analysis)];
  if (analysis.failure) return lines.join('\n');
  lines.push(
    '| Changed sources | Dependencies | Functions | New findings | No longer detected |',
    '| --: | --: | --: | --: | --: |',
    `| ${changedSources} | ${before.dependencies} → ${after.dependencies} | ${before.functions} → ${after.functions} | ${comparison.new} | ${comparison.notDetected} |`, '',
    `Static comparison · ${analysis.coverage.files.analyzed} files analyzed at head · ${analysis.coverage.files.parseErrors.length} parse failures · PR impact coverage ${impact.status}`, '');
  if (componentDrift) {
    const { summary, coverage, edges } = componentDrift;
    lines.push(`Component mapping · ${coverage.head.mappedComponents} mapped at head · ${summary.newUndeclared} new undeclared · ${summary.newDeclared} new declared · ${summary.inconclusive} inconclusive`, '');
    for (const edge of edges.slice(0, 5)) lines.push(`- ${code(edge.from)} → ${code(edge.to)} · ${edge.state}`);
    lines.push('');
  }
  lines.push('<details><summary>PR findings and head hotspots</summary>', '');
  for (const { kind, from, to } of impact.dependencies.slice(0, 5)) {
    lines.push(`- ${kind} · ${code(from)} → ${code(to)}`);
  }
  for (const fn of impact.complexity.slice(0, 5)) {
    lines.push(`- Cyclomatic complexity · ${code(fn.path)} · ${code(fn.name)} · ${fn.before ?? 'new'} → ${fn.after}`);
  }
  for (const lead of analysis.leads) lines.push(`- ${lead.severity} · ${code(lead.code)} · ${code(lead.where)}`);
  for (const item of analysis.regressions.slice(0, 10)) {
    lines.push(`- Gate · ${item.severity} · ${code(item.code)} · ${code(item.id)}`);
  }
  lines.push('', 'Head context, ranked by Archify', '');
  for (const h of analysis.hotspots.slice(0, 3)) lines.push(`- ${code(h.id)} · ${h.loc} LOC · fan-in ${h.fanIn} · fan-out ${h.fanOut}`);
  if (!analysis.hotspots.length) lines.push('No connected module hotspots reported.');
  lines.push('', '</details>', '');
  return lines.join('\n');
}

function prArtifactsSection(prArtifacts, target) {
  if (!Array.isArray(prArtifacts) || !prArtifacts.length || !target) return '';
  const items = [];
  for (const item of prArtifacts) {
    const nameCheck = validateArtifactName(item?.name);
    const safeUrl = validateArtifactHtmlUrl(item?.htmlUrl, target);
    if (!nameCheck.ok || !safeUrl) continue;
    const fileNote = typeof item.path === 'string' && /^delta(?:-\d+)?\.html$/.test(item.path)
      ? ` · ${code(item.path)}`
      : '';
    items.push(`- [\`${nameCheck.name}\`](${safeUrl})${fileNote}`);
  }
  if (!items.length) return '';
  return [
    '### Interactive Delta Review',
    '',
    'Inspect Before / Delta / After views directly in GitHub to verify structural changes (components, connections, and boundaries):',
    '',
    ...items,
    '',
    '<sub>Requires the GitHub Pull Request Artifacts preview.</sub>',
    '',
  ].join('\n');
}

export function renderReport(report, config, runUrl, options = {}) {
  const { diagrams, analysis, pins, hasChanges, driftStatus, archifyVersion } = report;
  const badge = {
    'clean-with-blind-spots': '⚠️ Unverified gaps', 'needs-check-review': '⚠️ Checks need review',
    clean: '✅ Clean', drift: '⚠️ Drift', skipped: '➖ Skipped', error: '❌ Error' }[driftStatus];
  const lines = [config.marker, '## Archify · Architecture diff & drift guard', '',
    '| Changes | Drift guard | Diagrams | Changed sources |', '| :-- | :-- | --: | --: |',
    `| ${hasChanges ? 'Changed' : 'No changes'} | **${badge}** · ${config.strict ? 'strict' : 'advisory'} | ${diagrams.length} | ${analysis?.changedSources ?? '—'} |`, ''];
  if (pins) lines.push(`Git ${code(pins.base.slice(0, 12))} → ${code(pins.head.slice(0, 12))}`, '');
  const { claims, checksTouched, blindSpots, humanDisposition } = report;
  lines.push('| Diagrams | Code Analysis | Checks Touched | Runtime |', '| :-- | :-- | :-- | :-- |',
    `| ${claims.diagram} | ${claims.analysis} | ${claims.checksTouched} | ${claims.runtime} |`, '');
  if (checksTouched?.items.length) {
    lines.push(`<details><summary>Checks Touched · ${checksTouched.gate}</summary>`, '');
    for (const { location, level, summary, witness } of checksTouched.items.slice(0, 12)) {
      lines.push(`- **${level}** · ${summary} · ${code(location.path + ':' + location.line)}` +
        (witness === undefined ? '' : ` · witness ${code(witness)}`));
    }
    lines.push('', '</details>', '');
  }
  if (blindSpots.length) lines.push('**Blind Spots**', '',
    ...blindSpots.slice(0, 8).map(gap => `- ${code(gap.code)} · ${code(gap.scope)}`), '');
  if (humanDisposition?.status === 'human_skipped') lines.push('Diagram skipped by request (diagram-only).', '');
  if (config.scope && !analysis) lines.push(`No changed ${config.language} sources under ${code(config.scope)}.`, '');
  if (!diagrams.length && !config.scope && humanDisposition?.status !== 'human_skipped') lines.push('No changed Architecture JSON files detected.', '');
  const sections = diagrams.map(diagram => diagramSection(diagram, config));
  if (analysis) sections.unshift(analysisSection(analysis));
  const artifactsBlock = prArtifactsSection(report.prArtifacts, options.prArtifactTarget);
  if (artifactsBlock) sections.unshift(artifactsBlock);
  for (const section of sections) {
    if (lines.join('\n').length + section.length > 58_000) {
      lines.push('Additional details omitted to fit GitHub. See the complete JSON receipt.', '');
      break;
    }
    lines.push(section);
  }
  lines.push('Static comparison only. Runtime behavior has not been verified.', '');
  const credit = report.feedbackLinks ? `[Archify](https://archify.si) ${archifyVersion} · [GitHub](https://github.com/tt-a1i/archify)` : `Archify ${archifyVersion}`;
  lines.push(`${credit} · ${code(config.artifactDir + '/receipt.json')}${runUrl ? ` · [Workflow run](${runUrl})` : ''}`);
  return lines.join('\n');
}
