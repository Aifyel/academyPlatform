import {mkdirSync,chmodSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {randomUUID} from 'node:crypto';
// VACUUM INTO creates a consistent database snapshot including WAL changes.
export function createSafetyBackup(db,dbPath,reason){
 if(dbPath===':memory:')return null;
 if(!['migration','import'].includes(reason))throw new Error('Некорректный тип резервной копии');
 const dir=join(dirname(dbPath),'backups');mkdirSync(dir,{recursive:true,mode:0o700});
 const file=join(dir,`academy-${reason}-${new Date().toISOString().replace(/[:.]/g,'-')}-${randomUUID()}.sqlite`);
 db.exec(`VACUUM INTO '${file.replace(/'/g,"''")}'`);
 if(process.platform!=='win32')chmodSync(file,0o600);
 return file;
}
