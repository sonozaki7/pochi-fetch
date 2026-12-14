import type { Records } from './storage.ts';

// Minimal storage surface used by the pinned Workers OAuth provider. It runs against
// the same strongly consistent, expiring records as the app, not a shared KV namespace.
// Encrypted grants and tokens belong to a user and cascade on account deletion.
export class OAuthData {
  #db: Records;
  constructor(db:Records) {this.#db=db;}
  async get(key:string,options?:{type?:string}|string) {
    const data=await this.#db.get('oauth:'+key);
    if(data===null)return null;
    const item=JSON.parse(data);
    const type=typeof options==='string'?options:options?.type;
    return type==='json'?JSON.parse(item.value):item.value;
  }
  async put(key:string,value:string,opts:{expiration?:number;expirationTtl?:number;metadata?:unknown}={}) {
    if(typeof value!=='string'||value.length>100_000||key.length>2048)throw Error('Invalid authorization record.');
    const expires=opts.expiration ? opts.expiration*1000 : Date.now()+1000*(opts.expirationTtl??31*86400);
    await this.#db.put('oauth:'+key,JSON.stringify({value,metadata:opts.metadata}),expires);
  }
  async delete(key:string){await this.#db.delete('oauth:'+key);}
  async list({prefix='',cursor='',limit=50}:{prefix?:string;cursor?:string;limit?:number}={}) {
    const n=Math.min(50,limit);
    const rows=await this.#db.page('oauth:'+prefix,cursor,n+1);
    const keys=rows.slice(0,n).map(row=>({name:row.k.slice(6),metadata:JSON.parse(row.v).metadata,
      expiration:row.expires?Math.floor(row.expires/1000):undefined}));
    return {keys,list_complete:rows.length<=n,...(rows.length>n?{cursor:rows[n-1]!.k}:{})};
  }
}
