import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,randomBytes} from 'node:crypto';
import {activity,activityConfig,type Intake} from './activity.ts';
import {Workspace} from './workspace.ts';
import {OpenRouter} from './provider.ts';
import {Store} from '../test/mock-store.ts';
import type { Config } from './worker.ts';
import {memory} from '../src/domain.ts';

const origin='https://pochi.example';
const secret=randomBytes(32).toString('hex');
const opts={bot:'example',botId:'900',secret,reads:{bearer:'test-only',limit:5}};
const sign=(s:string)=>'sha256='+createHmac('sha256',secret).update(s).digest('base64');
const headers=(s:string)=>({'X-Twitter-Webhooks-Signature-OAuth2':sign(s)});
function event(id:string,command:string,author='12',type='post.mention.create'){
  const body=JSON.stringify({data:{event_type:type,filter:{user_id:'900'},payload:{
    id,author_id:author,text:'@example '+command,created_at:new Date().toISOString(),
    entities:{mentions:[{id:'900',username:'example'}]},referenced_tweets:[{type:'replied_to',id:'13'}]
  }}});
  return new Request(origin+'/x/mentions',{method:'POST',headers:headers(body),body});
}
test('the hosted X endpoint requires explicit configuration and a signed challenge with the correct format',async()=>{
  const off={ORIGIN:origin,X_CLIENT_ID:'test',X_CLIENT_SECRET:secret} as Config;
  assert.equal(activityConfig(off),null);
  const challenge=(token:string,valid=true)=>{
    const query='crc_token='+token+'&nonce=demo';
    return activity(new Request(origin+'/x/mentions?'+query,{headers:headers(valid?query:'wrong')}),opts,{} as Intake);
  };
  const token='Z'.repeat(48);
  await assert.rejects(challenge('bad'),/Invalid challenge/);
  await assert.rejects(challenge(token,false),/Invalid signature/);
  assert.deepEqual(await (await challenge(token)).json(),{response_token:sign(token)});
});
test('a signed mention goes only to the linked/consenting user. It cannot post, read preferences, or run an agent',async()=>{
  const db=new Store(),called:string[]=[];
  const bodySeen:string[]=[];
  const request:typeof fetch=async(url,init)=>{
    called.push(String(url));
    if(String(url).includes('auth/keys'))return Response.json({key:'pretend-only-key-not-for-use'});
    if(String(url).startsWith('https://api.x.com/2/tweets/13?')){
      assert.equal(init?.method??'GET','GET');
      return Response.json({data:{id:'13',text:'An example at 54%.',author_id:'77'},includes:{users:[{id:'77',protected:false}]}});
    }
    if(String(url).endsWith('/chat/completions')){
      bodySeen.push(String(init?.body));
      return Response.json({model:'test/free',choices:[{message:{content:'Review the original.'}}]});
    }
    throw Error('unexpected provider');
  };
  const router=new OpenRouter(db,origin,randomBytes(32).toString('base64'),request);
  const {url}=await router.start('user','session');
  const params=new URL(url).searchParams;params.set('code','example');
  await router.complete('user','session',params);
  const space=new Workspace(db,'user',router),work:Promise<unknown>[]=[];
  const intake:Intake={owner:async id=>id==='12'?{space,connected:true}:null,request,
    claim:async id=>db.create('event:'+id,'seen',null),spendRead:async()=>true,defer:t=>work.push(t)};
  const deliver=async(req:Request)=>{await activity(req,opts,intake);await Promise.all(work.splice(0));};
  await assert.rejects(deliver(new Request(origin,{method:'POST',headers:headers('bad'),body:'{}'})),/Invalid signature/);
  await deliver(event('100','Checkout?'));
  await space.update(s=>{s.mentions={since:Date.now()-1000,paused:false,lastControl:'0'};s.notes.push(memory({thought:'private checkout example'}));});
  await deliver(event('101','Checkout?','17'));
  await deliver(event('102','Checkout?','12','post.reply.create'));
  await deliver(event('103','public Checkout?'));
  assert.equal((await space.read()).entries.length,0);
  await deliver(event('104','Checkout?'));await deliver(event('104','Checkout?'));
  assert.equal(bodySeen.length,1);
  assert.ok(bodySeen[0]?.includes('54%')&&!bodySeen[0]?.includes('private checkout'));
  const item=(await space.read()).entries[0]!;
  assert.equal(item.answer,'Review the original.');assert.equal(item.url,'https://x.com/i/status/13');
  await deliver(event('105','STOP'));await deliver(event('106','Not now'));await deliver(event('107','START'));
  await space.handle('/api/shortcut',{alias:'checkout',engine:'inbox'});
  await deliver(event('108','#checkout Use this idea'));
  const all=await space.read();assert.equal(all.entries.length,2);
  assert.equal(all.entries[0]?.alias,'checkout');assert.equal(all.entries[0]?.queued,undefined);
  assert.equal(called.filter(s=>s.includes('api.x.com')).length,2);
  await space.update(s=>{for(const e of s.entries)e.created-=86_410_000;});
  assert.equal((await space.read()).entries.length,0);
  assert.ok(!db.read('space:user')?.includes('54%'));
});
