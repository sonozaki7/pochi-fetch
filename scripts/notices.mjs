import {readFile,readdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';

const text=async file=>(await readFile(file,'utf8')).replace(/\r/g,'').trim();
export async function notices(output,bundles) {
  const roots=new Set();
  for(const bundle of bundles)for(const file of Object.values(bundle.metafile.outputs)){
    for(const [path,entry] of Object.entries(file.inputs)){
      if(!entry.bytesInOutput)continue;
      const match=path.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//);
      if(match)roots.add(match[1]);
    }
  }
  const groups=new Map();
  for(const dir of [...roots].sort()){
    const meta=JSON.parse(await text(join(dir,'package.json')));
    const files=(await readdir(dir)).filter(f=>/^(?:licen[sc]e|notice)(?:\.(?:md|txt))?$/i.test(f)).sort();
    if(!files.length)throw Error('Review missing license: '+meta.name);
    const license=(await Promise.all(files.map(f=>text(join(dir,f))))).join('\n\n');
    if(!groups.has(license))groups.set(license,[]);
    groups.get(license).push(meta.name+' '+meta.version);
  }
  const sections=['Pochi Fetch\n\n'+await text('LICENSE'),
    'Nunito Sans\n\n'+await text('licenses/nunito-sans.txt'),
    'Lucide icons\n\n'+await text('licenses/lucide.txt')];
  for(const [license,names] of groups)sections.push(names.join('\n')+'\n\n'+license);
  await writeFile(output,sections.join('\n\n------------------------------\n\n')+'\n');
}
