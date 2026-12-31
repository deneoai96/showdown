// Both engines implement these fixed, parameterised operations. Only names and bound
// values cross the PostgREST boundary. Never accept operation names from HTTP input.
const localSQL=Object.freeze({
  "initialise": "INSERT OR IGNORE INTO desk VALUES (1,0,?,?,?,?,?,?,?)",
  "limit": "INSERT INTO limits VALUES(?,1,?) ON CONFLICT(id) DO UPDATE SET count=count+1 RETURNING count",
  "cleanupCodes": "DELETE FROM challenges WHERE issued<?",
  "cleanupSessions": "DELETE FROM sessions WHERE expires<=?",
  "cleanupLimits": "DELETE FROM limits WHERE expires<=?",
  "cleanupInvites": "DELETE FROM invites WHERE expires<=? AND suggestion IS NULL",
  "issue": "INSERT INTO challenges(id,actor,proof,issued) VALUES(?,?,?,?)",
  "attempt": "UPDATE challenges SET attempts=attempts+1 WHERE id=? AND attempts<=5",
  "redeem": "INSERT INTO sessions SELECT ?,actor,? FROM challenges WHERE id=? AND proof=? AND attempts<=5 AND issued>? RETURNING actor",
  "clearCode": "DELETE FROM challenges WHERE id=? AND (proof=? OR attempts>=5)",
  "desk": "SELECT * FROM desk WHERE id=1",
  "history": "SELECT version,actor,changed,revision,action,snapshot IS NOT NULL AS released FROM history ORDER BY version DESC LIMIT 80",
  "invites": "SELECT artist,expires,suggestion,baseline FROM invites WHERE expires>? OR suggestion IS NOT NULL",
  "savePhoto": "INSERT OR IGNORE INTO media VALUES(?,?,?,?)",
  "photo": "SELECT jpeg FROM media WHERE id=?",
  "publication": "SELECT published FROM desk WHERE id=1",
  "review": "SELECT artist,baseline FROM invites WHERE hash=? AND expires>? AND suggestion IS NULL",
  "receipt": "SELECT 1 AS received FROM receipts WHERE hash=? AND expires>?",
  "submit": "UPDATE invites SET suggestion=? WHERE hash=? AND expires>? AND suggestion IS NULL RETURNING artist",
  "session": "SELECT actor FROM sessions WHERE id=? AND expires>?",
  "logout": "DELETE FROM sessions WHERE id=?",
  "past": "SELECT snapshot FROM history WHERE revision=? AND snapshot IS NOT NULL",
  "pending": "SELECT 1 FROM invites WHERE artist=? AND suggestion IS NOT NULL",
  "invite": "INSERT OR REPLACE INTO invites(hash,artist,expires,created,baseline) SELECT ?,?,?,?,? WHERE EXISTS (SELECT 1 FROM desk WHERE mutation=?)",
  "suggestion": "SELECT suggestion,baseline FROM invites WHERE artist=? AND (expires>? OR suggestion IS NOT NULL)",
  "close": "DELETE FROM invites WHERE artist=? AND EXISTS (SELECT 1 FROM desk WHERE mutation=?)",
  "change": "UPDATE desk SET version=version+1,draft=?,revision=?,published=?,actor=?,changed=?,action=?,mutation=? WHERE version=? AND id=1 RETURNING version"
});
export function statement(db,op,...args){
 if(!Object.hasOwn(localSQL,op))throw Error('Unknown storage operation');
 if(db.statement)return db.statement(op,args);
 const item=db.prepare(localSQL[op]);
 return args.length?item.bind(...args):item;
}

const project='https://tnagrhznsoieoqozeycw.supabase.co';
export function storageFor(env){
 // Refuse ambiguous configuration. Never revert to another copy after an outage.
 const key=env.SHOWDOWN_BACKSTAGE_KEY;
 if(key===undefined)return env.BACKSTAGE;
 if(env.BACKSTAGE||typeof key!=='string'||!/^[0-9a-f]{64}$/.test(key)||
    env.SUPABASE_URL?.replace(/\/$/,'')!==project||
    !env.SUPABASE_PUBLISHABLE_KEY?.startsWith('sb_publishable_'))return null;
 const batch=async items=>{
  if(!items.length||items.length>5)throw Error('Invalid operation count');
  const receipt=items.some(({op})=>op==='receipt');
  if(receipt&&items.length!==1)throw Error('Invalid receipt batch');
  const response=await fetch(project+'/rest/v1/rpc/'+(receipt?'showdown_backstage_receipt_v1':'showdown_backstage_v1'),{
   method:'POST',redirect:'manual',signal:AbortSignal.timeout(7500),
   headers:{'Content-Type':'application/json',apikey:env.SUPABASE_PUBLISHABLE_KEY,'x-showdown-backstage':key},
   body:JSON.stringify(receipt?{p_hash:items[0].args[0]}:{p_ops:items.map(({op,args})=>({op,args}))})
  });
  if(response.status!==200||response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')throw Error('Backstage storage unavailable');
  const data=await response.json();
  if(receipt){
   if(typeof data!=='boolean')throw Error('Invalid receipt result');
   return [{results:data?[{received:true}]:[]}];
  }
  if(!Array.isArray(data)||data.length!==items.length||data.some(row=>!Array.isArray(row?.results)))throw Error('Invalid storage response');
  // Only zero rows may select the approved seed. A damaged reply must not
  // revive the original release after a correction or withdrawal.
  for(const [i,item] of items.entries()){
   if(item.op!=='publication')continue;
   const rows=data[i].results;
   if(rows.length>1||(rows.length===1&&typeof rows[0]?.published!=='string'))throw Error('Invalid publication result');
  }
  return data;
 };
 return {batch,statement(op,args){
  const stmt={op,args,async run(){return (await batch([stmt]))[0]},
   async first(){return (await stmt.run()).results[0]??null}};
  return stmt;
 }};
}
