import type { D1Database } from '@cloudflare/workers-types';
import { check, Problem, record } from '../src/domain.ts';
import { identity } from './identity.ts';
import { OpenRouter, ProviderError } from './provider.ts';
import { Records } from './storage.ts';
import { Workspace } from './workspace.ts';
import { agents, type Context } from './agents.ts';
import { activity,activityConfig } from './activity.ts';

export interface Config {
  DB:D1Database;
  ORIGIN:string;
  POCHI_VAULT_KEY:string;
  X_CLIENT_ID?:string;
  X_CLIENT_SECRET?:string;
  X_BOT_HANDLE?:string;
  X_BOT_ID?:string;
  X_ACTIVITY?:string;
  X_LOOKUPS_PER_DAY?:string;
  X_LOOKUP_BEARER?:string;
}
const headers={
  'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer',
  'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY',
  'Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'; base-uri 'none'"
};
const json=(value:unknown,status=200)=>Response.json(value,{status,headers});
const authResult=(ok:boolean)=>new Response(null,{status:303,headers:{...headers,Location:'/?link='+(ok?'ok':'failed')}});

async function readBody(req:Request,max:number) {
  check(Number(req.headers.get('content-length')||0)<=max,'Choose a smaller image or less text.',413);
  const reader=req.body?.getReader();
  if(!reader) return {};
  const decoder=new TextDecoder('utf-8',{fatal:true});
  let bytes=0, value='';
  try {
    for(;;) {
      const {value:chunk,done}=await reader.read();
      if(done) break;
      bytes+=chunk.byteLength;
      if(bytes>max) {await reader.cancel();throw new Problem('Choose a smaller image or less text.',413);}
      value+=decoder.decode(chunk,{stream:true});
    }
    return record(JSON.parse(value+decoder.decode()||'{}'));
  } catch(err) {
    if(err instanceof Problem) throw err;
    throw new Problem('Invalid request.');
  }
}

const minute=60_000;
async function throttle(req:Request,auth:boolean,db:Records,secret:string) {
  // Cloudflare supplies the client address. Only a short-lived, hour-specific digest is stored.
  const hour=Math.floor(Date.now()/(60*minute));
  const input=JSON.stringify(['rate',hour,req.headers.get('cf-connecting-ip')||'local',secret]);
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(input));
  const key=btoa(String.fromCharCode(...new Uint8Array(digest)));
  check(await db.allow((auth?'auth:':'app:')+key,auth?18:80,minute),
    'Too many requests. Wait a minute and try again.',429);
  // Leave room in the included database allowance for other sites on the same account.
  check(await db.allow('all-actions',4_000,1_440*minute),
    'The beta has reached its daily limit. Come back after midnight UTC.',429);
  if(Math.random()<.14) await db.cleanup();
}

export async function handle(req:Request,env:Config,ctx:Context,request:typeof fetch=globalThis.fetch.bind(globalThis)) {
  try {
    const url=new URL(req.url);
    const path=url.pathname;
    const origin=env.ORIGIN;
    check(url.origin===origin,'Open the main Pochi site.',403);
    const db=new Records(env.DB);
    const x=env.X_CLIENT_ID?{clientId:env.X_CLIENT_ID,clientSecret:env.X_CLIENT_SECRET}:undefined;
    const auth=identity({store:db,origin,request,x});
    const intake=activityConfig(env);
    if(path==='/x/mentions'){
      check(intake,'Not found.',404);
      return await activity(req,intake,{
        owner:async id=>{
          const user=await auth.userForX(id);
          if(!user)return null;
          const store=db.forUser(user.id);
          const router=new OpenRouter(store,origin,env.POCHI_VAULT_KEY,request);
          return {space:new Workspace(store,user.id,router),connected:await router.connected(user.id)};
        },
        claim:async id=>{
          const hashed=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(id));
          return db.create('event:'+btoa(String.fromCharCode(...new Uint8Array(hashed))),'1',Date.now()+86_400_000);
        },
        spendRead:async n=>db.allow('x-reads',n,86_400_000),request,
        defer:task=>ctx.waitUntil(task)
      });
    }
    if(path==='/mcp'||path==='/authorize'||path.startsWith('/oauth/')||path.startsWith('/.well-known/oauth-')) {
      if(req.method!=='GET'||path==='/authorize')await throttle(req,path!=='/mcp',db,env.POCHI_VAULT_KEY);
      if(req.method==='POST') {
        const bytes=Number(req.headers.get('content-length')||0);
        check(bytes<=65_536,'The agent request is too large.',413);
        // Limit chunked requests too, before OAuth or the SDK parses them.
        if(!bytes && req.body) {
          const chunks:Uint8Array[]=[];
          let used=0;
          const r=req.body.getReader();
          for(;;) {
            const part=await r.read();
            if(part.done)break;
            used+=part.value.byteLength;
            check(used<=65_536,'The agent request is too large.',413);
            chunks.push(part.value);
          }
          const buf=new Uint8Array(used);let offset=0;
          for(const chunk of chunks){buf.set(chunk,offset);offset+=chunk.length;}
          req=new Request(req.url,{method:req.method,headers:req.headers,body:buf});
        }
      }
      return await agents(req,env,ctx,db);
    }
    const credentials=path.startsWith('/auth/');
    const callback=path==='/auth/x/callback'||path==='/link/callback';
    const get=req.method==='GET';
    check((get&&(callback||path==='/api/state'||path==='/auth/session'))||
      (req.method==='POST'&&!callback&&path!=='/api/state'&&/^\/(link|auth|api)\//.test(path)),
      'Not found.',404);
    if(!callback) {
      const site=req.headers.get('sec-fetch-site');
      check(req.headers.get('x-pochi')==='1'&&(!site||site==='same-origin'),'Open Pochi directly.',403);
      if(!get) {
        check(req.headers.get('origin')===origin,'Open Pochi directly.',403);
        check(/^application\/json(?:;|$)/i.test(req.headers.get('content-type')||''),'Send JSON.',415);
      }
    }
    if(credentials) {
      if(!get||callback) await throttle(req,true,db,env.POCHI_VAULT_KEY);
      const response=await auth.handle(req);
      check(response,'Sign-in unavailable.',404);
      return response;
    }
    const user=await auth.user(req);
    // A different tab can change the browser's session. Never submit a stale
    // account's private draft into the newly signed-in user's workspace.
    const expected=req.headers.get('x-pochi-account');
    if(expected && expected!==user?.id)return json({changedAccount:true},409);
    const base={channel:'community',xEnabled:!!x,bot:intake?.bot,user,models:[],runs:[],notes:[],targets:[],entries:[],busy:[],connected:false};
    if(!user && get && path==='/api/state') return json(base);
    if(!user && callback) return authResult(false);
    check(user,'Sign in to continue.',401);
    const store=db.forUser(user.id);
    const router=new OpenRouter(store,origin,env.POCHI_VAULT_KEY,request);
    const space=new Workspace(store,user.id,router);
    if (get && path==='/api/state') {
      const [view,connected]=await Promise.all([space.view(),router.connected(user.id)]);
      return json({...base,...view,connected,models:connected?[{provider:'openrouter',name:'Free models'}]:[]});
    }
    await throttle(req,callback,db,env.POCHI_VAULT_KEY);
    if(callback) {
      try {
        await router.complete(user.id,await auth.sessionId(req)||'',url.searchParams);
        return authResult(true);
      } catch { return authResult(false); }
    }
    const body=await readBody(req,path==='/api/compose'?4_320_000:65_536);
    if(path==='/api/mentions'){
      check(user.xId&&intake,'X mentions are not connected.',403);
      return json(await space.update(s=>{
        if(body.enable===true)s.mentions={since:Date.now(),paused:false,lastControl:'0'};
        else delete s.mentions;
        return {enabled:!!s.mentions};
      }));
    }
    if(path==='/link/start') return json(await router.start(user.id,await auth.sessionId(req)||''));
    if(path==='/link/disconnect') {await router.disconnect(user.id);return json({});}
    if(path==='/api/delete-account') {
      // D1 also cascades active sessions, profile and encrypted provider credentials.
      await auth.deleteUser(user);
      await router.disconnect(user.id);
      return json({deleted:true});
    }
    const response=await space.handle(path,body);
    return json(response);
  } catch(err) {
    if(err instanceof Problem || err instanceof ProviderError) return json({error:err.message},err.status);
    return json({error:'Pochi is unavailable right now. Check your inbox before trying again.'},503);
  }
}
export default {fetch(req:Request,env:Config,ctx:Context){return handle(req,env,ctx);}};
