// Run the actual unpacked extension in a fresh headless Chromium profile.
// No X request leaves Chromium. The local receiver is also a fixture unless
// POCHI_SMOKE_APP_URL=http://127.0.0.1:4317 is explicitly supplied.
import { strict as assert } from 'node:assert';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const extension = fileURLToPath(new URL('../extension/', import.meta.url));
const origin = 'http://127.0.0.1:4317';
const app = process.env.POCHI_SMOKE_APP_URL;
const post = 'https://x.com/example/status/9876';
if (app && app !== origin) throw new Error('Use the exact local Pochi address: ' + origin);

const fixture = createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end('<!doctype html><title>Local Pochi receiver fixture</title>');
});
let context;
try {
  // Extension-created tabs can start navigating before Playwright attaches.
  // Map the app origin to a disposable fixture, not the user's real port.
  let hosts = 'EXCLUDE 127.0.0.1, MAP * ~NOTFOUND';
  if (!app) {
    fixture.listen(0, '127.0.0.1');
    await once(fixture, 'listening');
    hosts = 'MAP 127.0.0.1:4317 127.0.0.1:' + fixture.address().port + ', MAP * ~NOTFOUND';
  }
  context = await chromium.launchPersistentContext('', {
    headless: true, channel: 'chromium', executablePath: process.env.CHROMIUM_PATH,
    args: [
      '--disable-extensions-except=' + extension, '--load-extension=' + extension,
      '--disable-background-networking', '--host-resolver-rules=' + hosts,
    ],
  });
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker', { timeout: 8000 });
  const id = new URL(worker.url()).hostname;
  const [tab] = context.pages();
  const cdp = await context.browser().newBrowserCDPSession();
  const [target] = (await cdp.send('Target.getTargets', { filter: [{ type: 'tab' }] })).targetInfos;
  assert.equal(target.type, 'tab');

  const blocked = [];
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.href === post + '?private=drop') {
      return route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><body style="background:rgb(116,216,200)"><h1>Example post</h1><p>Sample only.</p>',
      });
    }
    if (url.protocol === 'chrome-extension:' && url.hostname === id) return route.continue();
    if (url.origin === origin && route.request().method() === 'GET') return route.continue();
    blocked.push(url.origin + url.pathname);
    return route.abort();
  });

  await tab.goto('chrome-extension://' + id + '/help.html#screen');
  assert.equal(await tab.locator('main p[id]:visible').count(), 1);
  for (const width of [320, 375, 390, 768, 1024, 1440]) {
    await tab.setViewportSize({ width, height: 780 });
    const fits = await tab.evaluate(() => {
      const root = document.documentElement;
      const box = document.querySelector('main').getBoundingClientRect();
      return root.scrollWidth <= root.clientWidth && [...document.querySelectorAll('main *')].every(el =>
        [...el.getClientRects()].every(r => r.left >= box.left - 1 && r.right <= box.right + 1));
    });
    assert.ok(fits, 'Help content must fit at width ' + width);
  }
  await tab.goto(post + '?private=drop');
  await tab.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const [receiver] = await Promise.all([
    context.waitForEvent('page', { timeout: 8000 }),
    cdp.send('Extensions.triggerAction', { id, targetId: target.targetId }),
  ]);
  await receiver.waitForLoadState('domcontentloaded');
  assert.equal(new URL(receiver.url()).origin, origin);
  if (app) {
    const canvas = receiver.locator('#crop[open] canvas#crop-image');
    await canvas.waitFor({ state: 'visible', timeout: 8000 });
    assert.ok(await canvas.evaluate(el => el.width > 0 && el.height > 0));
    assert.equal(new URL(receiver.url()).hash, '');
    await receiver.locator('#apply-crop').click();
    await canvas.waitFor({ state: 'hidden', timeout: 5000 });
    console.log('Pochi accepted a real toolbar capture and applied the crop. Nothing submitted.');
  } else {
    const result = await receiver.evaluate(async () => {
      const [extensionId, nonce] = location.hash.slice(7).split('.');
      const take = () => chrome.runtime.sendMessage(extensionId, { type: 'pochi:take', nonce });
      const claims = await Promise.all([take(), take()]);
      const payload = claims.find(x => x.screenshot);
      if (!payload) throw new Error('Extension did not return an image');
      const image = new Image();
      image.src = payload.screenshot;
      await image.decode();
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      ctx.drawImage(image, 0, 0, 1, 1);
      return {
        url: payload.url, denied: claims.filter(x => x.error).length,
        rgb: Array.from(ctx.getImageData(0, 0, 1, 1).data).slice(0, 3),
      };
    });
    assert.equal(result.url, post);
    assert.equal(result.denied, 1);
    assert.ok(result.rgb.every((value, i) => Math.abs(value - [116, 216, 200][i]) < 8),
      'Capture must contain the fixture, not a blank or stale tab');
    console.log('Extension loaded, captured the correct tab, removed query data and delivered the image exactly once.');
  }
  assert.deepEqual(blocked, [], 'Unexpected remote request or app submission');
} finally {
  await context?.close();
  fixture.close();
}
