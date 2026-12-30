// Optional operator check, executed in a trusted server environment only.
// No login, mail, writes, API keys, draft details or participant rows in the output.
import {parsePublication} from '../backstage/publication.js';
import {storageFor,statement} from '../backstage/storage.js';
const db=storageFor(process.env);
if(!db)throw Error('Missing or invalid SHOWDOWN Backstage configuration.');
const row=await statement(db,'publication').first();
if(!row)console.log('Backstage gate verified. Empty desk, ready for first owner sign-in.');
else{
 const live=parsePublication(row.published);
 console.log('Backstage gate verified. Melbourne release',live.revision,live.stage,live.artists.length,'artists.');
}
