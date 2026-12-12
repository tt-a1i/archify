import assert from 'node:assert/strict';

// A clip changes paint, not getBoundingClientRect(). Exercise the same mask
// through each semantic reveal without changing the viewer's zoom level.
export async function checkReadLabelClip(browser, id, expected) {
  const session = await browser.sessionPromise;
  const { result, exceptionDetails } = await browser.cdp.send('Runtime.evaluate', {
    returnByValue: true,
    expression: `(() => {
      const svg = document.querySelector('.diagram-container > svg');
      const group = svg.querySelector('g[data-edge-id="${id}"]');
      const masks = group.querySelectorAll(':scope > rect.c-mask');
      const clip = () => getComputedStyle(masks[0]).clipPath;
      const read = clip();
      const reveals = {};
      for (const state of ['focus', 'reach', 'lens', 'legend-preview', 'intent-trace', 'route', 'relationship-preview']) {
        const active = 'data-' + state + '-active';
        const match = 'data-' + state + (state === 'relationship-preview' ? '' : '-match');
        svg.setAttribute(active, '');
        group.setAttribute(match, '');
        reveals[state] = clip();
        group.removeAttribute(match);
        svg.removeAttribute(active);
      }
      return { count: masks.length, inset: group.style.getPropertyValue('--archify-read-clip'),
        read, reveals, restored: clip() };
    })()`,
  }, session);
  assert.equal(exceptionDetails, undefined, exceptionDetails?.exception?.description);
  const { count, inset, read, reveals, restored } = result.value;
  assert.equal(count, 1);
  assert.equal(inset, expected);
  assert.equal(read, expected);
  for (const [state, clip] of Object.entries(reveals)) assert.equal(clip, 'none', state);
  assert.equal(restored, read);
}
