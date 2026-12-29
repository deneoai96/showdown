const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
function exactKeys(value, keys) {
  return !!value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k));
}

// Only a reviewed name release belongs here. Scheduling and private data have
// separate lifecycles and must never pass through a generic object spread.
export function validateLineup(raw, event) {
  if (!exactKeys(raw,['schema_version','slug','published','revision','artists']) ||
      raw.schema_version !== 1 || raw.published !== true || event?.published !== true ||
      raw.slug !== event.slug || !Number.isSafeInteger(raw.revision) || raw.revision < 1 ||
      !Array.isArray(raw.artists) || raw.artists.length !== event.contestant_count) {
    throw new Error('Invalid lineup release. Check event, revision, publication and artist count.');
  }
  const ids=new Set(), names=new Set();
  const artists=raw.artists.map((artist,index)=>{
    if (!exactKeys(artist,['id','display_name']) || typeof artist.id!=='string' ||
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
    return {id:artist.id,display_name:name};
  });
  return {schema_version:1,slug:raw.slug,published:true,revision:raw.revision,artists};
}
