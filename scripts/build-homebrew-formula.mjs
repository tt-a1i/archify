#!/usr/bin/env node
/**
 * Generate a Homebrew Formula (`Formula/archify.rb`) for `tt-a1i/homebrew-tap`
 * from a published release version, HTTPS tarball URL, and SHA-256 digest.
 *
 * Usage:
 *   node scripts/build-homebrew-formula.mjs --version <semver> --url <httpsUrl> --sha256 <hex64> --out <path>
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sameEntry } from '../archify/renderers/shared/path-semantics.mjs';

const SEMVER_RE = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const SHA256_RE = /^[0-9a-fA-F]{64}$/;
const UNSAFE_RUBY_STRING_RE = /["\\\r\n\0]|#\{/;

const FORMULA_DESC = 'Zero-dependency local diagram renderer, Excalidraw/PPTX exporter, and diff CLI';
const FORMULA_HOMEPAGE = 'https://archify.si';
const FORMULA_LICENSE = 'Apache-2.0';

function validateFormulaInputs({ version, url, sha256 }) {
  if (typeof version !== 'string' || !SEMVER_RE.test(version)) {
    throw new Error(`Invalid --version (expected plain SemVer without leading "v"): ${JSON.stringify(version)}`);
  }
  if (typeof url !== 'string' || !url || UNSAFE_RUBY_STRING_RE.test(url) || /\s/.test(url)) {
    throw new Error(`Invalid --url: ${JSON.stringify(url)}`);
  }
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`Invalid --url (could not parse URL): ${JSON.stringify(url)}`);
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`Homebrew formula URL must use https://: ${url}`);
  }
  if (typeof sha256 !== 'string' || !SHA256_RE.test(sha256)) {
    throw new Error(`Invalid --sha256 (expected 64 hexadecimal characters): ${JSON.stringify(sha256)}`);
  }
  return {
    version,
    url,
    sha256: sha256.toLowerCase(),
  };
}

function urlCarriesVersion(url, version) {
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`-${escaped}\\.(?:tgz|tar\\.gz|zip)$`).test(new URL(url).pathname);
}

function needsExplicitVersion(url, version) {
  // Homebrew's URL version parser does not recognize `-dev.N` prereleases (it falls
  // back to matching the trailing `N`) or build metadata, so always emit `version`
  // for non-stable SemVer and for custom URLs that omit the versioned archive name.
  if (version.includes('-') || version.includes('+')) return true;
  return !urlCarriesVersion(url, version);
}

export function generateHomebrewFormula(inputs) {
  const { version, url, sha256 } = validateFormulaInputs(inputs);
  const versionLine = needsExplicitVersion(url, version) ? `  version "${version}"\n` : '';
  return `class Archify < Formula
  desc "${FORMULA_DESC}"
  homepage "${FORMULA_HOMEPAGE}"
  url "${url}"
${versionLine}  sha256 "${sha256}"
  license "${FORMULA_LICENSE}"

  depends_on "node"

  def install
    system "npm", "install", *std_npm_args
    bin.install_symlink libexec.glob("bin/*")
  end

  test do
    output = shell_output("#{bin}/archify --help")
    assert_match "archify", output
  end
end
`;
}

export function writeHomebrewFormula({ version, url, sha256, outPath }) {
  if (!outPath || typeof outPath !== 'string') {
    throw new Error('Missing required --out <path> argument.');
  }
  const content = generateHomebrewFormula({ version, url, sha256 });
  const resolved = path.resolve(outPath);
  let target = resolved;

  if (fs.existsSync(resolved)) {
    const stat = fs.lstatSync(resolved);
    if (stat.isSymbolicLink()) {
      throw new Error(`Refusing to write Homebrew formula through symlink: ${resolved}`);
    }
    if (stat.isDirectory()) {
      target = path.join(resolved, 'archify.rb');
    }
  } else if (outPath.endsWith('/') || outPath.endsWith(path.sep)) {
    target = path.join(resolved, 'archify.rb');
  }

  fs.mkdirSync(path.dirname(target), { recursive: true });
  if (fs.existsSync(target) && fs.lstatSync(target).isSymbolicLink()) {
    throw new Error(`Refusing to overwrite symlinked formula file: ${target}`);
  }
  fs.writeFileSync(target, content, 'utf8');
  return { outPath: target, version, sha256: sha256.toLowerCase(), bytes: Buffer.byteLength(content, 'utf8') };
}

function parseCliArgs(argv) {
  const result = { version: null, url: null, sha256: null, outPath: null, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--version' && argv[i + 1]) {
      result.version = argv[++i];
    } else if (arg === '--url' && argv[i + 1]) {
      result.url = argv[++i];
    } else if (arg === '--sha256' && argv[i + 1]) {
      result.sha256 = argv[++i];
    } else if (arg === '--out' && argv[i + 1]) {
      result.outPath = argv[++i];
    } else if (arg === '--help' || arg === '-h') {
      result.help = true;
      return result;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return result;
}

function isMain() {
  if (!process.argv[1]) return false;
  try {
    return sameEntry(process.argv[1], fileURLToPath(import.meta.url)).status === 'match';
  } catch {
    return false;
  }
}

if (isMain()) {
  try {
    const args = parseCliArgs(process.argv.slice(2));
    if (args.help) {
      process.stdout.write(
        'Usage: node scripts/build-homebrew-formula.mjs --version <semver> --url <httpsUrl> --sha256 <hex64> --out <path>\n',
      );
      process.exit(0);
    }
    const summary = writeHomebrewFormula(args);
    process.stdout.write(`${JSON.stringify(summary)}\n`);
  } catch (error) {
    process.stderr.write(`build-homebrew-formula: ${error.message}\n`);
    process.exitCode = 1;
  }
}
