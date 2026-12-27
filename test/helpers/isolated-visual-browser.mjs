import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ChromeVisualBrowser } from '../../archify/bin/visual-check.mjs';

// A new incognito context isolates storage, cache and pages without a new Chrome process per check.
export async function isolatedVisualBrowser(browser) {
  const { browserContextId } = await browser.cdp.send('Target.createBrowserContext', { disposeOnDetach: true });
  try {
    const { targetId } = await browser.cdp.send('Target.createTarget', {
      url: 'about:blank', browserContextId,
    });
    const { sessionId } = await browser.cdp.send('Target.attachToTarget', { targetId, flatten: true });
    await browser.cdp.send('Page.enable', {}, sessionId);
    await browser.cdp.send('Runtime.enable', {}, sessionId);
    const isolated = { cdp: browser.cdp, sessionPromise: Promise.resolve(sessionId) };
    return {
      inspect: (options) => ChromeVisualBrowser.prototype.inspect.call(isolated, options),
      close: () => browser.cdp.send('Target.disposeBrowserContext', { browserContextId }),
    };
  } catch (error) {
    await browser.cdp.send('Target.disposeBrowserContext', { browserContextId });
    throw error;
  }
}

export function createSharedVisualBrowser(chromePath, { createBrowser } = {}) {
  let browserPromise;
  let browser;
  let unsubscribe;
  let closePromise;
  let crashError;
  let rejectCrash;
  const crashed = new Promise((resolve, reject) => { rejectCrash = reject; });
  crashed.catch(() => {});

  function start() {
    if (!browserPromise) {
      browserPromise = Promise.resolve().then(async () => {
        browser = createBrowser ? await createBrowser(chromePath) : new ChromeVisualBrowser(chromePath);
        unsubscribe = browser.cdp.subscribe(message => {
          if (!['Inspector.targetCrashed', 'Target.targetCrashed'].includes(message.method)) return;
          crashError ??= new Error(`Chrome target crashed${message.sessionId ? ` (session ${message.sessionId})` : ''}`);
          rejectCrash(crashError);
        });
        await Promise.race([browser.sessionPromise, crashed]);
        if (crashError) throw crashError;
        return browser;
      });
      browserPromise.catch(() => {});
    }
    return browserPromise;
  }

  return {
    async acquire() {
      if (closePromise) throw new Error('Shared visual browser is closed');
      await Promise.race([start(), crashed]);
      if (crashError) throw crashError;
      const { browserContextId } = await Promise.race([
        browser.cdp.send('Target.createBrowserContext', { disposeOnDetach: true }), crashed,
      ]);
      try {
        const { targetId } = await Promise.race([browser.cdp.send('Target.createTarget', {
          url: 'about:blank', browserContextId,
        }), crashed]);
        const { sessionId } = await Promise.race([
          browser.cdp.send('Target.attachToTarget', { targetId, flatten: true }), crashed,
        ]);
        await Promise.race([browser.cdp.send('Page.enable', {}, sessionId), crashed]);
        await Promise.race([browser.cdp.send('Runtime.enable', {}, sessionId), crashed]);
        if (crashError) throw crashError;
        const isolated = { cdp: browser.cdp, sessionPromise: Promise.resolve(sessionId) };
        let contextClosePromise;
        let target = targetId;
        return {
          cdp: browser.cdp,
          get sessionPromise() { return isolated.sessionPromise; },
          browserContextId,
          get targetId() { return target; },
          inspect: async (options) => {
            await isolated.sessionPromise;
            if (crashError) throw crashError;
            return Promise.race([
              ChromeVisualBrowser.prototype.inspect.call(isolated, options), crashed,
            ]);
          },
          async resetPage() {
            await isolated.sessionPromise;
            if (crashError) throw crashError;
            const created = await Promise.race([browser.cdp.send('Target.createTarget', {
              url: 'about:blank', browserContextId,
            }), crashed]);
            const attached = await Promise.race([
              browser.cdp.send('Target.attachToTarget', { targetId: created.targetId, flatten: true }), crashed,
            ]);
            await Promise.race([browser.cdp.send('Page.enable', {}, attached.sessionId), crashed]);
            await Promise.race([browser.cdp.send('Runtime.enable', {}, attached.sessionId), crashed]);
            const previousTarget = target;
            target = created.targetId;
            isolated.sessionPromise = Promise.resolve(attached.sessionId);
            await browser.cdp.send('Target.closeTarget', { targetId: previousTarget });
            await browser.cdp.send('Target.activateTarget', { targetId: target });
            await browser.cdp.send('Page.bringToFront', {}, attached.sessionId);
          },
          close: () => {
            contextClosePromise ??= browser.cdp.send('Target.disposeBrowserContext', { browserContextId });
            return contextClosePromise;
          },
        };
      } catch (error) {
        await browser.cdp.send('Target.disposeBrowserContext', { browserContextId }).catch(() => {});
        throw error;
      }
    },
    close() {
      closePromise ??= (async () => {
        try {
          if (browserPromise) await browserPromise;
        } finally {
          try {
            await browser?.close();
          } finally {
            unsubscribe?.();
          }
        }
        if (crashError) throw crashError;
      })();
      return closePromise;
    },
  };
}

// Each worker owns its artifact directory. Cases acquire fresh contexts, and
// even on failure all workers must finish before the suite closes Chrome.
export async function forEachBrowserCase(cases, run) {
  const pending = cases.values();
  async function worker() {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-browser-cases-'));
    try {
      for (const item of pending) await run(item, directory);
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  }
  const results = await Promise.allSettled(Array.from({ length: Math.min(3, cases.length) }, worker));
  for (const result of results) if (result.status === 'rejected') throw result.reason;
}
