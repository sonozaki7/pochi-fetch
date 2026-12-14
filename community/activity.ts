// Optional X Activity API (XAA) input. No X write endpoints in the hosted app.
import { check, entry, Problem, text, type Entry } from '../src/domain.ts';
import {parseMention,type Post} from '../src/mention.ts';
import type { Config } from './worker.ts';
import type { Workspace } from './workspace.ts';

const encode=new TextEncoder();
const base64=(bytes:Uint8Array)=>{
  let out='';
  for(let i=0;i<bytes.length;i+=12_288)out+=btoa(String.fromCharCode(...bytes.subarray(i,i+12_288)));
  return out;
};
const signatureHeader='X-Twitter-Webhooks-Signature-OAuth2';
const digits=/^[1-9]\d{0,19}$/;
export function activityConfig(env:Config) {
  const bot=env.X_BOT_HANDLE,botId=env.X_BOT_ID;
  if(env.X_ACTIVITY!=='private-mentions'||!env.X_CLIENT_ID||!env.X_CLIENT_SECRET||
     !bot||!botId||!/^[A-Za-z0-9_]{1,15}$/.test(bot)||!digits.test(botId))return null;
  const budget=Number(env.X_LOOKUPS_PER_DAY);
  return {bot,botId,secret:env.X_CLIENT_SECRET,
    reads:Number.isInteger(budget)&&budget>0&&budget<=1000&&env.X_LOOKUP_BEARER?
      {limit:budget,bearer:env.X_LOOKUP_BEARER}:null};
}
type Options=NonNullable<ReturnType<typeof activityConfig>>;
type Packet={data?:{event_type?:string;filter?:{user_id?:string};payload?:Post}};
type Verified={post:Post;author:string;command:NonNullable<ReturnType<typeof parseMention>>};
export type Intake = {
  // Look up only previously verified, opted-in accounts. No signup via post text or handle.
  owner:(author:string)=>Promise<{space:Workspace;connected:boolean}|null>;
  claim:(id:string)=>Promise<boolean>;
  spendRead:(limit:number)=>Promise<boolean>;
  defer:(task:Promise<unknown>)=>void;
  request:typeof fetch;
};
const json=(value:unknown)=>Response.json(value,{headers:{'Cache-Control':'no-store'}});
async function bytes(stream:ReadableStream<Uint8Array>|null,max:number) {
  check(stream,'Missing data.');
  const reader=stream.getReader();
  let len=0;
  const chunks:Uint8Array[]=[];
  for(;;){
    const next=await reader.read();
    if(next.done)break;
    len+=next.value.length;
    if(len>max){await reader.cancel();throw new Problem('Input too large.',413);}
    chunks.push(next.value);
  }
  const buf=new Uint8Array(len);let offset=0;
  for(const chunk of chunks){buf.set(chunk,offset);offset+=chunk.length;}
  return buf;
}
async function signed(req:Request,secret:string) {
  const header=req.headers.get(signatureHeader);
  check(header&&/^sha256=[A-Za-z0-9+/]{43}=$/.test(header),'Invalid signature.',403);
  const key=await crypto.subtle.importKey('raw',encode.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);
  const valid=async (input:Uint8Array<ArrayBuffer>)=>{
    const sig=Uint8Array.from(atob(header.slice(7)),c=>c.charCodeAt(0));
    check(await crypto.subtle.verify('HMAC',key,sig,input),'Invalid signature.',403);
  };
  if(req.method==='GET'){
    const search=new URL(req.url).searchParams;
    const token=search.get('crc_token'),nonce=search.get('nonce');
    check(token&&/^[A-Za-z0-9_-]{48}$/.test(token)&&nonce&&nonce.length<=256&&
      search.getAll('crc_token').length===1&&search.getAll('nonce').length===1,'Invalid challenge.');
    await valid(encode.encode('crc_token='+token+'&nonce='+nonce));
    return json({response_token:'sha256='+base64(new Uint8Array(await crypto.subtle.sign('HMAC',key,encode.encode(token))))});
  }
  check(req.method==='POST','Not supported.',405);
  const raw=await bytes(req.body,256_000);
  await valid(raw);
  try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw)) as Packet;}
  catch{throw new Problem('Invalid event.');}
}

function parse(packet:Packet,c:Options):Verified|null {
  const d=packet?.data;
  const post=d?.payload;
  if(!post||d?.event_type!=='post.mention.create'||d.filter?.user_id!==c.botId||
      !digits.test(post.author_id)||post.author_id===c.botId)return null;
  const age=Date.now()-Date.parse(post.created_at||'');
  if(!Number.isFinite(age)||age< -60_000||age>20*60_000)return null;
  const command=parseMention(post,{bot:c.bot,botId:c.botId,ownerId:post.author_id});
  return command&&command.mode!=='public'?{post,author:post.author_id,command}:null;
}
type Source={source:string;image:string;url:string;error:string};
async function loadSource(post:Post,c:Options,intake:Intake) {
  const parent=post.referenced_tweets?.find(t=>t.type==='replied_to')||post.referenced_tweets?.find(t=>t.type==='quoted');
  const id=parent?.id||post.id;
  check(digits.test(id),'Invalid reference.');
  const result:Source={url:'https://x.com/i/status/'+id,source:'',image:'',error:''};
  if(!parent&&!post.attachments?.media_keys?.length)return result;
  result.error='Post not read. Open the original and attach a screenshot to a new request.';
  if(!c.reads||!await intake.spendRead(c.reads.limit))return result;
  try{
    const url='https://api.x.com/2/tweets/'+id+'?tweet.fields=author_id,attachments,note_tweet&expansions=author_id,attachments.media_keys&media.fields=url,alt_text,type&user.fields=protected';
    const res=await intake.request(url,{headers:{Authorization:'Bearer '+c.reads.bearer},redirect:'error',signal:AbortSignal.timeout(5000)});
    if(!res.ok)return result;
    const info=JSON.parse(new TextDecoder().decode(await bytes(res.body,300_000))) as {data?:Post;includes?:{users?:{id:string;protected:boolean}[];media?:{type:string;url:string;media_key:string;alt_text?:string}[]}};
    const source=info.data;
    if(!source||source.id!==id||!info.includes?.users?.some(u=>u.id===source.author_id&&u.protected===false))return result;
    const asset=info.includes.media?.find(m=>m.type==='photo'&&source.attachments?.media_keys?.includes(m.media_key));
    result.source=text([parent?(source.note_tweet?.text||source.text):'',asset?.alt_text].filter(Boolean).join('\n').slice(0,8000),8000,'post');
    if(!source.attachments?.media_keys?.length){if(result.source)result.error='';return result;}
    if(!asset||!/^https:\/\/pbs\.twimg\.com\/media\/[\w-]+\.jpe?g$/i.test(asset.url))return result;
    const img=await intake.request(asset.url,{redirect:'error',signal:AbortSignal.timeout(5000)});
    if(!img.ok||img.headers.get('content-type')?.split(';')[0]!=='image/jpeg')return result;
    const data=await bytes(img.body,1_572_864);
    if(data[0]!==255||data[1]!==216||data.at(-2)!==255||data.at(-1)!==217)return result;
    result.image='data:image/jpeg;base64,'+base64(data);
    result.error='';
  }catch{ /* a missing, protected or oversized source never triggers a model call */ }
  return result;
}

async function capture(v:Verified,c:Options,intake:Intake,user:{space:Workspace;connected:boolean}) {
  const {post,command}=v;
  const {space,connected}=user;
  const ref=await loadSource(post,c,intake);
  const saved=await space.update(s=>{
    if(!s.mentions||s.mentions.paused||Date.parse(post.created_at!)<s.mentions.since||s.entries.length>=100)return;
    const dest=command.alias?s.targets.find(t=>t.alias===command.alias):undefined;
    const mode=command.mode as Entry['mode'];
    const item:Entry & {busyUntil?:number;transientImage?:boolean}=entry({
      question:command.question,source:ref.source,url:ref.url,mode:mode==='send'&&!dest?'ask':mode
    },dest,'x');
    item.error=ref.error;
    if(command.alias&&!dest){
      item.mode='send';item.alias=command.alias;item.error='Unknown shortcut. Choose one when you review the request.';
    }
    const ask=mode==='ask'||(mode==='send'&&!!ref.image);
    if(!item.error&&ask){
      if(!connected)item.error='Connect your AI to ask about this request.';
      else if(s.entries.some(e=>e.busyUntil&&e.busyUntil>Date.now()))item.error='Another answer is in progress. Try again from the inbox.';
      else { item.busyUntil=Date.now()+80_000; if(ref.image)item.transientImage=true; }
    }
    s.entries.unshift(item);
    return item;
  });
  // No notes are disclosed to a model by an X mention. Never hand off or post automatically.
  if(saved?.busyUntil)await space.finish(saved,[],ref.image);
}

export async function activity(req:Request,c:Options,intake:Intake) {
  const result=await signed(req,c.secret);
  if(result instanceof Response)return result;
  const ok=()=>json({received:true});
  const v=parse(result,c);
  if(!v)return ok();
  const user=await intake.owner(v.author);
  if(!user)return ok();
  const settings=(await user.space.read()).mentions;
  if(!settings||Date.parse(v.post.created_at!)<settings.since)return ok();
  if(!await intake.claim(c.botId+':'+v.post.id))return ok();
  if(['stop','start'].includes(v.command.mode)){
    await user.space.update(s=>{
      if(!s.mentions||s.mentions.since!==settings.since||BigInt(s.mentions.lastControl)>=BigInt(v.post.id))return;
      s.mentions.paused=v.command.mode==='stop';s.mentions.lastControl=v.post.id;
    });
  }else if(!settings.paused){
    intake.defer(capture(v,c,intake,user));
  }
  return ok();
}
