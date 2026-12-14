import type { D1Database } from '@cloudflare/workers-types';
import type { IdentityStore } from './identity.ts';

function parent(key:string,value:string,owner?:string) {
  const issued=/^oauth:(?:grant|token):([\w-]{43}):/.exec(key);
  if(issued)return 'id:user:'+issued[1];
  if (key.startsWith('id:session:')) return 'id:user:' + JSON.parse(value).id;
  if (key.startsWith('space:')) return 'id:user:' + key.slice('space:'.length);
  if (key.startsWith('or:') || key.startsWith('device:')) {
    if (!owner) throw Error('Missing account.');
    return 'id:user:'+owner;
  }
  return null;
}

export class Records implements IdentityStore {
  #db: D1Database;
  #owner?: string;
  constructor(db:D1Database,owner?:string) { this.#db=db; this.#owner=owner; }
  forUser(id:string) { return new Records(this.#db,id); }
  async get(key:string) {
    const row=await this.#db.prepare('SELECT v FROM pochi WHERE k=? AND (expires IS NULL OR expires>?)')
      .bind(key,Date.now()).first<{v:string}>();
    return row?.v ?? null;
  }
  async put(key:string,value:string,expires:number|null) {
    await this.#db.prepare('INSERT INTO pochi(k,v,expires,owner) VALUES(?,?,?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v, expires=excluded.expires, owner=excluded.owner')
      .bind(key,value,expires,parent(key,value,this.#owner)).run();
  }
  async create(key:string,value:string,expires:number|null) {
    const result=await this.#db.prepare('INSERT INTO pochi(k,v,expires,owner) VALUES(?,?,?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v, expires=excluded.expires, owner=excluded.owner WHERE pochi.expires<=?')
      .bind(key,value,expires,parent(key,value,this.#owner),Date.now()).run();
    return result.meta.changes===1;
  }
  async compareAndSet(key:string,expected:string,value:string) {
    const result=await this.#db.prepare('UPDATE pochi SET v=? WHERE k=? AND v=? AND (expires IS NULL OR expires>?)')
      .bind(value,key,expected,Date.now()).run();
    return result.meta.changes===1;
  }
  async take(key:string) {
    const row=await this.#db.prepare('DELETE FROM pochi WHERE k=? RETURNING v,expires')
      .bind(key).first<{v:string;expires:number|null}>();
    return row&&(row.expires===null||row.expires>Date.now())?row.v:null;
  }
  async delete(key:string) { await this.#db.prepare('DELETE FROM pochi WHERE k=?').bind(key).run(); }
  async cleanup() {
    await this.#db.prepare('DELETE FROM pochi WHERE k IN (SELECT k FROM pochi WHERE expires<=? ORDER BY expires LIMIT 32)')
      .bind(Date.now()).run();
  }
  async page(prefix:string,after:string,limit:number) {
    const result=await this.#db.prepare('SELECT k,v,expires FROM pochi WHERE k>=? AND k<? AND k>? AND (expires IS NULL OR expires>?) ORDER BY k LIMIT ?')
      .bind(prefix,prefix+'\uffff',after,Date.now(),limit).all<{k:string;v:string;expires:number|null}>();
    return result.results;
  }
  // A shared, atomic counter. Requests above the limit do not keep writing.
  async allow(key:string,limit:number,period:number) {
    const window=Math.floor(Date.now()/period);
    const row=await this.#db.prepare("INSERT INTO pochi(k,v,expires) VALUES(?,'1',?) ON CONFLICT(k) DO UPDATE SET v=CAST(CAST(v AS INTEGER)+1 AS TEXT) WHERE CAST(v AS INTEGER)<?")
      .bind('limit:'+window+':'+key,(window+1)*period,limit).run();
    return row.meta.changes===1;
  }
}
