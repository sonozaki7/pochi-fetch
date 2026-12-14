import { spawn } from 'node:child_process';
import { accessSync, constants, existsSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join, resolve } from 'node:path';
import { check, Problem, splitThread, text, type Target } from './domain.ts';
import type { Run, Store } from './store.ts';

const programs = ['t3', 'codex', 'claude', 'opencode', 'xurl'] as const;
export type Program = typeof programs[number];
export type Command = { program: Program; args: string[]; input?: string; cwd?: string; timeout?: number };
export type Execute = (cmd: Command) => Promise<string>;

export function executable(name: Program) {
  for (const dir of (process.env.PATH || '').split(delimiter).filter(isAbsolute)) {
    const file = join(dir, name + (process.platform === 'win32' ? '.exe' : ''));
    try {
      accessSync(file, constants.X_OK);
      if (statSync(file).isFile()) return file;
    } catch { /* not in this folder */ }
  }
  return '';
}

export function available() {
  return programs.filter(n => !!executable(n));
}
function environment() {
  const env: NodeJS.ProcessEnv = {};
  for (const name of ['PATH','HOME','LANG','LC_ALL','TERM','TMPDIR','SHELL','USER','LOGNAME','USERPROFILE','LOCALAPPDATA','APPDATA','SystemRoot','TEMP','TMP','XDG_CONFIG_HOME','XDG_DATA_HOME','T3CODE_HOME','CODEX_HOME','CLAUDE_CONFIG_DIR']) {
    if (process.env[name]) env[name] = process.env[name];
  }
  env.NO_COLOR = '1';
  return env;
}
export const execute: Execute = cmd => new Promise((resolve, reject) => {
  const path = executable(cmd.program);
  if (!path) return reject(new Problem(cmd.program + ' is not installed or not on PATH.', 503));
  const child = spawn(path, cmd.args, {
    env: environment(), cwd: cmd.cwd ?? homedir(), stdio: 'pipe', shell: false, windowsHide: true
  });
  const problem = new Problem('Could not confirm a response from ' + cmd.program + '. Check it locally.', 502);
  const output: Buffer[] = [];
  let used = 0, failed = false;
  const stop = () => { failed = true; child.kill('SIGKILL'); };
  const timeout = setTimeout(stop, cmd.timeout ?? 25_000);
  child.stderr.resume(); // Provider diagnostics can include private prompts and credentials.
  child.stdout.on('data', (b: Buffer) => {
    used += b.length;
    if (used > 8_000_000) return stop();
    output.push(b);
  });
  child.on('error', () => { clearTimeout(timeout); reject(problem); });
  child.on('close', code => {
    clearTimeout(timeout);
    if (code !== 0 || failed) reject(problem);
    else resolve(Buffer.concat(output).toString('utf8').trim());
  });
  child.stdin.on('error', () => { failed = true; });
  child.stdin.end(cmd.input ?? '');
});

export function projectFolder(path: string) {
  check(isAbsolute(path), 'Use a full project folder path.');
  try {
    check(statSync(path).isDirectory(), 'Choose a project folder, not a file.');
    return realpathSync(path);
  } catch { throw new Problem('Project folder not found on this computer.'); }
}
export function skills(folder = '') {
  const dirs = ['.agents/skills','.codex/skills','.claude/skills','.config/opencode/skills','.opencode/skills'];
  const unique = new Set<string>();
  for (const root of [homedir(), ...(folder ? [projectFolder(folder)] : [])]) {
    for (const dir of dirs) {
      const path = join(root, dir);
      try {
        for (const child of readdirSync(path, { withFileTypes: true })) {
          if ((child.isDirectory() || child.isSymbolicLink()) && /^[a-zA-Z0-9][\w.-]{0,99}$/.test(child.name) &&
              existsSync(join(path,child.name,'SKILL.md'))) unique.add(child.name);
        }
      } catch { /* provider not installed */ }
    }
  }
  return [...unique].sort();
}

type T3Thread = { threadId: string; link: string; title: string; status: string; waitingForInput: boolean;
  archived?: boolean; settled?: boolean; activeRunId?: string; pendingRequestCount?: number; parentThreadId?: string; projectId: string };
function idle(t: T3Thread) {
  return ['completed','idle','interrupted','failed'].includes(t.status) && !t.waitingForInput &&
    !t.activeRunId && !t.pendingRequestCount && !t.archived && !t.settled && !t.parentThreadId;
}
function object(s: string) {
  try { return JSON.parse(s); } catch { throw new Problem('The destination returned an unexpected response.', 502); }
}
export async function threads(path: string, run = execute) {
  const folder = projectFolder(path);
  const res = object(await run({program:'t3',args:['thread','list','--project',folder,'--json']}));
  check(Array.isArray(res), 'Could not read conversations for this project.', 502);
  return res.slice(0,200).map((t: T3Thread) => ({
    id:t.threadId, title:t.title, link:t.link, ready:idle(t), status:t.status, project:t.projectId
  }));
}
const idFor = (t: Target) => t.thread.includes('/') ? splitThread(t.thread).id : t.thread;
async function threadInfo(id: string, run: Execute, messages: number) {
  return object(await run({program:'t3',args:['thread','show',id,'--messages',String(messages),'--json']}));
}
export async function preflight(t: Target, run: Execute) {
  if (t.engine === 'draft' || t.engine === 'inbox') return;
  const program = t.engine === 'workflow' ? 't3' : t.engine;
  if (run === execute) check(executable(program), program + ' is not installed or not on PATH.', 503);
  if (t.folder) check(projectFolder(t.folder) === resolve(t.folder), 'The project folder changed. Recreate the shortcut.', 409);
  if (t.engine === 't3' && t.thread) {
    const id = idFor(t);
    const found = (await threads(t.folder,run)).find(x => x.id === id);
    check(found && found.ready, 'Choose an idle, open conversation in this project. Pochi will not answer a pending question.', 409);
    const detail = (await threadInfo(id, run, 1)).thread as T3Thread;
    check(detail && detail.threadId === id && detail.projectId === found.project && idle(detail) &&
      (!t.thread.includes('/') || splitThread(t.thread).env === splitThread(detail.link).env),
      'The T3 thread changed, is busy, or is in a different environment. Nothing sent.', 409);
  }
  if (t.engine === 'workflow') {
    try { await run({program:'t3',args:['workflow','list','--limit','1','--json']}); }
    catch { throw new Problem('T3 Workflows is unavailable. Check Settings → Labs → Workflows in T3. No run started.', 409); }
  }
  if (t.engine === 'opencode' && t.thread) {
    const sessions = object(await run({program:'opencode',cwd:t.folder,args:['session','list','--format','json']}));
    check(Array.isArray(sessions) && sessions.some(s => s.id === t.thread), 'OpenCode session was not found in this project. Nothing sent.',409);
  }
}

export function commandFor(t: Target, brief: string, runId: string): Command {
  const model = t.model ? ['--model',t.model] : [];
  const opts = { input:brief, cwd:t.folder, timeout:600_000 };
  switch (t.engine) {
    case 'inbox': case 'draft': throw new Problem('A draft cannot start a run.');
    case 't3': return { program:'t3', input:brief, args:t.thread ?
      ['thread','send',idFor(t),'-','--json'] :
      ['thread','start',t.folder,'-','--title','Pochi · ' + t.alias, ...(t.provider ? ['--provider',t.provider,...model] : []),'--json'] };
    case 'workflow': return { program:'t3', args:['workflow','start',t.workflow,'--key','pochi-' + runId,
      '--input', JSON.stringify({pochiId:runId, project:t.project}), '--json'] };
    case 'codex': return {program:'codex', ...opts, args:['exec','--sandbox',t.edit ? 'workspace-write':'read-only',
      '--json',...model,...(t.thread ? ['resume',t.thread] : []),'-']};
    case 'claude': return {program:'claude', ...opts, args:['-p','--output-format','json',
      '--permission-mode',t.edit ? 'manual':'plan',...model,...(t.thread ? ['--resume',t.thread] : [])]};
    case 'opencode': return {program:'opencode',...opts, args:['run','--format','json','--agent',t.edit?'build':'plan',
      ...model,...(t.thread ? ['--session',t.thread] : [])]};
  }
}

function cliResult(t: Target, raw: string) {
  if (t.engine === 'claude') {
    const item = object(raw);
    return { ok: item.type === 'result' && item.subtype === 'success' && !item.is_error, id:item.session_id, reply:item.result };
  }
  const events = raw.split('\n').filter(Boolean).map(object);
  if (t.engine === 'codex') {
    return {ok: events.some(ev=>ev.type === 'turn.completed') && !events.some(ev => ev.type === 'turn.failed'),
      id:events.find(ev=>ev.type === 'thread.started')?.thread_id,
      reply:events.filter(ev => ev.type === 'item.completed' && ev.item?.type === 'agent_message').map(ev=>ev.item.text).join('\n')};
  }
  return {ok: !events.some(ev=>ev.type === 'error') && events.some(ev=>ev.type === 'step_finish' && ev.part?.reason === 'stop'),
    id:events.find(ev=>ev.sessionID)?.sessionID,
    reply:events.filter(ev=>ev.type === 'text').map(ev=>ev.part?.text).join('\n')};
}

export async function launch(db: Store, r: Run, t: Target, brief: string, run: Execute = execute) {
  let remote = '';
  try {
    const raw = await run(commandFor(t, brief, r.id));
    if (t.engine === 'workflow') {
      const data = object(raw);
      const id = data.runId ?? data.run?.runId ?? data.id ?? data.run?.id;
      check(typeof id === 'string' && /^[\w][\w:-]{0,160}$/.test(id),'Missing run ID.');
      remote = id;
      const fresh = object(await run({program:'t3',args:['workflow','show',id,'--json']}));
      const wf = fresh.run ?? fresh;
      check((wf.runId ?? wf.id) === id && (wf.key === 'pochi-' + r.id || wf.workflow === t.workflow || wf.workflowName === t.workflow),
        'Could not verify the workflow.');
      return db.finish(r, 'confirmed', 'T3 confirmed the workflow run. Check its steps in T3.', id);
    }
    if (t.engine === 't3') {
      const sent = object(raw);
      const id = sent.threadId ?? (t.thread && idFor(t));
      check(typeof id === 'string' && /^[\w][\w:-]{1,180}$/.test(id) && (!t.thread || id === idFor(t)), 'Bad thread receipt.');
      remote = id;
      const fresh = await threadInfo(id,run,12);
      check(fresh.thread?.threadId === id && fresh.messages?.some((m:{role:string;text:string;runId?:string}) =>
        m.role === 'user' && m.text?.trim() === brief.trim() && (!sent.runId || !m.runId || sent.runId === m.runId)),
        'Message not yet visible in T3.');
      if (typeof fresh.thread.link === 'string' && splitThread(fresh.thread.link).id === id) remote = fresh.thread.link;
      return db.finish(r, 'confirmed', 'Message found in T3. The work may still be running.', remote);
    }
    const result = cliResult(t,raw);
    check(result.ok && typeof result.id === 'string' && /^[\w][\w-]{2,140}$/.test(result.id)
      && (!t.thread || result.id === t.thread), 'Could not confirm the agent session.');
    return db.finish(r,'confirmed','Agent turn finished. Check the result before relying on it.',result.id,
      text(typeof result.reply === 'string' ? result.reply.slice(0,12000) : '',12000,'result'));
  } catch {
    return db.finish(r, 'uncertain', 'Could not verify delivery. Check the destination. Pochi will not send this again.', remote);
  }
}
