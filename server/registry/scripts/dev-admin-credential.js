'use strict';
// Development Preview only. Never run against a deployed Registry volume.
const fs = require('node:fs');
const path = require('node:path');
const {randomBytes, scryptSync} = require('node:crypto');
const HASH = /^scrypt\$16384\$8\$1\$[0-9a-f]{32}\$[0-9a-f]{64}$/;
function hash(password) {
  const salt = randomBytes(16);
  const key = scryptSync(password,salt,32,{N:16384,r:8,p:1});
  return `scrypt$16384$8$1$${salt.toString('hex')}$${key.toString('hex')}`;
}
function read(file) {
  let fd;
  try { fd = fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK); }
  catch (err) { if(err.code === 'ENOENT') return hash(randomBytes(32)); throw err; }
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || (stat.mode & 0o777) !== 0o600 || stat.uid !== process.getuid() || stat.size > 256) throw Error('Invalid preview credential file');
    const value = fs.readFileSync(fd,'utf8');
    if (!HASH.test(value)) throw Error('Invalid preview credential hash');
    return value;
  } finally {fs.closeSync(fd);}
}
function set(file,password) {
  if (typeof password !== 'string' || [...password].length < 8 || [...password].length > 128 || Buffer.byteLength(password,'utf8') > 512 || /[\r\n\0]/.test(password)) throw Error('Development Admin password must be 8–128 characters, at most 512 UTF-8 bytes, without line breaks or NUL');
  const value = hash(password);
  const tmp = path.join(path.dirname(file),`.preview-admin-${randomBytes(16).toString('hex')}.tmp`);
  try {
    const fd = fs.openSync(tmp,'wx',0o600);
    try { fs.writeFileSync(fd,value); fs.fsyncSync(fd); } finally {fs.closeSync(fd);}
    fs.renameSync(tmp,file);
  } finally { if(fs.existsSync(tmp)) fs.unlinkSync(tmp); }
}
if (require.main === module) {
  const file = '/app/data/preview-admin.scrypt';
  try {
    if (process.argv.length !== 3) throw Error('Invalid command');
    if (process.argv[2] === 'read') process.stdout.write(read(file));
    else if (process.argv[2] === 'set') {
      // Bound the read even if someone invokes this helper directly.
      const buffer = Buffer.alloc(513); let offset = 0, n;
      while(offset < buffer.length && (n=fs.readSync(0,buffer,offset,buffer.length-offset,null))>0) offset+=n;
      if(offset > 512) throw Error('Password too long');
      try { set(file,new TextDecoder('utf-8',{fatal:true}).decode(buffer.subarray(0,offset))); } finally { buffer.fill(0); }
    } else throw Error('Invalid command');
  } catch (_) { console.error('Development Admin credential operation failed. Check password policy or protected volume file.'); process.exitCode=1; }
}
module.exports = {read,set};
