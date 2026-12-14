import { Problem, check } from './domain.ts';
import { Service } from './service.ts';
import { serve } from './server.ts';
import { directory, Store } from './store.ts';

process.umask(0o077);
async function main(args:string[]) {
  if(args[0]==='mcp') {
    const { startMcp } = await import('./mcp.ts');
    check(args.length === 2, 'Specify one project for the agent tools.');
    return startMcp(args[1] ?? '');
  }
  if(args[0]==='brief') {
    const db=new Store(directory(),true);
    try { process.stdout.write(db.brief(args[1]||'')+'\n'); } finally { db.close(); }
    return;
  }
  if(args.includes('--help')) {
    console.log('Pochi Fetch\n  npm start                Private desktop\n  npm run phone            One-hour phone link\n  npm start -- --listen    Poll a configured X account\n  node src/cli.ts mcp <project>    Read-only agent tools\n  node src/cli.ts brief <id>       Workflow input');
    return;
  }
  check(args.every(s=>['--phone','--listen'].includes(s)), 'Unknown option. Run npm start -- --help.');
  const port=Number(process.env.POCHI_PORT || '4317');
  check(Number.isInteger(port) && port>=1024 && port<=65535, 'Invalid port.');
  const db=new Store();
  const service=new Service(db);
  check(!args.includes('--listen') || service.x,'Set up an X connection before starting the listener.');
  await service.refresh();
  const server=await serve(service,port);
  console.log('Pochi Fetch · '+server.origin);
  let timer: ReturnType<typeof setTimeout>|undefined;
  const stop=()=>{
    clearTimeout(timer); server.close(); process.exitCode=0;
  };
  process.once('SIGINT',stop); process.once('SIGTERM',stop);
  if(args.includes('--phone')) {
    try {
      const p=await server.openPhone();
      console.log('Pair at '+server.origin+'/phone · closes '+new Date(p.expires).toISOString());
    } catch(err) { console.error(err instanceof Problem ? err.message:'Phone access stopped.'); }
  }
  if(args.includes('--listen')) {
    let failures=0;
    const sync=async()=>{
      try {
        const result=await service.sync();
        if(result.added) console.log('X: '+result.added+' new, '+result.answered+' answered, '+result.published+' published.');
        failures=0;
      } catch (err) {
        failures++;
        console.error(err instanceof Problem ? err.message : 'X connection failed.');
        if(failures>=3) { console.error('X listener paused after three failures. Check credentials and budget before restarting.'); return; }
      }
      if(process.exitCode===undefined) timer=setTimeout(sync, Math.max(60,Number(process.env.POCHI_X_POLL_SECONDS)||300)*1000*(2**failures));
    };
    void sync();
  }
}
main(process.argv.slice(2)).catch((err:unknown)=>{
  const msg=err instanceof Problem ? err.message : (err as NodeJS.ErrnoException)?.code==='EADDRINUSE'
    ?'Pochi’s port is already in use. Check the running app or set POCHI_PORT.' : 'Pochi could not start. Check the setup and local data folder.';
  console.error(msg); process.exitCode=1;
});
