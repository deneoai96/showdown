(() => {
  'use strict';
  const $ = s => document.querySelector(s);
  const all = s => [...document.querySelectorAll(s)];
  const root = document.documentElement;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const fine = matchMedia('(pointer:fine)');
  const hero = $('#home'), header = $('#header'), menu = $('#menu');
  if (!hero) return;
  const start = Date.parse(hero.dataset.start), end = Date.parse(hero.dataset.end);
  const digits = all('.units b');
  function tick() {
    const now = Date.now();
    const status = now >= end ? 'ended' : now >= start ? 'live' : 'upcoming';
    if(root.dataset.status !== status) {
      root.dataset.status = status;
      $('#edition').textContent = {ended:'Past event', live:'On now', upcoming:'Next event'}[status];
      $('#clockTitle').textContent = {ended:'Event finished',live:'Time remaining',upcoming:'Doors open in'}[status];
      $('.clock').setAttribute('aria-label',$('#clockTitle').textContent);
      all('.tickets span').forEach(label=>label.textContent=status==='ended'?'Event listing':'Get tickets');
    }
    const left = Math.ceil(Math.max(0,(status==='live'?end:start)-now)/1000);
    [Math.floor(left/86400),Math.floor(left/3600)%24,Math.floor(left/60)%60,left%60].forEach((value,i) => {
      const text = String(value).padStart(2,'0');
      if(digits[i].textContent !== text) digits[i].textContent=text;
    });
  }
  tick();
  const countdown=setInterval(()=>{if(!document.hidden)tick()},1000);
  function toggleMenu(open) {
    menu.setAttribute('aria-expanded',String(open));
    menu.setAttribute('aria-label',open?'Close menu':'Open menu');
    header.classList.toggle('open',open);
    if(open) $('#nav a').focus({preventScroll:true});
  }
  menu.addEventListener('click',()=>toggleMenu(!header.classList.contains('open')));
  document.addEventListener('click',e=>{
    const action=e.target.closest('a,button,summary');
    if(action && !motion.matches && !fine.matches && typeof navigator.vibrate==='function'){
      try{navigator.vibrate(10)}catch{}
    }
    if(header.classList.contains('open')&&!menu.contains(e.target))toggleMenu(false);
  });
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&header.classList.contains('open')) {toggleMenu(false);menu.focus()}
  });
  header.addEventListener('focusout',e=>{
    if(e.relatedTarget && !header.contains(e.relatedTarget))toggleMenu(false);
  });
  matchMedia('(max-width:800px)').addEventListener('change',()=>toggleMenu(false));
  if('IntersectionObserver' in window) {
    const reveal = new IntersectionObserver(rows=>{
      rows.forEach(({target,isIntersecting})=>{
        if(isIntersecting){target.classList.add('visible');reveal.unobserve(target)}
      });
    },{rootMargin:'0px 0px -4% 0px'});
    all('.reveal').forEach(el=>reveal.observe(el));
    root.classList.add('enhanced');
  }
  const links=all('nav a'), sections=links.map(a=>$(a.hash));
  let frame=0, x=0,y=0,tx=0,ty=0;
  const request=()=>{if(!frame)frame=requestAnimationFrame(paint)};
  function paint() {
    frame=0;
    header.classList.toggle('solid',scrollY>40);
    const active=sections.findLastIndex(s=>s.getBoundingClientRect().top<innerHeight*.39);
    links.forEach((el,i)=>{
      if(i===active) el.setAttribute('aria-current','location');
      else el.removeAttribute('aria-current');
    });
    if(motion.matches)return;
    const scroll=Math.max(0,Math.min(scrollY/hero.offsetHeight,1));
    if(scrollY<hero.offsetHeight+150){
      x+=(tx-x)*.13; y+=(ty-y)*.13;
      hero.style.setProperty('--scroll',scroll);
      hero.style.setProperty('--drift',Math.round(scroll*hero.offsetHeight*.23)+'px');
      hero.style.setProperty('--x',x.toFixed(4)); hero.style.setProperty('--y',y.toFixed(4));
      if(Math.abs(tx-x)+Math.abs(ty-y)>.003)request();
    }
  }
  hero.addEventListener('pointermove',e=>{
    if(!fine.matches || motion.matches)return;
    tx=e.clientX/innerWidth*2-1;ty=e.clientY/innerHeight*2-1;request();
  });
  hero.addEventListener('pointerleave',()=>{tx=ty=0;request()});
  window.addEventListener('scroll',request,{passive:true});
  window.addEventListener('resize',request);
  motion.addEventListener('change',()=>{
    hero.removeAttribute('style');request();
  });
  request();

  // Keep directions during connection failures. Only a matching unpublished
  // snapshot can retire a previously opened page, including a restored tab.
  const notice=$('#listing-notice');
  let checking=false;
  async function refreshListing() {
    if (!notice?.hidden || document.hidden || checking || location.protocol==='file:') return;
    checking=true;
    const controller=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),8000);
    try {
      const response=await fetch('/event.json',{cache:'no-store',redirect:'error',signal:controller.signal});
      if (response.status!==200 || !response.headers.get('content-type')?.includes('application/json')) return;
      const current=await response.json();
      if(current?.slug!==$('#lineup').dataset.event || current.published!==false) return;
      clearInterval(countdown);
      all('a[href^="https://ra.co/"],.calendar').forEach(link=>link.removeAttribute('href'));
      all('#header,.skip,main > section:not(#listing-notice):not(#interest),footer').forEach(node=>{node.hidden=true});
      document.title='SHOWDOWN Melbourne | Listing unavailable';
      root.classList.remove('enhanced');
      notice.hidden=false;
      if (!$('#interest').contains(document.activeElement)) notice.focus();
    } catch {
      // A timeout, offline device or unreadable response does not withdraw a listing.
    } finally {
      clearTimeout(timeout);
      checking=false;
    }
  }
  document.addEventListener('visibilitychange',()=>{
    if(!document.hidden && notice?.hidden) {tick();refreshListing()}
  });
  window.addEventListener('pageshow',refreshListing);
  window.addEventListener('online',refreshListing);
  if(location.protocol!=='file:') setInterval(refreshListing,300000);
})();

(() => {
  'use strict';
  const $ = s => document.querySelector(s);
  const form = $('#interest-form');
  if (!form) return;
  const fields = form.elements;
  const fieldset = form.querySelector('fieldset');
  const submitLabel = form.querySelector('button[type="submit"] span');
  const status = $('#interest-status');
  const success = $('#interest-success');
  const checks = {
    artist_name: input => input.value.trim() ? '' : 'Enter your artist name.',
    city: input => input.value.trim() ? '' : 'Enter your city.',
    email: input => input.validity.valid && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.value.trim())
      ? '' : 'Enter a valid email address, such as dj@example.com.',
    consent: input => input.checked ? '' : 'Tick the box to agree before registering.'
  };
  function validateField(input) {
    const message = checks[input.name](input);
    document.getElementById(input.getAttribute('aria-describedby')).textContent = message;
    if(message) input.setAttribute('aria-invalid','true');
    else input.removeAttribute('aria-invalid');
    return !message;
  }
  for(const name of Object.keys(checks)) {
    const input = fields.namedItem(name);
    input.addEventListener('input',()=>{
      if(input.hasAttribute('aria-invalid')) validateField(input);
      if(!fieldset.disabled) status.textContent = '';
    });
  }
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    if(fieldset.disabled || form.hidden) return;
    const invalid = Object.keys(checks).map(name=>fields.namedItem(name)).filter(input=>!validateField(input));
    if(invalid.length) {
      status.textContent = 'Check the highlighted fields before registering.';
      invalid[0].focus();
      return;
    }
    const data = {
      artist_name:fields.artist_name.value.trim(),
      email:fields.email.value.trim(),
      city:fields.city.value.trim(),
      consent:fields.consent.checked,
      website:fields.website.value
    };
    const controller = new AbortController();
    const timeout = setTimeout(()=>controller.abort(),12000);
    fieldset.disabled = true;
    form.setAttribute('aria-busy','true');
    submitLabel.textContent = 'Registering…';
    status.textContent = 'Sending your details…';
    try {
      const response = await fetch('/api/interest',{
        method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json'},
        body:JSON.stringify(data),signal:controller.signal,redirect:'error'
      });
      if(response.status===429) {
        status.textContent = 'Too many attempts. Please wait a few minutes and try again.';
        return;
      }
      if(response.status===400 || response.status===422) {
        status.textContent = 'Check your artist name, city and email address, then try again.';
        return;
      }
      if(!response.ok || (await response.json())?.ok!==true) throw new Error('Unconfirmed');
      form.reset();
      form.hidden = true;
      status.textContent = '';
      success.hidden = false;
      success.focus();
    } catch {
      status.textContent = controller.signal.aborted
        ? 'The request timed out. Please check your connection and try again.'
        : 'We couldn’t confirm your registration. Please try again.';
    } finally {
      clearTimeout(timeout);
      fieldset.disabled = false;
      form.removeAttribute('aria-busy');
      submitLabel.textContent = 'Register interest';
      const bottom = form.getBoundingClientRect().bottom;
      if(!form.hidden && bottom > 72 && bottom <= innerHeight) status.scrollIntoView({block:'nearest'});
    }
  });
  form.hidden = false;
})();

(() => {
  'use strict';
  const section = document.getElementById('lineup');
  if (!section) return;
  const find = selector => section.querySelector(selector);
  const items = [...section.querySelectorAll('.dj')];
  const search = find('#dj-search'), filter = find('#saved-only');
  const empty = find('#dj-empty'), note = find('#save-note');
  const fallback = find('#dj-copy'), link = find('#dj-url');
  const storageKey = 'showdown.saved.' + section.dataset.event;
  const known = new Set(items.map(item => item.id));
  function bookmarks() {
    try {
      const ids = JSON.parse(localStorage.getItem(storageKey));
      return new Set(Array.isArray(ids) ? ids.filter(id => known.has(id)) : []);
    } catch { return new Set(); }
  }
  let saved = bookmarks(), onlySaved = false, timer, lastShare;
  const normalise = text => text.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu,'');
  const name = item => item.querySelector('.dj-name').textContent;
  const handles = new Map(items.map(item => [
    item, item.querySelector('a.instagram')?.pathname.split('/')[1] || ''
  ]));
  function feedback(text) {
    clearTimeout(timer);
    const message = find('#dj-message');
    message.textContent = text;
    timer = setTimeout(()=>{ message.textContent = ''; },2400);
  }
  function update() {
    let count=0;
    const query=normalise(search.value);
    const handleQuery=search.value.trim().toLowerCase();
    for (const item of items) {
      const active=saved.has(item.id);
      const save=item.querySelector('.save-dj');
      save.setAttribute('aria-pressed',String(active));
      save.title=active?'Remove from saved':'Save DJ';
      const handle=handles.get(item);
      const match=handleQuery.startsWith('@')
        ? handle.startsWith(handleQuery.slice(1)) && !!handle
        : normalise(name(item)).includes(query) || normalise(handle).includes(query);
      item.hidden=(onlySaved && !active) || !match;
      if (!item.hidden) count++;
    }
    filter.setAttribute('aria-pressed',String(onlySaved));
    filter.querySelector('span').textContent=String(saved.size);
    empty.hidden=count!==0;
    empty.querySelector('p').textContent=onlySaved && !saved.size
      ? 'No saved DJs yet. Tap a bookmark beside a name to save it.'
      : onlySaved ? 'No saved DJs match your search.' : 'No DJs match your search.';
    find('#dj-results').textContent=count+(count===1?' DJ':' DJs')+' shown';
  }
  const reset=()=>{ search.value=''; onlySaved=false; update(); };
  async function share(item, button) {
    const url='https://showdownaus.com/#'+item.id;
    const title=name(item)+' at SHOWDOWN Melbourne';
    fallback.hidden=true;
    if (navigator.share) {
      try { await navigator.share({title,text:title,url}); return; }
      catch (error) { if (error.name==='AbortError') return; }
    }
    try {
      await navigator.clipboard.writeText(url);
      feedback('Link copied for '+name(item));
    } catch {
      lastShare=button;
      link.value=url;
      fallback.hidden=false;
      link.focus();
      link.select();
    }
  }
  const closeCopy=()=>{ fallback.hidden=true; lastShare?.focus(); };
  fallback.querySelector('button').addEventListener('click',closeCopy);
  fallback.addEventListener('keydown',e=>{ if(e.key==='Escape') closeCopy(); });
  find('#dj-list').addEventListener('click',e=>{
    const button=e.target.closest('button');
    if (!button) return;
    const item=button.closest('.dj');
    if (button.classList.contains('share-dj')) return share(item,button);
    const remove=saved.has(item.id);
    if (remove) saved.delete(item.id);
    else saved.add(item.id);
    try { localStorage.setItem(storageKey,JSON.stringify([...saved])); }
    catch { note.textContent='Bookmarks are temporary because this browser blocks storage.'; }
    update();
    if (item.hidden) filter.focus({preventScroll:true});
    feedback(remove?'Removed '+name(item)+' from saved':name(item)+' saved');
  });
  search.addEventListener('input',update);
  filter.addEventListener('click',()=>{ onlySaved=!onlySaved; update(); });
  empty.querySelector('button').addEventListener('click',()=>{ reset(); search.focus(); });
  window.addEventListener('storage',e=>{
    if (e.key===null || e.key===storageKey) { saved=bookmarks(); update(); }
  });
  function visit() {
    const id=location.hash.slice(1);
    if (!known.has(id)) return;
    reset();
    const item=document.getElementById(id);
    item.scrollIntoView({block:'center',behavior:'instant'});
    item.focus({preventScroll:true});
  }
  find('.lineup-tools').hidden=false;
  section.querySelectorAll('.dj button').forEach(b=>{ b.hidden=false; });
  note.hidden=false;
  window.addEventListener('hashchange',visit);
  update();
  if (known.has(location.hash.slice(1))) {
    visit();
    document.fonts.ready.then(visit);
  }
})();

(() => {
  'use strict';
  const venue=document.querySelector('#venue');
  if (!venue) return;
  const find=selector=>venue.querySelector(selector);
  const travel=find('#travel'), apple=find('#apple-maps'), google=find('#google-maps');
  const preview=find('.venue-preview');
  const copy=find('#copy-address'), notice=find('#address-status');
  const manual=find('#manual-address'), input=find('#address-value'), next=find('#continue-ride');
  const address=find('#venue-address').textContent.trim();
  const didi=find('#venue-didi');
  let timer;
  function updateDirections() {
    const choice=find('input[name="travel"]:checked');
    const a=new URL(apple.href), g=new URL(google.href);
    a.searchParams.set('dirflg',choice.dataset.flag);
    g.searchParams.set('travelmode',choice.value);
    apple.href=a.href;
    if (preview) preview.href=a.href;
    google.href=g.href;
  }
  travel.addEventListener('change',updateDirections);
  window.addEventListener('pageshow',updateDirections);
  updateDirections();
  travel.hidden=false;
  copy.hidden=false;
  find('#ride-hint').hidden=false;
  if (!/iPhone|iPad|iPod|Android/i.test(navigator.userAgent) &&
      !(navigator.platform==='MacIntel' && navigator.maxTouchPoints>1)) {
    didi.href='https://web.didiglobal.com/au/rider/';
  }
  async function copyDestination(ride) {
    clearTimeout(timer);
    manual.hidden=true;
    notice.textContent='';
    const label=copy.querySelector('span');
    label.textContent='Copy address';
    try {
      await navigator.clipboard.writeText(address);
    } catch {
      manual.hidden=false;
      next.hidden=!ride;
      if (ride) {
        next.href=ride.href;
        next.textContent='Open '+ride.textContent.trim();
      }
      input.focus();
      input.select();
      notice.textContent='Automatic copying unavailable. Copy the selected address.';
      return;
    }
    label.textContent='Address copied';
    notice.textContent='Address copied';
    timer=setTimeout(()=>{ label.textContent='Copy address'; notice.textContent=''; },2400);
    if (ride) window.location.assign(ride.href);
  }
  copy.addEventListener('click',()=>copyDestination());
  for (const ride of venue.querySelectorAll('[data-copy-first]')) {
    ride.addEventListener('click',event=>{
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      event.preventDefault();
      copyDestination(ride);
    });
  }
})();
