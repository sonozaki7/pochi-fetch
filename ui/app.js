import { crop, asJpeg } from './crop.js';
import { draft as defaultDraft, entry as makeEntry, memoryBrief, prepareBrief, parseReference, referenceChoices } from './interchange.js';

const $ = id=>document.getElementById(id);
const esc = s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const icon = name=>'<svg class="icon" aria-hidden="true"><use href="/icons.svg#'+name+'"/></svg>';
const badge = (s,cls='')=>'<span class="badge '+cls+'">'+esc(s)+'</span>';
const button=(key,label,symbol,cls='soft',id='')=>'<button type="button" data-do="'+key+'" data-id="'+esc(id)+'" class="'+cls+'">'+(symbol?icon(symbol):'')+esc(label)+'</button>';
const option=(k,n)=>'<option value="'+esc(k)+'">'+esc(n)+'</option>';
const field=(label,name,placeholder='',attrs='')=>'<label>'+label+'<input id="'+name+'" name="'+name+'" placeholder="'+esc(placeholder)+'" '+attrs+'></label>';
const checked=(id,msg,yes=true)=>'<label class="checkbox"><input id="'+id+'" type="checkbox" '+(yes?'checked':'')+'>'+msg+'</label>';
const external=(url,label,cls='btn soft')=>'<a class="'+cls+'" href="'+esc(url)+'" target="_blank" rel="noreferrer noopener">'+esc(label)+icon('arrow-up-right')+'</a>';
const when = time=>new Date(time).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
const account=()=>data.channel==='community';
const desktop=()=>data.channel==='desktop';
const paired=()=>data.channel==='phone';
const modelId=m=>m.provider+'/'+m.name;
const caption = {draft:'T3 draft',t3:'T3 Code',codex:'Codex',claude:'Claude Code',opencode:'OpenCode',workflow:'T3 workflow',inbox:'Agent inbox'};
const stances={prefer:'I prefer',avoid:'I avoid',experiment:'Try this',note:'Keep in mind'};
const pretty={ask:'Question',remember:'Take',send:'Project idea',public:'Public request'};
const nav=[['home','Ask','message-circle'],['inbox','Inbox','inbox'],['memory','Memory','heart'],['connect','Connect','layout-grid']];
let data={},page='home',viewId='',photo='',model='',useMemory=true,project='personal',timer,requestId,formBusy=false;
let sample=false;
const chartText='Illustrative checkout experiment. Three steps: 42% completed. One step: 54% completed. 500 shoppers per group.';
const draftKey='pochi:connecting';
function hasDraft(){
  return !!(photo||$('question').value||$('source').value||$('url').value);
}
function clearDraft(){
  try{sessionStorage.removeItem(draftKey);}catch{}
}
// Keep the unsent message in this tab, not in the callback URL or provider state.
function leaveForAI(){
  clearDraft();
  if(!$('keep-draft')?.checked||!data.user||!hasDraft())return;
  const pending={user:data.user.id,until:Date.now()+10*60_000,photo,sample,project,useMemory,
    question:$('question').value,source:$('source').value,url:$('url').value,dest:$('destination').value};
  try{sessionStorage.setItem(draftKey,JSON.stringify(pending));}
  catch{throw Error('This tab can’t keep your draft. Make the picture smaller, or uncheck “Keep my draft” to leave without it.');}
}
function recoverDraft(){
  let pending;
  try {pending=JSON.parse(sessionStorage.getItem(draftKey));}catch{}finally{clearDraft();}
  if(!pending||!data.user||pending.user!==data.user.id||!(pending.until>Date.now()))return false;
  for(const id of ['question','source','url'])$(id).value=pending[id]||'';
  if(projects().includes(pending.project))project=pending.project;
  useMemory=pending.useMemory===true;
  sample=pending.sample===true;
  if(typeof pending.photo==='string'&&pending.photo.startsWith('data:image/jpeg;base64,/9j/')){
    attach(pending.photo,sample?'Sample chart · fictional data':'Screenshot');
  }
  if([...$('destination').options].some(o=>o.value===pending.dest))$('destination').value=pending.dest;
  sourceOpen(!!(pending.url||pending.source));refreshAction();recent();
  return true;
}
document.querySelectorAll('[data-icon]').forEach(i=>i.outerHTML=icon(i.dataset.icon));
function notice(message='',ok=false) {
  const target=$('sheet').open ? $('sheet-status'):$('status');
  target.className=ok?'success':'';
  target.textContent=message;
  if(message) target.scrollIntoView({block:'nearest'});
}
function sheet(title,body) {
  $('sheet-title').textContent=title; $('sheet-body').innerHTML=body;
  $('sheet-status').textContent='';
  if(!$('sheet').open)$('sheet').showModal();
  $('sheet').scrollTop=0;
}
function close(){ $('sheet').close(); }
$('sheet').onclose=()=>{ if(!$('sheet').open) $('sheet-body').replaceChildren(); };
async function api(path,payload) {
  const headers={'X-Pochi':'1'};
  if(account()&&data.user)headers['X-Pochi-Account']=data.user.id;
  const options={method:payload?'POST':'GET',headers,cache:'no-store'};
  if(payload){headers['Content-Type']='application/json';options.body=JSON.stringify(payload);}
  let res;
  try{res=await fetch(path,options);}catch{throw Error('Connection lost. Check your inbox before trying again.');}
  const result=await res.json().catch(()=>({error:'The service is unavailable. Please try later.'}));
  if(res.status===409&&result.changedAccount){clearDraft();location.replace('/');throw Error('Signed-in account changed. Reopening Pochi.');}
  if(!res.ok || (result.error && !result.id && !result.entries)) {
    const err=Error(result.error || 'Request failed.');
    err.status=res.status;
    throw err;
  }
  return result;
}
async function reload(){
  const next=await api('/api/state');
  data=next;
  if(!data.models.some(m=>modelId(m)===model)) model=data.models[0]?modelId(data.models[0]):'';
  if(!projects().includes(project)) project='personal';
  return data;
}
function projects(){return [...new Set(['personal',...data.targets.map(t=>t.project),...data.notes.map(n=>n.project)])];}
function projectPicker(name,value){
  return '<label>Memory space<select id="'+name+'">'+projects().map(k=>option(k,k==='personal'?'Personal':'#'+k)).join('')+'</select></label>';
}
function setPage(name){
  for(const id of ['home','panel','welcome','pairing','boot']) $(id).hidden=id!==name;
}
function bar(){
  const guest=account()&&!data.user;
  $('nav-slot').innerHTML=guest?'':'<nav aria-label="Main">'+nav.map(([key,title,img])=>'<button data-page="'+key+'" '+(page===key?'class="active" aria-current="page"':'')+'>'+icon(img)+title+'</button>').join('')+'</nav>';
  $('account').innerHTML=guest?button('sign-in','Sign in','key-round','bare mini'):desktop()?
    button('phone',data.phone?.url?'Phone on':'Pair phone','smartphone',data.phone?.url?'accent mini':'soft mini'):
    paired()?button('session','Paired','smartphone','soft mini'):button('session','Account','settings-2','bare mini');
}
function show(name,scroll=true){
  clearTimeout(timer);
  notice();
  page=name; viewId='';
  bar();
  if(name==='home'){
    setPage('home'); $('result').replaceChildren(); composer(); recent();
  }else if(name==='welcome'){welcome();}
  else {
    setPage('panel');
    if(name==='inbox') inbox();
    if(name==='memory') memories();
    if(name==='connect') connections();
  }
  if(scroll)window.scrollTo(0,0);
}
function welcome(){
  setPage('welcome');
  $('welcome').innerHTML='<div class="intro"><div class="pup"><img class="hero" src="/icon.png" alt=""></div>'+
    '<h1>From a post to<br>your project.</h1><p>Show Pochi a screenshot. Ask your AI, send an idea to a project, or remember what worked.</p></div>'+
    '<div class="stack compact">'+(data.xEnabled?button('x-login','Continue with X','','primary'):'')+
    button('register','Start with a passkey','key-round',data.xEnabled?'soft':'primary')+
    '<p class="small">No password or app to install. Use your screen lock.</p>'+
    button('demo','Try a chart first','chart-no-axes-combined','soft')+
    button('quick','Make a draft without signing in','send','bare mini')+
    '<p class="small">Community beta · X replies aren’t live yet.</p>'+
    button('invite','Share Pochi','share-2','bare mini')+'</div>';
}
async function passkey(action) {
  const lib=await import('/passkey.js');
  if(!window.PublicKeyCredential)throw Error('Open this link in Safari or Chrome to use your device’s screen lock.');
  const optionsJSON=await api('/auth/'+action+'/options',{});
  let response;
  try {
    response=action==='register' ? await lib.startRegistration({optionsJSON}) : await lib.startAuthentication({optionsJSON});
  } catch { throw Error('Your phone didn’t finish the passkey step. Try again in Safari or Chrome.'); }
  await api('/auth/'+action+'/verify',response);
  close(); await reload(); show('home');
  if(action==='register'){
    if(sample){$('destination').value='ask';refreshAction();}
    chooseAI();
  }
}
function chooseAI(){
  if(account()&&!data.user)return sheet('Use your own AI','<p>Sign up to connect an account and keep private notes. You can prepare a draft without signing up.</p>'+
    button('register','Start with a passkey','key-round','primary')+button('try-t3','T3 Code draft','messages-square')+button('try-share','Another AI app','share-2'));
  sheet('Where should Pochi help?', '<p>Use your own account. You can change this later.</p>'+
    (hasDraft()?checked('keep-draft','Keep my draft and crop in this tab while I connect'):'')+
    button('link-ai','Connect OpenRouter','sparkles','primary')+
    '<p class="small">Free models only. OpenRouter and the selected provider get your question, chosen image or text, and optional matching notes. Pochi keeps an encrypted key. The $0.01 key limit is a ceiling, not a charge.</p>'+
    button('try-t3','Open a draft in T3 Code','messages-square')+'<p class="small">Choose your model in T3. You decide when to send.</p>'+
    button('try-share','Use another AI app','share-2')+'<p class="small">Share a question and screenshot with an app on this device.</p>'+
    button('agent-setup','Connect an agent inbox','inbox')+'<p class="small">Let a compatible AI read tasks you approve and reply here.</p>'+
    button('skip','Just keep notes for now','heart','bare'));
}
function composer(){
  const old=$('destination').value;
  $('destination').innerHTML=option('ask','Private Q&A')+option('t3-draft','T3 Code')+option('other-ai','Other AI app')+
    data.targets.map(t=>option(t.alias,'#'+t.alias+' · '+caption[t.engine])).join('')+option('remember','Remember')+
    (!paired()&&(!account()||data.user)?option('add-shortcut','＋ New shortcut…'):'');
  if([...$('destination').options].some(x=>x.value===old))$('destination').value=old;
  if(!model && (!account()||!data.user) && !old) $('destination').value='t3-draft';
  refreshAction();
}
function refreshAction(){
  const dest=$('destination').value;
  $('submit').firstElementChild.textContent=dest==='ask'?'Ask Pochi':dest==='remember'?'Keep note':
    !account()&&data.targets.find(t=>t.alias===dest)?.engine==='inbox'?'Add to inbox':'Review';
  $('model-btn').innerHTML=icon(model?'cpu':'plug')+esc(model?model.slice(model.indexOf('/')+1):account()?'Connect AI':'Choose AI');
  $('subtitle').textContent=dest==='other-ai'?'Review the message, then choose an app on this device.':dest==='remember'?'Keep what you thought, not just what you saw.':
    'Ask about a post or send an idea to a project.';
  $('question').placeholder=dest==='ask'?'Could this work for us?':dest==='remember'?'I like the layout, but not the pop-up.':'What should your AI do with this?';
}
function sourceOpen(on){
  $('reference').hidden=!on;$('toggle-source').setAttribute('aria-expanded',String(on));
  const hasSource=!!($('source').value.trim()||$('url').value.trim());
  $('toggle-source').className=(on||hasSource?'accent':'soft')+' mini';
  $('toggle-source').innerHTML=icon(hasSource?'check':'file-text')+(hasSource?' Post added':' Post text');
}
function attach(value,label='Screenshot'){
  photo=value;
  $('photo').hidden=!photo;
  $('photo').innerHTML=photo?'<img alt="Attachment preview"><div class="grow">'+esc(label)+'</div>'+button('remove-photo','Remove','x','bare mini'):'';
  if(photo) $('photo').querySelector('img').src=photo;
}
async function example(){
  const img=new Image();img.src='/sample.svg';await img.decode();
  sample=true;
  attach(asJpeg(img),'Sample chart · fictional data');
  $('question').value='How much did completion change? What should we test next?';
  $('source').value='';
  $('url').value='';sourceOpen(false);requestId=undefined;
  $('destination').value=model?'ask':'t3-draft';refreshAction();recent();
}
function recent(){
  const items=data.entries.slice(0,3);
  $('home-extra').innerHTML=items.length?'<div class="row between slim"><h3>Recent</h3>'+button('all','All items','arrow-right','mini bare')+'</div><div class="list">'+items.map(row).join('')+'</div>':
    (account()&&!data.user&&sample?'<div class="banner stack"><h3>How the sample works</h3><p>42% to 54% is 12 percentage points. At 500 shoppers each, that’s 60 more completions. What happens to refunds?</p><p class="small">Illustrative calculation, not a live model answer.</p>'+button('register','Use my own AI','key-round','primary')+'</div>':'');
}
function row(e) {
  const run=data.runs.find(r=>r.entry===e.id);
  const kind=e.agentReply?'Agent replied':e.queued?'In agent inbox':e.error?'Needs attention':run?run.state==='confirmed'?'Handed off':run.state==='uncertain'?'Check delivery':'Sending':e.answer?'Answered':e.alias?'Ready to review':pretty[e.mode];
  return '<button class="list-row" data-do="open" data-id="'+esc(e.id)+'"><span class="bubble">'+icon(e.image?'chart-no-axes-combined':e.mode==='send'?'send':'message-circle')+'</span><span class="grow">'+
    esc(e.question.length>132?e.question.slice(0,129)+'…':e.question)+'<small>'+esc([e.alias?'#'+e.alias:'',kind,when(e.created)].filter(Boolean).join(' · '))+'</small></span>'+icon('chevron-down')+'</button>';
}
function title(h,p='',action=''){
  return '<div class="row between title-row"><div class="grow"><h1>'+esc(h)+'</h1>'+(p?'<p class="muted">'+esc(p)+'</p>':'')+'</div>'+action+'</div>';
}
function searchList(items,render,empty){
  $('panel').insertAdjacentHTML('beforeend','<div class="stack">'+(items.length?'<input type="search" id="search" placeholder="Search" aria-label="Search">':'')+'<div class="list" id="list"></div></div>');
  function filter(){
    const q=$('search')?.value.toLowerCase().trim()||'';
    const visible=items.filter(x=>[x.question,x.source,x.answer,x.agentReply,x.alias,x.project,x.thought,x.stance,x.outcome,x.url].some(s=>s?.toLowerCase().includes(q)));
    $('list').innerHTML=visible.length?visible.map(render).join(''):'<p class="panel muted">'+esc(q?'Nothing matched. Try another word.':empty)+'</p>';
  }
  if($('search'))$('search').oninput=filter;filter();
}
function inbox(){
  $('panel').innerHTML=title('Inbox','Your private questions and project ideas.',button('reload','Refresh','refresh-cw','soft mini'));
  searchList(data.entries,row,'Nothing here yet. Ask a question or add a screenshot to get started.');
}
function memories(){
  $('panel').innerHTML=title('Memory','Your own words and results. A saved post isn’t a preference.',button('note','New note','plus','primary mini'));
  searchList(data.notes,n=>'<article class="panel stack"><div class="row">'+badge(stances[n.stance],'green')+badge(n.project)+'</div><p class="answer">'+esc(n.thought)+'</p>'+
    (n.url?external(n.url,'Original post','bare mini btn'):'')+
    (n.outcome?'<div class="notice"><b>What happened</b><p class="answer">'+esc(n.outcome)+'</p></div>':'')+
    '<div class="row between">'+button('edit-note',n.outcome?'Edit':'Add result','pencil','soft mini',n.id)+button('forget','Forget','trash-2','bare mini danger',n.id)+'</div></article>',
    'Keep a choice and why you made it. Later, add how it turned out.');
  if(data.notes.length)$('panel').insertAdjacentHTML('beforeend','<div class="row slim">'+button('share-memory','Use in another AI','share-2','soft mini')+button('export','Download all notes (JSON)','download','bare mini')+'</div>');
}
function shareMemory(){
  const spaces=[...new Set(data.notes.map(n=>n.project))];
  sheet('Use my notes in another AI','<label>One memory space<select id="memory-share">'+
    spaces.map(k=>option(k,k==='personal'?'Personal':'#'+k)).join('')+'</select></label>'+
    '<p class="small">Check the text below. Only your notes and results from this space are included. No post links, pictures or chats.</p>'+
    '<pre id="brief" aria-label="Notes to share" tabindex="0"></pre><div id="share-area" class="stack"></div>'+
    button('download-brief','Download as text','download','bare mini'));
  const select=$('memory-share');
  if(spaces.includes(project))select.value=project;
  const update=()=>{
    const brief=memoryBrief(data.notes,select.value);
    $('brief').textContent=brief;
    shareControls(brief);
  };
  select.onchange=update;
  update();
}
function editNote(n={}) {
  sheet(n.id?'Your take':'Remember this','<form id="note-form" class="stack">'+
    projectPicker('note-project')+'<label>What kind of note?<select id="stance">'+Object.entries(stances).map(([k,v])=>option(k,v)).join('')+'</select></label>'+
    '<label>In your own words<textarea id="thought" rows="3" maxlength="1400" required placeholder="Use one step, but keep a clear summary."></textarea></label>'+
    '<label>What happened? <small>optional</small><textarea id="outcome" rows="2" maxlength="1000" placeholder="More starts, fewer paid orders."></textarea></label>'+
    field('Source link <small>optional</small>','note-url','https://x.com/…/status/…','type="url" maxlength="1024"')+
    '<p class="small">Only these fields are remembered. Related notes can help with future questions in this space.</p><button class="primary">Save note</button></form>');
  $('note-project').value=projects().includes(n.project)?n.project:project;
  $('stance').value=n.stance||'note';$('thought').value=n.thought||'';$('outcome').value=n.outcome||'';$('note-url').value=n.url||'';
  submitForm('note-form',async()=>{
    await api('/api/notes',{id:n.id,project:$('note-project').value,stance:$('stance').value,thought:$('thought').value,outcome:$('outcome').value,url:$('note-url').value});
    close(); if($('destination').value==='remember')reset(); await reload();show('memory');notice('Note saved.',true);
  });
}
function submitForm(id,fn){
  const form=$(id);
  form.onsubmit=async ev=>{
    ev.preventDefault();const submit=form.querySelector('button.primary');if(submit.disabled)return;
    submit.disabled=true;notice();
    try{await fn();}catch(err){notice(err.message);}finally{submit.disabled=false;}
  };
}
function reset(){
  $('composer').reset(); attach('');sourceOpen(false);sample=false;requestId=undefined;refreshAction();
}
function selectModel(){
  if(account()&&!model)return chooseAI();
  sheet('Answer settings','<form class="stack" id="model-form">'+
    (data.models.length?'<label>Answer with<select id="select-model">'+data.models.map(m=>option(modelId(m),m.name+' · '+(m.provider==='ollama'?'local':m.provider))).join('')+'</select></label>':
      '<p>No model connected. You can still send a text draft to T3 or save a note.</p>')+
    projectPicker('project')+checked('use-notes','Use matching notes from this space',useMemory)+
    '<p class="small">'+(account()?'Selected information goes to OpenRouter and its free provider.':'Local models use Ollama on the computer. Other providers receive selected content and may charge their own fees.')+'</p>'+
    (desktop()?button('refresh-models','Check for models','refresh-cw','bare mini'):'')+
    '<button class="primary">Done</button></form>');
  if($('select-model'))$('select-model').value=model;
  $('project').value=project;
  submitForm('model-form',async()=>{model=$('select-model')?.value||'';project=$('project').value;useMemory=$('use-notes').checked;close();refreshAction();});
}
function download(name,value){
  const plain=typeof value==='string';
  const url=URL.createObjectURL(new Blob([plain?value:JSON.stringify(value,null,2)],{type:plain?'text/plain;charset=utf-8':'application/json'}));
  const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}

function agentPanel(){
  const links=(data.connections||[]).map(c=>'<div class="row between"><div class="grow"><strong>'+esc(c.name)+' · #'+esc(c.alias)+'</strong><p class="small">'+esc(c.host)+' · through '+esc(when(c.expires))+'</p></div>'+
    button('revoke','Disconnect','unplug','bare mini danger',c.id)+'</div>').join('');
  return '<div class="panel stack" id="agent-setup"><h3>Connect an agent</h3>'+
    '<p class="small">Add this address in your AI’s connectors or MCP settings. Sign in to Pochi and pick one inbox. No extension needed here.</p>'+
    '<label>Agent address<input readonly id="mcp-address" value="'+esc(location.origin+'/mcp')+'"></label>'+
    button('copy-mcp','Copy address','copy','soft mini')+
    '<details><summary>How does it work?</summary><p>Choose the agent inbox when you send a message. Review what goes in. Then tell your agent: “Check Pochi and send the answer back there.” The app can only see that inbox. It does not start automatically.</p>'+
    '<p class="small">MCP is a standard for AI tools. You need a client that supports remote MCP with sign-in. Your own agent’s billing and permissions still apply.</p></details>'+links+'</div>';
}
function connections(){
  const shortcuts=data.targets.map(t=>'<div class="panel stack"><div class="row between"><h3>#'+esc(t.alias)+'</h3>'+badge(caption[t.engine])+'</div>'+
    '<p>'+esc(t.workflow|| (t.engine==='inbox'?'Agent inbox':t.thread?'Existing conversation':'New conversation'))+
    (t.skill?' · '+esc(t.skill):'')+' · '+esc(t.project)+'</p>'+
    (desktop()&&t.phone?'<p class="small">Also available on paired phones</p>':'')+
    (!paired()?'<div class="row">'+button('use','Use now','arrow-up-right','soft mini',t.alias)+button('delete-target','Remove','trash-2','bare mini danger',t.alias)+'</div>':
      button('use','Use now','arrow-up-right','soft mini',t.alias))+'</div>').join('');
  const x=data.x;
  $('panel').innerHTML=title('Connect','Choose once. Then call a shortcut by name.')+'<div class="stack">'+
    '<div class="panel stack"><h3>Your AI</h3>'+
    (account()?(data.connected?'<p>OpenRouter · Free models only</p>'+button('unlink','Disconnect OpenRouter','unplug','soft mini'):button('pick-ai','Connect your AI','plug','primary')):'<p class="small">'+
      esc(model?'Selected: '+model:'No answer model connected. Text drafts still work.')+'</p>'+button('model','Answer settings','cpu'))+
    '<p class="small">T3 drafts use the provider you select in T3. No model key needed here.</p></div>'+
    (account()?agentPanel():'')+
    '<div class="row between"><h2>Shortcuts</h2>'+(!paired()?button('shortcut','New shortcut','plus','primary mini'):'')+'</div>'+
    (shortcuts||'<div class="banner"><h3>Go straight to the right place</h3><p class="slim">'+(paired()?'Enable a shortcut for paired phones on your computer.':'Name a conversation “checkout”. Next time, choose #checkout instead of finding the thread again.')+'</p></div>')+
    (desktop()?'<h2>Phone access</h2><div class="panel stack"><p>Use Safari or Chrome. No extension needed.</p>'+button('phone','Pair phone','smartphone')+'</div>':'')+
    (!paired()?'<h2>X connection</h2><div class="panel stack">'+(x?'<p>'+esc('@'+x.bot)+' · '+esc(x.used)+' / '+esc(x.limit)+' API calls today</p><p class="small">'+(x.paused?'Paused by your STOP message.':x.public?'Explicit public questions enabled.':'Replies off. Requests stay in your inbox.')+'</p>'+button('sync','Check X now','refresh-cw'):
      account() && data.xEnabled?(data.user?.xId?'<p>X identity linked. No posting permission.</p>'+(data.bot?
        '<p>Use @'+esc(data.bot)+' followed by a question or #shortcut. '+(data.mentions?.paused?'Paused. Send START to resume.':'')+'</p>'+
        (data.mentions?button('x-off','Turn off mentions','unplug'):button('x-on','Receive my mentions','message-circle')):''):button('x-link','Link my X identity','link-2')):
      '<p>No live bot is linked here. Use a screenshot or post text.</p><p class="small">X mentions need a connected account. Automatic replies also need X’s written approval.</p>')+'</div>':'')+
    (account()||paired()?button('session','Manage session','settings-2','bare'):'')+'</div>';
}
function shortcut(){
  const opts=account()?['draft','inbox']:['draft','t3','claude','codex','opencode','inbox','workflow'];
  sheet('New shortcut','<form id="target" class="stack">'+
    field('Short name','alias','checkout','pattern="[A-Za-z][a-zA-Z0-9_\\-]{0,31}" required maxlength="32" autocapitalize="off"')+
    '<label>Send to<select id="engine" name="engine">'+opts.map(k=>option(k,caption[k])).join('')+'</select></label>'+
    '<div class="stack" id="target-fields"></div>'+
    '<details><summary>Memory and shortcuts</summary><div class="stack">'+
    field('Shared memory space','space-name','Defaults to the shortcut name','maxlength="32"')+
    '<p class="small">Use the same space name on two shortcuts to share relevant notes between them.</p>'+
    (desktop()?checked('phone-share','Allow paired phones to use this destination and its memory',false):'')+
    '</div></details><button class="primary">Save shortcut</button></form>');
  function update(){
    const kind=$('engine').value;
    const isDraft=kind==='draft',isT3=kind==='t3';
    $('target-fields').innerHTML=kind==='workflow'?field('Registered T3 workflow','workflow','review-idea','required')+
      '<p class="small">Starts an existing workflow with a Pochi reference ID and project. It must accept this input. It can take real actions.</p>':
      kind==='inbox'?'<p class="small">Review a message and queue it for an agent. Connect the agent separately. Pochi won’t start it.</p>':
      (isDraft?'<p class="small">Opens a preview in T3. Only you can send it.</p>':field('Project folder on this computer','folder','/full/path/to/project','required spellcheck="false"'))+
      '<label>Conversation<select id="thread-type">'+option('new','Start a new one')+option('existing','Use an existing one')+'</select></label>'+
      '<div id="existing" class="stack" hidden>'+field(isDraft||isT3?'Thread link from T3':'Exact session ID','thread',isDraft||isT3?'https://app.t3.codes/threads/…':'Existing session ID')+
      (isT3?button('list-threads','Find idle conversations','search','bare mini')+'<div id="thread-results" class="stack"></div>':'')+'</div>'+
      (isDraft?'<div id="repo-box">'+field('GitHub project <small>optional</small>','repo','owner/repository')+'</div>':'')+
      '<details><summary>Skill and model</summary><div class="stack">'+field('Ask for an installed skill','skill','design-review','list="skills"')+
      (desktop()?'<datalist id="skills"></datalist>'+button('skills','Find local skills','wand-sparkles','bare mini'):'')+
      '<div id="model-fields" class="stack">'+(isDraft||isT3?field('Provider <small>optional</small>','provider','codex'):'')+
      field('Model <small>optional</small>','model','Use project default')+'</div></div></details>'+
      (!isDraft&&!isT3?checked('allow-edit','Use the agent’s editing mode, not its planning mode',false):'')+
      (isT3?'<p class="small">Direct sends use the project or conversation’s existing permissions. Check the destination before you send.</p>':'');
    if($('thread-type'))$('thread-type').onchange=()=>{
      const existing=$('thread-type').value==='existing';
      $('existing').hidden=!existing;
      $('thread').required=existing;
      $('model-fields').hidden=existing;
      if($('repo-box'))$('repo-box').hidden=existing;
    };
  }
  $('engine').onchange=update;update();
  submitForm('target',async()=>{
    const val=id=>$(id)?.value.trim()||'';
    const t={alias:val('alias'),engine:val('engine'),project:val('space-name'),folder:val('folder'),
      thread:val('thread-type')==='existing'?val('thread'):'',repo:val('repo'),skill:val('skill'),provider:val('provider'),
      model:val('model'),workflow:val('workflow'),edit:$('allow-edit')?.checked===true,phone:$('phone-share')?.checked===true};
    const saved=await api('/api/shortcut',t);
    await reload();close();show('home');$('destination').value=saved.alias;refreshAction();
    notice('#'+saved.alias+' is ready.',true);
  });
}
function phonePanel(invite){
  if(invite) {
    sheet('Pair your phone','<p>Scan with your phone camera. Keep this code private.</p><img class="qr" alt="One-use pairing QR code">'+
      '<p class="small">Or open '+esc(invite.url)+' in your browser and enter:</p><p class="pair-code">'+esc(invite.code.slice(0,4))+' '+esc(invite.code.slice(4))+'</p>'+
      '<p class="small">One use · valid through '+esc(when(invite.validUntil))+'. Access ends '+esc(when(invite.expires))+'. '+Number(invite.devices)+' paired.</p>'+
      button('new-code','New code','refresh-cw')+button('stop-phone','Stop phone access','unplug','bare danger'));
    document.querySelector('.qr').src=invite.qr;
  }else sheet('Pair your phone','<p>Open a private one-hour session. You’ll scan a QR code in your normal phone browser.</p>'+
    '<p class="small">This starts a temporary Cloudflare tunnel on this computer. Cloudflare carries the traffic. Paired phones can read personal notes, ask local models and use shortcuts you explicitly share. Keep this computer online.</p>'+
    button('start-phone','Start a one-hour session','smartphone','primary'));
}
async function phoneStart(renew=false){
  await reload();bar();
  phonePanel(data.phone.url?await api('/api/phone/invite',{renew}):null);
}
function sessionPanel(){
  if(paired())return sheet('Paired with your computer','<p>Access ends '+esc(when(data.phone.expires))+'. You can disconnect now.</p>'+button('disconnect','Disconnect this phone','log-out'));
  sheet('Account','<p>'+esc(data.user?.name)+'</p>'+button('invite','Share Pochi','share-2')+button('logout','Sign out','log-out')+button('close-account','Delete account','trash-2','bare danger'));
}
function confirmBox(title,subtitle,label,fn) {
  sheet(title,'<p>'+esc(subtitle)+'</p><form id="confirm"><button class="primary">'+esc(label)+'</button></form>');
  submitForm('confirm',async()=>{await fn();close();});
}
function draftTargets(){
  return option('t3-draft','New T3 draft')+data.targets.filter(t=>account()||t.engine!=='inbox').map(t=>option(t.alias,'#'+t.alias+' · '+caption[t.engine])).join('');
}
function shareFile(url) {
  if(!url)return;
  const raw=atob(url.slice(url.indexOf(',')+1));
  return new File([Uint8Array.from(raw,c=>c.charCodeAt(0))],'pochi.jpg',{type:'image/jpeg'});
}
function shareControls(brief,picture=''){
  const file=shareFile(picture);
  const payload={title:'Pochi Fetch',text:brief,...(file?{files:[file]}:{})};
  const possible=navigator.share&&(!navigator.canShare||navigator.canShare(payload));
  const area=$('share-area');
  area.innerHTML=(possible?'<button type="button" class="soft" id="share-brief">'+icon('share-2')+(file?'Share message and picture':'Share to another app')+'</button>':'')+
    (file?'<p class="small">'+(possible?'Some apps accept only the image. Check both before sending.':'This browser can’t share this picture directly. Copy the text and attach it in your app.')+'</p>':'')+
    button('copy-brief','Copy message','copy','bare mini');
  if(possible)$('share-brief').onclick=async()=>{
    try{await navigator.share(payload);}catch(err){if(err.name!=='AbortError')notice('Could not share here. Copy the message instead.');}
  };
}
function deviceDraft(question,other){
  const source=[$('source').value,sample?chartText:''].filter(Boolean).join('\n');
  const e=makeEntry({question,mode:'send',source,url:$('url').value},defaultDraft);
  const preview=prepareBrief(e,defaultDraft,[],question,false);
  const link=preview.link&&(desktop()?preview.link:webLink(preview.link));
  sheet(other?'Share with your AI':'Your T3 draft',
    '<p>'+(other?'Choose a compatible app from your device, or copy the message into your own chat.':'This draft stays on this device until you open the link or share it.')+'</p>'+
    (photo&&other?'<img class="post-image" id="device-photo" alt="Selected crop">':'')+
    '<pre id="brief" aria-label="Full message" tabindex="0">'+esc(preview.brief)+'</pre>'+
    (!other&&link?'<p class="small">The prompt will be in the link and may appear in browser history. You decide when to send.</p>'+external(link,'Open in T3 Code','btn primary'):'')+
    (!other&&preview.warning?'<p class="notice">'+esc(preview.warning)+'</p>':'')+
    '<div id="share-area" class="stack"></div><p class="small">Pochi doesn’t save this handoff or include private notes.</p>');
  if(photo&&other)$('device-photo').src=photo;
  shareControls(preview.brief,other?photo:'');
}
async function review(e,alias){
  sheet('Review before sending','<div class="stack"><label>Destination<select id="handoff">'+draftTargets()+'</select></label>'+
    '<label>Your request<textarea id="instruction" rows="3" maxlength="3000" required></textarea></label>'+checked('send-notes','Include matching notes from the destination',useMemory)+
    '<div id="reviewed" class="stack"></div></div>');
  if([...$('handoff').options].some(x=>x.value===alias))$('handoff').value=alias;
  $('instruction').value=e.question;
  let seq=0,paused;
  const update=async()=>{
    clearTimeout(paused);
    const current=++seq;
    const out=$('reviewed');
    out.textContent='Preparing…'; notice();
    const payload={id:e.id,alias:$('handoff').value,instruction:$('instruction').value,useMemory:$('send-notes').checked};
    try{
      const t=data.targets.find(t=>t.alias===payload.alias);
      const preview=account()?prepareBrief(e,t||defaultDraft,data.notes,payload.instruction,payload.useMemory):await api('/api/preview',payload);
      if(current!==seq || !out.isConnected)return;
      const inWeb=account()||paired();
      const draft=preview.engine==='draft';
      const queue=preview.engine==='inbox';
      const linked=queue&&data.connections?.some(c=>c.inboxId===t.inboxId);
      const url=draft&&preview.link?(inWeb?webLink(preview.link):preview.link):'';
      const desc=queue?(linked?'The connected app can read this exact message and reply here. This does not start a run.':'No app is connected to this inbox yet. Queue it now, then link an app in Connect.'):
       draft?(inWeb?'Opens a draft on app.t3.codes. The text goes into the link and may appear in browser history. You decide when to send.':'Opens a draft in the T3 desktop app. Nothing is sent automatically.'):
       'This starts real work in '+caption[preview.engine]+(t?.edit?' with editing enabled':'')+'. Your agent’s normal permissions and fees apply.';
      const launch=queue?(e.queued?'<p class="notice">Already queued in Pochi.</p>':'<button id="run" class="primary">Queue for #'+esc(t.alias)+'</button>'):
        draft?(url?external(url,'Open in T3 Code','btn primary'):''):preview.prior?'<div class="notice">'+esc(preview.prior.detail)+'</div>':
          '<button id="run" class="primary">Send to '+esc(caption[preview.engine])+'</button>';
      out.innerHTML=(t?'<div class="row">'+badge('#'+t.alias)+badge(t.workflow|| (queue?'Agent inbox':t.thread?'Existing conversation':'New conversation'))+
        (t.skill?badge(t.skill):'')+'</div>'+(t.folder?'<p class="small">'+esc(t.folder)+'</p>':'')+
        (t.thread && !paired()?'<p class="small">'+esc(t.thread)+'</p>':''):'')+
        (preview.warning?'<p class="notice">'+esc(preview.warning)+'</p>':'')+
        '<pre id="brief" tabindex="0" aria-label="Full message">'+esc(preview.brief)+'</pre><p class="small">'+esc(desc)+'</p>'+
        launch+'<div id="share-area" class="stack"></div>';
      shareControls(preview.brief);
      if($('run'))$('run').onclick=async ev=>{
        const b=ev.currentTarget;b.disabled=true;
        try{
          if(queue)await api('/api/queue',{...payload,inboxId:t.inboxId,brief:preview.brief});
          else await api('/api/dispatch',{...payload,token:preview.token});
          close();await reload();detail(e.id);
        }catch(err){notice(err.message);b.disabled=false;}
      };
    }catch(err){if(current===seq && out.isConnected)out.textContent=err.message;}
  };
  $('instruction').oninput=()=>{
    clearTimeout(paused);seq++;$('reviewed').textContent='Preparing…';
    paused=setTimeout(()=>{if($('instruction')?.isConnected)update();},220);
  };
  $('handoff').onchange=$('send-notes').onchange=update;
  await update();
}
function webLink(deep) {
  const u=new URL(deep);
  if(u.protocol!=='t3code:' || !['threads','new'].includes(u.hostname))throw Error('Invalid T3 destination.');
  // A copied T3 thread link uses /threads/env/id. A web prompt link uses /env/id.
  return 'https://app.t3.codes'+(u.hostname==='new'?'/new':u.pathname)+u.search;
}
function detail(id,scroll=true){
  clearTimeout(timer);
  const e=data.entries.find(it=>it.id===id);
  if(!e)return show('inbox');
  viewId=id;page='inbox';bar();setPage('panel');
  const runs=data.runs.filter(r=>r.entry===id);
  const active=data.busy?.includes(id)||runs.some(r=>r.state==='sending');
  const notes=data.notes.filter(n=>e.memoryIds?.includes(n.id));
  $('panel').innerHTML='<div class="stack"><div class="row between">'+button('all','Inbox','arrow-left','bare mini')+badge(when(e.created))+'</div>'+
    '<section class="panel stack"><div class="row">'+badge(pretty[e.mode])+(e.alias?badge('#'+e.alias):'')+(e.origin==='x'?badge('From X · expires in 24h','amber'):'')+'</div>'+
    '<h2 dir="auto">'+esc(e.question)+'</h2>'+
    (e.source?'<details><summary>Post text</summary><p class="answer">'+esc(e.source)+'</p></details>':'')+
    (e.transientImage?'<p class="small">The crop wasn’t saved. Only the text remains.</p>':'')+
    (e.image?'<img id="post-image" class="post-image" alt="The image you selected">':'')+
    (e.url?external(e.url,'Open original post','bare mini btn'):'')+'</section>'+
    (e.answer?'<section class="answer-card stack"><div class="row"><img class="round" src="/pochi.png" alt=""><h3>Pochi</h3>'+badge(e.model)+'</div><p class="answer" dir="auto">'+esc(e.answer)+'</p>'+
      (notes.length?'<details><summary>Notes used ('+notes.length+')</summary>'+notes.map(n=>'<p>'+esc(n.thought)+'</p>').join('')+'</details>':'')+'</section>':'')+
    (e.queued?'<div class="panel stack"><h3>'+(e.agentReply?'Reply from '+esc(e.answeredBy):'In your agent inbox')+'</h3>'+
      (e.agentReply?'<p class="answer" dir="auto">'+esc(e.agentReply)+'</p>':'<p class="small">Your agent can pick this up when you ask it to check Pochi. No run started automatically.</p>'+button('check-agent','Check for reply','refresh-cw','soft mini',e.id))+
      '<details><summary>Message shared</summary><pre>'+esc(e.queued.brief)+'</pre></details></div>':'')+
    (e.error?'<div class="notice">'+esc(e.error)+'</div>':'')+
    runs.map(r=>'<div class="panel stack"><div class="row">'+badge('#'+r.alias)+badge(r.state,r.state==='confirmed'?'green':'amber')+'</div><p>'+esc(r.detail)+'</p>'+
      (r.remote&&/^https:\/\/app\.t3\.codes\/threads\//.test(r.remote)?external(r.remote,'View in T3'):r.remote?'<p class="small">Reference: '+esc(r.remote)+'</p>':'')+
      (r.reply?'<p class="answer">'+esc(r.reply)+'</p>':'')+'</div>').join('')+
    (active?'<div class="muted" role="status">Waiting for confirmation…</div>':'<div class="row">'+
      (e.mode!=='public'&&(!(e.image||e.transientImage)||e.answer)?button('review','Send to a project','send','primary',id):'')+
      (e.mode!=='public'&&!e.answer&&!e.transientImage&&(e.image||e.mode==='ask')?button('retry','Ask again','refresh-cw','soft',id):'')+
      button('keep','Remember my take','heart','soft',id)+button('remove','Delete','trash-2','bare mini danger',id)+'</div>')+'</div>';
  if(e.image){
    const image=$('post-image');
    api('/api/image',{id}).then(r=>{if(image.isConnected)image.src=r.image;}).catch(err=>notice(err.message));
  }
  if(scroll)window.scrollTo(0,0);
  if(active) timer=setTimeout(async()=>{try{await reload();if(viewId===id)detail(id,false);}catch(err){notice(err.message);}},2500);
}

async function action(k,id,b) {
  const find=()=>data.entries.find(x=>x.id===id);
  switch(k){
    case 'phone':return phoneStart();
    case 'new-code':return phoneStart(true);
    case 'start-phone':
      b.textContent='Opening the link…';
      try{await api('/api/phone/open',{});await phoneStart();}
      finally{b.textContent='Start a one-hour session';}return;
    case 'stop-phone':await api('/api/phone/close',{});close();await reload();show('home');notice('All phones disconnected.',true);return;
    case 'disconnect':await api('/api/disconnect',{});return location.reload();
    case 'pick-ai':return chooseAI();
    case 'agent-setup':close();show('connect');$('agent-setup').scrollIntoView({block:'center'});$('mcp-address').focus({preventScroll:true});return;
    case 'register':return passkey('register');
    case 'sign-in':return passkey('login');
    case 'x-link':case 'x-login':case 'link-ai':{
      if(k==='link-ai')leaveForAI();
      try {
        const r=await api(k==='link-ai'?'/link/start':'/auth/x',k==='x-link'?{link:true}:{});
        location.assign(r.url);return;
      }catch(err){clearDraft();throw err;}
    }
    case 'x-on':case 'x-off':return confirmBox(k==='x-on'?'Receive your X mentions?':'Turn off X mentions?',
      k==='x-on'?'Pochi will put your direct mentions in this account. Questions, public post text and a photo can go to your linked provider for a private answer. No saved notes, public replies or automatic project actions.':'New mentions will be ignored until you opt in again.',
      k==='x-on'?'Receive my mentions':'Turn off',async()=>{await api('/api/mentions',{enable:k==='x-on'});await reload();show('connect');});
    case 'copy-mcp':await navigator.clipboard.writeText($('mcp-address').value);b.textContent='Copied';return;
    case 'revoke':return confirmBox('Disconnect this agent?','It will no longer be able to read this inbox or reply. Copies it already received stay in that app.','Disconnect',async()=>{
      await api('/api/revoke',{id});await reload();show('connect');
    });
    case 'unlink':return confirmBox('Disconnect OpenRouter?','Pochi will delete its copy. Revoke the key in your OpenRouter settings too.','Disconnect',async()=>{
      await api('/link/disconnect',{});await reload();show('connect');
    });
    case 'skip':close();$('destination').value='remember';refreshAction();return;
    case 'try-t3':close();$('destination').value='t3-draft';refreshAction();$('question').focus();return;
    case 'quick':show('home');$('destination').value='t3-draft';refreshAction();$('question').focus();return;
    case 'try-share':close();$('destination').value='other-ai';refreshAction();$('question').focus();return;
    case 'demo':show('home');await example();return;
    case 'invite':{
      if(navigator.share)await navigator.share({title:'Pochi Fetch',url:location.origin+'/'});
      else {await navigator.clipboard.writeText(location.origin+'/');b.textContent='Pochi link copied';}
      return;
    }
    case 'session':return sessionPanel();
    case 'logout':clearDraft();await api('/auth/logout',{});return location.replace('/');
    case 'close-account':return confirmBox('Delete your account?','This deletes your notes, shortcuts, Pochi history and connection. It cannot remove copies already sent to another service.','Delete my account',async()=>{
      clearDraft();await api('/api/delete-account',{});location.replace('/');
    });
    case 'model':return selectModel();
    case 'refresh-models':await api('/api/refresh',{});await reload();return selectModel();
    case 'all':case 'reload':await reload();return show('inbox');
    case 'open':return detail(id);
    case 'check-agent':await reload();return detail(id);
    case 'remove-photo':attach('');sample=false;requestId=undefined;recent();return;
    case 'review':return review(find(),find().alias);
    case 'retry':if(!model)return selectModel();await api('/api/retry',{id,model,useMemory});await reload();return detail(id);
    case 'copy-brief':await navigator.clipboard.writeText($('brief').textContent);b.textContent='Copied';return;
    case 'keep':return editNote({thought:find().question,project:find().project,url:find().url});
    case 'note':return editNote();
    case 'edit-note':return editNote(data.notes.find(n=>n.id===id));
    case 'forget':return confirmBox('Forget this note?','It won’t be used for future questions. Existing answers and messages are unchanged.','Forget',async()=>{
      await api('/api/forget',{id});await reload();show('memory');
    });
    case 'remove':return confirmBox('Delete this item?','Remove its history and receipt in Pochi. This won’t recall a message or stop work already started.','Delete',async()=>{
      await api('/api/delete',{id});await reload();show('inbox');
    });
    case 'export':return download('pochi-notes.json',data.notes);
    case 'share-memory':return shareMemory();
    case 'download-brief':return download('pochi-'+$('memory-share').value+'.txt',$('brief').textContent);
    case 'shortcut':return shortcut();
    case 'use':show('home');$('destination').value=id;refreshAction();return;
    case 'delete-target':return confirmBox('Remove #'+id+'?','Your past conversations will stay where they are.','Remove shortcut',async()=>{
      await api('/api/remove-shortcut',{alias:id});await reload();show('connect');
    });
    case 'list-threads':{
      const results=await api('/api/threads',{folder:$('folder').value});
      const rows=results.filter(r=>r.ready);
      $('thread-results').innerHTML=rows.length?'<label>Idle conversations<select id="idle">'+option('','Choose…')+rows.map(t=>option(t.link,t.title)).join('')+'</select></label>':'No idle conversations found.';
      if($('idle'))$('idle').onchange=()=>{$('thread').value=$('idle').value;};return;
    }
    case 'skills':{
      const list=await api('/api/skills',{folder:$('folder')?.value||''});
      $('skills').innerHTML=list.map(s=>option(s,s)).join('');
      b.textContent=list.length?'Found '+list.length+' · type a skill name':'No local skills found';
      $('skill').focus();return;
    }
    case 'sync':{
      const counts=await api('/api/sync',{});await reload();show('inbox');notice(counts.added+' new requests · '+counts.published+' posted.',true);return;
    }
  }
}
document.addEventListener('click',async ev=>{
  const b=ev.target.closest('button');
  if(!b)return;
  if(b.hasAttribute('data-close'))return close();
  if(b.dataset.page) {
    try {
      if(account()&&!data.user)return show('welcome');
      await reload();show(b.dataset.page);
    }catch(err){notice(err.message);}
    return;
  }
  if(!b.dataset.do)return;
  b.disabled=true;
  try {await action(b.dataset.do,b.dataset.id,b);}
  catch(err){if(err.name!=='AbortError')notice(err.message);}
  finally{b.disabled=false;}
});
$('toggle-source').onclick=()=>{sourceOpen($('reference').hidden);if(!$('reference').hidden)$('source').focus();};
$('upload').onclick=()=>$('file').click();
const capture=async blob=>{
  try {await crop(blob,s=>{sample=false;requestId=undefined;attach(s);recent();$('question').focus();});}
  catch(err){notice(err.message);}
};
$('file').onchange=()=>{const f=$('file').files[0];$('file').value='';if(f)capture(f);};
document.addEventListener('paste',ev=>{
  const f=ev.clipboardData?.files[0];
  if(page==='home'&&!$('sheet').open&&f?.type.startsWith('image/')){ev.preventDefault();capture(f);}
});
$('import-trigger').onclick=()=>$('import-file').click();
$('import-file').onchange=async()=>{
  const file=$('import-file').files[0];$('import-file').value='';
  if(!file)return;
  try{
    if(file.size>10*1024*1024)throw Error('Pick a JSON file smaller than 10 MB.');
    let records;try{records=JSON.parse(await file.text());}catch{throw Error('Choose a valid Xbrain JSON file.');}
    const choices=referenceChoices(records);
    const use=i=>{
      const ref=parseReference(records,Number(i));
      $('source').value=ref.source;$('url').value=ref.url;requestId=undefined;close();sourceOpen(true);
    };
    if(choices.length===1)use(choices[0].index);
    else if(choices.length){
      sheet('Pick one post','<form id="import-form" class="stack"><label>Post<select id="post-choice">'+choices.map(c=>option(c.index,c.label)).join('')+'</select></label>'+
        '<p class="small">Only the selected text and link enter your request. The file stays on this device.</p><button class="primary">Use this post</button></form>');
      submitForm('import-form',()=>use($('post-choice').value));
    } else throw Error('No usable post in this file.');
  }catch(err){notice(err.message);}
};
$('example').onclick=async()=>{
  if(hasDraft()){
    return confirmBox('Try the sample?','This replaces the current unsent message.','Use sample',example);
  }
  try{await example();}catch{notice('Could not load the sample.');}
};
$('model-btn').onclick=selectModel;
$('destination').onchange=()=>{
  if($('destination').value==='add-shortcut'){$('destination').value='ask';shortcut();}
  refreshAction();
};
$('composer').oninput=()=>{requestId=undefined;$('form-status').textContent='';};
$('composer').onsubmit=async ev=>{
  ev.preventDefault();
  if(formBusy)return;
  const question=$('question').value.trim().replace(/^@pochi[, :]?\s+/i,'');
  let dest=$('destination').value;
  const tag=/^#([\w-]+)\s+([\s\S]+)/.exec(question);
  if(tag && data.targets.some(t=>t.alias===tag[1].toLowerCase()))dest=tag[1].toLowerCase();
  else if(tag){ $('form-status').textContent='Unknown shortcut. Remove the #name or set it up in Connect.';return; }
  if(dest==='other-ai'||(account()&&!data.user&&dest==='t3-draft')) {
    if(dest==='t3-draft'&&photo&&!sample){$('form-status').textContent='To include the image, choose Other AI app or connect an image model first.';return;}
    try{return deviceDraft(question,dest==='other-ai');}catch(err){$('form-status').textContent=err.message;return;}
  }
  if(account()&&!data.user)return passkey('register').catch(e=>notice(e.message));
  if(dest==='remember')return editNote({thought:question,url:$('url').value});
  if(dest==='ask'&&!model)return selectModel();
  if(!model&&photo&&!sample){$('form-status').textContent='Connect an image model first, or remove the screenshot and add the key facts in text.';return;}
  const needsImage=!!photo && (dest==='ask'||!sample);
  const sampleText=sample&&!needsImage?chartText:'';
  const input={requestId:requestId??=crypto.randomUUID(),question:tag && dest===tag[1].toLowerCase()?tag[2]:question,
    source:[$('source').value,sampleText].filter(Boolean).join('\n'),url:$('url').value,mode:dest==='ask'?'ask':'send',alias:dest==='ask'?'':dest,
    model,project,useMemory,image:needsImage?photo:''};
  formBusy=true;
  const b=$('submit');b.disabled=true;b.firstElementChild.textContent=needsImage?'Reading…':'Working…';
  $('form-status').textContent='';notice();
  try {
    const result=await api('/api/compose',input);
    await reload();
    reset();
    detail(result.id);
    if(input.mode==='send'&&!result.error && (account()||data.targets.find(t=>t.alias===dest)?.engine!=='inbox'))await review(result,dest);
    else if(input.mode==='send'&&!result.error)notice('Added to your agent inbox. No command was run.',true);
  } catch(err) { $('form-status').textContent=err.message; }
  finally{formBusy=false;b.disabled=false;refreshAction();}
};
submitForm('pair-form',async()=>{
  await api('/api/pair',{code:$('digits').value});$('digits').value='';await reload();show('home');
});
async function boot(){
  const token=location.hash.match(/^#pair=([a-zA-Z0-9_-]{43})$/);
  const ext=location.hash.match(/^#fetch=([a-p]{32})\.([a-f0-9]{32})$/);
  let handoff,error='';
  const params=new URLSearchParams(location.search);
  const linkedPost=params.get('post');
  if(ext&&location.origin==='http://127.0.0.1:4317'){
    try{handoff=await chrome.runtime.sendMessage(ext[1],{type:'pochi:take',nonce:ext[2]});}catch{}
    if(!handoff||handoff.error)error='This capture expired. Try again on the original post.';
  }
  if(location.hash||location.search)history.replaceState(null,'',location.pathname);
  try {
    if(token)await api('/api/pair',{code:token[1]});
    await reload();
    show(account()&&!data.user?'welcome':'home',false);
    const restored=account()&&recoverDraft();
    const suffix=restored?' Your draft is ready to review. Nothing was sent.':'';
    if(params.get('auth')||params.get('link')==='failed')notice('Sign-in didn’t finish. Please try again.'+suffix);
    else if(params.get('link')==='ok'&&data.connected)notice('Your AI is connected.'+suffix,true);
    else if(restored)notice('Draft restored. Nothing was sent.',true);
    if(linkedPost&&/^[1-9]\d{0,19}$/.test(linkedPost)) {
      $('url').value='https://x.com/i/status/'+linkedPost;
      sourceOpen(true);
    }
    if(handoff&&!error&&desktop()){
      $('url').value=handoff.url||'';$('source').value=handoff.text||'';
      sourceOpen(!!handoff.text||!handoff.screenshot);
      if(handoff.screenshot)await capture(handoff.screenshot);
    }
    if(error)notice(error);
    if(desktop()&&location.pathname==='/phone')await phoneStart();
  }catch(err){
    if(err.status===401){setPage('pairing');if(token)notice(err.message);}
    else {$('boot').textContent='Unable to open Pochi. Reload to try again.';notice(err.message);}
  }
}
window.addEventListener('pageshow',ev=>{if(ev.persisted&&account())location.reload();});
boot();
