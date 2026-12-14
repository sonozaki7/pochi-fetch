import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { createServer, type RequestListener, type Server } from 'node:http';
import { once } from 'node:events';
import { homedir } from 'node:os';
import qrcode from 'qrcode-generator';
import { check, Problem } from './domain.ts';
import { digest } from './store.ts';

const hour = 3_600_000;
const cookie = '__Host-pochi-phone';
const random = () => randomBytes(32).toString('base64url');
const equal = (a:string,b:string) => timingSafeEqual(Buffer.from(digest(a),'hex'),Buffer.from(digest(b),'hex'));

// Only the local, loopback listener can create a QR code. The public listener has no settings API.
export class Phone {
  origin = '';
  expires = 0;
  #pending?: {secret:string; code:string; expires:number; attempts:number};
  #sessions = new Set<string>();
  #tunnel?: ChildProcess;
  #server?: Server;
  #timer?: ReturnType<typeof setTimeout>;
  #starting = false;
  get active() { return !!this.origin && Date.now() < this.expires; }
  status() {
    return { url:this.active ? this.origin:'', expires:this.expires, devices:this.#sessions.size, starting:this.#starting };
  }
  invite(renew = false) {
    check(this.active, 'Start phone access first.',409);
    if (!this.#pending || Date.now() >= this.#pending.expires || renew) {
      this.#pending = {secret:random(),code:randomInt(100_000_000).toString().padStart(8,'0'),
        expires:Math.min(this.expires,Date.now()+5*60_000),attempts:0};
    }
    const qr = qrcode(0,'M');
    qr.addData(this.origin + '/#pair=' + this.#pending.secret, 'Byte');
    qr.make();
    return { qr:qr.createDataURL(8,32),code:this.#pending.code, validUntil:this.#pending.expires, ...this.status() };
  }
  accept(code: unknown) {
    const challenge = this.#pending;
    check(this.active && challenge && Date.now() < challenge.expires && typeof code === 'string',
      'Open a new pairing code on the computer.',401);
    if (!equal(challenge.secret,code) && !equal(challenge.code,code)) {
      if (++challenge.attempts >= 5) this.#pending = undefined;
      throw new Problem('That code did not match. Check the code on your computer.',401);
    }
    this.#pending = undefined;
    check(this.#sessions.size < 5, 'Disconnect your other devices first.');
    const value = random();
    this.#sessions.add(digest(value));
    return cookie+'='+value+'; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age='+Math.floor((this.expires-Date.now())/1000);
  }
  authorize(cookies = '') {
    const pair = cookies.split(';').map(x=>x.trim()).find(x=>x.startsWith(cookie+'='));
    const id = digest(pair?.slice(cookie.length+1) || '');
    check(this.active && this.#sessions.has(id),'Pair this phone from your computer.',401);
    return id;
  }
  disconnect(id:string) { this.#sessions.delete(id); }

  async open(handler: RequestListener) {
    check(!this.#starting && !this.#server, 'Phone access already started.',409);
    this.#starting = true;
    const server = this.#server = createServer({requestTimeout:25_000,headersTimeout:12_000},handler);
    try {
      server.listen(0,'127.0.0.1');
      await once(server,'listening');
      const addr = server.address();
      check(addr && typeof addr !== 'string','Unable to open the pairing listener.');
      const child = this.#tunnel = spawn('cloudflared',[
        'tunnel','--no-autoupdate','--metrics','127.0.0.1:0','--protocol','http2','--url','http://127.0.0.1:'+addr.port
      ],{env:{HOME:homedir(),PATH:process.env.PATH},cwd:homedir(),shell:false,windowsHide:true,stdio:['ignore','pipe','pipe']});
      const host = await new Promise<string>((resolve,reject)=>{
        const timer = setTimeout(()=>reject(new Error('timeout')),35_000);
        let log='';
        const read = (b: Buffer) => {
          log=(log+b.toString()).slice(-3000);
          const url = log.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com\b/)?.[0];
          if (url) { clearTimeout(timer); resolve(url); }
        };
        child.stdout.on('data',read);
        child.stderr.on('data',read);
        const failure = () => {
          clearTimeout(timer);
          if (this.#tunnel === child) this.close();
          reject(new Error('tunnel unavailable'));
        };
        child.on('error',failure);
        child.on('exit',failure);
      });
      check(this.#tunnel === child && !child.killed, 'Phone link stopped.');
      this.origin = host;
      this.expires = Date.now()+hour;
      this.#timer = setTimeout(()=>this.close(),hour);
      return {...this.status(),starting:false};
    } catch {
      this.close();
      throw new Problem('Could not open a temporary link. Check cloudflared and your connection, then retry.',503);
    } finally { this.#starting=false; }
  }
  close() {
    this.origin=''; this.expires=0; this.#pending=undefined; this.#sessions.clear();
    clearTimeout(this.#timer);
    const child = this.#tunnel;
    this.#tunnel = undefined;
    this.#server?.close();
    this.#server?.closeAllConnections();
    this.#server=undefined;
    if (child && child.exitCode===null && !child.killed) {
      child.kill('SIGTERM');
      setTimeout(()=>{ if (child.exitCode===null && child.signalCode===null) child.kill('SIGKILL'); },5000).unref();
    }
  }
}
