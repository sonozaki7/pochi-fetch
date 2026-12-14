import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';

const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
const version=JSON.parse(await readFile('package.json','utf8')).version;
if(!/^\d+\.\d+\.\d+$/.test(version))throw Error('Expected a numeric release version.');
if(git('status','--porcelain'))throw Error('Commit and verify the release before packaging. Only HEAD will be archived.');
if(JSON.parse(git('show','HEAD:extension/manifest.json')).version!==version)throw Error('Version mismatch.');
const files=git('ls-tree','-r','--name-only','HEAD').split('\n');
const allowed=/^(?:\.gitignore|LICENSE|README\.md|SECURITY\.md|package(?:-lock)?\.json|tsconfig\.json|(?:assets|community|docs|extension|licenses|scripts|skill|src|test|ui)\/.+)$/;
for(const file of files){
  if(!allowed.test(file)||/(?:^|\/)(?:\.env|\.dev\.vars|\.secrets|node_modules|\.wrangler)|\.(?:sqlite.*|db|key|log|pem|local)$/i.test(file)){
    throw Error('Review the release file list before packaging.');
  }
}
for(const file of ['LICENSE','SECURITY.md','README.md','src/cli.ts','ui/interchange.js','assets/app-icon.png','extension/manifest.json']){
  if(!files.includes(file))throw Error('Missing '+file);
}
await mkdir('dist',{recursive:true});
const source='pochi-fetch-'+version;
const extension=source+'-optional-extension';
const sums=[];
for(const [name,tree,options] of [[source,'HEAD',['--prefix='+source+'/']],[extension,'HEAD:extension',['--add-file=LICENSE']]]){
  const filename=name+'.zip';
  git('archive','--format=zip','--output=dist/'+filename,...options,tree);
  const bytes=await readFile('dist/'+filename);
  sums.push(createHash('sha256').update(bytes).digest('hex')+'  '+filename);
}
await writeFile('dist/SHA256SUMS',sums.join('\n')+'\n');
console.log('Packaged '+git('rev-parse','--short','HEAD')+'\n'+sums.join('\n'));
