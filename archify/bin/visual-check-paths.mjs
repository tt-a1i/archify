import fs from 'node:fs';
import path from 'node:path';
import {
  sidecarNamespaceComponentKey,
} from '../renderers/shared/path-semantics.mjs';
import {
  boundedSidecarStem,
  sidecarStemFromComponent,
} from '../renderers/shared/sidecar-path.mjs';
import {
  CAPTURE_VIEWPORTS,
  THEMES,
  VISUAL_SIDECAR_SUFFIXES,
} from './visual-check-constants.mjs';

export function screenshotKey(width, height, theme) {
  return `${width}x${height}:${theme}`;
}

function resolvedSidecarNamespace(artifact, component) {
  const namespace = sidecarNamespaceComponentKey(path.dirname(artifact), component);
  if (namespace.status === 'resolved') return namespace;
  const error = new Error(
    `Could not establish a stable sidecar namespace (${namespace.reason?.code || 'unknown'}).`,
  );
  error.code = 'ARCHIFY_SIDECAR_NAMESPACE_INDETERMINATE';
  error.sidecarNamespaceReason = namespace.reason;
  throw error;
}

function portableSidecarComponentKey(component) {
  return component
    .normalize('NFC')
    .toLocaleUpperCase('en-US')
    .toLocaleLowerCase('en-US')
    .normalize('NFC');
}

function targetSidecarNamespace(directory, component) {
  const namespace = sidecarNamespaceComponentKey(directory, component);
  if (namespace.status === 'resolved') return namespace.componentKey;
  if (namespace.reason?.code === 'sidecar-directory-missing') {
    // A pure path calculation must not create --out-dir. Use the portable
    // collision envelope until the directory exists and can be probed.
    return portableSidecarComponentKey(component);
  }
  const error = new Error(
    `Could not establish target sidecar semantics (${namespace.reason?.code || 'unknown'}).`,
  );
  error.code = 'ARCHIFY_SIDECAR_NAMESPACE_INDETERMINATE';
  error.sidecarNamespaceReason = namespace.reason;
  throw error;
}

export function evidenceSidecarPaths(artifactPath, { outDir, command = 'visual-check', capture = true, captureViewports = CAPTURE_VIEWPORTS } = {}) {
  let artifact = path.resolve(artifactPath);
  try {
    // Existing aliases, including Windows 8.3 spellings, must share the
    // physical artifact's evidence namespace even when the stem is short.
    artifact = fs.realpathSync.native(artifact);
  } catch (error) {
    if (!['ENOENT', 'ENOTDIR', 'ENAMETOOLONG'].includes(error?.code)) throw error;
    // Missing artifacts still need deterministic failure sidecar paths.
  }
  const namespace = resolvedSidecarNamespace(artifact, path.basename(artifact));
  artifact = path.join(namespace.directoryPath, path.basename(artifact));
  const namespaceStem = sidecarStemFromComponent(namespace.componentKey);
  const directory = outDir ? path.resolve(outDir) : path.dirname(artifact);
  const targetComponentKey = outDir
    ? targetSidecarNamespace(directory, namespace.componentKey)
    : namespace.componentKey;
  const portableTargetKey = outDir
    ? portableSidecarComponentKey(namespace.componentKey)
    : namespace.componentKey;
  const targetAliasesSourceSpelling = targetComponentKey !== namespace.componentKey
    || portableTargetKey !== namespace.componentKey;
  const stem = boundedSidecarStem(
    namespaceStem.stem,
    capture ? VISUAL_SIDECAR_SUFFIXES : ['.browser-check.json'],
    targetAliasesSourceSpelling ? {
      force: true,
      hashDomain: `${command}-artifact\0${artifact}\0target-component\0${portableTargetKey}`,
    } : namespaceStem.options,
  );
  const base = path.join(directory, `${stem}.${command}`);
  const screenshots = (capture ? captureViewports : []).flatMap(({ width, height }) => THEMES.map((theme) => ({
    width,
    height,
    theme,
    path: `${base}.${width}x${height}.${theme}.png`,
  })));
  return {
    base, command, capture,
    receipt: `${base}.json`,
    contactSheet: `${base}.html`,
    screenshots,
  };
}

export function sidecarPaths(artifactPath, options = {}) {
  return evidenceSidecarPaths(artifactPath, options);
}

export function browserCheckSidecarPaths(artifactPath, options = {}) {
  return evidenceSidecarPaths(artifactPath, { ...options, command: 'browser-check', capture: false });
}
