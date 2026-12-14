import type { Entry } from './domain.ts';

const snowflake = /^[1-9]\d{0,19}$/;
export type Post = {
  id: string; author_id: string; text: string; created_at?: string; edit_history_tweet_ids?: string[];
  display_text_range?:number[];
  entities?: {mentions?: {username:string;id?:string}[]};
  attachments?: {media_keys?: string[]}; note_tweet?: {text: string};
  referenced_tweets?: {type: string; id: string}[];
};
type Request = { mode: Entry['mode'] | 'stop' | 'start'; question: string; alias: string };
export function parseMention(p: Post, c: {bot:string;botId:string;ownerId:string}): Request | null {
  if (!p || p.author_id !== c.ownerId || !snowflake.test(p.id) || typeof p.text !== 'string' ||
      p.referenced_tweets?.some(r => r.type === 'retweeted') || (p.edit_history_tweet_ids?.length ?? 0) > 1) return null;
  const addressed = p.entities?.mentions?.find(m=>m.username?.toLowerCase() === c.bot.toLowerCase());
  if (!addressed || (addressed.id && addressed.id !== c.botId)) return null;
  // Ignore incidental mentions, automatically included reply handles, and quoted instructions.
  const original=p.note_tweet?.text || p.text;
  const start=p.display_text_range?.[0]??0;
  // X can add "Replying to" handles ahead of the text the person typed.
  if(!Number.isInteger(start)||start<0||start>original.length)return null;
  const raw = original.slice(start).trim();
  const prefix = /^@([a-zA-Z0-9_]+)[,:]?\s+([\s\S]+)$/.exec(raw);
  if (!prefix || prefix[1]!.toLowerCase() !== c.bot.toLowerCase()) return null;
  let question = prefix[2]!.trim();
  if (!question || question.length > 3000) return null;
  if (/^(stop|start)[.!]?$/i.test(question)) return {mode: /^stop/i.test(question) ? 'stop':'start', question:'',alias:''};
  const tag = /^#([a-zA-Z][\w-]{0,31})\s+([\s\S]+)$/.exec(question);
  if (tag) return {mode:'send',alias:tag[1]!.toLowerCase(),question:tag[2]!.trim()};
  if (question.startsWith('#')) return null;
  const command = /^(ask|public|remember|save)\s+([\s\S]+)$/i.exec(question);
  const mode = command?.[1]?.toLowerCase() ?? 'ask';
  if (command) question = command[2]!.trim();
  if (mode === 'public' && (p.entities?.mentions?.length !== 1 || /[@＠]/.test(question))) return null;
  return {mode:mode === 'public' ? 'public' : ['remember','save'].includes(mode) ? 'remember':'ask', question,alias:''};
}
