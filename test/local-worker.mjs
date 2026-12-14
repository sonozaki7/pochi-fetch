import {readFile} from 'node:fs/promises';
import {createServer} from 'node:net';
import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';

export async function localWorker(outboundService) {
  const temp=createServer();
  temp.listen(0,'127.0.0.1');await once(temp,'listening');
  const {port}=temp.address();
  temp.close();await once(temp,'close');
  const origin='http://localhost:'+port;
  const dir='dist/community';
  const cfg=JSON.parse(await readFile(dir+'/wrangler.json','utf8'));
  const mf=new Miniflare(convertV4MiniflareOptions({
    modules:true,scriptPath:dir+'/worker.js',name:cfg.name,
    port, host:'127.0.0.1',cf:false,compatibilityDate:cfg.compatibility_date,compatibilityFlags:cfg.compatibility_flags,
    bindings:{ORIGIN:origin,POCHI_VAULT_KEY:randomBytes(32).toString('base64')},
    d1Databases:['DB'],assets:{directory:dir+'/public',run_worker_first:cfg.assets.run_worker_first,routerConfig:{has_user_worker:true}},
    outboundService:outboundService??(()=>new Response('No external services in local checks.',{status:403}))
  }));
  try {
    await mf.ready;
    const db=await mf.getD1Database('DB');
    const sql=await readFile('community/schema.sql','utf8');
    for(const statement of sql.split(';').filter(s=>s.trim()))await db.prepare(statement).run();
    return {origin,db,close:()=>mf.dispose()};
  }catch(error){await mf.dispose();throw error;}
}
