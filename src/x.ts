import { parseMention, type Post } from './mention.ts';
export { parseMention } from './mention.ts';
import { check, entry, Problem, type Entry, type Target } from './domain.ts';
import { execute, type Execute } from './commands.ts';
import { bounded, jsonData, picture, type Fetch } from './model.ts';
import { day, digest, type Store } from './store.ts';

const snowflake = /^[1-9]\d{0,19}$/;
const username = /^[a-z0-9_]{1,15}$/i;
export type XConfig = {
  app: string; owner: string; ownerId: string; bot: string; botId: string; allowPost: boolean; limit: number;
};
export function xConfig(env = process.env): XConfig | null {
  if (!env.POCHI_X_APP) return null;
  const owner = env.POCHI_X_OWNER || '', ownerId = env.POCHI_X_OWNER_ID || '';
  const bot = env.POCHI_X_BOT || '', botId = env.POCHI_X_BOT_ID || '';
  const limit = Number(env.POCHI_X_REQUESTS_PER_DAY ?? '60');
  check(/^[a-zA-Z0-9][\w.-]{0,63}$/.test(env.POCHI_X_APP) && username.test(owner) && username.test(bot) &&
    snowflake.test(ownerId) && snowflake.test(botId) && ownerId !== botId && owner.toLowerCase() !== bot.toLowerCase() &&
    Number.isInteger(limit) && limit > 0 && limit <= 2000,
    'Check the X app, separate owner and bot handles, numeric IDs, and daily request limit.');
  // This is the operator's attestation, not an X-issued approval check.
  return {app:env.POCHI_X_APP, owner,ownerId,bot,botId,limit,allowPost:
    env.POCHI_X_APPROVAL === 'I_HAVE_WRITTEN_X_APPROVAL' && env.POCHI_X_PUBLIC_REPLIES === 'on'};
}

type Packet = { data: Post; includes?: {
  media?: {media_key:string; type:string; url?:string; alt_text?:string}[];
  users?: {id:string; protected:boolean}[];
} };
const postFields = 'author_id,attachments,created_at,edit_history_tweet_ids,entities,referenced_tweets,note_tweet,display_text_range';
const keyFor = (cfg:XConfig, p:Post) => [cfg.ownerId,cfg.botId,p.edit_history_tweet_ids?.[0] || p.id].join(':');
export function safePublic(s: string) {
  // One bounded, plain reply. Never publish links, handles or credentials.
  const result = s.trim();
  return !!result && Array.from(result).length <= 115 &&
    !/[\p{Cc}\p{Cf}@＠#＃<>:/\\]|(?:\d[\s().+-]*){7}|[\w-]{20,}|[\p{L}\d_-]\.[\p{L}]{2,}|password|secret|token|api[ _-]?key|private key/iu.test(result);
}
function params(data: Record<string,string>) { return '?' + new URLSearchParams(data).toString(); }
function newer(a:string, b:string) { return !a || BigInt(a) < BigInt(b) ? b : a; }
function imageURL(raw?:string) {
  const u = raw && URL.parse(raw);
  return u && u.origin === 'https://pbs.twimg.com' && !u.username && !u.password && !u.search && !u.hash &&
    /^\/media\/[\w-]+\.(?:jpe?g|png)$/i.test(u.pathname) ? u.href : '';
}

export class XBridge {
  config: XConfig;
  db: Store;
  request: Fetch;
  run: Execute;
  #scope: string;
  #busy = false;
  #started = Date.now();
  constructor(config:XConfig, db:Store, request: Fetch = fetch, run: Execute = execute) {
    this.config=config; this.db=db; this.request=request; this.run=run;
    this.#scope = 'x:' + digest(config.ownerId + ':' + config.botId) + ':';
  }
  state() {
    return { bot:this.config.bot, public:this.config.allowPost, paused:this.db.get(this.#scope+'paused') === '1',
      lastSync:this.db.get(this.#scope+'sync') || '', limit:this.config.limit, used:this.used(), syncing:this.#busy };
  }
  private used() {
    const [date,n] = (this.db.get('x:budget') || '').split(':');
    return date === new Date().toISOString().slice(0,10) ? Number(n) || 0 : 0;
  }
  private count() {
    this.db.transaction(() => {
      const n = this.used();
      check(n < this.config.limit, 'Daily X request limit reached. Paused until tomorrow UTC.',429);
      this.db.set('x:budget', new Date().toISOString().slice(0,10) + ':' + (n+1));
    });
  }
  async api(token: string, path: string, payload?:object) {
    this.count();
    let res;
    try {
      res = await this.request('https://api.x.com/2/' + path, {
        method:payload ? 'POST' : 'GET', redirect:'error', signal:AbortSignal.timeout(20_000),
        headers:{authorization:'Bearer '+token, ...(payload ? {'content-type':'application/json'} : {})},
        ...(payload ? {body:JSON.stringify(payload)} : {})
      });
    } catch { throw new Problem('X could not be reached. No automatic resend.',502); }
    check(res.ok, res.status === 429 ? 'X rate limit reached. Try again later.' :
      'X returned HTTP ' + res.status + '. Check xurl authorization, permissions and credits.', res.status === 429 ? 429 : 502);
    return jsonData(res);
  }
  private async source(token:string, p:Post) {
    const ref = p.referenced_tweets?.find(r=>r.type==='replied_to') || p.referenced_tweets?.find(r=>r.type==='quoted');
    const id = ref?.id || p.id;
    check(snowflake.test(id),'Invalid post reference.');
    const url = 'https://x.com/i/status/' + id;
    if (!ref && !p.attachments?.media_keys?.length) return {url,source:'',image:'',error:''};
    const info: Packet = await this.api(token,'tweets/' + id + params({
      'tweet.fields':postFields, expansions:'author_id,attachments.media_keys', 'user.fields':'protected', 'media.fields':'url,alt_text,type'
    }));
    if (!info.data || info.data.id !== id || !info.includes?.users?.some(u=>u.id === info.data.author_id && u.protected === false)) {
      return {url,source:'',image:'',error:'Source unavailable or not verified public. Add a reference locally.'};
    }
    const asset = info.includes.media?.find(m=>m.type==='photo' && info.data.attachments?.media_keys?.includes(m.media_key));
    const source = [ref ? (info.data.note_tweet?.text || info.data.text) : '', asset?.alt_text].filter(Boolean).join('\n').slice(0,8000);
    const photo = imageURL(asset?.url);
    let image='', error='';
    if (photo) {
      try {
        const res = await this.request(photo, {redirect:'error',signal:AbortSignal.timeout(15000)});
        check(res.ok, 'Photo unavailable.');
        const bytes = await bounded(res,3_145_728);
        image = picture('data:image/' + (photo.toLowerCase().endsWith('.png') ? 'png' : 'jpeg') + ';base64,' + bytes.toString('base64'));
      } catch { error = 'The picture could not be read. Attach a crop instead.'; }
    } else if (info.data.attachments?.media_keys?.length) error = 'Only a photo can be read. Add a crop of the relevant part.';
    return {url,source,image,error};
  }

  async sync(answer: (e:Entry) => Promise<Entry>) {
    check(!this.#busy, 'X is already syncing.',409);
    this.#busy = true;
    try {
      const c = this.config;
      // xurl refreshes its own OAuth credentials; this value is never logged or saved in Pochi.
      const token = await this.run({program:'xurl',args:['token','--app',c.app]});
      check(token && !/\s/.test(token),'Sign in to the bot’s xurl app first.',401);
      const me = (await this.api(token,'users/me')).data;
      check(me?.id === c.botId && me.username?.toLowerCase() === c.bot.toLowerCase(),
        'The connected X account does not match the configured bot. Nothing processed.',409);
      const since = this.db.get(this.#scope+'since') || '';
      const query = {query:'from:' + c.owner + ' @' + c.bot + ' -is:retweet', 'tweet.fields':postFields, max_results:'10',
        ...(since ? {since_id:since} : {start_time:new Date(Date.now()-day).toISOString().slice(0,19)+'Z'})};
      let next = '', newest=since;
      const page:Post[]=[];
      for (let i=0;i<5;i++) {
        const result = await this.api(token,'tweets/search/recent' + params({...query,...(next ? {next_token:next} : {})}));
        check(!result.errors?.length && result.meta && Number.isInteger(result.meta.result_count) &&
          result.meta.result_count === (result.data?.length ?? 0), 'X returned an incomplete page. Cursor kept.',502);
        for (const post of (result.data || []) as Post[]) {
          check(snowflake.test(post.id),'Invalid post ID from X.',502);
          newest = newer(newest,post.id);
          page.push(post);
        }
        next = result.meta.next_token || '';
        if (!next) break;
      }
      check(!next, 'More than 50 recent requests. No items skipped or sent. Narrow the account’s backlog.',409);
      page.sort((a,b) => BigInt(a.id)<BigInt(b.id)?-1:1);
      let added = 0, answered = 0, published = 0;
      const active: {e:Entry; post:Post}[]=[];
      for (const p of page) {
        const req = parseMention(p,c);
        if (!req || this.db.hasSeen(keyFor(c,p))) continue;
        if (req.mode === 'stop' || req.mode === 'start') {
          this.db.set(this.#scope+'paused', req.mode === 'stop' ? '1':'0');
          if (req.mode === 'stop') active.length=0;
          this.db.claim(keyFor(c,p));
          continue;
        }
        if (this.state().paused) { this.db.claim(keyFor(c,p)); continue; }
        const age = Date.now()-Date.parse(p.created_at || '');
        if (!Number.isFinite(age) || age < -60_000 || age >= day) continue;
        let dest: Target|undefined;
        if (req.alias) { try { dest=this.db.find(req.alias); } catch { /* keep unresolved for review */ } }
        let ref;
        try {ref=await this.source(token,p);}
        catch (err) {
          // A missing/deleted source must not strand other requests in this batch.
          ref={source:'',image:'',url:'https://x.com/i/status/'+p.id,
            error:err instanceof Problem?err.message:'Cannot read the source. Nothing sent.'};
        }
        const e = entry({...ref, question:req.question, mode:req.mode === 'send' && !dest ? 'ask' : req.mode},dest,'x');
        e.error = ref.error;
        if (req.alias && !dest) {
          e.mode='send'; e.alias=req.alias; e.error='Unknown shortcut #' + req.alias + '. Choose a destination locally.';
        }
        if (req.mode === 'public' && (!c.allowPost || Date.parse(p.created_at!) < this.#started || age > 15*60_000)) {
          e.error = 'Public replies are off or this request predates the current session. Nothing posted.';
        }
        const inserted = this.db.transaction(() => {
          if (!this.db.claim(keyFor(c,p))) return false;
          this.db.add(e,ref.image,p.id); return true;
        });
        if (inserted) { added++; if(!e.error && (['ask','public'].includes(e.mode)||e.mode==='send'&&e.image)) active.push({e,post:p}); }
      }
      if (newest) this.db.set(this.#scope+'since',newest);
      this.db.set(this.#scope+'sync', new Date().toISOString());
      for (const {e,post} of active) {
        try {
          const result = await answer(e);
          answered++;
          if (result.mode === 'public' && await this.publish(token,post,result)) published++;
        } catch (err) {
          const message = err instanceof Problem ? err.message : 'Could not confirm a result. Check the inbox.';
          if (this.db.list().some(it => it.id === e.id)) this.db.replace({...this.db.read(e.id),error:message});
        }
      }
      return {added,answered,published};
    } finally { this.#busy=false; }
  }
  private async publish(token:string,p:Post,e:Entry) {
    const c = this.config;
    check(e.mode === 'public' && c.allowPost && !this.state().paused && !e.memoryIds.length && safePublic(e.answer) &&
      this.db.mention(e.id) === p.id && Date.now() - Date.parse(p.created_at!) < 15*60_000,
      'Reply withheld. Only short, plain answers without links or private details can be public.');
    const original = (await this.api(token,'tweets/' + p.id + params({'tweet.fields':postFields}))).data;
    check(original?.id === p.id && parseMention(original,c)?.mode === 'public' &&
      parseMention(original,c)?.question === e.question && original.text === p.text, 'Original request changed. Nothing posted.');
    check(this.used()+2 <= c.limit,'Insufficient X request budget for a verified reply. Nothing posted.',429);
    const run = this.db.begin(e.id,'public',e.answer);
    let id='';
    try {
      const posted = await this.api(token,'tweets',{text:e.answer,reply:{in_reply_to_tweet_id:p.id}});
      check(snowflake.test(posted.data?.id),'X response did not include a post ID.');
      id = posted.data.id;
      const fresh = (await this.api(token,'tweets/'+id+params({'tweet.fields':'author_id,referenced_tweets'}))).data as Post;
      check(fresh.id === id && fresh.author_id === c.botId && fresh.text.endsWith(e.answer) &&
        fresh.referenced_tweets?.some(r => r.type === 'replied_to' && r.id === p.id),'Reply not verified.');
      this.db.finish(run,'confirmed','Reply found under your X request.',id);
      return true;
    } catch {
      this.db.finish(run,'uncertain','X delivery not verified. Check the post. Pochi will not retry.',id);
      return false;
    }
  }
}
