import {readCurrentEvent} from '../scripts/public-event.mjs';
import {melbourne} from '../scripts/event.mjs';

const headers={
  'Cache-Control':'no-store',
  'Referrer-Policy':'no-referrer',
  'X-Content-Type-Options':'nosniff',
  'X-Robots-Tag':'noindex, nofollow',
  'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
};

// Self-contained so recovery works even if the guest script or assets failed.
function unavailable(method,status) {
  const withdrawn=status===404;
  const heading=withdrawn?'Listing unavailable':'Could not check tickets';
  const message=withdrawn?'The Melbourne listing is currently unavailable. Check SHOWDOWN before travelling.':
    'We could not confirm the Melbourne listing. Check your connection and try again.';
  const html=`<!doctype html>
<html lang="en-AU"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${heading} | SHOWDOWN Melbourne</title>
<style>
body{background:#000;color:#fff;font:1.125rem/1.5 system-ui;margin:0}
main{max-width:34rem;margin:auto;padding:clamp(1rem,6vw,4rem)}
strong{letter-spacing:.12em}h1{font-size:clamp(1.6rem,7vw,3.5rem);line-height:1.1;overflow-wrap:anywhere}
nav{display:flex;flex-wrap:wrap;gap:1rem;margin-top:2rem}
a{color:inherit;padding:.75rem 0;font-weight:700}a:focus-visible{outline:3px solid white;outline-offset:4px}
.retry{background:white;color:black;padding-inline:1rem}
</style></head><body><main><strong>SHOWDOWN</strong>
<h1>${heading}</h1><p>${message}</p><nav>
${withdrawn?'':'<a class="retry" href="/tickets">Try again</a>'}
<a href="/">Back to SHOWDOWN</a></nav></main></body></html>`;
  return new Response(method==='HEAD'?null:html,{
    status,headers:{...headers,'Content-Type':'text/html; charset=utf-8'}
  });
}

export async function onRequest(context) {
  const {method}=context.request;
  if (method!=='GET' && method!=='HEAD') {
    return new Response(null,{status:405,headers:{...headers,Allow:'GET, HEAD'}});
  }
  try {
    const event=await readCurrentEvent(context);
    if (!event) return unavailable(method,404);
    // Never forward query parameters or use a caller-supplied destination.
    return new Response(null,{status:302,headers:{...headers,Location:melbourne.ticket_url}});
  } catch {
    return unavailable(method,503);
  }
}
