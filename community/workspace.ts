import {
  check, draft, entry, memory, prepareBrief, Problem, relevant, slug, target, text,
  type Entry, type Memory, type Target
} from '../src/domain.ts';
import type { IdentityStore } from './identity.ts';
import { OpenRouter, ProviderError } from './provider.ts';

type Input = Record<string,unknown>;
type Inbox = Target & {inboxId?:string};
type Item = Entry & { transientImage?: boolean; busyUntil?: number;
  queued?: {inboxId:string;brief:string;at:number}; agentReply?:string; answeredBy?:string };
export type Connection = {id:string;inboxId:string;alias:string;name:string;host:string;expires:number};
type Space = { targets:Inbox[]; notes:Memory[]; entries:Item[]; requests:string[]; connections?:Connection[];
  mentions?:{since:number;paused:boolean;lastControl:string} };
const empty = ():Space=>({targets:[],notes:[],entries:[],requests:[]});
const parse = (row:string|null):Space=>{
  const s:Space=row?JSON.parse(row):empty();
  s.entries=s.entries.filter(e=>e.origin!=='x'||e.created+86_400_000>Date.now());
  return s;
};
const size = (s:string)=>new TextEncoder().encode(s).length;
const unavailable = 'The answer was interrupted. Check your connection before trying again.';
const noImage = 'The original image was not stored. Attach it to a new question to try again.';

function findTarget(s:Space,name:unknown) {
  const alias=slug(name);
  if(alias===draft.alias) return draft;
  const t=s.targets.find(x=>x.alias===alias);
  check(t,'No such shortcut. Choose a destination first.',404);
  return t;
}
function findEntry(s:Space,id:unknown) {
  const e=s.entries.find(row=>row.id===id);
  check(e,'This item was removed or does not exist.',404);
  return e;
}
function busy(e:Item) { return (e.busyUntil||0)>Date.now(); }
function reserve(s:Space,e:Item) {
  check(!e.answer && !busy(e),'This has already been answered or is in progress.',409);
  check(!s.entries.some(busy),'An answer is in progress. Check your inbox in a moment.',409);
  check(!e.url||e.source||e.transientImage||e.origin==='x'&&!e.error.startsWith('Post not read.'),'A link alone doesn’t include the post. Add the text or a cropped screenshot.');
  e.busyUntil=Date.now()+80_000;
  e.error='';
}
function matching(s:Space,e:Item,include:boolean) {
  return include?relevant(s.notes,e.project,e.question+' '+e.source):[];
}

// One bounded document per account. Compare-and-set prevents simultaneous tabs from
// overwriting each other. Model calls never run inside a retried operation.
export class Workspace {
  #store: IdentityStore;
  #owner: string;
  #key: string;
  #router: OpenRouter;
  constructor(store:IdentityStore,owner:string,router:OpenRouter) {
    this.#store=store; this.#owner=owner; this.#key='space:'+owner; this.#router=router;
  }
  async read() {
    const before=await this.#store.get(this.#key),s=parse(before);
    if(before&&before.includes('"origin":"x"')){
      const after=JSON.stringify(s);
      if(before!==after)await this.#store.compareAndSet(this.#key,before,after);
    }
    return s;
  }
  async view() {
    const s=await this.read();
    const entries=s.entries.map(e=>e.busyUntil&&!busy(e)?{...e,error:e.transientImage?noImage:unavailable}:e);
    return {entries,targets:s.targets,notes:s.notes,busy:entries.filter(busy).map(e=>e.id),
      mentions:s.mentions,connections:(s.connections||[]).filter(c=>c.expires>Date.now())};
  }
  async update<T>(change:(s:Space)=>T,finishing=false) {
    for(let attempt=0;attempt<4;attempt++) {
      const before=await this.#store.get(this.#key);
      const value=parse(before);
      const result=change(value);
      const next=JSON.stringify(value);
      // Leave room for a pending answer. Deletions must still work above the soft limit.
      const bytes=size(next);
      check(bytes<=(finishing?850_000:700_000) || (before && bytes<=size(before)),
        'Your beta storage is full. Download your notes and remove older items first.',413);
      const written=before===null ? await this.#store.create(this.#key,next,null)
        : await this.#store.compareAndSet(this.#key,before,next);
      if(written) return result;
    }
    throw new Problem('This changed in another tab. Reload to see the latest version.',409);
  }

  async finish(item:Item,notes:Memory[],image?:string) {
    let result:Partial<Item>;
    try {
      const r=await this.#router.answer(this.#owner,{
        question:item.question,source:item.source,image,
        notes:notes.map(n=>n.stance+': '+n.thought+(n.outcome?' — observed result: '+n.outcome:''))
      });
      result={answer:text(r.answer,16000,'answer',true),model:r.model,memoryIds:notes.map(n=>n.id),error:''};
    } catch(err) {
      const message=err instanceof ProviderError?err.message:'Pochi couldn’t finish the answer.';
      result={error:message+(image?' '+noImage:'')};
    }
    return this.update(s=>{
      const e=findEntry(s,item.id);
      check(e.busyUntil===item.busyUntil,'A later request replaced this one.',409);
      delete e.busyUntil;
      return Object.assign(e,result);
    },true);
  }

  async handle(path:string,o:Input) {
    switch(path) {
      case '/api/compose': {
        const key=text(o.requestId,40,'request ID',true);
        check(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(key),'Invalid request ID.');
        const image=o.image||'';
        check(typeof image==='string' && image.length<=4_194_327 && (!image||image.startsWith('data:image/jpeg;base64,/9j/')),
          'Select a cropped JPEG up to 3 MB.');
        const ask=o.mode==='ask'||!!image;
        if (ask) check(await this.#router.connected(this.#owner),'Connect your own AI first, or prepare a text draft.',409);
        const {item,notes}=await this.update(s=>{
          check(!s.requests.includes(key),'This request is already in the inbox.',409);
          check(s.entries.length<100,'The beta inbox holds 100 items. Delete an older item to make space.',409);
          check(o.mode==='ask'||o.mode==='send','Use Memory to keep your own notes.');
          const t=o.mode==='send'? findTarget(s,o.alias):undefined;
          const dest=t===draft?{...draft,project:slug(o.project||'personal','project')}:t;
          const item:Item=entry(o,dest);
          // The crop exists only in this request. Never persist a data URL in the image field.
          if(image) { item.image=false; item.transientImage=true; }
          if(ask) reserve(s,item);
          s.entries.unshift(item);
          s.requests=[key,...s.requests].slice(0,200);
          return {item,notes:matching(s,item,o.useMemory!==false)};
        });
        return ask ? this.finish(item,notes,image) : item;
      }
      case '/api/retry': {
        const {item,notes}=await this.update(s=>{
          const item=findEntry(s,o.id);
          check(!item.transientImage,noImage,409);
          reserve(s,item);
          return {item,notes:matching(s,item,o.useMemory!==false)};
        });
        return this.finish(item,notes);
      }
      case '/api/delete':return this.update(s=>{
        const e=findEntry(s,o.id);
        check(!busy(e),'Wait until the request finishes.',409);
        s.entries=s.entries.filter(x=>x.id!==e.id);
        return {};
      });
      case '/api/notes':return this.update(s=>{
        const old=o.id?s.notes.find(n=>n.id===o.id):undefined;
        check(!o.id||old,'This note was removed.',404);
        check(old||s.notes.length<250,'The beta holds 250 notes. Download and remove older notes first.',409);
        const n=memory(o,old?.id);
        s.notes=[n,...s.notes.filter(m=>m.id!==n.id)];
        return n;
      });
      case '/api/forget':return this.update(s=>{
        check(s.notes.some(n=>n.id===o.id),'This note was removed.',404);
        s.notes=s.notes.filter(n=>n.id!==o.id);
        return {};
      });
      case '/api/shortcut':return this.update(s=>{
        check(o.engine==='draft'||o.engine==='inbox','The community site cannot run commands.',403);
        check(s.targets.length<32,'Remove a shortcut before adding more.',409);
        const t:Inbox=target({...o,phone:false});
        if(t.engine==='inbox') t.inboxId=crypto.randomUUID();
        check(!s.targets.some(x=>x.alias===t.alias),'This name is taken in your account. Choose another.',409);
        s.targets.push(t);
        s.targets.sort((a,b)=>a.alias.localeCompare(b.alias));
        return t;
      });
      case '/api/remove-shortcut':return this.update(s=>{
        const t=findTarget(s,o.alias); check(t!==draft,'This shortcut is built in.');
        if(t.engine==='inbox')s.connections=s.connections?.filter(c=>c.alias!==t.alias);
        s.targets=s.targets.filter(x=>x.alias!==t.alias);
        return {};
      });
      case '/api/revoke':return this.update(s=>{
        check(s.connections?.some(c=>c.id===o.id),'This app is already disconnected.',404);
        s.connections=(s.connections||[]).filter(c=>c.id!==o.id);
        return {};
      });
      case '/api/queue':return this.update(s=>{
        const e=findEntry(s,o.id);
        const t=s.targets.find(x=>x.alias===o.alias);
        check(t?.engine==='inbox'&&t.inboxId,'Choose an agent inbox.',400);
        check(!busy(e)&&(!e.transientImage||e.answer),'Check the image answer first.',409);
        check(!e.queued,'This request is already in an agent inbox.',409);
        const p=prepareBrief(e,t,s.notes,o.instruction,o.useMemory!==false);
        check(p.brief===o.brief && t.inboxId===o.inboxId,'The inbox or message changed. Review it again.',409);
        e.queued={inboxId:t.inboxId,brief:p.brief,at:Date.now()};
        return {queued:true};
      });
      case '/api/preview': {
        const s=await this.read();
        const e=findEntry(s,o.id);
        check(!busy(e),'Wait for the answer first.',409);
        check(!e.transientImage||e.answer,noImage,409);
        return prepareBrief(e,findTarget(s,o.alias),s.notes,o.instruction,o.useMemory!==false);
      }
      default:throw new Problem('Not available on the community site.',404);
    }
  }
}
