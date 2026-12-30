import {calendar,getEvent,melbourne} from './event.mjs';

const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};

// The build may use a bundled event for an offline rehearsal. Public Pages
// requests always require a fresh, authoritative read, even on preview hosts.
export async function readCurrentEvent({env,fetch:read=fetch}) {
  if (!env?.SUPABASE_URL || !env.SUPABASE_PUBLISHABLE_KEY) throw Error();
  return (await getEvent(env,read,6000)).event;
}

export async function publicEvent(context,format) {
  const {request}=context;
  if (!['GET','HEAD'].includes(request.method)) {
    return new Response(null,{status:405,headers:{...headers,Allow:'GET, HEAD'}});
  }
  try {
    const event=await readCurrentEvent(context);
    const ics=format==='calendar';
    if (ics && !event) return new Response(null,{status:404,headers});
    const body=ics ? calendar(event) : JSON.stringify(event ?? {slug:melbourne.slug,published:false});
    const bytes=new TextEncoder().encode(body);
    return new Response(request.method==='HEAD'?null:bytes,{
      headers:{
        ...headers,
        'Content-Length':String(bytes.byteLength),
        'Content-Type':ics?'text/calendar; charset=utf-8':'application/json; charset=utf-8',
        ...(ics?{'Content-Disposition':'attachment; filename="SHOWDOWN-Melbourne.ics"'}:{})
      }
    });
  } catch {
    // An outage is not evidence of withdrawal. Never serve a stale asset.
    return new Response(null,{status:503,headers});
  }
}
