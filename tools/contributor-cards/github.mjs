import { createHash } from 'node:crypto';
import { DATA_BRANCH, PNG_HEIGHT, PNG_WIDTH, validRepository } from './card.mjs';

export function githubClient(token, repository) {
  validRepository(repository);
  if (!token) throw new Error('GH_TOKEN or GITHUB_TOKEN is required.');
  return async (route, { method = 'GET', body, allow404 = false } = {}) => {
    if (!route.startsWith('/') || route.startsWith('//')) throw new Error('Invalid GitHub route');
    const response = await fetch(`https://api.github.com${route}`, {
      method, headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(30000),
    });
    if (allow404 && response.status === 404) return null;
    if (!response.ok) throw new Error(`GitHub ${method} ${route.split('?')[0]} failed (${response.status})`);
    return response.status === 204 ? null : response.json();
  };
}
const blobSha = bytes => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

export function lookupContributorPage(author, { authorId, authorNodeId, contributors } = {}) {
  const people = Array.isArray(contributors) ? contributors : [];
  const login = author.toLowerCase();
  const byNumericId = Number.isSafeInteger(authorId) && people.find(person => person?.id === authorId);
  // The website's refresh script stores the GraphQL node ID from `gh pr list`.
  const byNodeId = typeof authorNodeId === 'string' && authorNodeId && people.find(person => person?.id === authorNodeId);
  const person = byNumericId || byNodeId || people.find(person =>
    [person?.login, person?.slug].some(value => typeof value === 'string' && value.toLowerCase() === login));
  const slug = person?.slug;
  if (typeof slug === 'string' && /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/.test(slug)) {
    return { found: true, no: person.no, slug, enUrl: `https://archify.si/c/${slug}`, zhUrl: `https://archify.si/zh/c/${slug}` };
  }
  return { found: false, enUrl: 'https://archify.si/contributors', zhUrl: 'https://archify.si/zh/contributors' };
}

export function commentBody(record, imageUrl, cardPage) {
  const paragraphs = [
    `<!-- archify-contributor-card:pr-${record.number} -->\nThanks @${record.author} for contributing to Archify! Your work is now part of the project.`,
    `![Archify contribution card for ${record.author}](${imageUrl})`,
    `[Download your card](${imageUrl})`,
  ];
  if (cardPage?.found) {
    const cardNumber = Number.isSafeInteger(cardPage.no) ? ` (No. ${String(cardPage.no).padStart(4, '0')})` : '';
    paragraphs.push(`Interactive contributor card${cardNumber}: [View & flip your card on archify.si](${cardPage.enUrl}) · [中文版](${cardPage.zhUrl})`);
  } else if (cardPage) {
    paragraphs.push(`Interactive contributor card: your personal card will appear on [archify.si/contributors](${cardPage.enUrl}) ([中文版](${cardPage.zhUrl})) after the next site refresh.`);
  }
  paragraphs.push(`[View contribution](${record.url})`);
  return paragraphs.join('\n\n');
}
export async function publishCard(api, record, png, {
  commenter = 'github-actions[bot]',
  verifyImage = verifyPublicImage,
  cardPage,
  storageApi = api,
  storageRepository = record.repository,
} = {}) {
  const repository = validRepository(record.repository);
  const storageRepo = validRepository(storageRepository);
  const base = `/repos/${repository}`;
  const storageBase = `/repos/${storageRepo}`;
  if (!png.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) || png.readUInt32BE(16) !== PNG_WIDTH || png.readUInt32BE(20) !== PNG_HEIGHT) {
    throw new Error(`Expected a ${PNG_WIDTH} x ${PNG_HEIGHT} PNG`);
  }
  const files = [
    { path: `cards/pr-${record.number}.png`, bytes: png },
    { path: `cards/pr-${record.number}.json`, bytes: Buffer.from(JSON.stringify(record, null, 2) + '\n') },
  ];
  let publishedCommit;
  // Ref updates are fast-forward only. Rebuild from the latest tree if a different PR wins a race.
  for (let attempt = 0; attempt < 3; attempt++) {
    const ref = await storageApi(`${storageBase}/git/ref/heads/${DATA_BRANCH}`, { allow404: true });
    const commit = ref ? await storageApi(`${storageBase}/git/commits/${ref.object.sha}`) : null;
    const tree = commit ? await storageApi(`${storageBase}/git/trees/${commit.tree.sha}?recursive=1`) : { tree: [] };
    if (tree.truncated) throw new Error('Card data tree exceeds the supported size');
    const unchanged = files.every(f => tree.tree.some(e => e.path === f.path && e.sha === blobSha(f.bytes)));
    if (unchanged) { publishedCommit = ref.object.sha; break; }
    const entries = [];
    for (const file of files) {
      const blob = await storageApi(`${storageBase}/git/blobs`, { method: 'POST', body: { encoding: 'base64', content: file.bytes.toString('base64') } });
      entries.push({ path: file.path, mode: '100644', type: 'blob', sha: blob.sha });
    }
    const newTree = await storageApi(`${storageBase}/git/trees`, { method: 'POST', body: { ...(commit ? { base_tree: commit.tree.sha } : {}), tree: entries } });
    const next = await storageApi(`${storageBase}/git/commits`, { method: 'POST', body: { message: `Add contribution card for PR #${record.number}`, tree: newTree.sha, parents: ref ? [ref.object.sha] : [] } });
    try {
      await storageApi(`${storageBase}/git/${ref ? 'refs/heads/' + DATA_BRANCH : 'refs'}`, { method: ref ? 'PATCH' : 'POST', body: ref ? { sha: next.sha, force: false } : { ref: `refs/heads/${DATA_BRANCH}`, sha: next.sha } });
      publishedCommit = next.sha;
      break;
    } catch (error) {
      if (attempt === 2 || !/\((409|422)\)/.test(error.message)) throw error;
    }
  }
  // Point at the PNG blob's latest commit, so unrelated card additions do not churn old comments.
  const history = await storageApi(`${storageBase}/commits?sha=${DATA_BRANCH}&path=cards/pr-${record.number}.png&per_page=1`);
  const imageCommit = history[0]?.sha || publishedCommit;
  const imageUrl = `https://raw.githubusercontent.com/${storageRepo}/${imageCommit}/cards/pr-${record.number}.png`;
  await verifyImage(imageUrl, png);
  const body = commentBody(record, imageUrl, cardPage);
  const marker = `<!-- archify-contributor-card:pr-${record.number} -->`;
  let existing;
  for (let page = 1; ; page++) {
    const comments = await api(`${base}/issues/${record.number}/comments?per_page=100&page=${page}`);
    existing = comments.find(c => c.user?.login === commenter && c.body?.startsWith(marker));
    if (existing || comments.length < 100) break;
  }
  let comment;
  if (existing?.body === body) comment = existing;
  else if (existing) comment = await api(`${base}/issues/comments/${existing.id}`, { method: 'PATCH', body: { body } });
  else comment = await api(`${base}/issues/${record.number}/comments`, { method: 'POST', body: { body } });
  return { imageUrl, commentUrl: comment.html_url, commit: publishedCommit, storageRepository: storageRepo, changedComment: existing?.body !== body };
}

async function verifyPublicImage(url, png) {
  const expected = createHash('sha256').update(png).digest('hex');
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
      if (response.ok) {
        const bytes = Buffer.from(await response.arrayBuffer());
        if (createHash('sha256').update(bytes).digest('hex') === expected) return;
      }
    } catch {
      // CDN timeouts and interrupted response bodies consume the same bounded
      // attempts as HTTP failures; a reply still requires matching image bytes.
    }
    if (attempt < 5) await new Promise(resolve => setTimeout(resolve, 2000));
  }
  throw new Error('Published PNG is not publicly readable yet; no comment was sent. Retry the workflow.');
}
