import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, chmodSync, lstatSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { check, draft, Problem, type Entry, type Memory, type Target } from './domain.ts';

export type Run = {
  id: string; entry: string; alias: string; created: number;
  state: 'sending' | 'confirmed' | 'uncertain' | 'blocked';
  detail: string; remote: string; reply: string;
};
export const day = 86_400_000;
export const digest = (s: string) => createHash('sha256').update(s).digest('hex');
export function directory() {
  return resolve(process.env.POCHI_HOME || join(homedir(), '.pochi-fetch'));
}
function parse<T>(row: Record<string,unknown> | undefined): T | undefined {
  return row && JSON.parse(String(row.data)) as T;
}

export class Store {
  #db: DatabaseSync;
  constructor(dir = directory(), readOnly = false) {
    let path = dir;
    if (dir !== ':memory:') {
      if (!readOnly) mkdirSync(dir, { recursive: true, mode: 0o700 });
      check(lstatSync(dir).isDirectory(), 'Use a private data folder, not a symlink.');
      if (process.platform !== 'win32') {
        check(!(lstatSync(dir).mode & 0o077), 'Choose a private POCHI_HOME folder (permissions 700).');
      }
      path = join(dir, 'pochi.sqlite');
      const f = lstatSync(path, {throwIfNoEntry: false});
      check(!f || f.isFile() && f.nlink === 1, 'Expected a regular, private database.');
    }
    this.#db = new DatabaseSync(path, { readOnly, enableDoubleQuotedStringLiterals: false });
    this.#db.exec('PRAGMA busy_timeout=4000; PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF;');
    if (readOnly) return;
    if (path !== ':memory:') chmodSync(path, 0o600);
    this.#db.exec([
      'PRAGMA secure_delete=ON; PRAGMA synchronous=FULL;',
      'CREATE TABLE IF NOT EXISTS inbox (id TEXT PRIMARY KEY, created INTEGER NOT NULL, expires INTEGER, data TEXT NOT NULL, image TEXT NOT NULL, mention TEXT);',
      'CREATE TABLE IF NOT EXISTS notes (id TEXT PRIMARY KEY, updated INTEGER NOT NULL, data TEXT NOT NULL);',
      'CREATE TABLE IF NOT EXISTS targets (alias TEXT PRIMARY KEY, data TEXT NOT NULL);',
      'CREATE TABLE IF NOT EXISTS runs (id TEXT PRIMARY KEY, entry TEXT NOT NULL REFERENCES inbox(id) ON DELETE CASCADE, alias TEXT NOT NULL, data TEXT NOT NULL, brief TEXT NOT NULL, UNIQUE(entry,alias));',
      'CREATE TABLE IF NOT EXISTS seen (hash TEXT PRIMARY KEY, created INTEGER NOT NULL);',
      'CREATE TABLE IF NOT EXISTS flags (name TEXT PRIMARY KEY, value TEXT NOT NULL);'
    ].join('\n'));
  }
  close() { this.#db.close(); }
  transaction<T>(fn: () => T) {
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.#db.exec('COMMIT');
      return result;
    } catch (err) { this.#db.exec('ROLLBACK'); throw err; }
  }
  get(key: string) {
    return this.#db.prepare('SELECT value FROM flags WHERE name=?').get(key)?.value as string | undefined;
  }
  set(key: string, val: string) {
    this.#db.prepare('INSERT OR REPLACE INTO flags VALUES (?,?)').run(key, val);
  }
  expire(now = Date.now()) {
    this.#db.prepare('DELETE FROM inbox WHERE expires IS NOT NULL AND expires<=?').run(now);
    this.#db.prepare('DELETE FROM seen WHERE created<?').run(now - 30 * day);
  }
  list(): Entry[] {
    return this.#db.prepare('SELECT data FROM inbox WHERE expires IS NULL OR expires>? ORDER BY created DESC').all(Date.now())
      .map(row => parse<Entry>(row)!);
  }
  read(id: string) {
    const e = parse<Entry>(this.#db.prepare('SELECT data FROM inbox WHERE id=? AND (expires IS NULL OR expires>?)').get(id, Date.now()));
    check(e, 'This item was removed or expired.', 404);
    return e;
  }
  image(id: string) {
    this.read(id);
    return String(this.#db.prepare('SELECT image FROM inbox WHERE id=?').get(id)?.image ?? '');
  }
  mention(id: string) {
    this.read(id);
    return this.#db.prepare('SELECT mention FROM inbox WHERE id=?').get(id)?.mention as string | undefined;
  }
  add(e: Entry, image = '', mention = '') {
    this.#db.prepare('INSERT INTO inbox VALUES (?,?,?,?,?,?)').run(e.id, e.created,
      e.origin === 'x' ? e.created + day : null, JSON.stringify(e), image, mention || null);
    return e;
  }
  hasSeen(key: string) {
    return !!this.#db.prepare('SELECT hash FROM seen WHERE hash=?').get(digest(key));
  }
  claim(key: string) {
    return this.#db.prepare('INSERT OR IGNORE INTO seen VALUES (?,?)').run(digest(key), Date.now()).changes === 1;
  }
  replace(e: Entry) {
    check(this.#db.prepare('UPDATE inbox SET data=? WHERE id=?').run(JSON.stringify(e), e.id).changes === 1,
      'This item is no longer in the inbox.', 404);
  }
  remove(id: string) {
    check(!this.runs(id).some(r => r.state === 'sending'), 'Wait for the handoff to finish first.', 409);
    this.#db.prepare('DELETE FROM inbox WHERE id=?').run(id);
  }
  notes(): Memory[] {
    return this.#db.prepare('SELECT data FROM notes ORDER BY updated DESC').all().map(row => parse<Memory>(row)!);
  }
  save(n: Memory) {
    this.#db.prepare('INSERT OR REPLACE INTO notes VALUES (?,?,?)').run(n.id, n.updated, JSON.stringify(n));
  }
  forget(id: string) { this.#db.prepare('DELETE FROM notes WHERE id=?').run(id); }
  targets(): Target[] {
    return this.#db.prepare('SELECT data FROM targets ORDER BY alias').all().map(row => parse<Target>(row)!);
  }
  find(alias: string) {
    if (alias === draft.alias) return draft;
    const t = parse<Target>(this.#db.prepare('SELECT data FROM targets WHERE alias=?').get(alias));
    check(t, 'Shortcut #' + alias + ' not found. Add it or choose a different destination.', 404);
    return t;
  }
  addTarget(t: Target) {
    check(this.#db.prepare('INSERT OR IGNORE INTO targets VALUES (?,?)').run(t.alias, JSON.stringify(t)).changes,
      'This shortcut name is in use. Pick another name.', 409);
  }
  removeTarget(alias: string) { this.#db.prepare('DELETE FROM targets WHERE alias=?').run(alias); }
  runs(id?: string): Run[] {
    const rows = id ? this.#db.prepare('SELECT data FROM runs WHERE entry=?').all(id) : this.#db.prepare('SELECT data FROM runs').all();
    return rows.map(row => parse<Run>(row)!);
  }
  begin(entry: string, alias: string, brief: string) {
    this.read(entry);
    const run: Run = { id: randomUUID(), alias, entry, state: 'sending', detail: 'Waiting for confirmation.', remote: '', reply: '', created: Date.now() };
    const ok = this.#db.prepare('INSERT OR IGNORE INTO runs VALUES (?,?,?,?,?)').run(run.id, entry, alias, JSON.stringify(run), brief);
    if (!ok.changes) throw new Problem('This handoff was already attempted. Check the receipt; it will not run twice.', 409);
    return run;
  }
  finish(r: Run, state: Run['state'], detail: string, remote = '', reply = '') {
    const updated = { ...r, state, detail, remote, reply };
    this.#db.prepare('UPDATE runs SET data=? WHERE id=?').run(JSON.stringify(updated), r.id);
    return updated;
  }
  recovery() {
    this.expire();
    for (const r of this.runs()) if (r.state === 'sending') {
      this.finish(r, 'uncertain', 'Pochi stopped while sending. Check the destination before doing anything else. Not retried.');
    }
  }
  brief(id: string) {
    const row = this.#db.prepare('SELECT brief,entry FROM runs WHERE id=?').get(id);
    check(row, 'No handoff with that ID.', 404);
    this.read(String(row.entry));
    return String(row.brief);
  }
}
