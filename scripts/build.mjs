import {build} from 'esbuild';
import {cp, mkdir, readFile, writeFile, rm} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import './icons.mjs';
import {notices} from './notices.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
if(process.cwd()!==root.replace(/[\\/]$/,''))throw Error('Run this from the project root.');
const out='dist/community';
await rm(out,{recursive:true,force:true});
await mkdir(out+'/public',{recursive:true});
const shared={bundle:true,format:'esm',platform:'browser',target:'es2022',legalComments:'inline'};
const input=contents=>({contents,resolveDir:root,loader:'ts'});

await build({...shared,stdin:input("export * from './src/interchange.ts';export {draft,entry,memoryBrief,prepareBrief,statusURL} from './src/domain.ts';"),outfile:'ui/interchange.js'});
for (const name of ['app.js','crop.js','consent.js','font.woff2','icons.svg','index.html','interchange.js','privacy.html','sample.svg','styles.css']) {
  await cp('ui/'+name,out+'/public/'+name);
}
await cp('extension/pochi.png',out+'/public/pochi.png');
await cp('assets/app-icon.png',out+'/public/icon.png');
const publicOrigin=process.env.POCHI_SITE_ORIGIN||'https://pochi-fetch.sou-nozaki.workers.dev';
if(!/^https:\/\/[\w.-]+$/.test(publicOrigin))throw Error('Use a canonical HTTPS origin.');
const html=await readFile('ui/index.html','utf8');
await writeFile(out+'/public/index.html',html.replace('</head>',[
  '  <link rel="modulepreload" href="/passkey.js">',
  '  <meta name="twitter:card" content="summary">',
  '  <meta property="og:title" content="Pochi Fetch">',
  '  <meta property="og:description" content="Bring a post to your own AI, project or conversation. Try a chart on your phone.">',
  '  <meta property="og:image" content="'+publicOrigin+'/icon.png">',
  '  <meta property="og:image:alt" content="Pochi, a scowling white puppy with a navy eye patch and one ear curled into an @ sign">',
  '  <meta property="og:url" content="'+publicOrigin+'/">',
  '  <meta property="og:type" content="website">','</head>'
].join('\n')));
await cp('community/headers',out+'/public/_headers');
const passkeys=await build({...shared,stdin:input("export {startRegistration,startAuthentication} from '@simplewebauthn/browser';"),minify:true,metafile:true,outfile:out+'/public/passkey.js'});
const result=await build({...shared,external:['cloudflare:workers'],conditions:['workerd','worker','browser'],entryPoints:['community/worker.ts'],minify:true,metafile:true,outfile:out+'/worker.js'});
await notices(out+'/public/notices.txt',[passkeys,result]);
await writeFile(out+'/public/privacy.html',(await readFile('ui/privacy.html','utf8')).replace('</article>','<p><a href="/notices.txt">Open-source licenses</a></p></article>'));
const sources=Object.keys(result.metafile.inputs);
for (const file of sources) {
  if (/^(?:extension\/|src\/(?!domain\.ts|interchange\.ts|mention\.ts)|test\/)/.test(file))throw Error('Unexpected server dependency: '+file);
}
await writeFile(out+'/wrangler.json',JSON.stringify({
  name:'pochi-fetch',main:'worker.js',compatibility_date:'2026-05-01',workers_dev:true,preview_urls:false,
  compatibility_flags:['global_fetch_strictly_public','fetch_redirect_error'],
  observability:{enabled:false},assets:{directory:'./public',run_worker_first:['/api/*','/auth/*','/link/*','/mcp','/authorize','/oauth/*','/.well-known/*','/x/mentions']},
  d1_databases:[{binding:'DB',database_name:'pochi-fetch',database_id:'LOCAL_ONLY'}]
},null,2)+'\n');
console.log('Built the community Worker and public site. No desktop commands, local database or X posting code included.');
