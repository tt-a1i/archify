import { invalid, object } from './common.mjs';

// Input is a saved GET /repos/{owner}/{repo}/pulls/{number}/comments response,
// or { comments, headCommit?, author? }. Reading it never posts a GitHub comment.
export function parseGithubReview(report, source = {}, facts = null) {
  const comments = Array.isArray(report) ? report : report?.comments;
  if (!Array.isArray(comments)) invalid('GitHub review input must be an exported review-comments array or { comments, headCommit?, author? }.');
  const prefix = Array.isArray(report) ? '' : '/comments';
  const author = source.author || (!Array.isArray(report) && report.author) || null;
  if (author !== null && typeof author !== 'string') invalid('GitHub review author must be a login string.');
  const head = (!Array.isArray(report) && report.headCommit) || null;
  const analyzedHead = facts?.repository?.baseRevision || facts?.repository?.revision || null;
  // Retain original report positions and collect replies from all authors, in report order.
  const roots = new Map(), replies = new Map();
  comments.forEach((comment, index) => {
    if (!object(comment)) invalid('Each GitHub review comment must be an object.', `${prefix}/${index}`);
    const parent = comment.in_reply_to_id;
    if (parent != null) {
      if (!replies.has(parent)) replies.set(parent, []);
      replies.get(parent).push({ id: comment.id, body: comment.body, author: comment.user?.login ?? null, url: comment.html_url ?? null });
    } else if (!author || comment.user?.login === author) roots.set(index, comment);
  });
  const run = { tool: source.tool || author || 'GitHub review', version: null, records: [], files: [], notices: [], suppressed: 0, incomplete: true };
  run.notices.push({ code: 'external/review-scope', message: 'An exported review-comment list is not proof that every file was reviewed; comments remain source claims.' });
  for (const [index, comment] of roots) {
    const pointer = `${prefix}/${index}`;
    if (!['string', 'number'].includes(typeof comment.id) || typeof comment.body !== 'string' || !comment.body.trim()) invalid('Each review comment needs id and non-empty body.', pointer);
    if (comment.path != null && typeof comment.path !== 'string') invalid('Review comment path must be a string or null.', pointer);
    const current = comment.side === 'RIGHT' && !comment.outdated && head && analyzedHead === head && comment.commit_id === head && Number.isInteger(comment.line) && comment.line > 0;
    const start = current && Number.isInteger(comment.start_line) && comment.start_line > 0 && comment.start_line <= comment.line
      ? comment.start_line : comment.line;
    const location = comment.path ? { path: comment.path, noSource: !current, ...(current ? { line: start, endLine: comment.line } : {}) } : null;
    if (comment.path) run.files.push(comment.path);
    run.records.push({
      message: comment.body, ruleId: null, severity: 'warning', originalSeverity: null,
      locations: location ? [location] : [], pointer,
      fingerprint: `github-comment/v1:${comment.id}`,
      origin: {
        commentId: comment.id, ...(comment.html_url ? { url: comment.html_url } : {}),
        ...(comment.user?.login ? { author: comment.user.login } : {}),
        commit: comment.commit_id ?? null, originalCommit: comment.original_commit_id ?? null,
        side: comment.side ?? null, line: comment.line ?? null, originalLine: comment.original_line ?? null,
        startLine: comment.start_line ?? null, ...(comment.outdated != null ? { outdated: comment.outdated } : {}),
        ...(comment.resolved != null ? { resolved: comment.resolved } : {}),
        ...(head ? { headCommit: head } : {}),
        replies: replies.get(comment.id) || [],
      },
      suggestions: [],
    });
  }
  return [run];
}
