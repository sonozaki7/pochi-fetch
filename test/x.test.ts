import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Store,day} from '../src/store.ts';
import {xConfig,XBridge,parseMention,safePublic} from '../src/x.ts';
import type {Post} from '../src/mention.ts';
import type {Fetch} from '../src/model.ts';
import {target,type Entry} from '../src/domain.ts';

const env={POCHI_X_APP:'demo',POCHI_X_OWNER:'alice',POCHI_X_OWNER_ID:'40',POCHI_X_BOT:'PochiTest',POCHI_X_BOT_ID:'70'};
const cfg=xConfig(env)!;
function post(id:string,msg:string,extra:Partial<Post>={}):Post {
  return {id,text:'@PochiTest '+msg,created_at:new Date(Date.now()+1000).toISOString(),author_id:'40',
    entities:{mentions:[{username:'pochitest',id:'70'}]},...extra};
}
test('mentions must be deliberate, from one verified person, and never tweets that merely include the handle',()=>{
  const p=post('11','#checkout Compare forms');
  assert.deepEqual(parseMention(p,cfg),{mode:'send',alias:'checkout',question:'Compare forms'});
  assert.equal(parseMention({...p,text:'Thanks @PochiTest for this story.'},cfg),null);
  assert.equal(parseMention({...p,author_id:'777'},cfg),null);
  assert.equal(parseMention({...p,entities:{mentions:[{id:'17',username:cfg.bot}]}},cfg),null);
  assert.equal(parseMention({...p,referenced_tweets:[{type:'retweeted',id:'1'}]},cfg),null);
  assert.equal(parseMention({...p,edit_history_tweet_ids:['10','11']},cfg),null);
  assert.equal(parseMention({...p,text:'@PochiTest automatic reply',display_text_range:[11,25]},cfg),null);
  const auto='@writer ',explicit=post('12','ask How many?');
  assert.equal(parseMention({...explicit,text:auto+explicit.text,display_text_range:[auto.length,100]},cfg)?.question,'How many?');
  assert.equal(parseMention(post('15','public ask @another'),cfg),null);
  assert.equal(parseMention(post('16','remember Skip the modal'),cfg)?.mode,'remember');
  assert.equal(cfg.allowPost,false);assert.equal(xConfig({}),null);
  assert.equal(xConfig({...env,POCHI_X_PUBLIC_REPLIES:'on'})!.allowPost,false);
  for(const message of ['@someone','https://example.org','password: test', 'two\nlines','123-456-789','x'.repeat(116)])assert.equal(safePublic(message),false);
  assert.equal(safePublic('Up 12 percentage points.'),true);
});
function fixture(posts:Post[], opts:{publish?:boolean; noReceipt?:boolean;limit?:number;wrong?:boolean}={}){
  const db=new Store(':memory:');
  let published=0,answered=0,reads=0;
  let original:Post|undefined;
  const request:Fetch=async(raw,init)=>{
    const u=new URL(raw);assert.equal(u.origin,'https://api.x.com');
    const get=(name:string)=>u.pathname==='/2/'+name;
    if(get('users/me'))return Response.json({data:{id:opts.wrong?'30':'70',username:cfg.bot}});
    if(get('tweets/search/recent')) {
      assert.ok(u.searchParams.get('query')?.includes('from:alice @PochiTest'));
      return Response.json({data:posts,meta:{result_count:posts.length}});
    }
    if(get('tweets')&&init?.method==='POST'){
      published++;
      const reply=JSON.parse(String(init.body));assert.equal(reply.reply.in_reply_to_tweet_id,original!.id);
      assert.equal(reply.text,'12 points.');
      if(opts.noReceipt)throw Error('Unclear receipt');
      return Response.json({data:{id:'5000'}});
    }
    if(get('tweets/5000'))return Response.json({data:{id:'5000',author_id:'70',text:'12 points.',
      referenced_tweets:[{type:'replied_to',id:original!.id}]}});
    const mention=posts.find(p=>get('tweets/'+p.id));
    if(mention){original=mention;return Response.json({data:mention});}
    reads++;
    if(get('tweets/8'))return new Response('gone',{status:404});
    return Response.json({data:{id:'7',text:'Checkout rate 54%.',author_id:'95'},includes:{users:[{id:'95',protected:false}]}});
  };
  const bridge=new XBridge({...cfg,allowPost:!!opts.publish,limit:opts.limit||60},db,request,async()=> 'test-only');
  const sync=()=>bridge.sync(async(e:Entry)=>{answered++;return {...e,answer:'12 points.'};});
  return {db,bridge,sync,counts:()=>({published,answered,reads})};
}
test('a missing parent cannot lose the next question; project sends stay drafts; disabled public posting stays off',async()=>{
  const f=fixture([post('25','public Tell me why.'),post('24','#paper Revise this.'),post('23','How?',{referenced_tweets:[{type:'replied_to',id:'8'}]}),
    post('22','Read this.',{referenced_tweets:[{type:'replied_to',id:'7'}]}),post('21','a',{author_id:'1'})]);
  f.db.addTarget(target({alias:'paper',engine:'draft'}));
  assert.deepEqual(await f.sync(),{added:4,answered:1,published:0});
  assert.deepEqual(f.counts(),{published:0,answered:1,reads:2});
  assert.ok(f.db.list().some(e=>e.error.includes('404')));
  assert.ok(f.db.list().some(e=>e.source==='Checkout rate 54%.'));
  assert.equal(f.db.runs().length,0);
  f.db.expire(Date.now()+day+100);
  assert.equal(f.db.list().length,0);
  assert.equal((await f.sync()).added,0);
  f.db.close();
});
test('STOP cancels pending answers, START only resumes later mentions, and no shortcut creates a command',async()=>{
  const f=fixture([post('10','Hey'),post('11','STOP'),post('12','Not now'),post('13','START'),post('14','Ready'),post('15','#unknown Check')]);
  assert.equal((await f.sync()).answered,1);
  assert.equal(f.db.list().some(x=>x.question==='Not now'),false);
  assert.equal(f.db.runs().length,0);
  assert.equal(f.bridge.state().paused,false);f.db.close();
});
test('even an operator-authorized simulated reply requires a receipt; a lost response never double-posts',async()=>{
  for(const noReceipt of [true,false]){
    const f=fixture([post('9','public What changed?')],{publish:true,noReceipt});
    assert.equal((await f.sync()).published,noReceipt?0:1);
    assert.equal(f.db.runs()[0]?.state,noReceipt?'uncertain':'confirmed');
    await f.sync();assert.equal(f.counts().published,1);f.db.close();
  }
});
test('budget and identity are checked before any X work',async()=>{
  const a=fixture([post('9','Help')],{limit:1});
  await assert.rejects(a.sync(),/Daily X/);assert.equal(a.bridge.state().used,1);a.db.close();
  const b=fixture([],{wrong:true});await assert.rejects(b.sync(),/does not match/);b.db.close();
});
