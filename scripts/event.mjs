export const melbourne = Object.freeze({
  slug:'melbourne-2027', city:'Melbourne', venue:'QQQ ST. Park',
  address:'2 Peel St, Collingwood VIC 3066',
  starts_at:'2027-01-23T17:00:00+11:00', ends_at:'2027-01-24T02:00:00+11:00',
  ticket_url:'https://ra.co/events/2581346', contestant_count:25, round_count:5,
  published:true
});
export const tz = 'Australia/Melbourne';
export function dateText(iso, opts) {
  return new Intl.DateTimeFormat('en-AU',{...opts,timeZone:tz}).format(new Date(iso));
}
function isTimestamp(value) {
  if(typeof value!=='string')return false;
  const parts=/^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(value);
  // Date.parse alone normalises impossible dates such as 30 February.
  return !!parts && Number.isFinite(Date.parse(value)) &&
    new Date(parts[1]+'T00:00:00Z').toISOString().slice(0,10)===parts[1];
}
export function validate(row) {
  const keys = Object.keys(melbourne);
  if(!row || row.slug !== melbourne.slug || row.published !== true ||
    row.city!==melbourne.city || row.contestant_count!==melbourne.contestant_count || row.round_count!==melbourne.round_count ||
    !['venue','address'].every(k=> typeof row[k]==='string' && row[k].trim() && row[k].length<180 && !/[\u0000-\u001f\u007f-\u009f\ud800-\udfff\u2014\u2028-\u202e\u2066-\u2069]/u.test(row[k])) ||
    !['starts_at','ends_at'].every(k=>isTimestamp(row[k])) ||
    !(Date.parse(row.ends_at) > Date.parse(row.starts_at)) ||
    row.ticket_url !== melbourne.ticket_url) throw new Error('Invalid or unpublished event. Check SHOWDOWN event data.');
  return Object.fromEntries(keys.map(k=>[k,row[k]]));
}
export async function getEvent(env=process.env,request=fetch,timeoutMs=9000) {
  const url=env.SUPABASE_URL, key=env.SUPABASE_PUBLISHABLE_KEY;
  if(!url && !key) {
    if(env.CF_PAGES==='1' && env.CF_PAGES_BRANCH==='main') throw new Error('Production requires a configured SHOWDOWN event source');
    return {event:validate(melbourne), source:'Resident Advisor listing (bundled)'};
  }
  if(url?.replace(/\/$/,'')!=='https://tnagrhznsoieoqozeycw.supabase.co' || !key?.startsWith('sb_publishable_')) throw new Error('Expected the SHOWDOWN Supabase project URL and its publishable key together');
  const endpoint = new URL('/rest/v1/showdown_events',url);
  endpoint.searchParams.set('select',Object.keys(melbourne).join(','));
  endpoint.searchParams.set('slug','eq.'+melbourne.slug);
  endpoint.searchParams.set('published','eq.true');
  const response=await request(endpoint,{headers:{apikey:key,'Cache-Control':'no-cache, no-store'},redirect:'manual',signal:AbortSignal.timeout(timeoutMs)});
  if(response.status!==200 || response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')
    throw new Error('Event query failed, HTTP '+response.status);
  const rows=await response.json();
  // The reader can only see published rows. Do not infer a cancellation.
  if(Array.isArray(rows) && rows.length===0) return {event:null,source:'No public Melbourne listing'};
  if(!Array.isArray(rows)||rows.length!==1) throw new Error('One published Melbourne event required');
  return {event:validate(rows[0]),source:'SHOWDOWN Supabase'};
}
export function calendar(event) {
  const utc = t => new Date(t).toISOString().replace(/[-:]/g,'').replace(/\.\d{3}Z$/, 'Z');
  const safe = s => s.replace(/[\\,;]/g, v=>'\\'+v);
  // Continuation whitespace counts towards the 75 octet limit. Keep
  // complete Unicode code points together, including non-BMP characters.
  const encoder=new TextEncoder();
  function fold(line) {
    let out='', bytes=0;
    for (const char of line) {
      const size=encoder.encode(char).length;
      if (bytes+size>75) {
        out+='\r\n ';
        bytes=1;
      }
      out+=char;
      bytes+=size;
    }
    return out;
  }
  return ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//SHOWDOWN Australia//Championship//EN','BEGIN:VEVENT',
    'UID:'+event.slug+'@showdownaus.com','DTSTAMP:'+utc(Date.now()),'DTSTART:'+utc(event.starts_at),'DTEND:'+utc(event.ends_at),
    'SUMMARY:SHOWDOWN Championship '+safe(event.city), 'LOCATION:'+safe(event.venue+', '+event.address),
    'URL:'+event.ticket_url,'END:VEVENT','END:VCALENDAR',''].map(fold).join('\r\n');
}
