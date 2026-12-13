// Links relative to the page <base>. Cloudflare serves extensionless routes;
// GitHub Pages and file:// previews need the .html files.
export function contributorLinks(site: URL | undefined, lang: 'en' | 'zh') {
  const ext = site?.origin === 'https://archify.si' ? '' : '.html';
  const prefix = (target: 'en' | 'zh') => (target === 'zh' ? 'zh/' : '');
  return {
    home: lang === 'zh' ? `zh${ext}` : './',
    index: (target: 'en' | 'zh' = lang) => `${prefix(target)}contributors${ext}`,
    card: (slug: string, target: 'en' | 'zh' = lang) => `${prefix(target)}c/${slug}${ext}`,
  };
}
