// Desktop launcher. Reuse a running local POS, never start a second instance on that port.
import {spawn} from 'node:child_process';
import {openSync,closeSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import 'dotenv/config';

const root=fileURLToPath(new URL('../',import.meta.url));
const base='http://127.0.0.1:5020';
async function running(){
  let response;
  try{response=await fetch(base+'/healthz',{signal:AbortSignal.timeout(2000),redirect:'manual'});}
  catch{return false;}
  const info=await response.json().catch(()=>null);
  if(!response.ok||info?.status!=='ok'||!info.release?.startsWith('1.0.0-rc.'))throw Error('Another service is using port 5020.');
  return true;
}
if(!await running()){
  if(process.env.NODE_ENV==='production'||process.env.HOST&&process.env.HOST!=='127.0.0.1'||process.env.PORT&&process.env.PORT!=='5020')
    throw Error('Start POS is for local development on 127.0.0.1 port 5020 only.');
  console.log('Starting the local POS…');
  const fd=openSync(new URL('../pos-local.log',import.meta.url),'a');
  const child=spawn(process.execPath,['--import','tsx','server/index.ts'],{
    cwd:root,windowsHide:true,detached:true,stdio:['ignore',fd,fd],
    env:{...process.env,HOST:'127.0.0.1',PORT:'5020',NODE_ENV:'development'}
  });
  closeSync(fd);
  child.unref();
  for(let count=0;count<60;count++){
    await delay(1000);
    if(await running())break;
    if(child.exitCode!==null||count===59)throw Error('Check pos-local.log and the PostgreSQL service.');
  }
}
console.log('Staff sign-in is ready at '+base+'/staff');
