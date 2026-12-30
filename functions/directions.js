import {readCurrentEvent} from '../scripts/public-event.mjs';
import {escapeHTML as esc} from '../scripts/homepage.mjs';
import {venueLinks} from '../scripts/venue.mjs';

const headers={
  'Content-Type':'text/html; charset=utf-8',
  'Cache-Control':'no-store',
  'Referrer-Policy':'no-referrer',
  'X-Content-Type-Options':'nosniff',
  'X-Robots-Tag':'noindex, nofollow',
  'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
};

// No JavaScript, third-party assets or client-provided destinations.
function directions(event) {
  const links=venueLinks(event);
  const external=(url,title)=>`<a href="${esc(url)}" rel="noreferrer">${title}</a>`;
  return `<p>${esc(event.address)}</p>
<nav aria-label="Directions">
${external(links.apple,'Apple Maps')}
${external(links.google,'Google Maps')}
</nav>
<h2>Rideshare</h2>
<p>Copy the address above before opening ${links.pinned?'DiDi':'a ride app'}. Check the destination before booking.</p>
<nav aria-label="Rideshare">
${external(links.uber,'Uber')}
${external(links.didi,'DiDi')}
</nav>`;
}

export async function onRequest(context) {
  const {method}=context.request;
  if (method!=='GET' && method!=='HEAD') {
    return new Response(null,{status:405,headers:{...headers,Allow:'GET, HEAD'}});
  }
  let event, status;
  try {
    event=await readCurrentEvent(context);
    status=event?200:404;
  } catch {
    status=503;
  }
  if (method==='HEAD') return new Response(null,{status,headers});
  const title=event?esc(event.venue):status===404?'Listing unavailable':'Could not check the venue';
  const content=event?directions(event):status===404?
    '<p>The Melbourne listing is currently unavailable. Check SHOWDOWN before travelling.</p>':
    '<p>Check your connection before trying again.</p><a href="/directions">Try again</a>';
  return new Response(`<!doctype html>
<html lang="en-AU"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} | SHOWDOWN Melbourne</title>
<style>
body{margin:0;color:white;background:black;font:1.125rem/1.5 system-ui}
main{max-width:32rem;margin:auto;padding:clamp(1rem,6vw,4rem);overflow-wrap:anywhere}
h1,h2{line-height:1.15}strong{letter-spacing:.1em}
nav{display:flex;flex-wrap:wrap;gap:.75rem}
a{display:inline-block;max-width:100%;box-sizing:border-box;color:inherit;font-weight:700;padding:.8rem 0}
nav a{color:black;background:white;padding-inline:1rem}
a:focus-visible{outline:3px solid white;outline-offset:3px}
</style></head><body><main><strong>SHOWDOWN Melbourne</strong>
<h1>${title}</h1>${content}
<p><a href="/">Back to SHOWDOWN</a></p></main></body></html>`,{status,headers});
}
