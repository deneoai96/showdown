const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
function exactKeys(value, keys) {
  return !!value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k));
}

// Accept only canonical public artist profiles. Short links, tracks, query
// strings, credentials and alternate hosts have no place in the published feed.
const profiles = {
  instagram_url: /^https:\/\/www\.instagram\.com\/(?!.*\.\.)([a-z0-9_](?:[a-z0-9_.]{0,28}[a-z0-9_])?)\/$/,
  soundcloud_url: /^https:\/\/soundcloud\.com\/([a-z0-9_-]{1,50})$/
};
const reserved = new Set(['accounts','direct','explore','p','reel','reels','stories','tv',
  'discover','search','stream','you','upload','settings','charts','messages','pages']);

export function validateLineup(raw, event) {
  if (!exactKeys(raw,['schema_version','slug','published','revision','artists']) ||
      raw.schema_version !== 1 || raw.published !== true || event?.published !== true ||
      raw.slug !== event.slug || !Number.isSafeInteger(raw.revision) || raw.revision < 1 ||
      !Array.isArray(raw.artists) || raw.artists.length !== event.contestant_count) {
    throw new Error('Invalid lineup release. Check event, revision, publication and artist count.');
  }
  const ids=new Set(), names=new Set(), destinations=new Set();
  const artists=raw.artists.map((artist,index)=>{
    const optional=Object.keys(profiles).filter(field=>artist && Object.hasOwn(artist,field));
    if (!exactKeys(artist,['id','display_name',...optional]) || typeof artist.id!=='string' ||
        !uuid.test(artist.id) || ids.has(artist.id)) {
      throw new Error('Invalid lineup record or duplicate artist ID at row '+(index+1));
    }
    const name=artist.display_name;
    if (typeof name!=='string' || !name.trim() || name.trim()!==name || name.length>80 ||
        /[<>\u0000-\u001f\u007f-\u009f\u2014\u2028\u2029]/u.test(name)) {
      throw new Error('Invalid artist name at row '+(index+1));
    }
    const key=name.normalize('NFKC').replace(/\s+/gu,' ').toLowerCase();
    if (names.has(key)) throw new Error('Duplicate artist name at row '+(index+1));
    ids.add(artist.id);
    names.add(key);
    const record={id:artist.id,display_name:name};
    for (const field of optional) {
      const url=artist[field];
      const match=typeof url==='string' && profiles[field].exec(url);
      if (!match || reserved.has(match[1]) || destinations.has(url)) {
        throw new Error('Invalid or duplicate '+field+' at row '+(index+1));
      }
      destinations.add(url);
      record[field]=url;
    }
    return record;
  });
  return {schema_version:1,slug:raw.slug,published:true,revision:raw.revision,artists};
}
