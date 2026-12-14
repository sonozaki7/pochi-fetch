import {
  generateAuthenticationOptions, generateRegistrationOptions,
  verifyAuthenticationResponse, verifyRegistrationResponse,
  type AuthenticationResponseJSON, type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { decodeClientDataJSON, isoBase64URL } from '@simplewebauthn/server/helpers';

// Unexpired rows only. take, create and compareAndSet must be atomic on the primary store.
// Timestamps are absolute epoch milliseconds. null means no expiry.
export interface IdentityStore {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, expiresAt: number | null): Promise<void>;
  take(key: string): Promise<string | null>;
  create(key: string, value: string, expiresAt: number | null): Promise<boolean>;
  compareAndSet(key: string, expected: string, value: string): Promise<boolean>;
  delete(key: string): Promise<void>;
}
export type IdentityUser = {
  id: string; name: string; method: 'passkey' | 'x'; xId?: string;
};
type Config = {
  origin: string;
  store: IdentityStore;
  x?: {clientId: string; clientSecret?: string};
  request?: (url: string, init: RequestInit) => Promise<Response>;
};
type Account = Omit<IdentityUser,'method'> & {
  key?: {id:string; publicKey:string; counter:number};
};
type Session = {id:string; method:IdentityUser['method']; expires:number};
type KeyFlow = {challenge:string; expires:number; signup?:{id:string; name:string}};
type XFlow = {expires:number; session:string|null; linkTo:string|null};

const sessionCookie = '__Host-pochi-auth';
const keyCookie = '__Host-pochi-passkey';
const xCookie = '__Host-pochi-x';
const fiveMinutes = 300, thirtyDays = 30 * 86400;
const nonce = () => isoBase64URL.fromBuffer(crypto.getRandomValues(new Uint8Array(32)));
const validNonce = (value: string | null): value is string => !!value && /^[a-zA-Z0-9_-]{43}$/.test(value);
const validXId = (v: unknown): v is string => typeof v === 'string' && /^[1-9]\d{0,19}$/.test(v);
function displayName(id:string) {
  const labels = ['Peach','Cloud','Biscuit','Maple','Clover','Mochi','Poppy','Plum'];
  const bytes = isoBase64URL.toBuffer(id);
  const tag = (bytes[1]! * 256 + bytes[2]!) % 10000;
  return 'Pochi · ' + labels[bytes[0]! % labels.length] + ' ' + String(tag).padStart(4,'0');
}
const accountKey = (id:string) => 'id:user:' + id;
const xKey = (id:string) => 'id:x:' + id;
const parse = <T>(row: string | null): T | null => row ? JSON.parse(row) as T : null;
const algorithmIDs = [-7, -257]; // ES256 and RS256 are supported by Workers' Web Crypto.

async function hash(s:string) {
  const bytes = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s));
  return isoBase64URL.fromBuffer(new Uint8Array(bytes));
}
const credentialKey = async (id:string) => 'id:cred:' + await hash(id);
function readCookie(req:Request, name:string) {
  const values = (req.headers.get('Cookie') ?? '').split(';').map(s=>s.trim()).filter(s=>s.startsWith(name+'='));
  const value = values.length === 1 ? values[0]!.slice(name.length+1) : null;
  return validNonce(value) ? value : null;
}
function cookie(name:string, value:string, seconds:number) {
  return name + '=' + value + '; Secure; HttpOnly; Path=/; SameSite=Lax; Max-Age=' + seconds;
}
const headers = {
  'Cache-Control': 'private, no-store', 'Referrer-Policy':'no-referrer',
  'X-Content-Type-Options':'nosniff', 'Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'",
};
const reply = (body:unknown, status=200) => Response.json(body,{status,headers});
const fail = (error:string, status:number) => reply({error},status);
const redirect = (path:string) => new Response(null,{status:303,headers:{...headers,Location:path}});

async function input(req:Request): Promise<Record<string,unknown>> {
  const reader = req.body?.getReader();
  if (!reader) return {};
  const decoder = new TextDecoder('utf-8',{fatal:true});
  let total = 0, raw = '';
  for (;;) {
    const {value,done} = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > 65_536) { await reader.cancel(); throw new Error('Too large'); }
    raw += decoder.decode(value,{stream:true});
  }
  const body = JSON.parse(raw + decoder.decode() || '{}');
  if (!body || Array.isArray(body) || typeof body !== 'object') throw new Error('Invalid body');
  return body;
}

export function identity({origin,store,x,request=fetch}:Config) {
  const base = new URL(origin);
  if (base.origin !== origin || !(base.protocol === 'https:' ||
    (base.protocol === 'http:' && base.hostname === 'localhost'))) {
    throw new Error('Set one canonical HTTPS origin for Pochi sign-in.');
  }
  const rpID = base.hostname;
  const callback = origin + '/auth/x/callback';
  const sameOrigin = (req:Request) => new URL(req.url).origin === origin &&
    (req.headers.get('Origin') === origin || (req.method === 'GET' && !req.headers.has('Origin')));

  async function sessionId(req:Request) {
    const raw = readCookie(req,sessionCookie);
    return raw && sameOrigin(req) ? hash(raw) : null;
  }
  async function loadSession(sid:string | null) {
    const session = sid ? parse<Session>(await store.get('id:session:'+sid)) : null;
    return session && session.expires > Date.now() ? session : null;
  }
  async function lookup(id:string, method:IdentityUser['method']):Promise<IdentityUser|null> {
    const account = parse<Account>(await store.get(accountKey(id)));
    if (!account || account.id !== id) return null;
    return {id,method,name:account.name,...(account.xId ? {xId:account.xId} : {})};
  }
  async function user(req:Request) {
    const session = await loadSession(await sessionId(req));
    return session ? lookup(session.id,session.method) : null;
  }
  async function userForX(xId:string) {
    if (!validXId(xId)) return null;
    const id = await store.get(xKey(xId));
    const found = id ? await lookup(id,'x') : null;
    return found?.xId === xId ? found : null;
  }
  async function deleteUser(u:IdentityUser) {
    // Remove the authoritative row first: even outstanding sessions immediately fail closed.
    const account = parse<Account>(await store.take(accountKey(u.id)));
    if (!account) return;
    if (account.key) await store.delete(await credentialKey(account.key.id));
    if (account.xId) await store.delete(xKey(account.xId));
  }
  async function issue(u:IdentityUser, response:Response) {
    const raw = nonce();
    const session:Session = {id:u.id,method:u.method,expires:Date.now()+thirtyDays*1000};
    await store.put('id:session:' + await hash(raw),JSON.stringify(session),session.expires);
    response.headers.append('Set-Cookie',cookie(sessionCookie,raw,thirtyDays));
    return response;
  }
  async function createAccount(account:Account, index:string) {
    const key = accountKey(account.id);
    if (!await store.create(key,JSON.stringify(account),null)) return false;
    if (await store.create(index,account.id,null)) return true;
    await store.delete(key);
    return false;
  }

  async function keyOptions(signup:boolean) {
    const id = nonce();
    const name = displayName(id);
    const options = signup ? await generateRegistrationOptions({
      rpName:'Pochi Fetch',rpID,userName:name,userDisplayName:name,userID:isoBase64URL.toBuffer(id),
      supportedAlgorithmIDs:algorithmIDs,attestationType:'none',timeout:120000,
      authenticatorSelection:{residentKey:'required',requireResidentKey:true,userVerification:'required'},
    }) : await generateAuthenticationOptions({rpID,userVerification:'required',timeout:120000});
    const flow:KeyFlow = {challenge:options.challenge,expires:Date.now()+fiveMinutes*1000,...(signup ? {signup:{id,name}} : {})};
    const secret = nonce();
    await store.put('id:keyflow:'+await hash(secret),JSON.stringify(flow),flow.expires);
    const res = reply(options);
    res.headers.append('Set-Cookie',cookie(keyCookie,secret,fiveMinutes));
    return res;
  }
  async function verifyKey(req:Request, signup:boolean, body:Record<string,unknown>) {
    const denied = () => fail('Could not verify the passkey. Try again.',401);
    const secret = readCookie(req,keyCookie);
    const flow = secret ? parse<KeyFlow>(await store.take('id:keyflow:'+await hash(secret))) : null;
    if (!flow || flow.expires <= Date.now() || !!flow.signup !== signup ||
        typeof body.id !== 'string' || !/^[\w-]{1,1400}$/.test(body.id)) return denied();
    // No embedded sign-in, including browsers that omit the top-level origin.
    try {
      const raw = (body.response as {clientDataJSON:string}).clientDataJSON;
      if (decodeClientDataJSON(raw).crossOrigin) return denied();
    } catch { return denied(); }
    const expected = {expectedRPID:rpID,expectedOrigin:origin,expectedChallenge:flow.challenge,requireUserVerification:true};
    let id:string;
    if (flow.signup) {
      const verified = await verifyRegistrationResponse({
        ...expected,response:body as unknown as RegistrationResponseJSON,supportedAlgorithmIDs:algorithmIDs,
      }).catch(()=>null);
      if (!verified?.verified) return denied();
      const cred = verified.registrationInfo.credential;
      if (cred.id !== body.id) return denied();
      const key = {id:cred.id,publicKey:isoBase64URL.fromBuffer(cred.publicKey),counter:cred.counter};
      if (!await createAccount({...flow.signup,key},await credentialKey(cred.id))) return denied();
      id = flow.signup.id;
    } else {
      const response = body as unknown as AuthenticationResponseJSON;
      const index = await store.get(await credentialKey(body.id));
      if (!index || response.response?.userHandle !== index) return denied();
      const row = await store.get(accountKey(index));
      const account = parse<Account>(row);
      if (!row || account?.key?.id !== body.id || account.id !== index) return denied();
      const verified = await verifyAuthenticationResponse({
        ...expected,response,credential:{...account.key,publicKey:isoBase64URL.toBuffer(account.key.publicKey)},
      }).catch(()=>null);
      if (!verified?.verified) return denied();
      const counter = verified.authenticationInfo.newCounter;
      if (counter !== account.key.counter) {
        account.key.counter = counter;
        if (!await store.compareAndSet(accountKey(index),row,JSON.stringify(account))) return denied();
      }
      id = index;
    }
    const u = await lookup(id,'passkey');
    return u ? issue(u,reply({user:u})) : denied();
  }

  async function startX(req:Request, link:boolean) {
    if (!x?.clientId) return fail('X sign-in is not configured.',503);
    const current = await user(req);
    if (!!current !== link || current?.xId) return fail('Check your current account before connecting X.',409);
    // Keep the verifier in a short-lived HttpOnly cookie, not in persistent storage.
    const secret = nonce(), state = nonce();
    const flow:XFlow = {
      expires:Date.now()+fiveMinutes*1000,session:current ? await sessionId(req) : null,linkTo:current?.id ?? null,
    };
    const params = new URLSearchParams({
      response_type:'code',client_id:x.clientId,redirect_uri:callback,scope:'tweet.read users.read',state,
      code_challenge_method:'S256',code_challenge:await hash(secret),
    });
    await store.put('id:xflow:'+await hash(secret+state),JSON.stringify(flow),flow.expires);
    const res = reply({url:'https://x.com/i/oauth2/authorize?' + params});
    res.headers.append('Set-Cookie',cookie(xCookie,secret,fiveMinutes));
    return res;
  }
  async function verifyX(code:string, verifier:string) {
    if (!x) return null;
    const body = new URLSearchParams({code,code_verifier:verifier,grant_type:'authorization_code',redirect_uri:callback});
    const h = new Headers({'Content-Type':'application/x-www-form-urlencoded'});
    if (x.clientSecret) h.set('Authorization','Basic '+btoa(x.clientId+':'+x.clientSecret));
    else body.set('client_id',x.clientId);
    const tokenResponse = await request('https://api.x.com/2/oauth2/token',{
      method:'POST',headers:h,body,redirect:'error',signal:AbortSignal.timeout(10000),
    });
    if (!tokenResponse.ok) return null;
    const data = await tokenResponse.json() as {access_token?:string};
    const token = data?.access_token;
    if (typeof token !== 'string' || !token || token.length > 4096 || /\s/.test(token)) return null;
    const me = await request('https://api.x.com/2/users/me',{
      method:'GET',headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(10000),
    });
    if (!me.ok) return null;
    const xId = (await me.json() as {data?:{id?:string}})?.data?.id;
    return validXId(xId) ? xId : null;
  }
  async function finishX(req:Request, params:URLSearchParams) {
    const failed = () => redirect('/?auth=failed');
    const state = params.get('state');
    const secret = readCookie(req,xCookie);
    if (!x?.clientId || !secret || !validNonce(state) || params.getAll('state').length !== 1) return failed();
    const flow = parse<XFlow>(await store.take('id:xflow:'+await hash(secret+state)));
    if (!flow || flow.expires <= Date.now()) return failed();
    if (params.has('error')) return redirect('/?auth=cancelled');
    const code = params.get('code');
    if (!code || code.length > 2048 || params.getAll('code').length !== 1) return failed();
    const currentSid = await sessionId(req);
    const current = await user(req);
    if ((current?.id ?? null) !== flow.linkTo || (current && currentSid !== flow.session)) return failed();
    const xId = await verifyX(code,secret);
    if (!xId) return failed();
    if (current) {
      // Never merge accounts by handle, or change an X link underneath another sign-in.
      const row = await store.get(accountKey(current.id));
      const account = parse<Account>(row);
      if (!row || !account || account.xId || !(await loadSession(currentSid))) return failed();
      if (!await store.create(xKey(xId),current.id,null)) return failed();
      if (!await store.compareAndSet(accountKey(current.id),row,JSON.stringify({...account,xId}))) {
        await store.delete(xKey(xId));
        return failed();
      }
      return redirect('/');
    }
    if (!await userForX(xId)) {
      const id = nonce();
      await createAccount({id,name:displayName(id),xId},xKey(xId));
    }
    const signedIn = await userForX(xId);
    return signedIn ? issue(signedIn,redirect('/')) : failed();
  }

  async function handle(req:Request):Promise<Response|null> {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/auth/')) return null;
    if (url.origin !== origin) return fail('Wrong sign-in origin.',403);
    const route = url.pathname.slice(6);
    if (route === 'x/callback' && req.method === 'GET') {
      try { return await finishX(req,url.searchParams); }
      catch { return redirect('/?auth=failed'); }
    }
    if (!sameOrigin(req)) return fail('Open Pochi directly to sign in.',403);
    try {
      if (route === 'session' && req.method === 'GET') return reply({user:await user(req),xEnabled:!!x?.clientId});
      if (req.method !== 'POST') return fail('Unknown sign-in action.',404);
      if (!/^application\/json(?:;|$)/i.test(req.headers.get('Content-Type') || '')) return fail('Send JSON.',415);
      const body = await input(req).catch(()=>null);
      if (!body) return fail('Invalid sign-in request.',400);
      if (route === 'logout') {
        const sid = await sessionId(req);
        if (sid) await store.delete('id:session:'+sid);
        const res = reply({user:null});
        for (const name of [sessionCookie,keyCookie,xCookie]) res.headers.append('Set-Cookie',cookie(name,'',0));
        return res;
      }
      if (route === 'x') return await startX(req,body.link === true);
      const key = /^(register|login)\/(options|verify)$/.exec(route);
      if (!key) return fail('Unknown sign-in action.',404);
      if (await user(req)) return fail('Already signed in. Sign out before switching accounts.',409);
      return key[2] === 'options' ? await keyOptions(key[1] === 'register') : await verifyKey(req,key[1] === 'register',body);
    } catch {
      // Provider error text, browser credentials and authorization codes are never echoed or logged.
      return fail('Sign-in is temporarily unavailable. Try again.',503);
    }
  }
  return {handle,user,sessionId,userForX,deleteUser};
}
