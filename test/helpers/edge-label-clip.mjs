import assert from 'node:assert/strict';

// A clip changes paint, not getBoundingClientRect(). Exercise the same mask
// through each semantic reveal without changing the viewer's zoom level.
// A connector pill keeps the inset as its fallback, but supporting browsers
// redraw it at the read size, so Read reports no clip and the shorter pill.
export async function checkReadLabelClip(browser, id, expected) {
  const session = await browser.sessionPromise;
  const { result, exceptionDetails } = await browser.cdp.send('Runtime.evaluate', {
    returnByValue: true,
    expression: `(() => {
      const svg = document.querySelector('.diagram-container > svg');
      const group = svg.querySelector('g[data-edge-id="${id}"]');
      const masks = group.querySelectorAll(':scope > rect.c-mask');
      const shape = () => {
        const style = getComputedStyle(masks[0]);
        return { clip: style.clipPath, x: style.x, y: style.y, width: style.width, height: style.height, rx: style.rx };
      };
      const read = shape();
      const reveals = {};
      for (const state of ['focus', 'reach', 'lens', 'legend-preview', 'intent-trace', 'route', 'relationship-preview']) {
        const active = 'data-' + state + '-active';
        const match = 'data-' + state + (state === 'relationship-preview' ? '' : '-match');
        svg.setAttribute(active, '');
        group.setAttribute(match, '');
        reveals[state] = shape();
        group.removeAttribute(match);
        svg.removeAttribute(active);
      }
      const attr = name => Number(masks[0].getAttribute(name));
      return { count: masks.length, inset: group.style.getPropertyValue('--archify-read-clip'),
        pill: masks[0].hasAttribute('data-read-pill'), supported: CSS.supports('x', '1px'),
        full: { x: attr('x'), y: attr('y'), width: attr('width'), height: attr('height') },
        read, reveals, restored: shape() };
    })()`,
  }, session);
  assert.equal(exceptionDetails, undefined, exceptionDetails?.exception?.description);
  const { count, inset, pill, supported, full, read, reveals, restored } = result.value;
  const near = (actual, wanted, message) => {
    assert.equal(actual.length, wanted.length, message);
    actual.forEach((value, index) => assert.ok(Math.abs(value - wanted[index]) < 0.01, `${message}: ${actual} vs ${wanted}`));
  };
  assert.equal(count, 1);
  assert.equal(inset, expected);
  if (pill && supported) {
    const [, side, bottom, round] = expected.match(/^inset\(0px ([\d.]+)px ([\d.]+)px round ([\d.]+)px\) fill-box$/).map(Number);
    assert.equal(read.clip, 'none', 'a read pill is redrawn rather than clipped');
    near([read.x, read.y, read.width, read.height, read.rx].map(parseFloat),
      [full.x + side, full.y, full.width - 2 * side, full.height - bottom, round],
      'Read draws the whole pill around the primary row only');
    for (const [state, shape] of Object.entries(reveals)) {
      assert.equal(shape.clip, 'none', state);
      near([shape.x, shape.y, shape.width, shape.height].map(parseFloat),
        [full.x, full.y, full.width, full.height], state);
    }
  } else {
    assert.equal(read.clip, expected);
    for (const [state, shape] of Object.entries(reveals)) assert.equal(shape.clip, 'none', state);
  }
  assert.deepEqual(restored, read);
}
