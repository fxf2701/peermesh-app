const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID, randomBytes } = require('node:crypto');
const { openDatabase } = require('../src/db');
const { createRelayRegistrationStore, migrateRelayRegistrationSchema, LIMITS } = require('../src/relay_registration_store');
const { normalizeHostname, validateRegistration, challengeDigest } = require('../src/relay_registration_validation');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'pm-registration-'));
  const filename = path.join(dir,'registry.sqlite');
  const handles = new Set();
  let now = 1700000000;
  const open = () => { const db=openDatabase(filename); handles.add(db); return {db,store:createRelayRegistrationStore(db,{clock:()=>now})}; };
  const close = db => { db.close(); handles.delete(db); };
  const initial = open();
  function account(db=initial.db) {
    const id=randomUUID(), digest=randomBytes(32).toString('hex');
    db.prepare('INSERT INTO operator_accounts(operator_id,username,password_hash,created_at,updated_at) VALUES(?,?,?,?,?)').run(id,id,'fixture-only',now,now);
    db.prepare('INSERT INTO operator_sessions(session_digest,operator_id,auth_version,created_at,expires_at) VALUES(?,?,1,?,?)').run(digest,id,now,now+86400*10);
    return {id,digest};
  }
  function create(store,who,body=ipBody(),sourceIp='192.0.2.1') {return store.create({sessionDigest:who.digest,sourceIp,body});}
  t.after(()=>{for(const db of handles) db.close(); fs.rmSync(dir,{recursive:true,force:true});});
  return {...initial,filename,open,close,account,create,now:()=>now,tick:s=>{now+=s;}};
}
function ipBody(port=443,profile='public_ip_https') {return {client_request_id:randomUUID(),endpoint_profile:profile,public_port:port};}
function domainBody(hostname='Relay.Example-Operator.net.',port=443) {return {...ipBody(port,'domain_https'),hostname};}

test('strict profile, hostname, port and request ID validation; no outbound lookup',()=>{
  assert.equal(normalizeHostname('Relay.Example-Operator.net.'),'relay.example-operator.net');
  assert.equal(normalizeHostname('xn--bcher-kva.de'),'xn--bcher-kva.de');
  for(const host of ['localhost','x.localhost','x.local','x.internal','x.test','x.home.arpa','example.org','x.example.org','1.2.3.4','127.1','0x7f.1','[::1]','https://x.com','x.com:443','x.com/a','a@x.com','x.com?',' x.com','x.com..','*.x.com','-a.com','a-.com','a..com','bücher.de','a'.repeat(64)+'.com','xn--.com']) assert.equal(normalizeHostname(host),null,host);
  for(const port of [0,65536,-1,1.2,'443',null]) assert.equal(validateRegistration(ipBody(port)),null);
  for(const field of ['owner_id','ip','state','trust','unknown']) assert.equal(validateRegistration({...ipBody(),[field]:'x'}),null);
  assert.equal(validateRegistration({...ipBody(),hostname:null}),null);
  assert.equal(validateRegistration({...ipBody(),client_request_id:'bad'}),null);
  assert.equal(validateRegistration(ipBody(65535,'public_ip_http')).hostname,null);
  assert.equal(validateRegistration(domainBody()).hostname,'relay.example-operator.net');
});

test('additive migration preserves E1-C accounts, legacy relay, and durable policy',t=>{
  const f=fixture(t), a=f.account();
  f.db.prepare('INSERT INTO relays(relay_id,public_key,endpoint,last_seen,created_at,updated_at) VALUES(?,?,?,?,?,?)').run('legacy','old-key','https://relay.test',1,1,1);
  f.db.exec('DROP TABLE relay_registrations; DROP TABLE relay_admission_policy;');
  f.close(f.db);
  const {db,store}=f.open();
  assert.equal(store.getPolicy().mode,'open');
  assert.equal(store.getPolicy().revision,1);
  assert.ok(f.create(store,a).ok);
  assert.ok(store.updatePolicy({mode:'approval_required',expectedRevision:1,actor:'fixture-admin',reason:'policy_review'}).ok);
  migrateRelayRegistrationSchema(db);
  assert.equal(store.getPolicy().mode,'approval_required');
  assert.equal(store.getPolicy().revision,2);
  assert.equal(store.list(a.digest).registrations.length,1);
  assert.equal(db.prepare('SELECT public_key FROM relays WHERE relay_id=?').get('legacy').public_key,'old-key');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  assert.throws(()=>db.prepare('DELETE FROM operator_accounts WHERE operator_id=?').run(a.id));
});

test('digest-only challenge, owner isolation, replay, normalized domain duplicates and multi-IP registrations',t=>{
  const f=fixture(t), a=f.account(), b=f.account(), body=domainBody();
  const made=f.create(f.store,a,body); assert.ok(made.ok); assert.match(made.challenge,/^[A-Za-z0-9_-]{43}$/);
  const id=made.registration.id;
  const row=f.db.prepare('SELECT * FROM relay_registrations WHERE registration_id=?').get(id);
  assert.equal(row.challenge_digest,challengeDigest(made.challenge)); assert.notEqual(row.challenge_digest,made.challenge);
  assert.equal(row.expires_at-row.created_at,600); assert.equal(row.admission_revision_at_creation,1);
  assert.equal(f.store.detail(b.digest,id).code,'not_found'); assert.equal(f.store.cancel(b.digest,id).code,'not_found');
  assert.equal(f.store.detail(a.digest,id).registration.hostname,'relay.example-operator.net');
  assert.equal(f.create(f.store,a,body).code,'request_replayed');
  assert.equal(f.create(f.store,a,domainBody('relay.example-operator.net')).code,'duplicate_registration');
  assert.ok(f.create(f.store,b,domainBody()).ok);
  assert.ok(f.create(f.store,a).ok); assert.ok(f.create(f.store,a).ok);
  assert.equal(f.create(f.store,a).code,'pending_limit');
  const all=JSON.stringify([f.store.list(a.digest),f.store.detail(a.digest,id),f.db.prepare('SELECT * FROM registry_audit').all()]);
  assert.ok(!all.includes(made.challenge)); assert.ok(!all.includes(row.challenge_digest)); assert.equal(f.db.prepare('SELECT count(*) AS n FROM relays').get().n,0);
  assert.equal(f.store.cancel(a.digest,id).registration.state,'cancelled');
  assert.equal(f.store.cancel(a.digest,id).registration.state,'cancelled');
  assert.equal(f.db.prepare('SELECT challenge_digest FROM relay_registrations WHERE registration_id=?').get(id).challenge_digest,null);
  assert.ok(f.create(f.store,a,domainBody()).ok);
});

test('expiry boundary, bounded cleanup and actual terminal retention; no reopening',t=>{
  const f=fixture(t), a=f.account(); const made=f.create(f.store,a); const id=made.registration.id;
  f.tick(599); assert.equal(f.store.detail(a.digest,id).registration.state,'pending_authorization');
  f.tick(1); assert.equal(f.store.detail(a.digest,id).registration.state,'expired');
  assert.equal(f.store.cancel(a.digest,id).code,'registration_expired');
  assert.equal(f.db.prepare('SELECT challenge_digest FROM relay_registrations WHERE registration_id=?').get(id).challenge_digest,null);
  assert.ok(f.create(f.store,a).ok);
  f.tick(86399); f.store.cleanup(); assert.ok(f.store.detail(a.digest,id).ok);
  f.tick(1); f.store.cleanup(); assert.equal(f.store.detail(a.digest,id).code,'not_found');
  assert.ok(f.db.prepare("SELECT 1 FROM registry_audit WHERE resource_id=? AND action='relay_registration_expired'").get(id));
});

test('closed/approval_required modes, compare-and-set and session invalidation across connections',t=>{
  const f=fixture(t), a=f.account(), other=f.open(); const first=f.create(f.store,a);
  assert.ok(first.ok);
  const change=(store,mode,expectedRevision)=>store.updatePolicy({mode,expectedRevision,actor:'fixture-admin',reason:'operational_change'});
  assert.equal(change(f.store,'closed',1).policy.revision,2);
  assert.equal(change(other.store,'open',1).code,'revision_conflict');
  assert.equal(change(other.store,'closed',2).policy.revision,2);
  assert.equal(f.create(other.store,a).code,'admission_closed');
  assert.equal(other.store.list(a.digest).admission_mode,'closed');
  assert.ok(other.store.cancel(a.digest,first.registration.id).ok);
  assert.equal(change(other.store,'approval_required',2).policy.revision,3);
  assert.equal(f.create(f.store,a).registration.state,'pending_authorization');
  other.db.prepare('UPDATE operator_accounts SET auth_version=auth_version+1 WHERE operator_id=?').run(a.id);
  assert.equal(f.create(f.store,a).code,'unauthenticated'); assert.equal(f.store.list(a.digest).code,'unauthenticated');
  assert.equal(f.store.cancel(a.digest,first.registration.id).code,'unauthenticated');
});

test('rate budgets persist across connection restart and IPv6 /64 buckets; failed creates count',t=>{
  const f=fixture(t), a=f.account(), b=f.account();
  for(let i=0;i<10;i++){const made=f.create(f.store,a,ipBody(),'2001:db8:1:2::1'); if(made.ok) assert.ok(f.store.cancel(a.digest,made.registration.id).ok); else assert.fail(made.code);}
  const other=f.open(); assert.equal(f.create(other.store,a,ipBody(),'2001:db8:1:2::2').code,'rate_limited');
  // Owner-rejected attempt also consumes the preceding global/IP budget.
  for(let i=0;i<9;i++){const made=f.create(other.store,b,ipBody(),'2001:db8:1:2::3'); assert.ok(made.ok); other.store.cancel(b.digest,made.registration.id);}
  assert.equal(f.create(other.store,b,ipBody(),'2001:db8:1:2::4').code,'rate_limited');
  f.tick(3600); assert.ok(f.create(other.store,b,ipBody(),'2001:db8:1:2::4').ok);
});

test('transactional rollback on audit/insert failure; no secret emitted or partial policy changes',t=>{
  const f=fixture(t), a=f.account();
  f.db.exec("CREATE TRIGGER fail_reg_audit BEFORE INSERT ON registry_audit WHEN NEW.action LIKE 'relay_%' BEGIN SELECT RAISE(ABORT,'fixture audit failure'); END;");
  assert.throws(()=>f.create(f.store,a),/fixture audit failure/);
  assert.equal(f.store.list(a.digest).registrations.length,0);
  assert.throws(()=>f.store.updatePolicy({mode:'closed',expectedRevision:1,actor:'admin',reason:'maintenance'}),/fixture audit failure/);
  assert.equal(f.store.getPolicy().revision,1); assert.equal(f.store.getPolicy().mode,'open');
  f.db.exec('DROP TRIGGER fail_reg_audit');
  const made=f.create(f.store,a); assert.ok(made.ok);
  f.db.exec("CREATE TRIGGER fail_cancel BEFORE INSERT ON registry_audit WHEN NEW.action='relay_registration_cancelled' BEGIN SELECT RAISE(ABORT,'fixture cancel failure'); END;");
  assert.throws(()=>f.store.cancel(a.digest,made.registration.id),/fixture cancel failure/);
  assert.equal(f.store.detail(a.digest,made.registration.id).registration.state,'pending_authorization');
  f.db.exec("CREATE TRIGGER fail_insert BEFORE INSERT ON relay_registrations BEGIN SELECT RAISE(ABORT,'fixture insert failure'); END;");
  assert.throws(()=>f.create(f.store,a),/fixture insert failure/);
  assert.equal(f.store.list(a.digest).registrations.length,1);
});

// Large capacity fixtures bypass API only to exercise upper bounds without weakening production defaults.
function seedRows(f, owner, n, {state='cancelled',expired=false}={}) {
  const now=f.now(); const sql=f.db.prepare(`INSERT INTO relay_registrations(registration_id,operator_id,endpoint_profile,public_port,client_request_id,state,challenge_digest,created_at,updated_at,expires_at,terminal_at,admission_revision_at_creation) VALUES(?,?,'public_ip_http',80,?,?,?,?,?,?,?,1)`);
  f.db.transaction(()=>{for(let i=0;i<n;i++){const pending=state==='pending_authorization'; const created=expired?now-600:now; sql.run(randomUUID(),owner.id,randomUUID(),state,pending?randomBytes(32).toString('hex'):null,created,created,created+600,pending?null:created);}}).immediate();
}
test('global pending/retained caps and bounded expiry cleanup',t=>{
  const f=fixture(t), a=f.account(), b=f.account();
  seedRows(f,b,LIMITS.globalPending,{state:'pending_authorization'});
  assert.equal(f.create(f.store,a).code,'pending_limit');
  f.tick(600);
  assert.equal(f.store.cleanup().expired,LIMITS.batch);
  assert.equal(f.db.prepare("SELECT count(*) AS n FROM relay_registrations WHERE state='pending_authorization'").get().n,900);
  seedRows(f,b,LIMITS.retained-LIMITS.globalPending);
  assert.equal(f.create(f.store,a).code,'registration_capacity');
  f.tick(86400); const result=f.store.cleanup(); assert.equal(result.pruned,LIMITS.batch);
  assert.ok(f.create(f.store,a).ok);
});
test('keyset paging is bounded and owner-scoped even with a foreign cursor',t=>{
  const f=fixture(t), a=f.account(), b=f.account(); seedRows(f,a,101); seedRows(f,b,55);
  const first=f.store.list(a.digest); assert.equal(first.registrations.length,50); assert.ok(first.next_cursor);
  const second=f.store.list(a.digest,first.next_cursor); assert.equal(second.registrations.length,50);
  const third=f.store.list(a.digest,second.next_cursor); assert.equal(third.registrations.length,1); assert.equal(third.next_cursor,null);
  assert.equal(new Set([...first.registrations,...second.registrations,...third.registrations].map(x=>x.id)).size,101);
  const foreign=f.store.list(b.digest,first.next_cursor); assert.ok(foreign.ok);
  assert.ok(foreign.registrations.every(x=>f.store.detail(a.digest,x.id).code==='not_found'));
  assert.equal(f.store.list(a.digest,'not-json').code,'invalid_cursor');
});

test('global attempt cap applies across independent source IPs and owners',t=>{
  const f=fixture(t);
  for(let i=0;i<12;i++){
    const a=f.account();
    for(let j=0;j<10;j++){
      const made=f.create(f.store,a,ipBody(),`192.0.2.${i+1}`);
      assert.ok(made.ok); assert.ok(f.store.cancel(a.digest,made.registration.id).ok);
    }
  }
  assert.equal(f.create(f.store,f.account(),ipBody(),'192.0.2.50').code,'rate_limited');
});

test('simultaneous SQLite writers cannot exceed owner pending quota', {timeout:15000}, async t=>{
  const {Worker}=require('node:worker_threads');
  const f=fixture(t), a=f.account();
  assert.ok(f.create(f.store,a).ok); assert.ok(f.create(f.store,a).ok);
  const gate=new SharedArrayBuffer(8), signals=new Int32Array(gate);
  const workers=[];
  const source=`const {parentPort,workerData}=require('node:worker_threads');
    const {openDatabase}=require(workerData.dbModule);
    const {createRelayRegistrationStore}=require(workerData.storeModule);
    const db=openDatabase(workerData.filename);
    try {
      const store=createRelayRegistrationStore(db,{clock:()=>workerData.now});
      const gate=new Int32Array(workerData.gate);
      Atomics.add(gate,0,1); parentPort.postMessage('ready');
      if(Atomics.wait(gate,1,0,10000)==='timed-out') throw new Error('worker gate timeout');
      parentPort.postMessage(store.create(workerData.request));
    } finally {db.close();}`;
  const results=Array.from({length:2},(_,i)=>new Promise((resolve,reject)=>{
    const w=new Worker(source,{eval:true,workerData:{gate,now:f.now(),filename:f.filename,
      dbModule:require.resolve('../src/db'),storeModule:require.resolve('../src/relay_registration_store'),
      request:{sessionDigest:a.digest,sourceIp:`192.0.2.${i+2}`,body:ipBody()}}});
    workers.push(w);
    w.on('message',msg=>{if(msg==='ready'){if(Atomics.load(signals,0)===2){Atomics.store(signals,1,1);Atomics.notify(signals,1,2);}}else resolve(msg);});
    w.on('error',reject); w.on('exit',code=>{if(code!==0)reject(new Error(`worker exit ${code}`));});
  }));
  try {
    const out=await Promise.all(results);
    assert.equal(out.filter(r=>r.ok).length,1);
    assert.equal(out.filter(r=>r.code==='pending_limit').length,1);
    assert.equal(f.store.list(a.digest).registrations.length,3);
  } finally {await Promise.all(workers.map(w=>w.terminate()));}
});
