// Only used by local development and tests. No local authentication switch in production.
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
export function database(file=':memory:'){
 const sqlite=new DatabaseSync(file);
 sqlite.exec(readFileSync(new URL('../backstage/schema.sql',import.meta.url),'utf8'));
 return {sqlite,prepare(sql){
  const statement=sqlite.prepare(sql);let args=[];
  return {bind(...a){args=a;return this},first(){return statement.get(...args)},run(){return statement.run(...args)},all(){return {results:statement.all(...args)}}}
 },batch(items){
  sqlite.exec('BEGIN IMMEDIATE');
  try{const r=items.map(i=>i.all());sqlite.exec('COMMIT');return r}
  catch(e){sqlite.exec('ROLLBACK');throw e}
 }};
}
