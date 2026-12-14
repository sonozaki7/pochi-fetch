import assert from 'node:assert/strict';
import {randomBytes,createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {Client,StreamableHTTPClientTransport} from '@modelcontextprotocol/client';

export async function agentSmoke(options) {
  const endpoint=createServer();
  endpoint.listen(0,'127.0.0.1');
  await once(endpoint,'listening');
  try { await checkAgent(options,endpoint); }
  finally {
    endpoint.close();endpoint.closeAllConnections();
    if(new URL(options.page.url()).origin!==options.origin)await options.page.goto(options.origin+'/');
  }
}
async function checkAgent({page,origin,request,state},endpoint) {
  const resource=origin+'/mcp';
  const callback='http://127.0.0.1:'+endpoint.address().port+'/agent-callback';
  const eligible=await fetch(resource);
  assert.equal(eligible.status,401);
  assert.ok(eligible.headers.get('www-authenticate')?.includes('/.well-known/oauth-protected-resource/mcp'));
  const metadata=await (await fetch(origin+'/.well-known/oauth-protected-resource/mcp')).json();
  assert.equal(metadata.resource,resource);
  const issuer=await (await fetch(origin+'/.well-known/oauth-authorization-server')).json();
  assert.equal(issuer.issuer,origin);
  for(const path of ['registration_endpoint','authorization_endpoint','token_endpoint']) {
    assert.equal(new URL(issuer[path]).origin,origin);
  }
  const registration=await fetch(issuer.registration_endpoint,{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({client_name:'Pochi isolated smoke test',redirect_uris:[callback],
      token_endpoint_auth_method:'none',grant_types:['authorization_code','refresh_token'],response_types:['code']})
  });
  assert.equal(registration.status,201,'client registration');
  const client=await registration.json();
  const verifier=randomBytes(32).toString('base64url');
  const challenge=createHash('sha256').update(verifier).digest('base64url');
  const nonce=randomBytes(24).toString('base64url');
  const params=new URLSearchParams({client_id:client.client_id,redirect_uri:callback,scope:'pochi:inbox',
    code_challenge:challenge,code_challenge_method:'S256',resource,response_type:'code',state:nonce});
  let received;
  endpoint.on('request',(req,res)=>{
    if(!req.url.startsWith('/agent-callback?'))return res.writeHead(404).end();
    received=new URL(req.url,callback);
    res.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-store'}).end('<!doctype html><title>Test redirect</title>Done');
  });
  await page.route(callback+'**',route=>route.continue());
  const local=new URL(origin).hostname==='localhost';
  if(local)assert.equal((await request(page,'/auth/logout',{})).status,200);
  await page.goto(issuer.authorization_endpoint+'?'+params);
  if(local){
    await page.locator('#signup').waitFor();
    await page.locator('#signin').click();
    await page.locator('button[value=allow]').waitFor();
  }
  assert.ok((await page.locator('main').innerText()).includes('Pochi isolated smoke test'),'client name missing on consent page');
  assert.ok((await page.locator('main').innerText()).includes('127.0.0.1'),'callback hostname missing');
  const replyPromise=page.waitForResponse(r=>r.url()===origin+'/authorize'&&r.request().method()==='POST');
  await page.locator('button[value=allow]').click();
  const decision=await replyPromise;
  if(decision.status()!==303){
    const msg=await page.locator('.notice').first().textContent({timeout:1500}).catch(()=>null);
    const res=await decision.text();
    const postOrigin=(await decision.request().allHeaders()).origin;
    throw Error('Consent response '+decision.status()+': '+(msg?.slice(0,85)||'login='+res.includes('id="signin"')+' sameOrigin='+(postOrigin===origin)));
  }
  await page.waitForFunction(()=>document.title==='Test redirect',null,{timeout:4000}).catch(()=>{throw Error('The browser did not follow the consent redirect.');});
  assert.ok(received?.searchParams.get('state')===nonce);
  const code=received.searchParams.get('code');
  assert.ok(code);
  const tokenRequest=payload=>fetch(issuer.token_endpoint,{method:'POST',
    headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(payload)});
  const exchange={code,client_id:client.client_id,code_verifier:verifier,grant_type:'authorization_code',redirect_uri:callback,resource};
  const tokens=await tokenRequest(exchange);
  assert.equal(tokens.status,200,'token exchange');
  const issued=await tokens.json();
  assert.ok(issued.access_token);
  await page.goto(origin+'/');
  await page.locator('#composer').waitFor();
  const data=await state(page);
  const link=data.connections[0];
  assert.ok(link?.alias==='agent'&&link.host==='127.0.0.1');
  const openClient=async (bearer,modern=false)=>{
    const c=new Client({name:'pochi-smoke',version:'1.0.0'},{versionNegotiation:{mode:modern?{pin:'2026-07-28'}:'legacy'}});
    try{
      await c.connect(new StreamableHTTPClientTransport(new URL(resource),{
        requestInit:{headers:{authorization:'Bearer '+bearer}}
      }));
    }catch(err){
      if(new URL(origin).hostname==='localhost'&&process.env.DEBUG_POCHI_TEST){
        console.error('Local client',modern?'modern':'legacy',err.name,err.code,String(err.message).replace(/[\w-]{22,}/g,'<omitted>').slice(0,140));
      }
      await c.close().catch(()=>{});throw Error('MCP initialization failed');
    }
    return c;
  };
  const mcp=await openClient(issued.access_token);
  const call=async(name,args={})=>{
    try{return await mcp.callTool({name,arguments:args});}catch{throw Error('Tool failed: '+name);}
  };
  try{
    const list=await mcp.listTools();
    assert.deepEqual(list.tools.map(t=>t.name).sort(),['pochi_brief','pochi_list','pochi_reply']);
    const modern=await openClient(issued.access_token,true);
    try{
      const other=await modern.listTools();
      assert.deepEqual(other.tools.map(t=>t.name).sort(),list.tools.map(t=>t.name).sort());
      assert.equal((await modern.callTool({name:'pochi_list',arguments:{}})).structuredContent.items.length,0);
    }finally{await modern.close();}
    const initial=await call('pochi_list');
    assert.equal(initial.structuredContent?.items.length,0);
    assert.equal((await call('pochi_brief',{id:data.entries[0].id})).isError,true);
    await page.locator('#question').fill('#agent Compare these two checkout patterns.');
    await page.locator('#submit').click();
    await page.locator('#run').waitFor();
    assert.equal((await call('pochi_list')).structuredContent.items.length,0,'unconfirmed preview must be private');
    await page.locator('#run').click();
    await page.locator('[data-do="check-agent"]').waitFor();
    const items=(await call('pochi_list')).structuredContent.items;
    assert.equal(items.length,1);
    const {id}=items[0];
    const task=await call('pochi_brief',{id});
    assert.ok(task.structuredContent.brief.includes('Compare these two checkout patterns.'));
    assert.ok(!JSON.stringify(task).includes('A smaller form helped.'),'other project notes');
    const reply='Synthetic result: test the short form first.';
    assert.ok((await call('pochi_reply',{id,reply})).structuredContent.saved);
    assert.ok((await call('pochi_reply',{id,reply})).structuredContent.saved);
    assert.ok((await call('pochi_reply',{id,reply:'replace'})).isError);
    assert.equal((await call('pochi_list')).structuredContent.items.length,0);
    await page.locator('[data-do="check-agent"]').click();
    await page.getByText(reply,{exact:true}).waitFor();
    if(local&&process.env.POCHI_UI_ARTIFACTS)await page.screenshot({path:process.env.POCHI_UI_ARTIFACTS+'/agent-reply.png'});
    let active=issued.access_token;
    if(local){
      assert.ok(issued.refresh_token,'renewable authorization');
      const renewal=await tokenRequest({grant_type:'refresh_token',refresh_token:issued.refresh_token,client_id:client.client_id,resource});
      assert.equal(renewal.status,200,'renewal');
      const refreshed=await renewal.json();
      assert.ok(refreshed.access_token);
      active=refreshed.access_token;
      const after=await openClient(active,true);
      try{assert.equal((await after.listTools()).tools.length,3);}finally{await after.close();}
    }
    assert.equal((await request(page,'/api/revoke',{id:link.id})).status,200);
    const disabled=await fetch(resource,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+active},body:'{}'});
    assert.equal(disabled.status,401,'revoked connection');
    assert.equal((await state(page)).connections.length,0);
    console.log('OAuth consent → official MCP client (both protocol versions) → explicit queue → private reply → revocation passed. No model or external app used.');
  }finally{await mcp.close();}
}
