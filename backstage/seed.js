// The site's approved Melbourne release. Preserve its stable UUIDs and bookmarks.
import source from '../data/melbourne-2027.json' with {type:'json'};
export const names=source.artists.map(a=>a.display_name);
export const initialTime=Date.parse('2026-12-29T12:06:18Z');
export const initialRevision=source.revision;
export const ids=source.artists.map(a=>a.id);
export function seed(){
 return {notice:'',change:3,reset:10,welcome:10,awards:20,length:15,artists:source.artists.map(({id,display_name,instagram_url,soundcloud_url})=>({
  id,name:display_name,nameOK:true,profileOK:!!(instagram_url||soundcloud_url),photoOK:false,
  instagram:instagram_url||'',soundcloud:soundcloud_url||''
 }))};
}
