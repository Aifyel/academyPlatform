import {validateModuleProxy,MAX_PROJECT_PROXY_BYTES} from '../shared/go-module-proxy.js';
// The caller holds a SQLite write transaction and validates input before calling.
export function setProjectModules(db,id,proxy){
 if(proxy===undefined)return;
 if(proxy===null){db.prepare('DELETE FROM go_project_modules WHERE project_id=?').run(id);return}
 if(validateModuleProxy(proxy))throw Error('Некорректные зависимости проекта');
 const raw=JSON.stringify(proxy),used=db.prepare('SELECT COALESCE(SUM(length(CAST(proxy AS BLOB))),0) AS total FROM go_project_modules WHERE project_id<>?').get(id).total;
 if(used+Buffer.byteLength(raw,'utf8')>MAX_PROJECT_PROXY_BYTES)throw Object.assign(Error('Недостаточно места для зависимостей проектов. Удалите ненужные наборы и повторите.'),{proxyQuota:true});
 db.prepare('INSERT INTO go_project_modules(project_id,proxy) VALUES (?,?) ON CONFLICT(project_id) DO UPDATE SET proxy=excluded.proxy').run(id,raw);
}
export function getProjectModules(db,id){
 const row=db.prepare('SELECT proxy FROM go_project_modules WHERE project_id=?').get(id);if(!row)return null;
 const proxy=JSON.parse(row.proxy);if(validateModuleProxy(proxy))throw Error('Сохранённые зависимости проекта повреждены');return proxy;
}
