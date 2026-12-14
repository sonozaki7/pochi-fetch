// A small, deliberately lossy boundary. No storage, network, AI or library code.
// The caller parses a local JSON file, offers the choices, then imports one source.
export type Reference = { source: string; url: string };
type Row = Record<string, unknown>;

function object(value: unknown): value is Row {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function requireValue(ok: unknown, problem: string): asserts ok {
  if (!ok) throw new Error(problem);
}
function sourceText(value: unknown) {
  requireValue(typeof value === 'string' && value.length <= 8000,
    'Choose a post with text up to 8,000 characters.');
  const text = value.normalize('NFC').replace(/\r\n?/g,'\n')
    .replace(/[\p{Cf}\u0000-\u0008\u000b-\u001f\u007f-\u009f\u034f\u3164\ufe00-\ufe0f\uffa0\u{e0100}-\u{e01ef}]/gu,'').trim();
  requireValue(text, 'This record has no source text. For an image, attach your own crop.');
  return text;
}
function statusId(value: unknown) {
  const invalid = 'Use a direct HTTPS X post link matching the source ID.';
  requireValue(typeof value === 'string' && value.length <= 4096, invalid);
  const match = /^https:\/\/(?:(?:www|mobile)\.)?(?:x|twitter)\.com\/(?:i\/web|[a-z0-9_]{1,15})\/status\/([1-9]\d{0,19})(?:\/(?:photo|video)\/\d+)?\/?(?:[?#][^\s]*)?$/i.exec(value.trim());
  requireValue(match, invalid);
  return match[1]!;
}
function canonical(id: string) { return 'https://x.com/i/status/' + id; }

function rows(data: unknown): {items:unknown[]; demo:boolean} {
  let items: unknown[] = [], demo = false;
  if (Array.isArray(data)) items = data;
  else {
    requireValue(object(data) && !data.isError && !data.error && !data.errors, 'Choose valid Xbrain JSON, not an error response.');
    for (const version of [data.version, data.schemaVersion]) {
      requireValue(version === undefined || version === 1, 'Only Xbrain version 1 is supported.');
    }
    const fields = ['bookmarks','resources','results','data'].filter(key=>Object.hasOwn(data,key));
    requireValue(fields.length <= 1, 'Choose a single Xbrain collection.');
    const field = fields[0];
    if (!field) items = [data];
    else {
      const list = data[field];
      requireValue(Array.isArray(list), 'Expected a list of Xbrain records.');
      if (field === 'results') requireValue(data.mode === 'lexical_candidates', 'Choose an Xbrain search result.');
      if (object(data.source)) {
        requireValue(data.source.provider === undefined || data.source.provider === 'x', 'Only X sources are supported.');
        demo = data.source.demo === true || data.source.synthetic === true;
      }
      items = list;
    }
  }
  requireValue(items.length > 0 && items.length <= 10_000, 'Choose a file with 1 to 10,000 records.');
  return {items,demo};
}

function fromRow(item: unknown, demo: boolean): Reference {
  const invalid = 'Choose a valid Xbrain bookmark or X resource.';
  requireValue(object(item) && !item.isError && !item.error, invalid);
  const row = Object.hasOwn(item,'resource') ? item.resource : item;
  requireValue(object(row),invalid);
  const isResource = Object.hasOwn(row,'source');
  const identity = isResource ? row.source : row;
  requireValue(object(identity) && (!isResource || identity.provider === 'x'), invalid);
  const id = identity.id_str ?? identity.id ?? identity.tweet_id;
  requireValue(typeof id === 'string' || (Number.isSafeInteger(id) && Number(id) > 0), invalid);
  const key = String(id).trim();
  requireValue(/^[a-z0-9_-]{1,128}$/i.test(key),invalid);
  const numeric = /^[1-9]\d{0,19}$/.test(key);
  if (identity.url !== undefined && identity.url !== '') {
    requireValue(statusId(identity.url) === key, 'The post link and source ID disagree.');
  }
  const extended = object(row.extended_tweet) ? row.extended_tweet : {};
  const source = sourceText(extended.full_text ?? row.full_text ?? row.text);
  return {source, url: numeric && !demo ? canonical(key) : ''};
}

export function referenceChoices(data: unknown): {index:number;label:string}[] {
  const {items,demo} = rows(data);
  const choices: {index:number;label:string}[] = [];
  for (const [index,item] of items.entries()) {
    try {
      const {source} = fromRow(item,demo);
      const preview = source.replace(/\s+/g,' ');
      choices.push({index, label:preview.length > 100 ? Array.from(preview.slice(0,202)).slice(0,100).join('') + '…' : preview});
    } catch (err) {
      // A mixed resource library may also contain non-X links and image-only posts.
      // Do not accidentally reindex or substitute another record for a bad one.
      if (items.length === 1) throw err;
    }
  }
  requireValue(choices.length, 'No supported X posts with source text were found.');
  return choices;
}

export function parseReference(data: unknown, index?: number): Reference {
  const {items,demo} = rows(data);
  requireValue(index !== undefined || items.length === 1, 'Pick a single post to bring into Pochi.');
  requireValue(index === undefined || Number.isInteger(index), 'Pick a post in this file.');
  const position = index ?? 0;
  requireValue(position >= 0 && position < items.length, 'Pick a post in this file.');
  return fromRow(items[position],demo);
}

export function exportReference(input: Reference) {
  const id = statusId(input?.url);
  return {
    schemaVersion:1, source:{provider:'x',coverage:'partial'},
    bookmarks:[{id,text:sourceText(input.source),url:canonical(id)}]
  } as const;
}
