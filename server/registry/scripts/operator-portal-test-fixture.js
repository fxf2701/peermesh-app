const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { createServer } = require('node:net');
const sleep = ms => new Promise(r=>setTimeout(r,ms));
async function stop(child) {
  if (!child || child.exitCode!==null || child.signalCode!==null) return;
  const exited=once(child,'exit'); child.kill('SIGTERM'); const timer=setTimeout(()=>child.kill('SIGKILL'),3000);
  try { await exited; } finally {clearTimeout(timer);}
}
async function fixture(fn) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pm-portal-'));
  const socket=createServer(); socket.listen(0,'127.0.0.1'); await once(socket,'listening');
  const port=socket.address().port; await new Promise(r=>socket.close(r));
  const base=`http://127.0.0.1:${port}`;
  let child;
  const start=async enabled=>{
    await stop(child);
    child=spawn(process.execPath,[path.join(__dirname,'../src/index.js')],{env:{PATH:process.env.PATH,HOME:dir,NODE_ENV:'test',HOST:'127.0.0.1',PORT:String(port),REGISTRY_DB_PATH:path.join(dir,'registry.sqlite'),REGISTRY_ADMIN_USERNAME:'admin',REGISTRY_ADMIN_PASSWORD_HASH:'scrypt$16384$8$1$c880d2df7323d9fdfc95083fd301508c$2b4a5142d0b35d012e7df68ae6e8f368d81bf48af40f8cb594fe7ad379cd9ca2',REGISTRY_OPERATOR_API_ENABLED:enabled?'1':'0',REGISTRY_OPERATOR_INGRESS:'loopback',REGISTRY_OPERATOR_ORIGIN:base},stdio:['ignore','ignore','pipe']});
    let stderr='';child.stderr.on('data',b=>{if(stderr.length<4096)stderr+=b;});
    for(let i=0;i<100;i++) {if(child.exitCode!==null)throw Error('Registry failed to start: '+stderr);try {if((await fetch(base+'/healthz',{signal:AbortSignal.timeout(500)})).ok)return;}catch{}await sleep(50);}
    throw Error('Registry startup timeout');
  };
  try {await fn({base,dir,start});} finally {await stop(child);fs.rmSync(dir,{recursive:true,force:true});}
}
// Exact minimum-length test-only credentials.
const PASS='TestA!01';
const NEXT='TestB!02';
const FINAL='TestC!03';
module.exports={fixture,stop,sleep,PASS,NEXT,FINAL};
