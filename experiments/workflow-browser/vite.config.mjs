import { defineConfig } from 'vite';

// One offline chunk needs no module-preload fetch shim.
export default defineConfig({ build: { modulePreload: false } });
