import {readPublicRelease, profileLink, site} from '../lineup/release.js';

const zone = {timeZone:'Australia/Melbourne'};
const dates = new Intl.DateTimeFormat('en-AU', {...zone, weekday:'short', day:'numeric', month:'short'});
const times = new Intl.DateTimeFormat('en-AU', {...zone, hour:'numeric', minute:'2-digit', hour12:true});
const date = value => dates.format(new Date(value)).replaceAll(',', '');
const time = value => times.format(new Date(value)).replace(/[\u00a0\u202f]/g, ' ').toLowerCase();
const roundTitle = n => 'Round ' + String(n).padStart(2, '0');
const profilePath = '/lineup/';
const eventLink = stage => profilePath + (stage === 'times' ? '?view=times' : '');
const range = dj => time(dj.start) + ' – ' + time(dj.end) + (date(dj.start) === date(dj.end) ? '' : ' on ' + date(dj.end));
const paper = '#ffffff';

function el(tag, className, text) {
  const item = document.createElement(tag);
  item.className = className;
  if (text !== undefined) item.textContent = text;
  return item;
}

function button(text, action, classes = '') {
  const item = el('button', classes, text);
  item.type = 'button';
  item.addEventListener('click', action);
  return item;
}

function link(title, url) {
  const item = el('a','',title);
  item.href = url;
  item.target = '_blank';
  item.rel = 'noopener noreferrer';
  const ns = 'http://www.w3.org/2000/svg';
  const icon = document.createElementNS(ns, 'svg');
  icon.setAttribute('width', '17');
  icon.setAttribute('height', '17');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', 'M5 19 19 5 M5 5h14v14');
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '2');
  icon.append(path);
  item.append(icon);
  return item;
}

function input(label, field) {
  const box = el('label','');
  box.append(el('span','',label), field);
  return box;
}

function image(path) {
  return new Promise((resolve, reject) => {
    const photo = new Image();
    const timeout = setTimeout(reject, 10000);
    photo.onload = () => {clearTimeout(timeout); resolve(photo);};
    photo.onerror = () => {clearTimeout(timeout); reject(new Error('Image unavailable'));};
    photo.src = path;
  });
}

function drawPhoto(ctx, photo, height, portrait, focus) {
  const w = photo.naturalWidth, h = photo.naturalHeight;
  const scale = Math.max(1080 / w, height / h);
  const x = (1080 - w * scale) * (portrait ? focus : .5);
  const y = (height - h * scale) * (portrait ? .34 : .52);
  ctx.save();
  if ('filter' in ctx) ctx.filter = 'grayscale(1)';
  ctx.drawImage(photo, x, y, w * scale, h * scale);
  ctx.restore();
  if (!('filter' in ctx)) {
    const pixels = ctx.getImageData(0, 0, 1080, height);
    const data = pixels.data;
    for (let i = 0; i < data.length; i += 4) {
      const value = .2126 * data[i] + .7152 * data[i+1] + .0722 * data[i+2];
      data[i] = data[i+1] = data[i+2] = value;
    }
    ctx.putImageData(pixels, 0, 0);
  }
}

function type(ctx, title, x, y, size, width, {align='left', display=false, fill=paper} = {}) {
  ctx.font = display ? '400 ' + size + 'px StudioAnton, Impact, sans-serif' : '700 ' + size + 'px Arial, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.textAlign = align;
  ctx.fillStyle = fill;
  ctx.fillText(title, x, y, width);
}

function linesFor(ctx, title, maxWidth, height) {
  // Keep long stage names legible without losing punctuation or truncating the bill.
  for (let size = Math.min(height - 12, 232); size > 20; size -= 3) {
    ctx.font = '400 ' + size + 'px StudioAnton, Impact, sans-serif';
    const lines = [];
    let line = '';
    for (const part of title.split(' ')) {
      const next = line ? line + ' ' + part : part;
      if (line && ctx.measureText(next).width > maxWidth) {
        lines.push(line);
        line = part;
      } else line = next;
      if (ctx.measureText(line).width > maxWidth) {
        let split = '';
        for (const char of line) {
          if (ctx.measureText(split + char).width > maxWidth) {
            lines.push(split);
            split = '';
          }
          split += char;
        }
        line = split;
      }
    }
    lines.push(line);
    if (lines.length * size * 1.09 <= height) return {lines, size};
  }
  return {lines:[title], size:24};
}

function drawArtwork(canvas, state, selection, crest, background) {
  const {listing, release} = state;
  const {dj, group, height} = selection;
  const ctx = canvas.getContext('2d');
  canvas.width = 1080;
  canvas.height = height;
  const tall = height === 1920;
  const left = 66, right = 1014, width = right - left;
  const top = tall ? 200 : 66;
  const bottom = height - (tall ? 235 : 64);
  ctx.fillStyle = '#0a0a0a';
  ctx.fillRect(0,0,1080,height);
  drawPhoto(ctx, background, height, Boolean(dj?.photo), selection.focus);
  const fade = ctx.createLinearGradient(0, 0, 0, height);
  fade.addColorStop(0, '#000e');
  fade.addColorStop(.34, group ? '#000c' : '#0002');
  fade.addColorStop(.65, group ? '#000e' : '#000b');
  fade.addColorStop(1, '#040404');
  ctx.fillStyle = fade;
  ctx.fillRect(0,0,1080,height);
  const crestSize = tall ? 355 : 278;
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.drawImage(crest, left - crestSize * .065, top - crestSize * .222, crestSize, crestSize);
  ctx.restore();
  type(ctx, 'BEATDOWN PRESENTS', right, top + 26, 24, 540, {align:'right'});
  type(ctx, listing.city.toUpperCase(), right, top + (tall ? 115 : 90), tall ? 91 : 70, 532, {align:'right', display:true});

  if (dj) {
    const nameHeight = tall ? 410 : 225;
    const foot = bottom - (tall ? 300 : 224);
    const topName = foot - nameHeight;
    const {size, lines} = linesFor(ctx, dj.name.toUpperCase(), width, nameHeight);
    const first = foot - (lines.length - .5) * size * 1.09;
    const labelY = Math.max(topName - 42, first - size * .63 - 47);
    const label = dj.round ? roundTitle(dj.round) : release.stage === 'rounds' ? 'Round TBA' : 'Artist spotlight';
    ctx.fillStyle = paper;
    ctx.fillRect(left, labelY - 25, dj.round ? 180 : 294, 50);
    type(ctx, label.toUpperCase(), left + 18, labelY, 25, dj.round ? 144 : 258, {fill:'#101010'});
    if (dj.genres) {
      const x = left + (dj.round ? 206 : 320);
      type(ctx, dj.genres.toUpperCase(), x, labelY, 27, right - x);
    }
    lines.forEach((line, i) => type(ctx, line, left, first + i * size * 1.09, size, width, {display:true}));
    const set = dj.start ? date(dj.start) + '   /   ' + range(dj) : date(listing.starts_at) + '   /   ' + listing.venue;
    type(ctx, set.toUpperCase(), left, foot + (tall ? 79 : 58), tall ? 62 : 50, width, {display:true});
    type(ctx, dj.start ? listing.venue.toUpperCase() + '   /   MELBOURNE TIME' : 'SHOWDOWN CHAMPIONSHIP', left,
      foot + (tall ? 154 : 114), 28, width);
  } else {
    const rows = release.artists.filter(a => a.round === group);
    const titleY = top + (tall ? 347 : 219);
    type(ctx, roundTitle(group).toUpperCase(), left, titleY, tall ? 130 : 88, width, {display:true});
    const rowTop = titleY + (tall ? 106 : 72);
    const rowHeight = (bottom - rowTop - (tall ? 220 : 143)) / 5;
    rows.forEach((item, i) => {
      const y = rowTop + i * rowHeight;
      ctx.fillStyle = '#ffffff68';
      ctx.fillRect(left, y, width, 2);
      const nameWidth = item.start ? 570 : width;
      const {lines, size} = linesFor(ctx, item.name.toUpperCase(), nameWidth, rowHeight * .81);
      const first = y + rowHeight / 2 - (lines.length - 1) * size * .545;
      lines.forEach((line, j) => type(ctx, line, left, first + j * size * 1.09, size, nameWidth, {display:true}));
      if (item.start) {
        type(ctx, date(item.start).toUpperCase(), right, y + rowHeight * .32, tall ? 25 : 19, 342, {align:'right',fill:'#ccc'});
        type(ctx, range(item), right, y + rowHeight * .65, tall ? 32 : 26, 342, {align:'right'});
      }
    });
    const text = date(listing.starts_at) + '   /   ' + listing.venue + (release.stage === 'times' ? '   /   Melbourne time' : '');
    type(ctx, text.toUpperCase(), left, bottom - (tall ? 140 : 102), tall ? 34 : 28, width);
  }
  ctx.fillStyle = paper;
  ctx.fillRect(left, bottom - (tall ? 88 : 62), width, 3);
  type(ctx, 'SHOWDOWNAUS.COM', left, bottom - 13, tall ? 38 : 29, 450, {display:true});
  const credit = dj?.photo ? dj.credit : 'Yvette de Wit';
  type(ctx, credit ? 'Photo by ' + credit : 'SHOWDOWN AUSTRALIA', right, bottom - 13, 22, 488, {align:'right'});
}

function makeCaption({release, listing}, {dj, group, link}) {
  const acts = dj ? [dj] : release.artists.filter(a => a.round === group);
  const round = group || dj?.round;
  const headline = 'SHOWDOWN ' + listing.city + (round ? ' · ' + roundTitle(round) : release.stage === 'rounds' ? ' · Round TBA' : '');
  const lineup = acts.map(a => a.name + (a.start ? '   /   ' + date(a.start) + ' · ' + range(a) : '')).join('\n');
  const venue = (dj?.start ? '' : date(listing.starts_at) + ' · ') + listing.venue + (release.stage === 'times' ? ' · Melbourne time' : '');
  const credit = dj?.photo ? dj.credit : 'Yvette de Wit';
  return [headline, lineup, dj?.listen, venue, link, credit && 'Photo by ' + credit].filter(Boolean).join('\n\n');
}

function png(canvas) {
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('PNG unavailable')), 'image/png'));
}

function offerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = el('a','');
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export function studio(container, published, controls) {
  const {artwork, openPhoto, photoStatus} = controls;
  const shell = el('section','studio');
  container.replaceChildren(shell);
  const active = () => shell.isConnected && shell.parentNode === container;
  const panel = el('div','art-fallback');
  const header = el('h2','art-heading','Creative studio');
  const note = el('p','art-note','Checking the guest release…');
  panel.append(header, note);
  shell.append(panel);

  if (!published || published.stage === 'hidden') {
    note.textContent = 'Publish the lineup to create an artist story or square. Round posters become available when the groups are public.';
    return;
  }
  const retry = button('Check again', () => studio(container, published, controls));
  const again = el('div','art-actions');
  again.append(retry);
  function blocked(message) {
    if (!active()) return;
    note.textContent = message;
    panel.replaceChildren(header, note, again);
    shell.replaceChildren(panel);
  }
  async function load() {
    const state = await readPublicRelease();
    if (!active()) return;
    if (!state || state.release.revision !== published.revision || state.release.stage !== published.stage ||
        state.release.event !== published.event || state.release.publishedAt !== published.publishedAt) {
      blocked('This release is no longer current. Refresh Backstage to work with the latest public version.');
      return;
    }
    const [crest, crowd] = await Promise.all([
      image('/assets/championship.png'), image('/assets/yvette-de-wit.jpg'),
      document.fonts.load('400 64px StudioAnton')
    ]);
    if (!active()) return;
    const {release} = state;
    const grid = el('div','art-grid');
    const editor = el('div','art-editor');
    const label = el('span','art-kicker','Public release ' + release.revision);
    const subject = el('select','');
    subject.id = 'artSubject';
    const artists = el('optgroup','');
    artists.label = 'Artist spotlight';
    for (const dj of release.artists) artists.append(new Option(dj.name, 'artist/' + dj.id));
    subject.append(artists);
    if (release.releasedRounds.length) {
      const groups = el('optgroup','');
      groups.label = 'Round posters';
      for (const n of release.releasedRounds) groups.append(new Option(roundTitle(n), 'round/' + n));
      subject.append(groups);
    }
    if ([...subject.options].some(option => option.value === artwork.subject)) subject.value = artwork.subject;
    const photos = el('div','art-photos');
    const background = el('select','');
    background.id = 'artSource';
    const info = el('p','art-note');
    info.setAttribute('role','status');
    const position = el('input','');
    position.type = 'range';
    position.min = '0';
    position.max = '100';
    const crop = input('Story crop · left to right', position);
    crop.className = 'art-crop';
    crop.hidden = true;
    const file = el('input','');
    file.type = 'file';
    file.accept = 'image/jpeg,image/png,image/webp';
    file.hidden = true;
    const photoActions = el('div','art-actions');
    const upload = button('Upload portrait', () => {
      if (!selection?.dj || !active()) return;
      file.value = '';
      file.click();
    });
    upload.id = 'artUpload';
    file.addEventListener('change', () => {
      if (active() && selection?.dj && file.files[0]) openPhoto(selection.dj.id, file.files[0]);
    });
    const invite = button('Artist upload link', () => {
      if (active() && selection?.dj) openPhoto(selection.dj.id);
    });
    invite.id = 'artInvite';
    photoActions.append(upload, invite);
    photos.append(input('Spotlight background', background), info, photoActions, file);
    const format = el('div','art-actions art-formats');
    format.setAttribute('role','group');
    format.setAttribute('aria-label','Artwork format');
    const story = button('Story · 9:16', () => render(1920));
    const square = button('Square · 1:1', () => render(1080));
    format.append(story, square);
    const canvas = el('canvas','');
    const figure = el('figure','art-preview');
    const size = el('figcaption','');
    size.setAttribute('role','status');
    const retryPreview = button('Retry preview', () => render(selection.height));
    retryPreview.hidden = true;
    figure.append(crop, canvas, size, retryPreview);
    const caption = el('textarea','');
    caption.readOnly = true;
    caption.rows = 6;
    const url = el('input','');
    url.readOnly = true;
    const message = el('p','art-status');
    message.setAttribute('role','status');
    const save = button('Download PNG', download, 'art-primary');
    const copyCaption = button('Copy caption', () => copy(caption));
    const copyLink = button('Copy link', () => copy(url));
    const actions = el('div','art-actions');
    actions.append(save, copyCaption, copyLink);
    const shortcuts = el('div','art-actions art-shortcuts');
    shortcuts.append(link(release.stage === 'times' ? 'Open printable schedule' : 'Open public lineup', eventLink(release.stage)),
      link('Open venue screen', '/screen/'));
    const disclaimer = el('p','art-note','Confirm permission for promotional use and check the crop and photo credit before posting. Nothing is posted automatically.');
    const rail = el('div','subjectRail');
    const counter = el('span','');
    const previous = button('← Previous', () => move(-1));
    const next = button('Next →', () => move(1));
    function move(delta) {
      const index = subject.selectedIndex + delta;
      if (index < 0 || index >= subject.options.length) return;
      subject.selectedIndex = index;
      subject.dispatchEvent(new Event('change'));
    }
    function syncRail(){
      previous.disabled = subject.selectedIndex <= 0;
      next.disabled = subject.selectedIndex === subject.options.length - 1;
      counter.textContent = (subject.selectedIndex+1)+' / '+subject.options.length;
    }
    subject.addEventListener('change',syncRail);
    syncRail();
    rail.append(previous,counter,next);
    const finder = el('input','');
    finder.type='search';
    finder.placeholder='Find a DJ or round';
    finder.setAttribute('aria-label',finder.placeholder);
    const matches=el('div','art-actions');
    finder.oninput=()=>{
      const q=finder.value.trim().toLowerCase();
      matches.replaceChildren();
      if(!q)return;
      for(const option of [...subject.options].filter(o=>o.text.toLowerCase().includes(q)).slice(0,5)){
        matches.append(button(option.text,()=>{
          move(option.index-subject.selectedIndex);
          finder.value='';matches.replaceChildren();subject.focus();
        }));
      }
      if(!matches.children.length)matches.textContent='No matching artist or round';
    };
    editor.append(label, header, finder, matches, input('Artist or round', subject), rail, format, photos, actions, message,
      input('Caption', caption), input('Public link', url), disclaimer, shortcuts);
    grid.append(editor, figure);
    shell.replaceChildren(grid);
    let selection, portraitImage, renderedItem, shownArt, cropFrame = 0;
    function cancelCrop() {
      if (cropFrame) cancelAnimationFrame(cropFrame);
      cropFrame = 0;
    }
    function previewFailed() {
      portraitImage = shownArt = renderedItem = null;
      canvas.hidden = true;
      size.textContent = 'The approved image couldn’t load. Try again or choose the crowd photo.';
      retryPreview.hidden = false;
      save.disabled = true;
    }
    async function render(height) {
      cancelCrop();
      shownArt = renderedItem = null;
      retryPreview.hidden = true;
      const [kind, value] = subject.value.split('/');
      const artist = kind === 'artist' ? release.artists.find(a => a.id === value) : null;
      const group = kind === 'round' ? Number(value) : null;
      if (!artist && !release.releasedRounds.includes(group)) {
        selection = null;
        blocked('Choose an artist or round from the current public release.');
        return;
      }
      if (!selection || selection.dj?.id !== artist?.id) {
        portraitImage = null;
        photos.hidden = !artist;
        position.value = '50';
        background.replaceChildren(new Option('SHOWDOWN crowd · Yvette de Wit', 'crowd'));
        background.disabled = !artist?.photo;
        if (artist?.photo) {
          background.prepend(new Option('Published artist portrait', 'portrait'));
          background.value = 'portrait';
        }
        if (artist) {
          info.textContent = photoStatus(artist.id) || (artist.photo
            ? 'Choose a background for this export. Your selection won’t change the public profile.'
            : 'Upload a portrait or share a private link with the artist. Approve and publish the photo before using it here.');
        }
      }
      artwork.subject = subject.value;
      artwork.height = height;
      // Only the validated public release can supply an export image and credit.
      const dj = artist && background.value === 'crowd' ? {...artist, photo:'', credit:''} : artist;
      crop.hidden = !dj?.photo || height !== 1920;
      const groupUrl = new URL(eventLink(release.stage), site);
      if (group) groupUrl.searchParams.set('round', group);
      const item = {dj, group, height, focus:Number(position.value) / 100, link:dj ? profileLink(dj.id) : groupUrl.href};
      selection = item;
      story.setAttribute('aria-pressed', String(height === 1920));
      square.setAttribute('aria-pressed', String(height === 1080));
      save.disabled = true;
      canvas.hidden = true;
      size.textContent = 'Preparing preview…';
      message.textContent = '';
      url.value = item.link;
      caption.value = makeCaption(state, item);
      try {
        if (dj?.photo && !portraitImage) {
          const url = new URL(dj.photo);
          portraitImage = image(url.pathname + url.search);
        }
        const art = dj?.photo ? await portraitImage : crowd;
        if (selection !== item || !active()) return;
        drawArtwork(canvas, state, item, crest, art);
        shownArt = art;
        renderedItem = item;
        canvas.setAttribute('aria-label', (dj?.name || roundTitle(group)) + ' promotional artwork');
        canvas.hidden = false;
        size.textContent = '1080 × ' + height + ' px · PNG';
        save.disabled = false;
      } catch {
        if (selection === item && active()) previewFailed();
      }
    }
    function adjustCrop() {
      if (!selection?.dj?.photo || selection.height !== 1920 || !active()) return;
      // A still-loading image uses the normal selection token checks. Once
      // drawn, keep that same approved image visible during the gesture.
      if (!shownArt || canvas.hidden) {
        void render(selection.height);
        return;
      }
      const focus = Number(position.value) / 100;
      if (focus === selection.focus) return;
      selection = {...selection, focus};
      save.disabled = true;
      message.textContent = '';
      if (cropFrame) return;
      cropFrame = requestAnimationFrame(() => {
        cropFrame = 0;
        if (!active() || !shownArt || canvas.hidden) return;
        const item = selection;
        try {
          drawArtwork(canvas, state, item, crest, shownArt);
          renderedItem = item;
          save.disabled = false;
        } catch { previewFailed(); }
      });
    }
    async function download() {
      const chosen = selection;
      if (!active() || !chosen || renderedItem !== chosen || save.disabled) return;
      save.disabled = true;
      message.textContent = 'Rechecking the public version…';
      try {
        const current = await readPublicRelease();
        if (selection !== chosen || !active()) return;
        if (!current || JSON.stringify(current) !== JSON.stringify(state)) {
          blocked('The published version has changed. Refresh Backstage before creating new artwork.');
          return;
        }
        const data = await png(canvas);
        if (selection !== chosen || !active()) return;
        const artist = chosen.dj?.id || 'round-' + chosen.group;
        const shape = chosen.height === 1920 ? 'story' : 'square';
        offerDownload(data, 'SHOWDOWN-' + artist + '-' + shape + '-r' + release.revision + '.png');
        message.textContent = 'PNG ready. Share it from your downloads.';
      } catch {
        if (selection === chosen) message.textContent = 'Couldn’t verify or export this artwork. Reconnect and try again.';
      } finally {
        if (selection === chosen && renderedItem === chosen && active()) save.disabled = false;
      }
    }
    async function copy(field) {
      try {
        await navigator.clipboard.writeText(field.value);
        message.textContent = field === url ? 'Public link copied.' : 'Caption copied.';
      } catch {
        field.focus();
        field.select();
        message.textContent = 'Text selected. Use Copy on your device.';
      }
    }
    subject.addEventListener('change', () => render(selection.height));
    background.addEventListener('change', () => render(selection.height));
    position.addEventListener('input', adjustCrop);
    await render(artwork.height === 1080 ? 1080 : 1920);
  }
  load().catch(() => blocked('Couldn’t verify the public version or load the artwork. Reconnect and try again.'));
}
