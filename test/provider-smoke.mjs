import assert from 'node:assert/strict';
import {randomBytes,createHash} from 'node:crypto';

// Deliberately no forwarding: the only "provider" available to this Worker is this fixture.
export function fakeRouter(){
  const key=randomBytes(32).toString('hex');
  const result={blocked:0,issued:0,asked:0,challenge:'',valid:false};
  return Object.assign(result,{
    async respond(req){
      if(req.method==='POST'&&req.url==='https://openrouter.ai/api/v1/auth/keys'){
        const input=await req.json();
        if(input.code==='fictional-approval'&&input.code_challenge_method==='S256'&&
          createHash('sha256').update(input.code_verifier).digest('base64url')===result.challenge){
          result.issued++;return Response.json({key});
        }
      }
      if(req.method==='POST'&&req.url==='https://openrouter.ai/api/v1/chat/completions'&&
        req.headers.get('Authorization')==='Bearer '+key){
        const input=await req.json(),parts=input.messages[1].content;
        const prompt=JSON.parse(parts[0].text),p=input.provider;
        result.asked++;
        result.valid=input.model==='openrouter/free'&&p.data_collection==='deny'&&
          ['prompt','completion','request','image'].every(k=>p.max_price[k]===0)&&
          prompt.question==='What changed at checkout?'&&prompt.quotedPost==='A fictional result'&&
          prompt.selectedNotes.some(t=>t.includes('A smaller form helped.'))&&
          parts[1].image_url.url.startsWith('data:image/jpeg;base64,/9j/');
        return Response.json({model:'fixture/free',choices:[{message:{content:'Simulated chart answer, not a live model.'}}]});
      }
      result.blocked++;
      return new Response('No external services.',{status:403});
    }
  });
}
export async function providerSmoke({page,other,fake,site,state}){
  const {origin,db}=site;
  assert.equal(new URL(origin).hostname,'localhost');
  let cancel=true;
  if(process.env.DEBUG_POCHI_TEST)page.on('response',r=>{
    const u=new URL(r.url());
    if(u.pathname==='/'||u.pathname.startsWith('/link/')||u.pathname==='/auth'){
      console.log('Simulated provider',cancel?'cancel':'accept',u.pathname,r.status(),u.searchParams.get('link'),u.searchParams.has('code'));
    }
  });
  await page.route('https://openrouter.ai/auth?*',async route=>{
    const url=new URL(route.request().url()),params=url.searchParams;
    const callback=new URL('/link/callback',origin);
    if(params.get('callback_url')!==callback.href||params.get('limit')!=='0.01')return route.abort();
    fake.challenge=params.get('code_challenge');
    callback.searchParams.set('state',params.get('state'));
    if(cancel)callback.searchParams.set('error','access_denied');
    else callback.searchParams.set('code','fictional-approval');
    await route.fulfill({status:302,headers:{location:callback.href}});
  });
  const before=await state(page);
  await page.locator('#example').click();
  await page.locator('#photo img').waitFor();
  await page.locator('#destination').selectOption('ask');
  await page.locator('#question').fill('What changed at checkout?');
  await page.locator('#toggle-source').click();
  await page.locator('#source').fill('A fictional result');
  for(const declined of [true,false]){
    cancel=declined;
    await page.locator('#submit').click();
    assert.ok(await page.locator('#keep-draft').isChecked());
    const [redirect]=await Promise.all([
      page.waitForResponse(r=>r.url().startsWith(origin+'/?link=')),
      page.locator('[data-do="link-ai"]').click()
    ]);
    await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('draft is ready'));
    assert.equal(new URL(redirect.url()).searchParams.get('link'),declined?'failed':'ok','simulated callback');
    assert.equal(await page.locator('#question').inputValue(),'What changed at checkout?');
    assert.equal(await page.locator('#source').inputValue(),'A fictional result');
    assert.equal(await page.locator('#destination').inputValue(),'ask');
    await page.locator('#photo img').waitFor();
    assert.equal(await page.evaluate(()=>sessionStorage.getItem('pochi:connecting')===null),true,'temporary draft must clear');
    const current=await state(page);
    assert.equal(current.connected,!cancel,'connection status after consent');
    assert.equal(current.entries.length,before.entries.length);
    assert.equal((await state(other)).connected,false);
    assert.equal(fake.asked,0,'must not submit just by signing in');
  }
  await page.locator('#submit').click();
  await page.getByText('Simulated chart answer, not a live model.',{exact:true}).waitFor();
  assert.ok(fake.valid&&fake.asked===1&&fake.issued===1&&fake.blocked===0);
  const view=await state(page);
  assert.equal(view.entries[0].transientImage,true);
  const pics=await db.prepare("SELECT COUNT(*) AS n FROM pochi WHERE instr(v,'data:image/')>0").first();
  assert.equal(pics.n,0);
  await page.locator('nav [data-page="connect"]').click();
  await page.locator('[data-do="unlink"]').click();
  await page.locator('#confirm .primary').click();
  await page.locator('[data-do="pick-ai"]').waitFor();
  assert.equal((await state(page)).connected,false);
  console.log('Simulated provider: cancelled/accepted consent, kept draft, no auto-send, private chart with notes, no stored image, disconnect passed.');
}
