import { ActionError } from './inputs.mjs';

const repository = /^[\w-]+\/[\w-][\w.-]*$/;
const server = /^https:\/\/[a-z0-9.-]+(?::\d+)?$/i;

export function runLink(env) {
  const origin = env.GITHUB_SERVER_URL || 'https://github.com';
  if (server.test(origin) && repository.test(env.GITHUB_REPOSITORY) && /^\d+$/.test(env.GITHUB_RUN_ID)) {
    return `${origin}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}`;
  }
  return '';
}

export function commentTarget(config, event, env) {
  const token = env.INPUT_GITHUB_TOKEN ?? env.GITHUB_TOKEN;
  const repo = env.GITHUB_REPOSITORY;
  const pr = event.pull_request;
  if (!config.comment || !token || env.GITHUB_ACTIONS !== 'true' || env.GITHUB_EVENT_NAME !== 'pull_request' ||
      !pr || !repository.test(repo) || pr.head?.repo?.fork !== false || pr.head.repo.full_name !== repo ||
      pr.base?.repo?.full_name !== repo || pr.user?.login === 'dependabot[bot]') return null;
  const number = pr.number ?? event.number;
  if (!Number.isSafeInteger(number) || number < 1) throw new ActionError('Invalid pull request number.');
  const origin = env.GITHUB_SERVER_URL || 'https://github.com';
  const api = env.GITHUB_API_URL || 'https://api.github.com';
  if (!server.test(origin) || api !== (origin === 'https://github.com' ? 'https://api.github.com' : origin + '/api/v3')) {
    throw new ActionError('Unexpected GitHub API origin. Refusing to send credentials.');
  }
  return { api, repo, number, token, marker: config.marker };
}

export async function upsertComment({ api, repo, number, token, marker }, body, { create = true } = {}) {
  const issue = `/issues/${number}/comments`;
  async function request(method, route) {
    try {
      const response = await fetch(`${api}/repos/${repo}${route}`, {
        method, redirect: 'error', signal: AbortSignal.timeout(20_000),
        headers: {
          Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json', 'User-Agent': 'archify-action',
        },
        body: method === 'GET' ? undefined : JSON.stringify({ body }),
      });
      if (response.ok && method === 'GET') return await response.json();
      await response.body?.cancel();
      if (!response.ok) throw new ActionError(`GitHub ${method} returned HTTP ${response.status}. Check pull-requests write permission.`);
    } catch (error) {
      if (error instanceof ActionError) throw error;
      throw new ActionError(`GitHub ${method} failed. Check the API endpoint and network access.`);
    }
  }

  // Never follow arbitrary Link URLs with the token. Search every page before
  // creating a comment and ignore markers copied into a human's comment.
  for (let page = 1; ; page++) {
    const comments = await request('GET', `${issue}?per_page=100&page=${page}`);
    if (!Array.isArray(comments)) throw new ActionError('Unexpected GitHub comments response.');
    const found = comments.find(item => item.user?.login === 'github-actions[bot]' &&
      item.body?.split(/\r?\n/, 1)[0] === marker);
    if (found) {
      if (found.body === body) return 'unchanged';
      if (!Number.isSafeInteger(found.id) || found.id < 1) throw new ActionError('Invalid GitHub comment ID.');
      await request('PATCH', `/issues/comments/${found.id}`);
      return 'updated';
    }
    if (comments.length < 100) break;
  }
  if (!create) return 'skipped';
  await request('POST', issue);
  return 'created';
}
