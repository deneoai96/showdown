(() => {
  'use strict';
  const $ = s => document.querySelector(s);
  const all = s => [...document.querySelectorAll(s)];
  const root = document.documentElement;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const fine = matchMedia('(pointer:fine)');
  const hero = $('#home'), header = $('#header'), menu = $('#menu');
  if (!hero) return;
  let start = Date.parse(hero.dataset.start), end = Date.parse(hero.dataset.end);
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

  // Keep the address during connection failures. Only a matching unpublished
  // snapshot can retire a previously opened page, including a restored tab.
  function validInstant(value) {
    if (typeof value!=='string') return false;
    const match=/^(\d{4}-\d\d-\d\d)T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(value);
    return !!match && Number.isFinite(Date.parse(value)) &&
      new Date(match[1]+'T00:00:00Z').toISOString().slice(0,10)===match[1];
  }
  // Only time and location may change in an open Melbourne tab. Other
  // releases require the new page, never a partial or redirected checkout.
  function applyListing(row) {
    if (row.city!=='Melbourne' || row.ticket_url!=='https://ra.co/events/2581346' ||
        row.contestant_count!==25 || row.round_count!==5 ||
        ![row.venue,row.address].every(s=>typeof s==='string' && s.trim() && s.length<180 &&
          !/[\u0000-\u001f\u007f-\u009f\ud800-\udfff\u{2014}\u2028-\u202e\u2066-\u2069]/u.test(s)) ||
        !validInstant(row.starts_at) || !validInstant(row.ends_at)) return false;
    const from=Date.parse(row.starts_at), to=Date.parse(row.ends_at);
    if (from>=to) return false;
    const moved=row.venue!==$('.venue-jump').textContent || row.address!==$('#venue-address').textContent;
    const verified=()=>document.dispatchEvent(new CustomEvent('listingverified',{detail:row}));
    if (!moved && start===from && end===to) {
      verified();
      return true;
    }

    const format=(instant,options)=>new Intl.DateTimeFormat('en-AU',{
      ...options,timeZone:'Australia/Melbourne'
    }).format(instant).replaceAll(',','');
    const date=(instant,size='long')=>format(instant,{weekday:size,day:'numeric',month:size,year:'numeric'});
    const time=instant=>format(instant,{hour:'numeric',minute:'2-digit',hour12:true})
      .replace(':00','').replace(/\s/g,'').toLowerCase();
    const day=date(from), opens=time(from), closes=time(to);
    const hours=document.createElement('small');
    hours.textContent=opens+' \u2013 '+closes+' \u00b7 Melbourne time';
    $('#event-when').replaceChildren(day,hours);
    $('#event-finish').textContent='Doors open at '+opens+' on '+day+
      '. The event is scheduled to finish at '+closes+' on '+date(to)+', Melbourne time.';
    $('.when').replaceChildren(date(from,'short'),document.createElement('i'),row.venue);
    $('.venue-jump').textContent=row.venue;
    verified();
    add.href=calendarURL(row);
    start=from;
    end=to;
    hero.dataset.start=row.starts_at;
    hero.dataset.end=row.ends_at;
    tick();
    document.title='SHOWDOWN Championship Melbourne | '+day;
    // Page metadata from the previous build must not advertise the old details.
    const description=day+' at '+row.venue+', Melbourne. Register interest for the next SHOWDOWN.';
    all('meta[name="description"],meta[property="og:description"]').forEach(meta=>meta.content=description);
    $('script[type="application/ld+json"]')?.remove();
    $('#event-update').textContent='Event details updated. '+row.venue+', '+row.address+
      '. '+day+' at '+opens+' to '+date(to)+' at '+closes+' Melbourne time. Check any saved calendar entry.';
    return true;
  }
  const notice=$('#listing-notice');
  // Reuse the listing poll, including any queued reconnect check. A click
  // must get a response from a request started after that click.
  const add=$('.calendar'), feedback=$('#calendar-status');
  const calendarURL=row=>'data:text/calendar;charset=utf-8,'+encodeURIComponent(calendar(row));
  let calendarRequest;
  function finishCalendar(message='') {
    clearTimeout(calendarRequest?.timeout);
    calendarRequest=null;
    add.removeAttribute('aria-busy');
    feedback.textContent=message;
  }
  function cancelCalendar() {
    if (calendarRequest) finishCalendar();
  }
  add.addEventListener('click',event=>{
    if (location.protocol==='file:' || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (calendarRequest || !notice.hidden || document.hidden || Date.now()>=end) return;
    calendarRequest={href:add.href};
    calendarRequest.timeout=setTimeout(()=>finishCalendar('The check timed out. Try Add to calendar again.'),10000);
    add.setAttribute('aria-busy','true');
    feedback.textContent='Checking event details...';
    refreshListing();
  });
  document.addEventListener('keydown',event=>{
    if (event.key==='Escape' || event.key==='Tab') cancelCalendar();
  });
  for (const type of ['focusin','pointerdown','click']) {
    document.addEventListener(type,event=>{
      if (calendarRequest && !add.contains(event.target)) cancelCalendar();
    },true);
  }
  for (const type of ['pagehide','hashchange','popstate']) window.addEventListener(type,cancelCalendar);
  document.addEventListener('visibilitychange',()=>{
    if (document.hidden) cancelCalendar();
  });
  window.addEventListener('offline',()=>{
    if (calendarRequest) finishCalendar('You are offline. Reconnect and try Add to calendar again.');
  });
  $('#lineup').addEventListener('listingwithdrawn',cancelCalendar);

  function deliverCalendar(request,row) {
    if (!request || request!==calendarRequest) return;
    if (document.hidden || !notice.hidden || Date.now()>=end) return cancelCalendar();
    if (row && request.poster===undefined) {
      request.row=row;
      return;
    }
    if (!row || !request.poster) return finishCalendar('Could not confirm the event. Check your connection and try Add to calendar again.');
    if (request.href!==add.href) {
      return finishCalendar('Details changed. Review the date and venue, then choose Add to calendar again.');
    }
    // Never save an old build's file or a Pages HTML fallback as an event.
    const download=document.createElement('a');
    download.download=add.download;
    download.href=calendarURL(row);
    finishCalendar();
    download.click();
  }

  let checking=false, pending=false, poll, failures=0;
  // Either the event snapshot or a confirmed whole-event withdrawal from
  // the poster can retire this tab. Check again loads a fresh page.
  function retireListing() {
    if (!notice?.hidden) return;
    clearTimeout(poll);
    clearInterval(countdown);
    all('a[data-ticket-url],a[href^="https://ra.co/"],.calendar').forEach(link=>link.removeAttribute('href'));
    all('a[data-ticket-url]').forEach(link=>link.setAttribute('aria-disabled','true'));
    all('#header,.skip,main > section:not(#listing-notice):not(#interest),footer').forEach(node=>{node.hidden=true});
    $('#lineup').dispatchEvent(new Event('listingwithdrawn'));
    $('script[type="application/ld+json"]')?.remove();
    all('meta[name="description"],meta[property="og:description"]').forEach(meta=>meta.remove());
    document.title='SHOWDOWN Melbourne | Listing unavailable';
    root.classList.remove('enhanced');
    notice.hidden=false;
    if (!$('#interest').contains(document.activeElement)) notice.focus();
  }
  $('#lineup').addEventListener('eventwithdrawn',retireListing);
  let venueEpoch=0;
  function pauseVenue(message='Checking the venue address...') {
    if (notice?.hidden && location.protocol!=='file:') {
      ++venueEpoch;
      document.dispatchEvent(new CustomEvent('venuecheck',{detail:message}));
    }
  }
  const savedAddress='Saved address. Check the venue before travelling.';
  async function refreshListing() {
    if (!notice?.hidden || document.hidden || location.protocol==='file:') return;
    // Coalesce returns and reconnects without dropping the last signal or
    // cancelling an in-flight response that may confirm withdrawal.
    if (checking) { pending=true; return; }
    clearTimeout(poll);
    checking=true;
    const epoch=venueEpoch;
    const request=calendarRequest;
    if (request) {
      // Backstage can withdraw the event ahead of the static snapshot.
      // A queued reconnect must renew both checks, even if one just passed.
      request.row=null;
      request.poster=undefined;
      $('#lineup').dispatchEvent(new CustomEvent('calendarcheck',{detail:ok=>{
        if (request!==calendarRequest) return;
        request.poster=ok;
        if (!ok || request.row) deliverCalendar(request,request.row);
      }}));
    }
    let confirmed=false, verified;
    const controller=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),8000);
    try {
      const response=await fetch('/event.json',{cache:'no-store',redirect:'error',credentials:'omit',signal:controller.signal});
      const type=response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
      if (response.status!==200 || type!=='application/json') return;
      const current=await response.json();
      if(!notice.hidden || current?.slug!==$('#lineup').dataset.event || typeof current.published!=='boolean') return;
      if(current.published) {
        // A response from before a disconnect or queued refresh cannot restore links.
        // Still honour a matching withdrawal immediately.
        if (pending || document.hidden || epoch!==venueEpoch) return;
        confirmed=applyListing(current);
        if (confirmed) verified=current;
        return;
      }
      confirmed=true;
      retireListing();
    } catch {
      // A timeout, offline device or unreadable response does not withdraw a listing.
    } finally {
      clearTimeout(timeout);
      checking=false;
      failures=confirmed ? 0 : failures+1;
      const again=pending;
      pending=false;
      if (!confirmed && !again && epoch===venueEpoch && !document.hidden) pauseVenue(savedAddress);
      if (!again) deliverCalendar(request,verified);
      if (notice.hidden && !document.hidden) {
        if (again) refreshListing();
        else {
          // Briefly retry a failed check, then resume normal polling.
          const delay=failures===1 ? 15000 : failures===2 ? 60000 : 300000;
          poll=setTimeout(refreshListing,delay);
        }
      }
    }
  }
  document.addEventListener('visibilitychange',()=>{
    if (document.hidden) pauseVenue();
    else if (notice?.hidden) {tick();refreshListing()}
  });
  window.addEventListener('pagehide',()=>pauseVenue());
  window.addEventListener('offline',()=>pauseVenue(savedAddress));
  for (const type of ['pageshow','online']) {
    window.addEventListener(type,()=>{pauseVenue();refreshListing()});
  }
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
  let items = [];
  const list = find('#dj-list'), tools = find('.lineup-tools');
  const status = find('#lineup-status'), guest = find('#guest-lineup'), retry = find('#retry-lineup');
  const search = find('#dj-search'), filter = find('#saved-only');
  const empty = find('#dj-empty'), note = find('#save-note');
  const fallback = find('#dj-copy'), link = find('#dj-url');
  const picks=createBookmarks(section.dataset.event);
  const defaultNote=note.textContent;
  const known = new Set(items.map(item => item.id));
  let onlySaved = false, timer, lastShare;
  let checkingPoster = false, recheckPoster = false;
  let release = 0, hiddenRevision = -1, generation = 0, interval, initial = true;
  const identity = publicRevisionIdentity();
  const normalise = text => text.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu,'');
  const name = item => item.querySelector('.dj-name').textContent;
  const legend = find('.profile-key');
  function updateLegend() {
    for (const key of ['instagram','soundcloud']) {
      const label=legend.querySelector('.'+key);
      const count=list.querySelectorAll('a.'+key).length;
      label.querySelector('b').textContent=String(count);
      label.hidden=!count;
    }
    legend.hidden=!legend.querySelector('span:not([hidden])');
  }
  function feedback(text) {
    clearTimeout(timer);
    const message = find('#dj-message');
    message.textContent = text;
    timer = setTimeout(()=>{ message.textContent = ''; },2400);
  }
  function update() {
    if (!items.length) return;
    let count=0, savedCount=0;
    note.textContent=picks.temporary ? 'Bookmark changes are temporary while browser storage is unavailable.' : defaultNote;
    const query=normalise(search.value);
    const handleQuery=search.value.trim().toLowerCase();
    for (const item of items) {
      const active=picks.has(item.id);
      if (active) savedCount++;
      const save=item.querySelector('.save-dj');
      save.setAttribute('aria-pressed',String(active));
      save.title=active?'Remove from saved':'Save DJ';
      const handle=item.querySelector('a.instagram')?.pathname.split('/')[1] || '';
      const match=handleQuery.startsWith('@')
        ? handle.startsWith(handleQuery.slice(1)) && !!handle
        : normalise(name(item)).includes(query) || normalise(handle).includes(query);
      item.hidden=(onlySaved && !active) || !match;
      if (!item.hidden) count++;
    }
    guest.href=onlySaved?'/lineup/?view=saved':'/lineup/';
    guest.textContent=onlySaved?'Open My night':'Explore artist profiles';
    if (lastShare?.item.hidden) {
      const moveFocus=fallback.contains(document.activeElement) || lastShare.item.contains(document.activeElement);
      dismissShare();
      if (moveFocus) filter.focus({preventScroll:true});
    }
    filter.setAttribute('aria-pressed',String(onlySaved));
    filter.querySelector('span').textContent=String(savedCount);
    empty.hidden=count!==0;
    empty.querySelector('p').textContent=onlySaved && !savedCount
      ? 'No saved DJs yet. Tap a bookmark beside a name to save it.'
      : onlySaved ? 'No saved DJs match your search.' : 'No DJs match your search.';
    find('#dj-results').textContent=count+(count===1?' DJ':' DJs')+' shown';
  }
  const reset=()=>{ search.value=''; onlySaved=false; update(); };
  function dismissShare() {
    lastShare=null;
    fallback.hidden=true;
    link.value='';
  }
  async function share(item, button) {
    dismissShare();
    clearTimeout(timer);
    find('#dj-message').textContent='';
    // A late share or clipboard reply belongs only to this exact interaction.
    const attempt=lastShare={button,item};
    const current=()=>lastShare===attempt && button.isConnected && !item.hidden &&
      !section.hidden && !document.hidden;
    const url='https://showdownaus.com/lineup/?artist='+item.id.slice(3);
    const title=name(item)+' at SHOWDOWN Melbourne';
    if (navigator.share) {
      try { await navigator.share({title,text:title,url}); return; }
      catch (error) { if (error.name==='AbortError') return; }
    }
    if (!current()) return;
    try {
      await navigator.clipboard.writeText(url);
      if (current()) feedback('Link copied for '+name(item));
    } catch {
      if (!current()) return;
      link.value=url;
      fallback.hidden=false;
      link.focus();
      link.select();
    }
  }
  function closeCopy() {
    const button=lastShare?.button;
    dismissShare();
    button?.focus();
  }
  // A guest may already be typing, viewing another card or leaving the page.
  document.addEventListener('focusin',event=>{
    if (lastShare && !lastShare.button.contains(event.target) && !fallback.contains(event.target)) dismissShare();
  });
  section.addEventListener('keydown',event=>{
    if (event.key==='Escape' && lastShare && fallback.hidden) dismissShare();
  });
  window.addEventListener('pagehide',dismissShare);
  window.addEventListener('hashchange',dismissShare);
  fallback.querySelector('button').addEventListener('click',closeCopy);
  fallback.addEventListener('keydown',e=>{ if(e.key==='Escape') closeCopy(); });
  find('#dj-list').addEventListener('click',async e=>{
    const button=e.target.closest('button');
    if (!button) return;
    const item=button.closest('.dj');
    if (button.classList.contains('share-dj')) return share(item,button);
    const remove=picks.has(item.id);
    await picks.set(item.id,!remove);
    if (section.hidden || !item.isConnected) return;
    update();
    if (item.hidden) filter.focus({preventScroll:true});
    const message=remove?'Removed '+name(item)+' from saved':name(item)+' saved';
    feedback(picks.temporary ? message+' in this tab only' : message);
  });
  search.addEventListener('input',()=>{ dismissShare(); update(); });
  filter.addEventListener('click',()=>{ dismissShare(); onlySaved=!onlySaved; update(); });
  empty.querySelector('button').addEventListener('click',()=>{ reset(); search.focus(); });
  window.addEventListener('storage',e=>{
    if (!section.hidden && picks.sync(e)) update();
  });
  window.addEventListener('pageshow',e=>{
    if (e.persisted && !section.hidden) { picks.sync(); update(); }
  });
  function visit() {
    const id=location.hash.slice(1);
    if (section.hidden || !known.has(id)) return;
    reset();
    const item=document.getElementById(id);
    item.scrollIntoView({block:'center',behavior:'instant'});
    item.focus({preventScroll:true});
  }

  // Preserve the original poster order and bookmark IDs, while each name opens
  // the full release-aware profile. A withdrawal must also clear any copy UI.
  function clear(message, canRetry) {
    const moveFocus=!section.hidden && section.contains(document.activeElement);
    items = [];
    known.clear();
    list.replaceChildren();
    updateLegend();
    dismissShare();
    guest.hidden = tools.hidden = empty.hidden = note.hidden = true;
    find('#dj-results').textContent = find('#dj-message').textContent = '';
    status.textContent = message;
    retry.hidden = !canRetry;
    if (moveFocus && !document.hidden) {
      status.tabIndex=-1;
      status.focus();
    }
  }
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  const profiles = {
    instagram_url: /^https:\/\/www\.instagram\.com\/(?!.*\.\.)([a-z0-9_](?:[a-z0-9_.]{0,28}[a-z0-9_])?)\/$/,
    soundcloud_url: /^https:\/\/soundcloud\.com\/([a-z0-9_-]{1,50})$/
  };
  const reserved = new Set(['accounts','direct','explore','p','reel','reels','stories','tv',
    'discover','search','stream','you','upload','settings','charts','messages','pages']);
  function show(data, withdrawn) {
    if (data?.schema_version!==1 || data.slug!==section.dataset.event ||
      !Number.isSafeInteger(data.revision) || data.revision<0 || !Array.isArray(data.artists)) throw Error();
    if (withdrawn!==null) {
      if (withdrawn!=='true' || data.published!==false || data.artists.length || data.revision<release) throw Error();
      section.dispatchEvent(new Event('eventwithdrawn'));
      return;
    }
    if (data.published===false && data.artists.length===0) {
      hiddenRevision=Math.max(hiddenRevision,data.revision);
      release=Math.max(release,data.revision);
      identity(release);
      return clear('The lineup isn’t public right now. Check back here for updates.',false);
    }
    if (data.published!==true || data.revision<1 || data.revision<release || data.revision<=hiddenRevision || data.artists.length!==25) throw Error();
    const ids=new Set(), names=new Set(), destinations=new Map();
    for (const artist of data.artists) {
      const {id,display_name:text}=artist;
      if (typeof id!=='string' || !uuid.test(id) || ids.has(id) || typeof text!=='string' ||
          text.trim()!==text || !text || text.length>80 || /[<>\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/u.test(text)) throw Error();
      const key=text.normalize('NFKC').replace(/\s+/gu,' ').toLowerCase();
      if (names.has(key)) throw Error();
      ids.add(id);
      names.add(key);
      for (const field of Object.keys(profiles)) {
        const url=artist[field];
        if(typeof url==='string')destinations.set(url,(destinations.get(url)||0)+1);
      }
    }
    // Compare the exact rendered poster projection. Invalid, reserved and
    // ambiguous outbound links are excluded by the same rules used to render.
    const cards=data.artists.map(artist=>{
      const card={id:artist.id,display_name:artist.display_name};
      for (const [field,pattern] of Object.entries(profiles)) {
        const url=artist[field];
        const match=typeof url==='string' && pattern.exec(url);
        if (match && !reserved.has(match[1]) && destinations.get(url)===1) card[field]=url;
      }
      return card;
    });
    if (!identity(data.revision,cards)) throw Error('Conflicting lineup revision');
    if (release===data.revision && items.length) return;
    release=data.revision;
    const fragment=document.createDocumentFragment();
    known.clear();
    items=cards.map(artist=>{
      const {id,display_name:text}=artist;
      const item=find('#dj-template').content.firstElementChild.cloneNode(true);
      item.id='dj-'+id;
      const profile=item.querySelector('.dj-name');
      profile.textContent=text;
      profile.href='/lineup/?artist='+id;
      // Display only approved, canonical and unambiguous profile destinations.
      for (const platform of ['Instagram','SoundCloud']) {
        const key=platform.toLowerCase();
        const anchor=item.querySelector('.dj-profile.'+key);
        const field=key+'_url', url=artist[field];
        if (!url) {
          anchor.remove();
          continue;
        }
        anchor.href=url;
        anchor.title=text+' on '+platform;
        anchor.setAttribute('aria-label',anchor.title+' (opens in a new tab)');
      }
      item.querySelector('.share-dj').setAttribute('aria-label','Share '+text);
      item.querySelector('.save-dj').setAttribute('aria-label','Save '+text);
      known.add(item.id);
      fragment.append(item);
      return item;
    });
    const returnTo=fallback.contains(document.activeElement) ? lastShare?.item.id :
      document.activeElement?.closest('.share-dj')?.closest('.dj')?.id;
    list.replaceChildren(fragment);
    updateLegend();
    picks.sync();
    retry.hidden=true;
    dismissShare();
    tools.hidden=note.hidden=guest.hidden=false;
    status.textContent='In poster order. Select a DJ to see their profile.';
    update();
    if (returnTo) {
      const card=document.getElementById(returnTo);
      (card && !card.hidden ? card.querySelector('.share-dj') : search).focus();
    } else if (document.activeElement===status) search.focus();
    if (initial && known.has(location.hash.slice(1))) {
      visit();
      document.fonts.ready.then(visit);
    }
    initial=false;
  }
  section.addEventListener('listingwithdrawn',()=>{
    // Discard any pending poster and stop lifecycle handlers for this tab.
    ++generation;
    checkingPoster=recheckPoster=false;
    clearTimeout(interval);
    clearTimeout(timer);
    guest.removeAttribute('href');
    clear('',false);
  },{once:true});
  function stop() {
    if (section.hidden) return;
    ++generation;
    checkingPoster=recheckPoster=false;
    retry.disabled=false;
    clearTimeout(interval);
    clear('Check the latest lineup online.',true);
  }
  let calendarCheck;
  section.addEventListener('calendarcheck',event=>{
    calendarCheck=event.detail;
    refresh();
  });
  async function refresh() {
    if (section.hidden) return;
    // A reconnect must not supersede an in-flight withdrawal. Process it
    // first, then use a single follow-up request for any queued refreshes.
    if (checkingPoster) { recheckPoster=true; return; }
    checkingPoster=true;
    const request=++generation;
    clearTimeout(interval);
    if (document.activeElement===retry) {
      status.tabIndex=-1;
      status.focus();
    }
    retry.disabled=true;
    const controller=new AbortController();
    let verified=false;
    const deadline=setTimeout(()=>controller.abort(),8500);
    try {
      const response=await fetch('/lineup.json',{cache:'no-store',redirect:'error',credentials:'omit',signal:controller.signal});
      const type=response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
      if (response.status!==200 || type!=='application/json') throw Error();
      const data=await response.json();
      if (request===generation) {
        show(data,response.headers.get('x-showdown-event-withdrawn'));
        verified=true;
      }
    } catch {
      if (request===generation) clear('The latest lineup couldn’t be confirmed. Event details are still available.',true);
    } finally {
      clearTimeout(deadline);
      if (request===generation) {
        checkingPoster=false;
        retry.disabled=false;
        const again=recheckPoster;
        recheckPoster=false;
        if (!again && calendarCheck) {
          const done=calendarCheck;
          calendarCheck=null;
          done(verified);
        }
        if (!document.hidden) {
          if (again) refresh();
          else interval=setTimeout(refresh,90000);
        }
      }
    }
  }
  if(location.protocol==='file:')return;
  window.addEventListener('hashchange',visit);
  window.addEventListener('online',refresh);
  window.addEventListener('offline',stop);
  window.addEventListener('pagehide',stop);
  window.addEventListener('pageshow',e=>{if(e.persisted)refresh();});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)clearTimeout(interval);else refresh();});
  retry.addEventListener('click',refresh);
  refresh();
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
  let address=find('#venue-address').textContent;
  const didi=find('#venue-didi');
  let timer;
  const uber=find('#venue-uber'), map=find('.venue-map'), hint=find('#ride-hint');
  const status=find('#venue-status'), fallback=find('#check-directions');
  const destinations=[apple,google,uber,didi,preview].filter(Boolean);
  const mobile=/iPhone|iPad|iPod|Android/i.test(navigator.userAgent) ||
    (navigator.platform==='MacIntel' && navigator.maxTouchPoints>1);
  const originalHint='Tap DiDi to copy the address, then paste it into your destination.';
  const label=find('.ride-label');
  let links;
  function suspend(message) {
    if (status) status.textContent=message;
    if (fallback) fallback.hidden=!message || location.protocol==='file:';
    // Repeated failed checks must not dismiss a manual address selection.
    if (links===null && message) return;
    const active=document.activeElement;
    if (destinations.includes(active) || travel.contains(active) || manual.contains(active) || active===cancelRide) {
      copy.focus({preventScroll:true});
    }
    links=null;
    cancelCopy();
    clearTimeout(timer);
    notice.textContent='';
    copy.querySelector('span').textContent='Copy address';
    destinations.forEach(link=>{
      link.removeAttribute('href');
      link.setAttribute('aria-disabled','true');
    });
    next.removeAttribute('href');
    next.hidden=manual.hidden=travel.hidden=hint.hidden=label.hidden=true;
    if (map) map.hidden=true;
  }
  function updateDirections() {
    if (!links) return;
    const choice=find('input[name="travel"]:checked');
    const a=new URL(links.apple), g=new URL(links.google);
    a.searchParams.set('dirflg',choice.dataset.flag);
    g.searchParams.set('travelmode',choice.value);
    apple.href=a.href;
    google.href=g.href;
    if (preview && links.pinned) preview.href=a.href;
  }
  function activate({detail:row}) {
    if (retired() || document.hidden) return;
    const name=find('.venue-details strong');
    if (links && name.textContent===row.venue && address===row.address) return;
    const focusFallback=fallback && document.activeElement===fallback;
    suspend('');
    name.textContent=row.venue;
    address=input.value=find('#venue-address').textContent=row.address;
    // Generate from the checked row. Cached HTML may describe an older pin.
    links=venueLinks(row);
    if (map) map.hidden=!links.pinned;
    uber.href=links.uber;
    uber.toggleAttribute('data-copy-first',!links.pinned);
    didi.href=mobile?links.didi:'https://web.didiglobal.com/au/rider/';
    hint.textContent=links.pinned ? originalHint : 'Tap a ride app to copy the address, then paste it into your destination.';
    label.hidden=hint.hidden=travel.hidden=false;
    updateDirections();
    destinations.forEach(link=>{
      if (link.hasAttribute('href')) link.removeAttribute('aria-disabled');
    });
    if (status) status.textContent='Get directions or open a ride app.';
    if (focusFallback) apple.focus({preventScroll:true});
  }
  document.addEventListener('listingverified',activate);
  document.addEventListener('venuecheck',({detail})=>suspend(detail));
  document.querySelector('#lineup').addEventListener('listingwithdrawn',()=>{
    suspend('');
    copy.hidden=true;
    fallback?.removeAttribute('href');
  });
  travel.addEventListener('change',updateDirections);
  const retired=()=>document.querySelector('#listing-notice')?.hidden===false;
  const nativeClick=e=>e.button>0 || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey;
  const cancelRide=find('#cancel-ride'), rideHint=find('#ride-hint');
  const copyLimit=8000;
  let pendingCopy;
  // Clipboard writes cannot be recalled. Only the current request may open
  // a ride app or move focus to the manual address.
  function cancelCopy() {
    if (!pendingCopy) return;
    clearTimeout(pendingCopy.timeout);
    clearTimeout(pendingCopy.delay);
    if (!cancelRide.hidden) rideHint.textContent=pendingCopy.hint;
    cancelRide.hidden=true;
    pendingCopy.control.removeAttribute('aria-busy');
    pendingCopy=null;
    notice.textContent='';
  }
  // A permission prompt may blur the window. Cancel on explicit changes of
  // intent instead. One set of listeners serves every attempt.
  function otherAction(e) {
    if (!pendingCopy) return;
    const {control}=pendingCopy;
    if (cancelRide.contains(e.target)) {
      if (e.type==='pointerdown' || e.type==='click') {
        e.preventDefault();
        cancelCopy();
        control.focus({preventScroll:true});
      }
    } else if (!control.contains(e.target) || nativeClick(e)) cancelCopy();
  }
  for (const type of ['pointerdown','focusin','click','auxclick']) {
    document.addEventListener(type,otherAction,true);
  }
  document.addEventListener('keydown',e=>{
    if (e.key==='Escape' || e.key==='Tab') cancelCopy();
  },true);
  document.addEventListener('visibilitychange',()=>{
    if (document.hidden) cancelCopy();
  });
  for (const type of ['pagehide','popstate','hashchange','offline']) {
    window.addEventListener(type,cancelCopy);
  }
  travel.addEventListener('change',cancelCopy);

  async function copyDestination(ride) {
    const control=ride || copy;
    if ((ride && !links) || document.hidden || retired() || pendingCopy?.control===control) return;
    cancelCopy();
    clearTimeout(timer);
    manual.hidden=next.hidden=true;
    next.removeAttribute('href');
    const label=copy.querySelector('span');
    label.textContent='Copy address';
    const request={control,address,href:ride?.href};
    const deadline=performance.now()+copyLimit;
    pendingCopy=request;
    control.setAttribute('aria-busy','true');
    notice.textContent='Copying address...';
    if (ride) request.delay=setTimeout(()=>{
      request.hint=rideHint.textContent;
      rideHint.textContent='Copying the venue address...';
      cancelRide.textContent='Cancel opening '+ride.textContent.trim();
      cancelRide.hidden=false;
    },400);

    function finish(copied) {
      if (pendingCopy!==request) return;
      cancelCopy();
      if ((ride && !links) || document.hidden || retired() || !control.isConnected ||
          address!==request.address || ride?.href!==request.href) return;
      if (copied && performance.now()<deadline) {
        label.textContent='Address copied';
        notice.textContent='Address copied';
        timer=setTimeout(()=>{ label.textContent='Copy address'; notice.textContent=''; },2400);
        if (ride) window.location.assign(request.href);
        return;
      }
      manual.hidden=false;
      next.hidden=!ride;
      if (ride) {
        next.href=request.href;
        next.textContent='Open '+ride.textContent.trim();
      }
      input.focus();
      input.select();
      notice.textContent='Automatic copying unavailable. Copy the selected address.';
    }
    // A stalled permission prompt must not lead to an unbounded redirect.
    request.timeout=setTimeout(()=>finish(false),copyLimit);
    try {
      await navigator.clipboard.writeText(request.address);
    } catch {
      finish(false);
      return;
    }
    finish(true);
  }
  copy.hidden=false;
  suspend(location.protocol==='file:'?'Saved address. Check the venue before travelling.':'Checking the venue address...');
  copy.addEventListener('click',()=>copyDestination());
  for (const ride of [uber,didi]) {
    ride.addEventListener('click',event=>{
      if (!ride.hasAttribute('data-copy-first') || nativeClick(event)) return;
      event.preventDefault();
      copyDestination(ride);
    });
  }
})();
