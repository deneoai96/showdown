// Cloudflare Pages Function. Static assets and checkout work independently.
const project = 'https://tnagrhznsoieoqozeycw.supabase.co';
const origins = new Set(['https://showdownaus.com', 'https://showdownaus.pages.dev']);
const maxBytes = 4096;
const encoder = new TextEncoder();

function result(status) {
  return Response.json({ok:status === 200}, {
    status,
    headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',
      ...(status === 405 ? {Allow:'POST'} : {}),
      ...(status === 429 ? {'Retry-After':'900'} : {})}
  });
}

async function readBody(request) {
  if (!request.body || Number(request.headers.get('content-length')) > maxBytes) return null;
  const reader = request.body.getReader();
  const bytes = new Uint8Array(maxBytes);
  let offset = 0;
  try {
    for (;;) {
      const {done,value} = await reader.read();
      if (done) break;
      if (value.length + offset > maxBytes) {
        await reader.cancel();
        return null;
      }
      bytes.set(value,offset);
      offset += value.length;
    }
    return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,offset)));
  } catch { return null; }
}

function clean(value, limit) {
  if (typeof value !== 'string' || /[\u0000-\u001f\u007f-\u009f\u2014\u2028\u2029]/u.test(value)) return '';
  const text = value.trim().normalize('NFC');
  return text.length <= limit ? text : '';
}

function validEmail(email) {
  const [local,domain,extra] = email.split('@');
  return extra === undefined && local.length <= 64 && !!domain && domain.includes('.') &&
    /^[a-z0-9!#$%&'*+/=?^_`{|}~.-]+$/.test(local) && !/^\.|\.\.|\.$/.test(local) &&
    domain.split('.').every(part=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part));
}

// A different pseudonymous token for each 15 minute window. Never forward a raw IP.
async function bucket(address, secret) {
  const key = await crypto.subtle.importKey('raw',encoder.encode(secret),
    {name:'HMAC',hash:'SHA-256'},false,['sign']);
  const input = Math.floor(Date.now()/900000)+'|'+address;
  const bytes = new Uint8Array(await crypto.subtle.sign('HMAC',key,encoder.encode(input)));
  return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
}

async function rpc(env, name, data) {
  const res = await fetch(project+'/rest/v1/rpc/'+name,{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(7000),
    headers:{'Content-Type':'application/json',apikey:env.SUPABASE_PUBLISHABLE_KEY,
      'x-showdown-interest':env.SHOWDOWN_INTEREST_KEY},
    body:JSON.stringify(data)
  });
  if (!res.ok) throw Error('Database unavailable');
  return res.json();
}

const subject = 'You’re on the SHOWDOWN DJ interest list';
const lines = [
  'Thanks for putting your hand up to play at the next SHOWDOWN.',
  'We’ll email you here when entries open. You’ll still need to enter then. This registration doesn’t reserve a competition spot.',
  'If you didn’t request this or want to leave the list, reply to this email and we’ll remove your details.',
  'The SHOWDOWN team'
];
const html = '<div style="max-width:520px;margin:auto;font:17px/1.5 Arial,sans-serif;color:#151515">'+
  '<div style="background:#111;color:white;font-size:32px;font-weight:900;padding:24px">SHOWDOWN</div>'+
  '<div style="padding:8px 24px 24px"><h1 style="font-size:23px">'+subject+'</h1>'+
  lines.map(t=>'<p>'+t+'</p>').join('')+'</div></div>';

async function acknowledge(env, record) {
  // The DB commit is authoritative. A failed acknowledgement must not lose a signup.
  if (!env.RESEND_API_KEY?.startsWith('re_')) {
    console.error('SHOWDOWN acknowledgement unavailable');
    return;
  }
  const mail = JSON.stringify({from:'SHOWDOWN <admin@showdownaus.com>',to:[record.email],
    reply_to:'admin@showdownaus.com',subject,text:lines.join('\n\n'),html});
  for (let attempt=0; attempt<3; attempt++) {
    try {
      const res = await fetch('https://api.resend.com/emails',{
        method:'POST',redirect:'error',signal:AbortSignal.timeout(4500),
        headers:{Authorization:'Bearer '+env.RESEND_API_KEY,'Content-Type':'application/json',
          'Idempotency-Key':'showdown-interest/'+record.id},body:mail
      });
      if (res.ok && (await res.json())?.id) {
        if (await rpc(env,'mark_showdown_interest_sent',{p_id:record.id}) === true) return;
        break;
      }
      if (res.status < 500 && ![409,429].includes(res.status)) break;
    } catch { /* Retry a lost response with the same idempotency key. */ }
    if (attempt < 2) await new Promise(resolve=>setTimeout(resolve,1200*(attempt+1)));
  }
  console.error('SHOWDOWN acknowledgement pending reconciliation');
}

export async function onRequest(context) {
  const {request,env} = context;
  if (request.method !== 'POST') return result(405);
  const origin = new URL(request.url).origin;
  if (!origins.has(origin) || request.headers.get('Origin') !== origin) return result(403);
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return result(415);
  const data = await readBody(request);
  if (!data || data.website !== '' || data.consent !== true) return result(400);
  const artist = clean(data.artist_name,80);
  const city = clean(data.city,80);
  const email = clean(data.email,254).toLowerCase();
  if (!artist || !city || !validEmail(email)) return result(422);
  const ip = request.headers.get('CF-Connecting-IP');
  if (!ip || env.SUPABASE_URL?.replace(/\/$/,'') !== project ||
      !env.SUPABASE_PUBLISHABLE_KEY?.startsWith('sb_publishable_') ||
      !/^[a-f0-9]{64}$/.test(env.SHOWDOWN_INTEREST_KEY || '')) return result(503);

  try {
    const record = await rpc(env,'submit_showdown_interest',{
      p_artist_name:artist,p_city:city,p_email:email,p_consent:true,
      p_bucket:await bucket(ip,env.SHOWDOWN_INTEREST_KEY)
    });
    if (record?.status === 'limited') return result(429);
    if (record?.status === 'invalid') return result(422);
    if (record?.status === 'duplicate') return result(200);
    if (!['created','pending'].includes(record?.status) || record.email !== email ||
        !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(record.id)) return result(503);
    context.waitUntil(acknowledge(env,record));
    return result(200);
  } catch { return result(503); }
}
