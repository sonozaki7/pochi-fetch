import { strict as assert } from 'node:assert';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { install, postURL } from '../extension/capture.js';

const origin = 'http://127.0.0.1:4317';
const id = 'abcd'.repeat(8);
const shot = 'data:image/jpeg;base64,dGVzdA==';

function event() {
  const listeners = new Set();
  return {
    addListener: fn => listeners.add(fn),
    removeListener: fn => listeners.delete(fn),
    send: (...args) => [...listeners].map(fn => fn(...args))[0],
    count: () => listeners.size,
  };
}

function fixture() {
  const opened = [];
  const tab = { id: 9, windowId: 2, active: true, url: 'https://x.com/example/status/42/photo/1?token=not-needed' };
  const api = {
    runtime: { id, getURL: path => 'chrome-extension://' + id + '/' + path, onInstalled: event(), onMessageExternal: event() },
    contextMenus: { onClicked: event() },
    action: { onClicked: event() },
    tabs: {
      onActivated: event(), onUpdated: event(),
      query: async () => [tab],
      create: async params => ({ ...params, id: 100 + opened.push(params.url) }),
      captureVisibleTab: async () => shot,
    },
  };
  install(api);
  const menu = info => api.contextMenus.onClicked.send(info, tab);
  const take = (sender = {}, request = {}, index = opened.length - 1) => new Promise(resolve => {
    const url = opened[index];
    api.runtime.onMessageExternal.send(
      { type: 'pochi:take', nonce: url.split('.').at(-1), ...request },
      { origin, url, frameId: 0, tab: { id: index + 101 }, ...sender },
      resolve,
    );
  });
  return { api, opened, tab, take, menu, click: () => api.action.onClicked.send(tab) };
}

test('no host, injection or storage permissions; restrict external clients to the app', () => {
  const manifest = JSON.parse(readFileSync(new URL('../extension/manifest.json', import.meta.url)));
  assert.deepEqual(manifest.permissions.sort(), ['activeTab', 'contextMenus']);
  assert.equal(manifest.host_permissions, undefined);
  assert.equal(manifest.content_scripts, undefined);
  assert.deepEqual(manifest.externally_connectable, { matches: [origin + '/*'] });
});

test('link normalization keeps only a post identifier, never redirects or search terms', () => {
  assert.equal(postURL('https://mobile.twitter.com/Foo_1/status/9999999999999999999/video/2?t=p#q'), 'https://x.com/Foo_1/status/9999999999999999999');
  assert.equal(postURL('https://x.com/i/web/status/23'), 'https://x.com/i/status/23');
  for (const value of [
    'https://x.com/a/status/123/trailing', 'https://twitter.com.evil.invalid/a/status/1',
    'https://login@x.com/a/status/1', 'https://x.com:8181/a/status/1',
    'http://x.com/a/status/1', 'https://x.com/home', 'https://x.com/a/status/1junk',
    'https://x.com/a/status/000', 'https://t.co/link', 'not a link',
  ]) assert.equal(postURL(value), '');
});

test('selection and link work without a screenshot, private data never enters a URL', async () => {
  const { api, tab, menu, opened, take } = fixture();
  api.tabs.captureVisibleTab = () => assert.fail('No screen access on a selection or link');
  await menu({ menuItemId: 'text', selectionText: '  A private thought.  ' });
  tab.url = 'https://x.com/search?q=not-needed';
  await menu({ menuItemId: 'link', linkUrl: 'https://twitter.com/other/status/7?drop=yes' });
  await menu({ menuItemId: 'text', selectionText: 'Useful post' });
  for (const url of opened) {
    assert.ok(url.startsWith(origin + '/#fetch=' + id + '.'));
    assert.match(url.split('.').at(-1), /^[a-f0-9]{32}$/);
    assert.ok(!/not-needed|private|drop|Useful|status/.test(url));
  }
  assert.deepEqual(await take({}, {}, 1), { url: 'https://x.com/other/status/7' });
  assert.deepEqual(await take({}, {}, 0), { url: 'https://x.com/example/status/42', text: 'A private thought.' });
  assert.deepEqual(await take(), { url: '', text: 'Useful post' });
});

test('screen capture is bound to a single expected top-level app tab, even during a race', async () => {
  const { api, click, take, opened } = fixture();
  await click();
  assert.equal(api.tabs.onUpdated.count(), 0);
  assert.equal(api.tabs.onActivated.count(), 0);
  for (const impostor of [
    { frameId: 1 }, { tab: { id: 1000 } }, { origin: 'null' }, { origin: 'http://127.0.0.1:4318' },
    { id: 'other-extension' }, { url: origin + '/other' }, { url: origin + '/?q=leak' },
    { url: opened[0].replace('127.0.0.1', 'localhost') }, { url: opened[0] + 'extra' },
  ]) assert.ok((await take(impostor)).error);
  assert.ok((await take({}, { nonce: 'a'.repeat(32) })).error);
  assert.ok((await take({}, { type: 'other' })).error);
  const results = await Promise.all([take(), take({ url: origin + '/' })]);
  assert.deepEqual(results.find(x => !x.error), { url: 'https://x.com/example/status/42', screenshot: shot });
  assert.equal(results.filter(x => x.error).length, 1);
  assert.ok((await take()).error);
});

test('expired captures cannot be recovered even if background timers run late', async t => {
  let expire;
  t.mock.method(globalThis, 'setTimeout', (fn, ms) => { expire = fn; assert.ok(ms <= 20_000); });
  const { click, take } = fixture();
  const now = Date.now();
  const clock = t.mock.method(Date, 'now', () => now);
  await click();
  clock.mock.mockImplementation(() => now + 20_000);
  assert.ok((await take()).error);
  expire();
  clock.mock.mockImplementation(() => now);
  assert.ok((await take()).error);
});

test('a mid-capture switch, return, page change, missing grant or huge image drops the capture', async () => {
  for (const failure of ['switch', 'switch-back', 'navigated', 'ungranted', 'failed', 'large']) {
    const { api, tab, click, opened } = fixture();
    api.tabs.captureVisibleTab = async () => {
      if (failure === 'switch') api.tabs.query = async () => [{ ...tab, id: 77 }];
      if (failure === 'switch-back') {
        api.tabs.onActivated.send({ tabId: 50, windowId: tab.windowId });
        api.tabs.onActivated.send({ tabId: tab.id, windowId: tab.windowId });
      }
      if (failure === 'navigated') api.tabs.onUpdated.send(tab.id, { status: 'loading' });
      if (failure === 'ungranted') api.tabs.query = async () => [{ id: tab.id }];
      if (failure === 'failed') throw new Error('sensitive capture failure');
      return failure === 'large' ? shot + 'a'.repeat(5_000_000) : shot;
    };
    await click();
    assert.deepEqual(opened, [api.runtime.getURL('help.html#screen')], failure);
    assert.equal(api.tabs.onUpdated.count(), 0);
    assert.equal(api.tabs.onActivated.count(), 0);
  }
});

test('private and unrelated pages, frames and oversized selections get a local explanation', async () => {
  const { api, tab, click, opened, menu } = fixture();
  let screenshots = 0;
  api.tabs.captureVisibleTab = () => { screenshots++; return shot; };
  await menu({ menuItemId: 'text', selectionText: 'x'.repeat(8001) });
  await menu({ menuItemId: 'screen', frameId: 5 });
  await menu({ menuItemId: 'link', linkUrl: 'https://example.org/other' });
  for (const url of [
    'https://x.com/messages', 'https://x.com/messages/123', 'https://x.com/i/chat/42',
    'https://x.com/messages/media', 'https://x.com/settings/media', 'https://x.com/i/media',
    'https://x.com/i/flow/login', 'https://x.com/settings', 'https://x.com/settings/security',
    'https://unrelated.invalid/', 'https://x.com.face.invalid/home', 'chrome://settings/',
  ]) {
    tab.url = url;
    await click();
  }
  assert.equal(screenshots, 0);
  assert.equal(opened[0], api.runtime.getURL('help.html#selection'));
  assert.ok(opened.slice(1).every(url => url === api.runtime.getURL('help.html#page')));
});
