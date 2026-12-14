import { createServer, type IncomingMessage, type RequestListener, type ServerResponse } from 'node:http';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { check, Problem, record } from './domain.ts';
import { Phone } from './phone.ts';
import { Service } from './service.ts';

export const security = {
  'content-security-policy': "default-src 'none'; img-src 'self' data: blob:; connect-src 'self'; style-src 'self'; script-src 'self'; font-src 'self'; base-uri 'none'; object-src 'none'; form-action 'none'; frame-ancestors 'none'",
  'referrer-policy':'no-referrer',
  'cache-control':'private, no-store',
  'permissions-policy':'camera=(), microphone=(), geolocation=()',
  'x-content-type-options':'nosniff', 'x-frame-options':'DENY'
};
const types: Record<string,string> = {html:'text/html; charset=utf-8',css:'text/css; charset=utf-8',js:'text/javascript; charset=utf-8',png:'image/png',svg:'image/svg+xml',woff2:'font/woff2'};
const files = new Map([
  ['/','ui/index.html'], ['/phone','ui/index.html'], ['/app.js','ui/app.js'],['/crop.js','ui/crop.js'],
  ['/styles.css','ui/styles.css'],['/pochi.png','extension/pochi.png'],['/icon.png','assets/app-icon.png'],
  ['/sample.svg','ui/sample.svg'],['/privacy','ui/privacy.html'],['/icons.svg','ui/icons.svg'],['/font.woff2','ui/font.woff2'],
  ['/interchange.js','ui/interchange.js']
]);

function json(res: ServerResponse, data:unknown, status=200) {
  res.writeHead(status,{'content-type':'application/json; charset=utf-8'}).end(JSON.stringify(data));
}
async function body(req:IncomingMessage) {
  const max = 4_650_000;
  check(Number(req.headers['content-length'] || 0) <= max,'Use a smaller picture.',413);
  const chunks:Buffer[]=[];
  let len=0;
  for await(const chunk of req) {
    len+=chunk.length;
    check(len <= max,'Use a smaller picture.',413); chunks.push(chunk);
  }
  try { return record(JSON.parse(Buffer.concat(chunks).toString() || '{}')); }
  catch { throw new Problem('Invalid JSON.'); }
}

export async function serve(service:Service, port=4317, phone=new Phone()) {
  let local='';
  const listener=(mobile:boolean):RequestListener => (req,res)=>{
    void respond(req,res,mobile).catch((err:unknown) => {
      if (res.headersSent) return res.end();
      if (err instanceof Problem) return json(res,{error:err.message},err.status);
      json(res,{error:'Pochi could not complete the request. Check the connection and try again.'},500);
    });
  };
  const openPhone=()=>phone.open(listener(true));
  async function respond(req:IncomingMessage,res:ServerResponse,mobile:boolean) {
    for (const [key,value] of Object.entries(security)) res.setHeader(key,value);
    const origin = mobile ? phone.origin : local;
    check(origin && (!mobile || phone.active) && req.headers.host === new URL(origin).host &&
      (mobile || !req.headers['x-forwarded-for'] && !req.headers['cf-connecting-ip']), 'Not available here.',403);
    const path=req.url ?? '/';
    check(path.startsWith('/') && !path.startsWith('//'),'Not found.',404);
    const file=files.get(path.split('?')[0]!);
    if (file && req.method==='GET') {
      const bytes=readFileSync(new URL('../'+file,import.meta.url));
      return res.writeHead(200,{'content-type':types[file.split('.').at(-1)!]}).end(bytes);
    }
    check(req.headers['x-pochi']==='1' && (!req.headers['sec-fetch-site']||req.headers['sec-fetch-site']==='same-origin'),
      'Open Pochi from the original address.',403);
    const get=req.method==='GET';
    check((get && path==='/api/state') || req.method==='POST','Not found.',404);
    if(!get) {
      check(req.headers.origin===origin && req.headers['content-type']?.split(';')[0]==='application/json',
        'Use the Pochi page to submit requests.',403);
    }
    if (mobile && path==='/api/pair') {
      check(Number(req.headers['content-length'] || 0)<1024,'Check the pairing code.');
      res.setHeader('set-cookie',phone.accept((await body(req)).code));
      return json(res,{paired:true});
    }
    const session=()=>mobile?phone.authorize(req.headers.cookie):'';
    const sid=session();
    service.db.expire();
    if(get) return json(res,{...service.view(mobile), phone:mobile?{expires:phone.expires}:phone.status()});
    const input = await body(req);
    session();
    if (mobile && path==='/api/disconnect') {
      phone.disconnect(sid);
      return json(res,{});
    }
    if (!mobile) {
      if(path==='/api/phone/status') return json(res,phone.status());
      if(path==='/api/phone/open') return json(res,await openPhone());
      if(path==='/api/phone/close') { phone.close(); return json(res,phone.status()); }
      if(path==='/api/phone/invite') return json(res,phone.invite(input.renew===true));
    }
    const data=await service.handle(path,input,mobile,session);
    session();
    json(res,data);
  }
  const server=createServer({requestTimeout:25000,headersTimeout:12000},listener(false));
  server.listen(port,'127.0.0.1');
  await once(server,'listening');
  const addr=server.address();
  check(addr && typeof addr!=='string','Could not open Pochi.');
  local='http://127.0.0.1:'+addr.port;
  service.db.recovery();
  const cleanup=setInterval(()=>service.db.expire(),60_000);
  cleanup.unref();
  return {origin:local,phone,openPhone,close(){
    phone.close(); clearInterval(cleanup); server.close(); server.closeAllConnections();
  }};
}
