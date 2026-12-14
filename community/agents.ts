import { OAuthAuthorizationServer } from '@cloudflare/workers-oauth-provider';
import { check, Problem, target, text } from '../src/domain.ts';
import { agentTools } from './agent-tools.ts';
import { identity } from './identity.ts';
import { OAuthData } from './oauth-data.ts';
import { OpenRouter } from './provider.ts';
import { Records } from './storage.ts';
import { Workspace, type Connection } from './workspace.ts';
import type { Config } from './worker.ts';

type OAuthEnv = { OAUTH_KV:OAuthData };
export type Context = Parameters<OAuthAuthorizationServer['fetch']>[2];
type Consent={session:string;name:string;host:string;choices:{id:string;alias:string}[]};
const scope='pochi:inbox';
const clean={'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY'};
const esc=(s:string)=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const fail=(error:string,status=400)=>Response.json({error},{status,headers:clean});
const page=(body:string,extra?:Headers,redirect?:string)=>{
  const headers=new Headers(extra);
  for(const [k,v] of Object.entries(clean))headers.set(k,v);
  headers.set('Content-Type','text/html; charset=utf-8');
  // A normal form POST needs a non-null Origin. Only this same-site form receives
  // the referrer. The actual external 303 strips it again before leaving the app.
  if(redirect)headers.set('Referrer-Policy','same-origin');
  const action=redirect?' '+new URL(redirect).origin:'';
  headers.set('Content-Security-Policy',"default-src 'none'; script-src 'self'; connect-src 'self'; img-src 'self'; font-src 'self'; style-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"+action);
  return new Response('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'+
    '<title>Connect your agent · Pochi</title><link rel="stylesheet" href="/styles.css"><script type="module" src="/consent.js"></script></head>'+
    '<body><main><div class="intro"><img class="hero" src="/icon.png" alt=""><h1>Connect your agent</h1></div>'+
    '<div class="stack compact panel">'+body+'<div id="status" role="alert"></div></div></main></body></html>',{headers});
};

function spaceOf(db:Records,id:string,env:Config) {
  const store=db.forUser(id);
  return new Workspace(store,id,new OpenRouter(store,env.ORIGIN,env.POCHI_VAULT_KEY));
}
async function transactionKey(handle:string) {
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(handle));
  return 'consent:'+btoa(String.fromCharCode(...new Uint8Array(bytes)));
}

async function authorize(req:Request,env:Config,db:Records,server:OAuthAuthorizationServer<OAuthEnv>,oauthEnv:OAuthEnv) {
  const auth=identity({store:db,origin:env.ORIGIN});
  const user=await auth.user(req);
  const session=await auth.sessionId(req);
  if(!user||!session)return page('<p>Use your screen lock. You’ll choose an inbox and review access before anything is shared.</p>'+
    '<button class="primary" id="signin">Sign in to Pochi</button><button class="soft" id="signup">Create a passkey</button>'+
    '<p class="small">Only continue if you started this connection in your own app. <a href="/privacy" target="_blank" rel="noopener noreferrer">Privacy</a></p>');
  const space=spaceOf(db,user.id,env);
  const api=server.getOAuthApi(oauthEnv);
  if(req.method==='GET'){
    const parsed=await api.parseAuthRequest(req);
    check(parsed.responseType==='code'&&parsed.codeChallengeMethod==='S256'&&!!parsed.codeChallenge,
      'This app needs a secure sign-in flow (PKCE with S256).');
    check(parsed.scope.every(s=>s===scope||s==='offline_access'),'This app is asking for an unsupported permission.');
    const info=await api.describeConsent(parsed);
    const profile=await space.read();
    const choices=profile.targets.filter(t=>t.inboxId).map(t=>({id:t.inboxId!,alias:t.alias}));
    if(!choices.length) {
      check(profile.targets.length<32,'Remove a shortcut in Pochi first.');
      let i=1;
      while(profile.targets.some(t=>t.alias===(i===1?'agent':'agent'+i)))i++;
      choices.push({id:'new',alias:i===1?'agent':'agent'+i});
    }
    const name=text(info.clientName.slice(0,90),90,'client name')||'Unnamed app';
    const host=info.redirectHost;
    const consent=await api.beginConsent(parsed);
    const data:Consent={session,name,host,choices};
    await db.put(await transactionKey(consent.handle),JSON.stringify(data),Date.now()+600_000);
    return page('<p>Signed in as <strong>'+esc(user.name)+'</strong></p>'+
      '<div><h2>'+esc(name)+'</h2><p class="small">'+(info.clientDomain?'Client domain: '+esc(info.clientDomain):'The app supplied this name. It is not verified.')+'</p></div>'+
      '<p>Returns to <strong>'+esc(host)+'</strong>.</p>'+
      (info.redirectIsLoopback?'<p class="notice">A local app will receive access. Continue only if you started this from that app.</p>':'')+
      '<p>This app can read messages you explicitly queue for one inbox, including notes in those messages, and return one private result per item. It cannot read your other notes, access your AI key or post on X.</p>'+
      '<form method="post" action="/authorize" class="stack"><input type="hidden" name="handle" value="'+esc(consent.handle)+'">'+
      '<label>Share one inbox<select name="inbox">'+choices.map(c=>'<option value="'+esc(c.id)+'">'+(c.id==='new'?'Create ':'')+'#'+esc(c.alias)+'</option>').join('')+'</select></label>'+
      '<p class="small">Permission: '+scope+' · up to 30 days. Revoke in Connect. Never approve a request someone else sent you.</p>'+
      '<button class="primary" name="decision" value="allow">Connect this inbox</button><button class="bare" name="decision" value="deny">Cancel</button></form>',consent.headers,info.redirectUri);
  }
  check(req.method==='POST'&&req.headers.get('origin')===env.ORIGIN&&req.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded'),'Invalid consent request.',403);
  const form=await req.formData();
  const handle=String(form.get('handle')||'');
  check(handle&&handle.length<2048,'Start the connection again.');
  const stored=await db.take(await transactionKey(handle));
  const consent:Consent|null=stored?JSON.parse(stored):null;
  check(consent?.session===session,'The sign-in or approval changed. Start again.',409);
  if(form.get('decision')!=='allow'){
    const denied=await api.denyConsent(req,handle);
    return new Response(null,{status:303,headers:denied.headers});
  }
  const chosen=consent.choices.find(c=>c.id===form.get('inbox'));
  check(chosen,'Choose an inbox.');
  const accepted=await api.approveConsent(req,handle,{scope:[scope]});
  const link:Connection={id:crypto.randomUUID(),inboxId:chosen.id==='new'?crypto.randomUUID():chosen.id,
    alias:chosen.alias,name:consent.name,host:consent.host,expires:Date.now()+30*86400_000};
  const completed=await api.completeAuthorization({request:accepted.request,userId:user.id,
    metadata:{connection:link.id},props:{link:link.id},scope:[scope],revokeExistingGrants:false});
  await space.update(s=>{
    const active=(s.connections??[]).filter(c=>c.expires>Date.now());
    check(active.length<12,'Disconnect an old agent first.',409);
    if(chosen.id==='new') {
      check(!s.targets.some(t=>t.alias===chosen.alias)&&s.targets.length<32,'Your shortcuts changed. Try again.',409);
      s.targets.push({...target({alias:chosen.alias,engine:'inbox'}),inboxId:link.inboxId});
    } else check(s.targets.some(t=>t.inboxId===chosen.id),'The inbox was removed. Start again.',409);
    s.connections=[link,...active];
  });
  accepted.headers.set('Location',completed.redirectTo);
  accepted.headers.set('Referrer-Policy','no-referrer');
  return new Response(null,{status:303,headers:accepted.headers});
}

export async function agents(req:Request,env:Config,ctx:Context,db:Records) {
  const path=new URL(req.url).pathname;
  const issuer=env.ORIGIN, resource=issuer+'/mcp';
  const metadata=issuer+'/.well-known/oauth-protected-resource/mcp';
  const kv={OAUTH_KV:new OAuthData(db)};
  const server=new OAuthAuthorizationServer<OAuthEnv>({
    issuer, resources:[resource],defaultResource:resource,clientRegistrationEndpoint:'/oauth/register',
    scopesSupported:[scope],clientIdMetadataDocumentEnabled:true,allowTokenExchangeGrant:false,
    accessTokenTTL:3600,refreshTokenTTL:30*86400,clientRegistrationTTL:30*86400
  });
  if(path==='/.well-known/oauth-protected-resource/mcp'||path==='/.well-known/oauth-protected-resource'){
    return Response.json({resource,authorization_servers:[issuer],scopes_supported:[scope],bearer_methods_supported:['header'],
      resource_name:'Pochi Fetch'},{headers:{...clean,'Access-Control-Allow-Origin':'*'}});
  }
  if(path==='/authorize'){
    try{return await authorize(req,env,db,server,kv);}
    catch(err){return page('<p class="notice">'+esc(err instanceof Problem?err.message:'This connection link is invalid or has expired. Start again from your agent.')+'</p><a class="btn soft" href="/">Return to Pochi</a>');}
  }
  if(path==='/mcp') {
    const origin=req.headers.get('origin');
    if(origin&&origin!==issuer)return fail('Untrusted request origin.',403);
    const denied=()=>Response.json({error:'Sign in to a Pochi inbox.'},{status:401,headers:{...clean,
      'WWW-Authenticate':'Bearer resource_metadata="'+metadata+'", scope="'+scope+'"'}});
    const token=/^Bearer ([!-~]{16,4096})$/.exec(req.headers.get('authorization')||'')?.[1];
    if(!token)return denied();
    const claims=await server.validateToken<{link:string}>(resource,token,kv);
    if(!claims?.props.link||claims.audience!==resource||!claims.scope.includes(scope))return denied();
    if(req.method!=='POST')return new Response(null,{status:405,headers:{Allow:'POST'}});
    try {
      const response=await agentTools(req,spaceOf(db,claims.userId,env),claims.props.link);
      for(const [k,v] of Object.entries(clean))response.headers.set(k,v);
      return response;
    } catch(err) {
      if(err instanceof Problem && err.status===401) return denied();
      return fail('Agent connection unavailable.',503);
    }
  }
  return server.fetch(req,kv,ctx);
}
