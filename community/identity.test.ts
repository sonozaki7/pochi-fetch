import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import test from 'node:test';
import { isoCBOR } from '@simplewebauthn/server/helpers';
import { identity, type IdentityStore } from './identity.ts';

const origin = 'https://pochi.example';
const random = () => randomBytes(32).toString('base64url');
const sha = (value:string|Buffer) => createHash('sha256').update(value).digest();
function memory() {
  const rows = new Map<string,{value:string;expires:number|null}>();
  function read(key:string) {
    const row = rows.get(key);
    return row && (!row.expires || row.expires > Date.now()) ? row.value : null;
  }
  const store:IdentityStore = {
    get:async key=>read(key),
    async put(key,value,expires) { rows.set(key,{value,expires}); },
    async create(key,value,expires) {
      if (read(key)) return false;
      rows.set(key,{value,expires}); return true;
    },
    async compareAndSet(key,expected,value) {
      if (read(key) !== expected) return false;
      rows.set(key,{value,expires:null}); return true;
    },
    async take(key) { const v=read(key); rows.delete(key); return v; },
    async delete(key) { rows.delete(key); },
  };
  return {store,rows};
}

function api(auth:ReturnType<typeof identity>) {
  const post = async (path:string,body:unknown = {},cookie = '') => (await auth.handle(new Request(origin+'/auth/'+path,{
    method:'POST',headers:{Origin:origin,'Content-Type':'application/json',cookie},body:JSON.stringify(body),
  })))!;
  const get = async (path:string,cookie='') => (await auth.handle(new Request(origin+'/auth/'+path,{headers:{cookie}})))!;
  const user = async (cookie:string) => auth.user(new Request(origin+'/private',{headers:{cookie}}));
  return {post,get,user};
}
function cookie(res:Response) {
  const raw = res.headers.get('Set-Cookie')!;
  assert.ok(raw.startsWith('__Host-') && raw.includes('HttpOnly') && raw.includes('Secure') && raw.includes('Path=/') && raw.includes('SameSite=Lax'));
  return raw.split(';')[0]!;
}

// Throwaway local WebAuthn authenticator. The actual library, signature check,
// challenge consumption and account storage run unchanged.
function authenticator() {
  const {publicKey,privateKey} = generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const {x,y} = publicKey.export({format:'jwk'});
  const raw = randomBytes(32);
  const id = raw.toString('base64url');
  const signed = (type:string, challenge:string, overrides:object) =>
    Buffer.from(JSON.stringify({type,challenge,origin,crossOrigin:false,...overrides}));
  const base = {id,rawId:id,type:'public-key',clientExtensionResults:{}};
  const rp = sha(new URL(origin).hostname);
  function registration(challenge:string, overrides:object={}, verified=true) {
    const key = isoCBOR.encode(new Map<number,number|Uint8Array>([
      [1,2],[3,-7],[-1,1],[-2,Buffer.from(x!,'base64url')],[-3,Buffer.from(y!,'base64url')],
    ]));
    const authData = Buffer.concat([rp,Buffer.from([verified ? 69:65,0,0,0,0]),Buffer.alloc(16),Buffer.from([0,raw.length]),raw,key]);
    const attestation = isoCBOR.encode(new Map<string,string|Uint8Array|Map<string,never>>([
      ['fmt','none'],['attStmt',new Map<string,never>()],['authData',authData],
    ]));
    return {...base,response:{
      clientDataJSON:signed('webauthn.create',challenge,overrides).toString('base64url'),
      attestationObject:Buffer.from(attestation).toString('base64url'),
    }};
  }
  function assertion(challenge:string,userHandle:string,counter=0,verified=true) {
    const authData = Buffer.concat([rp,Buffer.from([verified?5:1,0,0,0,counter])]);
    const clientData = signed('webauthn.get',challenge,{});
    const signature = sign('sha256',Buffer.concat([authData,sha(clientData)]),privateKey);
    return {...base,response:{
      authenticatorData:authData.toString('base64url'),clientDataJSON:clientData.toString('base64url'),
      signature:signature.toString('base64url'),userHandle,
    }};
  }
  return {registration,assertion};
}

async function register(auth:ReturnType<typeof identity>) {
  const {post} = api(auth);
  const key = authenticator();
  const start = await post('register/options');
  const options = await start.json();
  assert.equal(options.authenticatorSelection.residentKey,'required');
  assert.equal(options.authenticatorSelection.userVerification,'required');
  assert.match(options.user.name,/^Pochi · [A-Za-z]+ \d{4}$/);
  const body = key.registration(options.challenge);
  const complete = await post('register/verify',body,cookie(start));
  assert.equal(complete.status,200);
  const {user} = await complete.json();
  assert.equal(user.id,options.user.id);
  assert.equal(user.method,'passkey');
  return {key,session:cookie(complete),user,body,start};
}

test('passkey sign-up, signed login, isolated sessions, log out and delete',async()=>{
  const {store,rows}=memory();
  const auth=identity({origin,store});
  const {post,get,user}=api(auth);
  const a=await register(auth), b=await register(auth);
  assert.notEqual(a.user.id,b.user.id);
  assert.deepEqual(await user(a.session),a.user);
  const data=await get('session',b.session);
  assert.deepEqual(await data.json(),{user:b.user,xEnabled:false});
  assert.match(data.headers.get('cache-control')!,/no-store/);
  assert.ok(!JSON.stringify([...rows]).includes(a.session.split('=')[1]!));
  assert.equal((await post('register/verify',a.body,cookie(a.start))).status,401);
  assert.equal((await post('register/options',{},b.session)).status,409);
  assert.equal((await post('logout',{},b.session)).status,200);
  assert.equal(await user(b.session),null);
  assert.equal((await user(a.session))?.id,a.user.id);

  const signIn = async (counter:number) => {
    const res=await post('login/options');
    const options=await res.json();
    assert.equal(options.userVerification,'required');
    const body=a.key.assertion(options.challenge,a.user.id,counter);
    return post('login/verify',body,cookie(res));
  };
  const second=await signIn(1);
  assert.equal(second.status,200);
  assert.equal((await user(cookie(second)))?.id,a.user.id);
  assert.equal((await signIn(1)).status,401,'non-advancing counter');
  await auth.deleteUser(a.user);
  assert.equal(await user(a.session),null);
  assert.equal(await user(cookie(second)),null);
  assert.equal((await signIn(2)).status,401,'no credential remains');
});

test('passkey challenges are browser-bound, expire and are consumed exactly once',async()=>{
  const {store,rows}=memory();
  const auth=identity({origin,store});
  const {post}=api(auth);
  const a=await register(auth);
  const other=await register(auth);
  for (const mode of ['wrong person','no verification','wrong signature','expired','racing claims']) {
    const begin=await post('login/options');
    const {challenge}=await begin.json();
    const credential = mode === 'wrong signature' ? other.key:a.key;
    const body=credential.assertion(challenge,mode === 'wrong person' ? other.user.id : a.user.id,0,mode !== 'no verification');
    if (mode === 'wrong signature') { body.id=a.body.id; body.rawId=a.body.id; }
    if (mode === 'expired') for (const [key,row] of rows) if (key.startsWith('id:keyflow:')) row.expires = Date.now()-1;
    assert.equal((await post('login/verify',body)).status,401);
    const verify=()=>post('login/verify',body,cookie(begin));
    const outcomes=await Promise.all([verify(),verify()]);
    assert.deepEqual(outcomes.map(r=>r.status).sort(),mode==='racing claims'?[200,401]:[401,401]);
  }
  for (const bad of [{origin:'https://unrelated.example'},{crossOrigin:true},{challenge:random()},{noVerification:true}]) {
    const start=await post('register/options');
    const body=authenticator().registration((await start.json()).challenge,bad,!bad.noVerification);
    assert.equal((await post('register/verify',body,cookie(start))).status,401);
  }
});

test('rejects off-origin requests, oversized input and malformed bodies before issuing a challenge',async()=>{
  const {store,rows}=memory();
  assert.throws(()=>identity({origin:'http://pochi.example',store}));
  const auth=identity({origin,store});
  const submit=(where:string,headers:Record<string,string>,body='{}')=>auth.handle(new Request(where+'/auth/register/options',{
    method:'POST',headers,body,
  }));
  assert.equal((await submit(origin,{'Content-Type':'application/json'}))?.status,403);
  assert.equal((await submit(origin,{Origin:'https://other.example'}))?.status,403);
  assert.equal((await submit('https://other.example',{Origin:origin}))?.status,403);
  assert.equal((await submit(origin,{Origin:origin}))?.status,415);
  assert.equal((await submit(origin,{Origin:origin,'Content-Type':'application/json'},'{'))?.status,400);
  assert.equal((await submit(origin,{Origin:origin,'Content-Type':'application/json'},' '.repeat(65537)+'{}'))?.status,400);
  assert.equal((await api(auth).post('x')).status,503);
  assert.equal(rows.size,0);
  assert.equal(await auth.handle(new Request(origin+'/other')),null);
});

function simulatedX(confidential=false) {
  const {store,rows}=memory();
  const clientId=random(), clientSecret=confidential ? random():undefined;
  const x={clientId,clientSecret};
  const token=random();
  let observed='', calls=0, account:unknown='987654321234567890';
  const auth=identity({origin,store,x,request:async(url,init)=>{
    calls++;
    assert.equal(init.redirect,'error');
    if (url === 'https://api.x.com/2/oauth2/token') {
      assert.equal(init.method,'POST');
      const params=init.body as URLSearchParams;
      if (confidential) {
        assert.ok(new Headers(init.headers).get('authorization') === 'Basic ' + btoa(clientId+':'+clientSecret));
        assert.equal(params.has('client_id'),false);
      } else assert.ok(params.get('client_id')===clientId);
      assert.equal(params.get('grant_type'),'authorization_code');
      assert.equal(params.get('redirect_uri'),origin+'/auth/x/callback');
      observed = sha(params.get('code_verifier')!).toString('base64url');
      return Response.json({access_token:token});
    }
    assert.equal(url,'https://api.x.com/2/users/me');
    assert.ok(new Headers(init.headers).get('authorization')==='Bearer '+token);
    return Response.json({data:{id:account}});
  }});
  const {post,get,user}=api(auth);
  async function begin(session='') {
    const res=await post('x',session?{link:true}:{},session);
    assert.equal(res.status,200);
    const {url}=await res.json();
    const params=new URL(url).searchParams;
    assert.equal(new URL(url).origin,'https://x.com');
    assert.equal(params.get('code_challenge_method'),'S256');
    assert.equal(params.get('scope'),'tweet.read users.read');
    const state=params.get('state')!;
    const cookies = [session,cookie(res)].filter(Boolean).join('; ');
    const query='x/callback?state='+state+'&code='+random();
    return {cookies,query,challenge:params.get('code_challenge'),finish:()=>get(query,cookies)};
  }
  return {auth,post,get,user,begin,calls:()=>calls,observed:()=>observed,
    storedToken:()=>JSON.stringify([...rows]).includes(token),
    changeId:(value:unknown)=>{account=value;},rows};
}

test('X uses browser-bound, one-shot S256, verifies an immutable account ID and drops the token',async()=>{
  for (const mode of [false,true]) {
    const s=simulatedX(mode);
    const first=await s.begin(), second=await s.begin();
    assert.equal((await s.get(first.query,second.cookies)).headers.get('Location'),'/?auth=failed');
    assert.equal((await s.get(first.query)).headers.get('Location'),'/?auth=failed');
    assert.equal(s.calls(),0);
    const res=await first.finish();
    assert.equal(res.status,303);
    assert.equal(res.headers.get('Location'),'/');
    assert.ok(s.observed()===first.challenge);
    const user=await s.user(cookie(res));
    assert.ok(user);
    assert.equal(user.method,'x');
    assert.equal(user.xId,'987654321234567890');
    assert.equal(s.storedToken(),false);
    assert.equal((await first.finish()).headers.get('Location'),'/?auth=failed');
    assert.equal(s.calls(),2);
    const same=await second.finish();
    assert.equal((await s.user(cookie(same)))?.id,user.id);
    assert.notEqual(await s.auth.sessionId(new Request(origin,{headers:{cookie:cookie(res)}})),
      await s.auth.sessionId(new Request(origin,{headers:{cookie:cookie(same)}})));
    for (const [k,row] of s.rows) if (k.startsWith('id:session:')) row.expires=Date.now()-1;
    assert.equal(await s.user(cookie(res)),null);
    s.changeId(123);
    assert.equal((await (await s.begin()).finish()).headers.get('Location'),'/?auth=failed');
  }
});

test('connecting X is explicit, session-bound and cannot reassign another user’s X account',async()=>{
  const s=simulatedX();
  const a=await register(s.auth),b=await register(s.auth);
  assert.equal((await s.post('x',{},a.session)).status,409);
  const linking=await s.begin(a.session);
  const wrong=await s.get(linking.query,linking.cookies.replace(a.session,b.session));
  assert.equal(wrong.headers.get('Location'),'/?auth=failed');
  assert.equal(s.calls(),0);
  assert.equal((await (await s.begin(a.session)).finish()).headers.get('Location'),'/');
  const id='987654321234567890';
  assert.equal((await s.auth.userForX(id))?.id,a.user.id);
  assert.equal((await s.user(a.session))?.xId,id);
  assert.equal((await (await s.begin(b.session)).finish()).headers.get('Location'),'/?auth=failed');
  assert.equal((await s.user(b.session))?.xId,undefined);
  const login=await (await s.begin()).finish();
  assert.equal((await s.user(cookie(login)))?.id,a.user.id);
  await s.auth.deleteUser(a.user);
  assert.equal(await s.user(cookie(login)),null);
  assert.equal(await s.auth.userForX(id),null);
  assert.equal((await s.user(b.session))?.id,b.user.id);
  const again=await (await s.begin()).finish();
  assert.notEqual((await s.user(cookie(again)))?.id,a.user.id);
});

test('X cancellation, timeout and logout do not leave a usable authorization flow',async()=>{
  const s=simulatedX();
  const cancelled=await s.begin();
  const res=await s.get(cancelled.query.split('&code=')[0]+'&error=access_denied',cancelled.cookies);
  assert.equal(res.headers.get('Location'),'/?auth=cancelled');
  assert.equal((await cancelled.finish()).headers.get('Location'),'/?auth=failed');
  const expired=await s.begin();
  for (const [k,row] of s.rows) if (k.startsWith('id:xflow:')) row.expires=Date.now()-1;
  assert.equal((await expired.finish()).headers.get('Location'),'/?auth=failed');
  const a=await register(s.auth);
  const link=await s.begin(a.session);
  await s.post('logout',{},a.session);
  assert.equal((await link.finish()).headers.get('Location'),'/?auth=failed');
  assert.equal(s.calls(),0);
  assert.equal(await s.auth.userForX('987654321234567890'),null);
});
