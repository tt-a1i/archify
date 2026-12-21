#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  compareSemver,
  isStableCoreVersion,
  parseSemver,
  validateLocalRelease,
  validateStableUpdateManifest,
} from '../archify/scripts/update-contract.mjs';

const scriptRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rootFlag = process.argv.indexOf('--root');
const repoRoot = rootFlag === -1 ? scriptRoot : path.resolve(process.argv[rootFlag + 1] || '');
const failures = [];

function fail(message) {
  failures.push(message);
}

function read(relativePath) {
  try {
    return fs.readFileSync(path.join(repoRoot, relativePath), 'utf8');
  } catch {
    fail(`${relativePath} is missing or unreadable.`);
    return '';
  }
}

function readJson(relativePath) {
  const source = read(relativePath);
  if (!source) return {};
  try {
    return JSON.parse(source);
  } catch {
    fail(`${relativePath} is not valid JSON.`);
    return {};
  }
}

function checkSkillRelease(value, version, isDevelopment) {
  const expectedChannel = isDevelopment ? 'development' : 'stable';
  try {
    const release = validateLocalRelease(value);
    if (release.version === version && release.channel === expectedChannel) return;
  } catch {
    // Report the repository-specific cross-artifact requirement below.
  }
  fail(`archify/skill-release.json must identify archify ${version} as ${expectedChannel}, use the official repository, and pin the trusted update manifest URL.`);
}

function checkStableUpdateManifest(value, expectedVersion, previousVersion, packageVersion, isDevelopment) {
  try {
    const manifest = validateStableUpdateManifest(value);
    const allowedVersions = isDevelopment
      ? [expectedVersion]
      : [expectedVersion, previousVersion].filter(Boolean);
    if (expectedVersion && allowedVersions.includes(manifest.version)
      && (isDevelopment || packageVersion === expectedVersion)) return;
  } catch {
    // Report the repository-specific cross-artifact requirement below.
  }
  const releaseWindow = !isDevelopment && previousVersion
    ? `newest stable v${expectedVersion} or immediate prior v${previousVersion} during the enforced post-Release publication window`
    : `newest published stable v${expectedVersion || '(missing)'}`;
  fail(`docs/skill-updates/archify/stable.json must describe the ${releaseWindow} with the fixed repository, immutable tree/archive digests, and official release-notes URL.`);
}

function shieldsBadgeMessages(source, label) {
  const marker = `/badge/${label}-`;
  const messages = [];
  let searchFrom = 0;
  while (searchFrom < source.length) {
    const start = source.indexOf(marker, searchFrom);
    if (start === -1) break;
    let cursor = start + marker.length;
    let message = '';
    while (cursor < source.length) {
      const character = source[cursor];
      const next = source[cursor + 1];
      if (character === '-' && next === '-') {
        message += '-';
        cursor += 2;
      } else if (character === '_' && next === '_') {
        message += '_';
        cursor += 2;
      } else if (character === '-') {
        break;
      } else {
        message += character;
        cursor += 1;
      }
    }
    try { messages.push(decodeURIComponent(message)); } catch { messages.push(message); }
    searchFrom = cursor + 1;
  }
  return messages;
}

const readmeMarkers = {
  en: { development: 'Current development version:', stable: 'Current stable version:' },
  zh: { development: '当前开发版本：', stable: '当前稳定版本：' },
  ja: { development: '現在の開発版:', stable: '現在の安定版:' },
  ko: { development: '현재 개발 버전:', stable: '현재 안정 버전:' },
};

function checkReadme(relativePath, source, version, language, isDevelopment) {
  checkNoRavenSwitcher(relativePath, source);
  const badgeVersions = shieldsBadgeMessages(source, 'version');
  const hasExactBadge = badgeVersions.length > 0 && badgeVersions.every((badgeVersion) => badgeVersion === version);
  const markerLabel = readmeMarkers[language][isDevelopment ? 'development' : 'stable'];
  const identity = isDevelopment ? 'development' : 'stable';
  const hasMarker = source.split('\n').some((line) => line.includes(markerLabel) && line.includes(`\`v${version}\``));
  if (!hasExactBadge || !hasMarker) {
    const badgeDetail = badgeVersions.length > 0 && !hasExactBadge
      ? ` (found badge versions: ${[...new Set(badgeVersions)].join(', ')})`
      : '';
    fail(`${relativePath} must advertise ${identity} identity v${version} with an exact escaped badge and explicit ${identity} marker.${badgeDetail}`);
  }
}

function checkNoRavenSwitcher(relativePath, source) {
  if (/data-agent=["']raven["']|--agent\s+raven\b|[?&]agent=raven\b/i.test(source)) {
    fail(`${relativePath}: Raven is not an agent-switcher target.`);
  }
}

function checkRoadmap(relativePath, source, version, isDevelopment) {
  const identity = isDevelopment ? 'development line' : 'stable version';
  const marker = `The current ${identity} is \`v${version}\``;
  if (!source.includes(marker)) {
    fail(`${relativePath} must declare the current ${identity} as v${version}.`);
  }
}

const packageJson = readJson('archify/package.json');
const changelog = read('CHANGELOG.md');
const unreleasedStart = changelog.search(/^## \[Unreleased\][^\n]*(?:\n|$)/m);
const afterUnreleased = unreleasedStart === -1
  ? ''
  : changelog.slice(unreleasedStart).replace(/^## \[Unreleased\][^\n]*(?:\n|$)/, '');
const nextRelease = afterUnreleased.search(/^## \[/m);
const unreleased = nextRelease === -1 ? afterUnreleased : afterUnreleased.slice(0, nextRelease);
const hasRealUnreleasedChanges = /^\s*-\s+\S/m.test(unreleased);
const version = packageJson.version;
let parsedVersion = null;
try {
  parsedVersion = parseSemver(version);
} catch {
  // The consolidated error below owns package-version policy reporting.
}
const supportedPrerelease = parsedVersion?.prerelease === null
  || (parsedVersion?.prerelease?.length === 2
    && parsedVersion.prerelease[0] === 'dev'
    && /^\d+$/.test(parsedVersion.prerelease[1]));
const hasSupportedVersion = Boolean(parsedVersion && parsedVersion.build === null && supportedPrerelease);
const isDevelopment = Boolean(hasSupportedVersion && parsedVersion.prerelease);
const publishedLabels = [...changelog.matchAll(/^## \[([^\]]+)\]/gm)]
  .map((match) => match[1])
  .filter((label) => label !== 'Unreleased');
for (const label of publishedLabels) {
  if (!isStableCoreVersion(label)) fail(`CHANGELOG published version is not stable SemVer: ${label}.`);
}
const stableLabels = publishedLabels
  .filter(isStableCoreVersion)
  .sort((left, right) => compareSemver(right, left));
const newestStableLabel = stableLabels[0] ?? null;
const previousStableLabel = stableLabels[1] ?? null;

if (!hasSupportedVersion) {
  fail(`package version is not a supported SemVer identity: ${JSON.stringify(version)}`);
} else if (hasRealUnreleasedChanges && !isDevelopment) {
  fail(`Unreleased changes require a prerelease package version; found stable ${version}.`);
}

if (hasSupportedVersion && hasRealUnreleasedChanges) {
  const currentCore = parsedVersion.core.join('.');
  if (newestStableLabel && compareSemver(currentCore, newestStableLabel) <= 0) {
    fail(`Unreleased package core ${currentCore} must be newer than published ${newestStableLabel}.`);
  }
}

if (hasSupportedVersion) {
  checkSkillRelease(readJson('archify/skill-release.json'), version, isDevelopment);
  checkStableUpdateManifest(
    readJson('docs/skill-updates/archify/stable.json'),
    newestStableLabel,
    previousStableLabel,
    version,
    isDevelopment,
  );

  const lock = readJson('archify/package-lock.json');
  if (lock.version !== version || lock.packages?.['']?.version !== version) {
    fail(`archify/package-lock.json must match ${version} at the root and packages[""].`);
  }

  // Reduced checkouts can omit either public discovery file.
  if (fs.existsSync(path.join(repoRoot, 'server.json'))) {
    const server = readJson('server.json');
    if (server?.version !== version || !Array.isArray(server.packages) || server.packages[0]?.version !== version) {
      fail(`server.json must match ${version} at version and packages[0].version.`);
    }
  }
  if (fs.existsSync(path.join(repoRoot, 'llms.txt'))) {
    const markers = read('llms.txt').match(/^Version:.*$/gm) ?? [];
    if (markers.length !== 1 || markers[0] !== `Version: ${version}`) {
      fail(`llms.txt must declare exactly one "Version: ${version}" line.`);
    }
  }

  const skill = read('archify/SKILL.md');
  const versionField = skill.match(/^\s*version:[ \t]*(.*)$/m)?.[1].trim();
  const skillVersion = versionField?.match(/^"([^"]+)"$/)?.[1];
  const expectedSkillVersion = `${parsedVersion.core[0]}.${parsedVersion.core[1]}`;
  if (skillVersion !== expectedSkillVersion) {
    fail(`archify/SKILL.md metadata version ${skillVersion || versionField || '(missing)'} must map to package ${version} as "${expectedSkillVersion}".`);
  }

  // The companion PR Skill is optional in reduced checkouts, but when it ships
  // it must track the same minor identity as the core Skill.
  const companionSkillPath = 'archify-pr/SKILL.md';
  if (fs.existsSync(path.join(repoRoot, companionSkillPath))) {
    const companionVersion = read(companionSkillPath)
      .match(/^\s*version:\s*["']?([^"'\s]+)["']?\s*$/m)?.[1];
    if (companionVersion !== expectedSkillVersion) {
      fail(`${companionSkillPath} metadata version ${companionVersion || '(missing)'} must map to package ${version} as ${expectedSkillVersion}.`);
    }
  }

  // The Claude Code plugin manifest is optional in reduced checkouts, but when
  // present it must match the package version so release bumps never drift.
  const claudePluginPath = '.claude-plugin/plugin.json';
  if (fs.existsSync(path.join(repoRoot, claudePluginPath))) {
    const claudePlugin = readJson(claudePluginPath);
    if (claudePlugin.version !== version) {
      fail(`${claudePluginPath} version ${claudePlugin.version || '(missing)'} must match package ${version}.`);
    }
  }

  const rendererTemplate = read('archify/assets/template.html');
  const generators = rendererTemplate.match(/<meta\s+name="generator"\s+content="archify\s+[^"]+"\s*\/?>/g) || [];
  if (generators.length !== 1 || generators[0] !== `<meta name="generator" content="archify ${version}">`) {
    fail(`archify/assets/template.html generator must be archify ${version}; found ${generators.join(', ') || '(missing)'}.`);
  }

  const english = read('README.md');
  const englishMirror = read('README_EN.md');
  const chinese = read('README_ZH.md');
  const japanese = read('README_JA.md');
  const korean = read('README_KO.md');
  checkReadme('README.md', english, version, 'en', isDevelopment);
  checkReadme('README_EN.md', englishMirror, version, 'en', isDevelopment);
  checkReadme('README_ZH.md', chinese, version, 'zh', isDevelopment);
  checkReadme('README_JA.md', japanese, version, 'ja', isDevelopment);
  checkReadme('README_KO.md', korean, version, 'ko', isDevelopment);
  if (english !== englishMirror) fail('README_EN.md must remain byte-identical to README.md.');

  if (newestStableLabel && isDevelopment) {
    const stableMinor = newestStableLabel.split('.').slice(0, 2).join('\\.');
    if (new RegExp(`Archify ${stableMinor} includes\\b`).test(english)
      || new RegExp(`Archify ${stableMinor} 已覆盖`).test(chinese)) {
      fail(`README capability summary must describe v${version} as development, not published ${newestStableLabel}.`);
    }
  }

  checkRoadmap('ROADMAP.md', read('ROADMAP.md'), version, isDevelopment);

  const changelogMarker = `Development identity: \`v${version}\``;
  if (hasRealUnreleasedChanges && !unreleased.includes(changelogMarker)) {
    fail(`CHANGELOG.md Unreleased must declare ${changelogMarker}.`);
  }
}

if (failures.length > 0) {
  for (const message of failures) console.error(`release identity: ${message}`);
  process.exit(1);
}

console.log(`release identity ok: ${version}`);
