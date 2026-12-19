import { clientAsset } from './client-assets.mjs';

export function renderAtlasView() {
  return `<style id="bauify-atlas-style">${clientAsset('atlas.css')}</style>\n`
    + `<script id="bauify-atlas-script">${clientAsset('atlas.js')}</script>\n`;
}
