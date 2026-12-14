const APP = 'http://127.0.0.1:4317';
const HOSTS = ['x.com', 'twitter.com'].flatMap(host => [host, 'www.' + host, 'mobile.' + host]);
const pages = HOSTS.map(host => 'https://' + host + '/*');
const postLinks = HOSTS.map(host => 'https://' + host + '/*/status/*');
const TTL = 20_000;
const denied = { error: 'Capture unavailable. Click Pochi again on the original post.' };

function parse(raw) {
  if (typeof raw !== 'string' || !URL.canParse(raw)) return null;
  const u = new URL(raw);
  if (u.protocol !== 'https:' || !HOSTS.includes(u.hostname) || u.port || u.username || u.password) return null;
  return u;
}

// Keep post identifiers, not query strings, search terms, profile URLs or private routes.
export function postURL(raw) {
  const match = parse(raw)?.pathname.match(/^\/(\w{1,15}|i\/web)\/status\/([1-9]\d{0,19})(?:\/(?:photo|video)\/\d+)?\/?$/);
  if (!match) return '';
  return 'https://x.com/' + (match[1] === 'i/web' ? 'i' : match[1]) + '/status/' + match[2];
}

function allowed(raw) {
  const path = parse(raw)?.pathname;
  if (!path || /^\/(?:account|chat|compose|grok|login|logout|messages|notifications|oauth|settings|signup)(?:\/|$)/i.test(path)) return false;
  if (postURL(raw)) return true;
  if (/^\/i(?:\/|$)/i.test(path)) return /^\/i\/(?:bookmarks|lists\/\d+)\/?$/.test(path);
  return /^\/(?:\w{1,15}(?:\/(?:media|with_replies|highlights))?\/?)?$/.test(path);
}

async function capture(api, tab) {
  // captureVisibleTab targets a window, not a tab. Reject even an intervening switch back.
  let changed = false;
  const activated = info => {
    if (info.windowId === tab.windowId && info.tabId !== tab.id) changed = true;
  };
  const updated = (id, change) => {
    if (id === tab.id && (change.url || change.status === 'loading')) changed = true;
  };
  const check = async () => {
    const [now] = await api.tabs.query({ active: true, windowId: tab.windowId });
    if (changed || now?.id !== tab.id || now.url !== tab.url || now.pendingUrl) throw new Error();
  };
  api.tabs.onActivated.addListener(activated);
  api.tabs.onUpdated.addListener(updated);
  try {
    await check();
    const data = await api.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 90 });
    await check();
    if (!data?.startsWith('data:image/jpeg;base64,') || data.length > 5_000_000) throw new Error();
    return data;
  } finally {
    api.tabs.onActivated.removeListener(activated);
    api.tabs.onUpdated.removeListener(updated);
  }
}

export function install(api) {
  // Memory only. A stopped worker loses its pending captures rather than writing them to disk.
  const pending = new Map();

  async function deliver(tab, payload) {
    const nonce = crypto.randomUUID().replaceAll('-', '');
    const url = APP + '/#fetch=' + api.runtime.id + '.' + nonce;
    const timer = setTimeout(() => pending.delete(nonce), TTL);
    try {
      const destination = api.tabs.create({ url, windowId: tab.windowId });
      pending.set(nonce, { payload, destination, timer, expires: Date.now() + TTL });
      await destination;
    } catch {
      clearTimeout(timer);
      pending.delete(nonce);
      throw new Error();
    }
  }

  async function take(message, sender) {
    if (message?.type !== 'pochi:take' || sender.id || sender.frameId !== 0 ||
        sender.origin !== APP || !Number.isInteger(sender.tab?.id) ||
        !/^[a-f0-9]{32}$/.test(message.nonce)) return denied;
    const root = APP + '/';
    if (sender.url !== root && sender.url !== root + '#fetch=' + api.runtime.id + '.' + message.nonce) return denied;
    const entry = pending.get(message.nonce);
    if (!entry || (await entry.destination).id !== sender.tab.id || Date.now() >= entry.expires) return denied;
    // Re-check atomically after awaiting the tab ID; racing claims cannot both succeed.
    if (!pending.delete(message.nonce)) return denied;
    clearTimeout(entry.timer);
    return entry.payload;
  }

  function help(section) {
    return api.tabs.create({ url: api.runtime.getURL('help.html#' + section) });
  }

  async function open(info, tab) {
    if (!tab?.active || !Number.isInteger(tab.id) || !Number.isInteger(tab.windowId) ||
        !allowed(tab.url) || info.frameId || (info.pageUrl && info.pageUrl !== tab.url)) return help('page');
    const url = postURL(tab.url);
    try {
      if (info.menuItemId === 'text') {
        const text = info.selectionText?.trim();
        if (!text || text.length > 8000) return help('selection');
        await deliver(tab, { url, text });
      } else if (info.menuItemId === 'link') {
        const link = postURL(info.linkUrl);
        if (!link) return help('page');
        await deliver(tab, { url: link });
      } else if (info.menuItemId === 'screen') {
        await deliver(tab, { url, screenshot: await capture(api, tab) });
      }
    } catch {
      return help('screen');
    }
  }

  api.runtime.onInstalled.addListener(() => {
    api.contextMenus.create({ id: 'text', title: 'Ask Pochi about this selection', contexts: ['selection'], documentUrlPatterns: pages });
    api.contextMenus.create({ id: 'link', title: 'Send post link to Pochi', contexts: ['link'], documentUrlPatterns: pages, targetUrlPatterns: postLinks });
    api.contextMenus.create({ id: 'screen', title: 'Capture this screen for Pochi', contexts: ['page', 'image'], documentUrlPatterns: pages });
  });
  api.action.onClicked.addListener(tab => open({ menuItemId: 'screen' }, tab));
  api.contextMenus.onClicked.addListener(open);
  api.runtime.onMessageExternal.addListener((message, sender, respond) => {
    take(message, sender).then(respond, () => respond(denied));
    return true;
  });
}
