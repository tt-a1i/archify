import fs from 'node:fs';
import path from 'node:path';

export const DELIVERY_SIDECAR_SUFFIXES = Object.freeze([
  '.delivery.json',
  '.delivery-pending.json',
  '.delivery-lock.json',
]);
const COMPARE_SIDECAR_SUFFIXES = Object.freeze(['.receipt.json']);
export const DELIVERY_DIRECTORY_LOCK = '.archify-delivery-lock.json';

let sidecarNamespaceComponentKeyRuntime;
let boundedSidecarStem;
let isBoundedSidecarStem;
let sidecarStemFromComponent;
let sidecarStemNeedsBounding;

export function setSidecarNamespaceComponentKeyRuntime(runtime) {
  sidecarNamespaceComponentKeyRuntime = runtime;
}

async function loadSidecarPathRuntime() {
  ({
    boundedSidecarStem,
    isBoundedSidecarStem,
    sidecarStemFromComponent,
    sidecarStemNeedsBounding,
  } = await import('../../renderers/shared/sidecar-path.mjs'));
}

function deliverySidecarNamespace(artifactPath) {
  let artifact = path.resolve(artifactPath);
  try {
    artifact = fs.realpathSync.native(artifact);
  } catch (error) {
    if (error?.code !== 'ENOENT' && error?.code !== 'ENOTDIR') throw error;
  }
  if (typeof sidecarNamespaceComponentKeyRuntime !== 'function') {
    throw new Error('The sidecar namespace runtime is unavailable.');
  }
  const namespace = sidecarNamespaceComponentKeyRuntime(
    path.dirname(artifact),
    path.basename(artifact),
  );
  if (namespace.status !== 'resolved') {
    const error = new Error(
      `Could not establish a stable sidecar namespace (${namespace.reason?.code || 'unknown'}).`,
    );
    error.code = 'ARCHIFY_SIDECAR_NAMESPACE_INDETERMINATE';
    error.sidecarNamespaceReason = namespace.reason;
    throw error;
  }
  return { directory: namespace.directoryPath, ...sidecarStemFromComponent(namespace.componentKey) };
}

function deliverySidecarPath(artifactPath, suffix) {
  const { directory, stem, options } = deliverySidecarNamespace(artifactPath);
  return path.join(
    directory,
    `${boundedSidecarStem(stem, DELIVERY_SIDECAR_SUFFIXES, options)}${suffix}`,
  );
}

function deliveryProvenancePath(artifactPath) {
  return deliverySidecarPath(artifactPath, '.delivery.json');
}

function deliveryPendingPath(artifactPath) {
  return deliverySidecarPath(artifactPath, '.delivery-pending.json');
}

function rawHeadDeliverySidecarPath(artifactPath, suffix) {
  const { directory, stem, options } = deliverySidecarNamespace(artifactPath);
  if (options?.force) return undefined;
  if (sidecarStemNeedsBounding(stem, DELIVERY_SIDECAR_SUFFIXES)
    || !isBoundedSidecarStem(stem)) return undefined;
  return path.join(directory, `${stem}${suffix}`);
}

function rawHeadDeliveryProvenancePath(artifactPath) {
  return rawHeadDeliverySidecarPath(artifactPath, '.delivery.json');
}

function rawHeadDeliveryPendingPath(artifactPath) {
  return rawHeadDeliverySidecarPath(artifactPath, '.delivery-pending.json');
}

function legacyExtensionDeliverySidecarPath(artifactPath, suffix) {
  let artifact = path.resolve(artifactPath);
  try {
    artifact = fs.realpathSync.native(artifact);
  } catch (error) {
    if (error?.code !== 'ENOENT' && error?.code !== 'ENOTDIR') throw error;
  }
  const component = path.basename(artifact);
  if (!/\.html$/iu.test(component) || component.endsWith('.html')) return undefined;
  const legacyComponent = `${component.slice(0, -'.html'.length)}${suffix}`;
  if (legacyComponent.length > 255 || Buffer.byteLength(legacyComponent, 'utf8') > 255) {
    return undefined;
  }
  return path.join(path.dirname(artifact), legacyComponent);
}

function canonicalExistingDeliveryOutput(outputPath) {
  const output = path.resolve(outputPath);
  try {
    return fs.realpathSync.native(output);
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return output;
    throw error;
  }
}

function legacyDeliveryLockPath(artifactPath) {
  const artifact = path.resolve(artifactPath);
  return `${artifact.replace(/\.html?$/i, '')}.delivery-lock.json`;
}

function legacyDeliveryLockPaths(artifactPaths) {
  const paths = [];
  for (const artifactPath of artifactPaths) {
    const lockPath = legacyDeliveryLockPath(artifactPath);
    const name = path.basename(lockPath);
    const canExist = process.platform === 'win32'
      ? name.length <= 255
      : Buffer.byteLength(name, 'utf8') <= 255;
    if (canExist && !paths.includes(lockPath)) paths.push(lockPath);
  }
  return paths;
}

function deliveryLockPath(artifactPath) {
  // A directory-wide mutex is deliberately conservative. Future 8.3, case,
  // and Unicode aliases cannot be assigned a sound canonical filename before
  // the artifact exists, so a per-artifact lock can split one delivery into
  // multiple owners. Provenance and pending journals remain artifact-specific.
  const artifact = path.resolve(artifactPath);
  let directory;
  try {
    directory = path.dirname(fs.realpathSync.native(artifact));
  } catch (error) {
    if (error?.code !== 'ENOENT' && error?.code !== 'ENOTDIR') throw error;
    const authoredDirectory = path.dirname(artifact);
    try {
      directory = fs.realpathSync.native(authoredDirectory);
    } catch (directoryError) {
      if (directoryError?.code !== 'ENOENT' && directoryError?.code !== 'ENOTDIR') throw directoryError;
      directory = authoredDirectory;
    }
  }
  return path.join(directory, DELIVERY_DIRECTORY_LOCK);
}

function deliveryLockInvalid(lockPath) {
  return Object.assign(new Error(`Unrecognized delivery lock at "${lockPath}"; inspect the existing entry before retrying.`), {
    deliveryLockCode: 'delivery/lock-invalid',
    deliveryLockPath: lockPath,
  });
}

function regularDeliveryLockExists(lockPath) {
  try {
    if (!fs.lstatSync(lockPath).isFile()) throw deliveryLockInvalid(lockPath);
    return true;
  } catch (error) {
    if (error.deliveryLockCode) throw error;
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return false;
    throw deliveryLockInvalid(lockPath);
  }
}

function rejectExistingDeliveryLock(lockPath, output, fileBindingRuntime) {
  const {
    captureRegularFileBinding,
    releaseRegularFileBinding,
  } = fileBindingRuntime || {};
  let lock;
  let captured;
  try {
    if (typeof captureRegularFileBinding !== 'function'
      || typeof releaseRegularFileBinding !== 'function') {
      throw new Error('The regular-file binding runtime is unavailable.');
    }
    captured = captureRegularFileBinding(lockPath, {
      subject: 'delivery-lock',
      expectedLinks: 1,
      includeContent: true,
    });
    if (captured.status !== 'captured') throw new Error('Not a stable regular lock file.');
    lock = JSON.parse(captured.content.buffer.toString('utf8'));
    if (lock?.schemaVersion !== 1 || !Number.isSafeInteger(lock.pid) || lock.pid <= 0
      || typeof lock.receiptId !== 'string'
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(lock.receiptId)) {
      throw new Error('Unrecognized delivery lock.');
    }
  } catch {
    throw deliveryLockInvalid(lockPath);
  } finally {
    if (captured?.binding) releaseRegularFileBinding(captured.binding);
  }
  if (processIsRunning(lock.pid)) {
    throw Object.assign(new Error(`Another delivery attempt owns "${output}" through lock "${lockPath}".`), {
      deliveryLockCode: 'delivery/concurrent-attempt',
      deliveryLockPath: lockPath,
    });
  }
  throw Object.assign(new Error(`A stale delivery lock remains at "${lockPath}"; recover it serially before retrying.`), {
    deliveryLockCode: 'delivery/lock-stale',
    deliveryLockPath: lockPath,
    deliveryLockOwner: { pid: lock.pid, receiptId: lock.receiptId },
  });
}

function processIsRunning(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code !== 'ESRCH';
  }
}

function compareReceiptPath(outputPath) {
  const { directory, stem, options } = deliverySidecarNamespace(outputPath);
  return path.join(
    directory,
    `${boundedSidecarStem(stem, COMPARE_SIDECAR_SUFFIXES, options)}.receipt.json`,
  );
}

export { loadSidecarPathRuntime, deliverySidecarPath, deliveryProvenancePath, deliveryPendingPath, rawHeadDeliveryProvenancePath, rawHeadDeliveryPendingPath, canonicalExistingDeliveryOutput, deliveryLockPath, legacyDeliveryLockPaths, legacyExtensionDeliverySidecarPath, regularDeliveryLockExists, rejectExistingDeliveryLock, compareReceiptPath };
