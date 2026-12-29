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
export function validate(row) {
  const keys = Object.keys(melbourne);
  if(!row || row.slug !== melbourne.slug || row.published !== true ||
    !['venue','address','city'].every(k=> typeof row[k]==='string' && row[k].trim() && row[k].length<180 && !/[\u0000-\u001f\u2014]/.test(row[k])) ||
    !['starts_at','ends_at'].every(k=>typeof row[k]==='string' && /(Z|[+-]\d\d:\d\d)$/.test(row[k])) ||
    !(Date.parse(row.ends_at) > Date.parse(row.starts_at)) ||
    !/^https:\/\/ra\.co\/events\/\d+$/.test(row.ticket_url) ||
    !['contestant_count','round_count'].every(k=>Number.isInteger(row[k]) && row[k]>0 && row[k]<1000) ||
    row.contestant_count % row.round_count !== 0) throw new Error('Invalid or unpublished event. Check SHOWDOWN event data.');
  return Object.fromEntries(keys.map(k=>[k,row[k]]));
}
export async function getEvent(env=process.env,request=fetch) {
  const url=env.SUPABASE_URL, key=env.SUPABASE_PUBLISHABLE_KEY;
  if(!url && !key) return {event:validate(melbourne), source:'Resident Advisor listing (bundled)'};
  if(url?.replace(/\/$/,'')!=='https://tnagrhznsoieoqozeycw.supabase.co' || !key?.startsWith('sb_publishable_')) throw new Error('Expected the SHOWDOWN Supabase project URL and its publishable key together');
  const endpoint = new URL('/rest/v1/showdown_events',url);
  endpoint.searchParams.set('select',Object.keys(melbourne).join(','));
  endpoint.searchParams.set('slug','eq.'+melbourne.slug);
  endpoint.searchParams.set('published','eq.true');
  const response=await request(endpoint,{headers:{apikey:key},signal:AbortSignal.timeout(9000)});
  if(!response.ok) throw new Error('Event query failed, HTTP '+response.status);
  const rows=await response.json();
  if(!Array.isArray(rows)||rows.length!==1) throw new Error('One published Melbourne event required');
  return {event:validate(rows[0]),source:'SHOWDOWN Supabase'};
}
export function calendar(event) {
  const utc = t => new Date(t).toISOString().replace(/[-:]/g,'').replace(/\.\d{3}Z$/, 'Z');
  const safe = s => s.replace(/[\\,;]/g, v=>'\\'+v);
  return ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//SHOWDOWN Australia//Championship//EN','BEGIN:VEVENT',
    'UID:'+event.slug+'@showdownaus.com','DTSTAMP:'+utc(Date.now()),'DTSTART:'+utc(event.starts_at),'DTEND:'+utc(event.ends_at),
    'SUMMARY:SHOWDOWN Championship '+safe(event.city), 'LOCATION:'+safe(event.venue+', '+event.address),
    'URL:'+event.ticket_url,'END:VEVENT','END:VCALENDAR',''].join('\r\n');
}
