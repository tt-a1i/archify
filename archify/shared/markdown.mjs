import { createHash } from 'node:crypto';

export function sha256(text) {
  return createHash('sha256').update(text).digest('hex');
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function escapeAttr(value) {
  return escapeHtml(value).replace(/\r?\n/g, ' ');
}

// GitHub renders a stray underline below the image unless <a>, <picture>
// and </picture></a> stay on one line.
export function themedPicture({ light, dark, alt }) {
  return `<a href="${escapeAttr(light)}"><picture><source media="(prefers-color-scheme: dark)" srcset="${escapeAttr(dark)}"><img alt="${escapeAttr(alt)}" src="${escapeAttr(light)}"></picture></a>`;
}

export function renderImage({ platform, light, dark, alt }) {
  if (platform === 'github' && light && dark) return themedPicture({ light, dark, alt });
  const single = light || dark;
  return `![${alt.replace(/[\[\]]/g, ' ')}](${single})`;
}
