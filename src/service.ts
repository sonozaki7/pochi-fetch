import { createHmac, randomBytes } from 'node:crypto';
import { available, execute, launch, preflight, projectFolder, skills, threads, type Execute } from './commands.ts';
import { check, entry, memory, prepareBrief, Problem, relevant, slug, target, text, type Entry, type Target } from './domain.ts';
import { discover, infer, modelKey, picture, type Fetch, type Model } from './model.ts';
import type { Store } from './store.ts';
import { XBridge, xConfig } from './x.ts';

export type Input = Record<string,unknown>;
export type Options = { run?: Execute; request?: Fetch; env?: NodeJS.ProcessEnv; models?: Model[] };
export class Service {
  db: Store;
  x: XBridge|null;
  run: Execute;
  request: Fetch;
  env: NodeJS.ProcessEnv;
  models: Model[];
  #key = randomBytes(32);
  #busy = new Set<string>();
  #modelOverride: boolean;
  constructor(db: Store, opts: Options = {}) {
    this.db=db;
    this.env=opts.env ?? process.env;
    this.request=opts.request ?? fetch;
    this.run=opts.run ?? execute;
    this.models=opts.models ?? [];
    this.#modelOverride=!!opts.models;
    const xc=xConfig(this.env);
    this.x=xc ? new XBridge(xc,db,this.request,this.run) : null;
  }
  async refresh() {
    if (!this.#modelOverride) this.models=await discover(this.env,this.request);
  }
  scope(project: string, mobile: boolean) {
    if (mobile) check(project==='personal' || this.db.targets().some(t=>t.phone && t.project === project),
      'That project is not shared with this phone.',403);
  }
  allowed(t: Target, mobile:boolean) {
    check(!mobile || t.phone,'This shortcut was not enabled for phones.',403);
    return t;
  }
  view(mobile:boolean) {
    const targets=this.db.targets().filter(t=>!mobile||t.phone);
    const projects=new Set(['personal',...targets.map(t=>t.project)]);
    const entries=this.db.list().filter(e=>!mobile|| (projects.has(e.project) &&
      (!e.alias || e.alias==='t3-draft' || targets.some(t=>t.alias===e.alias))));
    const entryIds=new Set(entries.map(e=>e.id));
    const runs=this.db.runs().filter(r=>!mobile || (entryIds.has(r.entry) && targets.some(t=>t.alias===r.alias)));
    return { channel:mobile?'phone':'desktop', targets:targets.map(t=>mobile ?
      {alias:t.alias, project:t.project, engine:t.engine, edit:t.edit, skill:t.skill, thread:t.thread?'existing':''} : t),
      entries, runs, notes:this.db.notes().filter(n=>!mobile||projects.has(n.project)),
      busy:[...this.#busy].filter(k=>entryIds.has(k)), models:this.models.filter(m=>!mobile || m.provider==='ollama'),
      ...(mobile ? {} : {tools:available(),x:this.x?.state()}) };
  }
  read(id:string, mobile:boolean) {
    const e=this.db.read(id);
    this.scope(e.project,mobile);
    if (mobile && e.alias) this.allowed(this.db.find(e.alias),true);
    return e;
  }
  async answer(e: Entry, modelId?: unknown, useNotes = true, localOnly = false) {
    check(!e.answer,'Already answered.',409);
    check(!this.#busy.has(e.id), 'This request is in progress.',409);
    check(this.#busy.size < 3, 'Pochi is working on three requests. Try again shortly.',429);
    this.#busy.add(e.id);
    try {
      const m=this.models.filter(m=>!localOnly||m.provider==='ollama').find(m=>modelId ? modelKey(m) === modelId : m.provider==='ollama');
      check(m,'No matching model is ready. Start Ollama with a downloaded model, or send the text to T3.',503);
      check(!e.url || e.source || e.image || e.origin==='x',
        'A link by itself doesn’t include the post. Attach a screenshot or add the post text to answer here.');
      const notes = useNotes && e.mode !== 'public' ? relevant(this.db.notes(),e.project,e.question + ' ' + e.source) : [];
      const answer=await infer(e,this.db.image(e.id),notes,m,this.request,this.env);
      const updated={...e, answer,model:modelKey(m),memoryIds:notes.map(n=>n.id),error:''};
      this.db.replace(updated);
      return updated;
    } catch (err) {
      const error = err instanceof Problem ? err.message : 'No answer available. Try again later.';
      this.db.replace({...e,error});
      throw err;
    } finally { this.#busy.delete(e.id); }
  }
  async sync() {
    check(this.x, 'X is not linked on this computer.');
    return this.x.sync(e => this.answer(e,undefined,true,true));
  }
  preview(o: Input, mobile:boolean) {
    const e=this.read(text(o.id,100,'entry',true),mobile);
    const t=this.allowed(this.db.find(slug(o.alias)),mobile);
    const preview=prepareBrief(e,t,this.db.notes(),o.instruction,o.useMemory!==false);
    const token=createHmac('sha256',this.#key).update(JSON.stringify([mobile,e.id,t,preview.brief])).digest('hex');
    return {...preview,token,
      prior:this.db.runs(e.id).find(r=>r.alias===t.alias)};
  }
  async dispatch(o:Input, mobile:boolean, session:()=>void) {
    const pre=this.preview(o,mobile);
    check(pre.token === o.token,'The request changed. Review it again.',409);
    check(!pre.prior,'Already attempted. See the receipt.',409);
    const t=this.allowed(this.db.find(pre.destination),mobile);
    check(!['draft','inbox'].includes(t.engine),'This destination does not run commands.');
    await preflight(t,this.run);
    session();
    const fresh=this.preview(o,mobile);
    check(pre.token === fresh.token,'This handoff changed during review. Nothing started.',409);
    const r=this.db.begin(String(o.id),t.alias,pre.brief);
    void launch(this.db,r,t,pre.brief,this.run).catch(()=>{ /* unfinished rows are reconciled on restart */ });
    return r;
  }

  async handle(path:string, o: Input, mobile=false, session=()=>{}) {
    const id=()=>text(o.id,100,'entry',true);
    switch (path) {
      case '/api/compose': {
        const requestId=text(o.requestId,40,'request id',true);
        check(/^[a-f0-9-]{36}$/.test(requestId),'Invalid request id.');
        const dest=o.alias ? this.allowed(this.db.find(slug(o.alias)),mobile) : undefined;
        const e=entry(o,dest?.alias==='t3-draft'?{...dest,project:slug(o.project||'personal','project')}:dest);
        this.scope(e.project,mobile);
        const img=picture(o.image);
        this.db.transaction(()=>{
          check(this.db.claim('local:'+requestId),'This request is already in the inbox.',409);
          this.db.add(e,img);
        });
        // A submitted image is interpreted locally before a human chooses whether to pass the reading along.
        if (e.mode==='ask' || (e.mode==='send' && e.image)) {
          try { return await this.answer(e,o.model,o.useMemory !== false,mobile); }
          catch (err) { if (!(err instanceof Problem)) throw err; return this.db.read(e.id); }
        }
        return e;
      }
      case '/api/retry': {
        const e=this.read(id(),mobile);
        check(e.mode!=='public','Public replies are not retried here.');
        return this.answer(e,o.model,o.useMemory!==false,mobile);
      }
      case '/api/image': return {image:this.db.image(this.read(id(),mobile).id)};
      case '/api/delete': {
        const e=this.read(id(),mobile);
        check(!this.#busy.has(e.id),'Wait for the answer first.',409);
        this.db.remove(e.id); return {};
      }
      case '/api/notes': {
        const n=memory(o,o.id ? id():undefined);
        this.scope(n.project,mobile);
        if (o.id) {
          const existing=this.db.notes().find(x=>x.id===n.id);
          check(existing,'This note no longer exists.',404);
          this.scope(existing.project,mobile);
        }
        this.db.save(n); return n;
      }
      case '/api/forget': {
        const note=this.db.notes().find(m=>m.id===id());
        check(note,'This note no longer exists.',404);
        this.scope(note.project,mobile);
        this.db.forget(note.id); return {};
      }
      case '/api/preview': return this.preview(o,mobile);
      case '/api/dispatch': return this.dispatch(o,mobile,session);
    }
    check(!mobile,'Manage this on your computer.',403);
    switch (path) {
      case '/api/shortcut': {
        const t=target(o);
        if(t.folder) t.folder=projectFolder(t.folder);
        this.db.addTarget(t); return t;
      }
      case '/api/remove-shortcut': this.db.removeTarget(slug(o.alias)); return {};
      case '/api/threads': return threads(text(o.folder,1024,'project folder',true),this.run);
      case '/api/skills': return skills(text(o.folder,1024,'project folder'));
      case '/api/refresh': await this.refresh(); return this.models;
      case '/api/sync': return this.sync();
      default: throw new Problem('Not found.',404);
    }
  }
}
