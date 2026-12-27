#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { prNumber, validRepository, recordFromPull, renderCard, fetchAvatarDataUrl } from './card.mjs';
import { githubClient, publishCard, commentBody, lookupContributorPage } from './github.mjs';

async function main() {
  const args = process.argv.slice(2);
  const options = {
    repo: process.env.GITHUB_REPOSITORY || 'tt-a1i/archify',
    storageRepo: process.env.CONTRIBUTOR_CARDS_REPO || '',
    out: 'artifacts/contributor-cards',
  };
  for (let i = 0; i < args.length; i++) {
    const key = args[i];
    if (key === '--publish') options.publish = true;
    else if (['--repo', '--storage-repo', '--pr', '--out'].includes(key) && args[i + 1] && !args[i + 1].startsWith('--')) {
      const prop = key === '--storage-repo' ? 'storageRepo' : key.slice(2);
      options[prop] = args[++i];
    } else {
      throw new Error('Usage: node tools/contributor-cards/cli.mjs --pr NUMBER [--repo OWNER/REPO] [--storage-repo OWNER/REPO] [--out DIRECTORY] [--publish]');
    }
  }
  const repository = validRepository(options.repo);
  const storageRepository = options.storageRepo.trim() ? validRepository(options.storageRepo.trim()) : repository;
  const externalStorage = storageRepository.toLowerCase() !== repository.toLowerCase();
  const number = prNumber(options.pr || process.env.CARD_PR);
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || execFileSync('gh', ['auth', 'token'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const api = githubClient(token, repository);
  const storageToken = externalStorage ? (process.env.CONTRIBUTOR_CARDS_TOKEN || '').trim() : token;
  if (options.publish && externalStorage && !storageToken) {
    throw new Error(`CONTRIBUTOR_CARDS_TOKEN is required to publish contributor cards to external repository ${storageRepository}.`);
  }
  const storageApi = externalStorage && storageToken ? githubClient(storageToken, storageRepository) : api;
  const repo = await api(`/repos/${repository}`);
  const pull = await api(`/repos/${repository}/pulls/${number}`);
  if (process.env.GITHUB_EVENT_NAME === 'pull_request_target' &&
      pull.user?.login?.toLowerCase() === repository.split('/')[0].toLowerCase()) {
    console.log(`Skipping automatic contributor card for repository owner PR #${number}.`);
    return;
  }
  const record = recordFromPull(pull, repository, repo.default_branch);
  if (options.publish) {
    if (repo.private) throw new Error('Public image publication is supported only for public repositories.');
    if (externalStorage) {
      const targetRepo = await storageApi(`/repos/${storageRepository}`);
      if (targetRepo.private) throw new Error('Public image publication is supported only for public storage repositories.');
      const defaultBranch = String(targetRepo.default_branch || '').split('/').map(encodeURIComponent).join('/');
      let defaultRef = null;
      try {
        defaultRef = defaultBranch
          ? await storageApi(`/repos/${storageRepository}/git/ref/heads/${defaultBranch}`, { allow404: true })
          : null;
      } catch (error) {
        if (!/\(409\)/.test(error.message)) throw error;
      }
      if (!defaultRef) throw new Error(`Storage repository ${storageRepository} must have at least one initial commit before publishing contributor cards.`);
    }
  }
  const contributorsData = await fs.readFile(new URL('../../website/src/data/contributors.json', import.meta.url), 'utf8')
    .then(data => JSON.parse(data))
    .catch(() => ({ people: [], author: null }));
  const contributors = Array.isArray(contributorsData?.people) ? contributorsData.people : [];
  const authorRecord = contributorsData?.author || null;
  const cardPage = lookupContributorPage(record.author, {
    authorId: pull.user.id,
    authorNodeId: pull.user.node_id,
    contributors,
  });
  const prFiles = [];
  for (let page = 1; page <= 3; page++) {
    const batch = await api(`/repos/${repository}/pulls/${number}/files?per_page=100&page=${page}`).catch(() => []);
    if (!Array.isArray(batch) || !batch.length) break;
    for (const file of batch) if (typeof file?.filename === 'string') prFiles.push(file.filename);
    if (batch.length < 100) break;
  }
  const avatar = await fetchAvatarDataUrl(record.author);
  const { stem } = await renderCard(record, options.out, {
    contributors,
    authorRecord,
    authorId: pull.user.id,
    authorNodeId: pull.user.node_id,
    files: prFiles,
    avatar,
  });
  const previewImageUrl = `https://raw.githubusercontent.com/${storageRepository}/contributor-cards/cards/pr-${number}.png`;
  await fs.writeFile(`${stem}.comment.md`, commentBody(record, previewImageUrl, cardPage) + '\n');
  console.log(`Rendered ${stem}.png for @${record.author}, merged ${record.mergedAt}.`);
  if (options.publish) {
    // workflow tokens act as github-actions[bot]; local gh tokens act as the authenticated user.
    const commenter = process.env.GITHUB_ACTIONS === 'true' ? 'github-actions[bot]' : (await api('/user')).login;
    // Recheck live state after rendering before any external writes.
    const fresh = recordFromPull(await api(`/repos/${repository}/pulls/${number}`), repository, repo.default_branch);
    if (JSON.stringify(fresh) !== JSON.stringify(record)) throw new Error('PR metadata changed during rendering. Run again.');
    const result = await publishCard(api, record, await fs.readFile(`${stem}.png`), {
      commenter, cardPage, storageApi, storageRepository,
    });
    await fs.writeFile(`${stem}.publication.json`, JSON.stringify(result, null, 2) + '\n');
    console.log(JSON.stringify(result));
    if (process.env.GITHUB_STEP_SUMMARY) await fs.appendFile(process.env.GITHUB_STEP_SUMMARY, `Contribution card for [PR #${number}](${record.url})\n\n![Card](${result.imageUrl})\n\n[Thank-you reply](${result.commentUrl})\n`);
  }
  if (process.env.GITHUB_OUTPUT) await fs.appendFile(process.env.GITHUB_OUTPUT, `card_directory=${path.resolve(options.out)}\n`);
}

try {
  await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
