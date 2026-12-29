(() => {
  'use strict';
  const $ = s => document.querySelector(s);
  const all = s => [...document.querySelectorAll(s)];
  const root = document.documentElement;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const fine = matchMedia('(pointer:fine)');
  const hero = $('#home'), header = $('#header'), menu = $('#menu');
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
  setInterval(()=>{if(!document.hidden)tick()},1000);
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

  document.addEventListener('visibilitychange',()=>{if(!document.hidden)tick()});
})();
