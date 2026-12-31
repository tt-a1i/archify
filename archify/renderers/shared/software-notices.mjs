import fs from 'node:fs';

const files = ['NOTICE', 'LICENSE', 'LICENSE-MIT', 'THIRD_PARTY_NOTICES.md'];
const readText = (name) => fs.readFileSync(new URL(`../../${name}`, import.meta.url), 'utf8').trimEnd();
export const softwareNotices = files.map(name => `${name}\n${readText(name)}`).join('\n\n');
// JSON data preserves the exact notice text without HTML/script delimiters.
export const softwareNoticesHtml = `<script type="application/json" id="archify-software-notices">${JSON.stringify(softwareNotices).replace(/</g, '\\u003c')}</script>`;

const svgNoticeBase = [
  `NOTICE\n${readText('NOTICE')}`,
  `LICENSE\n${readText('LICENSE')}`,
  `LICENSE-MIT\n${readText('LICENSE-MIT')}`,
  'SPDX-License-Identifier: Apache-2.0 AND MIT',
  'Full third-party notices: https://github.com/tt-a1i/archify/blob/main/THIRD_PARTY_NOTICES.md',
].join('\n\n');

// Standalone SVGs embed only the notices applicable to what is inside the file
// (keeping full NOTICE, verbatim Apache-2.0 LICENSE per §4(a), historical
// LICENSE-MIT, and embedded font attributions, without unrelated HTML/3D/parser
// notices). Full OFL 1.1 text for embedded fonts lives in the SVG <style> header.
export function svgSoftwareNotices({ includeExcalifont = false, includeBrandMarks = false } = {}) {
  const fonts = includeExcalifont
    ? 'Embedded fonts: JetBrains Mono (SIL Open Font License 1.1, https://github.com/JetBrains/JetBrainsMono); Excalifont (SIL Open Font License 1.1, https://github.com/excalidraw/excalifont). Full OFL 1.1 text is in this SVG\'s <style> header.'
    : 'Embedded font: JetBrains Mono (SIL Open Font License 1.1, https://github.com/JetBrains/JetBrainsMono). Full OFL 1.1 text is in this SVG\'s <style> header.';
  const parts = [svgNoticeBase, fonts];
  if (includeBrandMarks) {
    parts.push('Third-party brand marks remain the property of their respective owners (sourced primarily from Simple Icons, CC0-1.0 collection). See THIRD_PARTY_NOTICES.md for mark-level terms.');
  }
  return parts.join('\n\n');
}
