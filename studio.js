/* Editor state and local file workflow. Rendering lives in renderer.js. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const listen = (id, event, fn) => $(id).addEventListener(event, fn);
  const canvas = $('preview'), ctx = canvas.getContext('2d');
  const fields = [...document.querySelectorAll('[data-prop]')];
  const imageFormats = [{mime:'image/jpeg',ext:'jpg',label:'JPEG'}, {mime:'image/png',ext:'png',label:'PNG'}, {mime:'image/webp',ext:'webp',label:'WebP'}].filter(f => document.createElement('canvas').toDataURL(f.mime).startsWith('data:'+f.mime+';'));
  const limits = {x:[0,100],y:[0,100],size:[0.1,100],opacity:[0,100],angle:[-180,180],gap:[0,80],motion:[1,120],outlineWidth:[0,20],start:[0,36000],end:[0,36000]};
  const clamp = (v, low, high) => Math.max(low, Math.min(high,v));
  const state = {sources:[], current:-1, media:null, layers:[], selected:null, compare:false, pending:false, busy:null};
  const maxLayers = 16;
  let seq = 0, sourceRequest = 0, frame = 0, mediaRequest = null;
  const selected = () => state.layers.find(l => l.id === state.selected);
  const source = () => state.sources[state.current];
  const isVideo = () => source()?.kind === 'video';
  const time = () => isVideo() ? state.media?.el.currentTime || 0 : 0;
  const today = () => new Intl.DateTimeFormat('en-CA',{year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const stem = name => name.replace(/\.[^.]+$/, '') || 'media';
  const safe = name => String(name).normalize('NFC').replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, '-').replace(/^[. ]+|[. ]+$/g,'').slice(0,85) || 'proof';
  const abortCheck = signal => { if (signal.aborted) throw new DOMException('Export canceled','AbortError'); };

  // One help bubble at a time. Hover, keyboard focus and tap share the same text.
  let activeHelp = null, helpTimer = 0, pinnedHelp = false;
  function positionHelp() {
    if (!activeHelp) return;
    const {button,tip} = activeHelp;
    const rect = button.getBoundingClientRect(), margin = 12, gap = 5;
    if (!button.getClientRects().length || rect.bottom < 0 || rect.top > innerHeight) {
      hideHelp(); return;
    }
    const below = innerHeight-rect.bottom-gap-margin;
    const above = rect.top-gap-margin;
    tip.style.maxHeight = '';
    const placeBelow = tip.offsetHeight <= below || below >= above;
    tip.style.maxHeight = `${Math.max(32,placeBelow ? below : above)}px`;
    tip.style.left = `${clamp(rect.left,margin,innerWidth-tip.offsetWidth-margin)}px`;
    tip.style.top = `${placeBelow ? rect.bottom+gap : Math.max(margin,rect.top-gap-tip.offsetHeight)}px`;
  }
  function hideHelp() {
    clearTimeout(helpTimer);
    if (activeHelp) activeHelp.tip.hidden = true;
    activeHelp = null; pinnedHelp = false;
  }
  for (const wrap of document.querySelectorAll('.help')) {
    const button = wrap.querySelector('.help-trigger'), tip = wrap.querySelector('.help-tip');
    const show = () => {
      clearTimeout(helpTimer);
      if (activeHelp?.button !== button) {
        hideHelp(); activeHelp = {button,tip}; tip.hidden = false;
      }
      positionHelp();
    };
    wrap.addEventListener('pointerenter',e=>{ if(e.pointerType === 'mouse') show(); });
    wrap.addEventListener('pointerleave',e=>{
      if (e.pointerType !== 'mouse' || activeHelp?.button !== button || pinnedHelp || button.matches(':focus-visible')) return;
      helpTimer = setTimeout(hideHelp,180);
    });
    button.addEventListener('focus',()=>{ if(button.matches(':focus-visible')) show(); });
    button.addEventListener('blur',()=>{ if(activeHelp?.button === button && !wrap.matches(':hover')) hideHelp(); });
    button.addEventListener('click',e=>{
      // The trigger sits inside a <label>; without this a click would also
      // focus the control the label wraps.
      e.preventDefault(); e.stopPropagation();
      if (activeHelp?.button === button && pinnedHelp) hideHelp();
      else { show(); if (activeHelp) pinnedHelp = true; }
    });
  }
  document.addEventListener('pointerdown',e=>{ if(activeHelp && !activeHelp.button.parentElement.contains(e.target)) hideHelp(); });
  document.addEventListener('keydown',e=>{ if(e.key === 'Escape' && activeHelp) hideHelp(); });
  addEventListener('resize',positionHelp);
  addEventListener('scroll',positionHelp,true);

  function report(message, error = false) {
    $('status').textContent = message;
    $('status').dataset.error = error;
  }
  function fail(error) {
    report(error?.name === 'AbortError' ? 'Export canceled.' : error?.message || String(error), error?.name !== 'AbortError');
  }
  function kindOf(file) {
    if (/^video\//i.test(file.type) || /\.(mp4|webm|mov|m4v|mkv|ogv|avi)$/i.test(file.name)) return 'video';
    if (/^image\//i.test(file.type) || /\.(jpe?g|png|webp|gif|avif|bmp|svg|heic|heif)$/i.test(file.name)) return 'image';
    return null;
  }
  function makeLayer(kind, values = {}) {
    return {id:++seq, kind, name:kind === 'text' ? 'Text' : kind === 'image' ? 'Image logo' : 'Video logo', text:'PREVIEW', file:null, source:null, asset:null, mediaName:'', visible:true, layout:'anchor', blend:'source-over', x:50,y:50,size:kind === 'text' ? 8 : 24,opacity:75,angle:0,gap:10,motion:7,start:0,end:null,font:'system-ui',weight:'700',fill:'#ffffff',outline:'#000000',outlineWidth:4,shadow:false,plate:false,...values};
  }
  const looks = {
    proof: () => [makeLayer('text',{name:'Repeated proof',text:'PREVIEW',layout:'tile',size:9,opacity:34,angle:-30}),makeLayer('text',{name:'Client stamp',text:'{client}  ·  {proof}',y:92,size:3.2,opacity:86,plate:true})],
    signature: () => [makeLayer('text',{name:'Signature',text:'Your Studio',x:86,y:91,size:4,font:'Georgia',plate:true})],
    orbit: () => [makeLayer('text',{name:'Orbiting proof',text:'PREVIEW · {proof}',layout:'orbit',size:4.5,opacity:55,motion:7,plate:true})],
    credit: () => [makeLayer('text',{name:'Creator credit',text:'Your Studio\n{project}',size:7,opacity:80,plate:true})]
  };
  function personVars(entry, client = $('client').value.trim(), project = $('project').value.trim(), date = today()) {
    const file = entry ? entry.file.name : '';
    let hash = 2166136261;
    for (const char of JSON.stringify([client,project,file,entry?.file.size || 0,date])) hash = Math.imul(hash ^ char.codePointAt(0), 16777619);
    return {client,project,file,date,proof:'WS-'+(hash>>>0).toString(36).toUpperCase().padStart(7,'0')};
  }

  async function openAsset(file, kind, isSource = false) {
    const url = URL.createObjectURL(file);
    const el = kind === 'video' ? document.createElement('video') : new Image();
    const frameEvents = ['seeked','loadeddata','canplay'];
    const close = () => {
      if (kind === 'video') {
        for (const event of frameEvents) el.removeEventListener(event,schedule);
        el.pause(); el.removeAttribute('src'); el.load();
      } else el.removeAttribute('src');
      URL.revokeObjectURL(url);
    };
    try {
      if (kind === 'video') {
        el.preload = 'auto';
        el.playsInline = true;
        // Watermark overlays must stay silent so they never fight the source's sound.
        // The source itself keeps its audio — only the preview defaults below are silent.
        el.muted = !isSource;
        if (isSource) el.defaultMuted = false;
      }
      await new Promise((resolve,reject) => {
        const event = kind === 'video' ? 'loadeddata' : 'load';
        const finish = (err) => { clearTimeout(timeout); el.removeEventListener(event, ready); el.removeEventListener('error', bad); if(err) reject(err); else resolve(); };
        const ready = () => finish();
        const bad = () => finish(new Error(`Cannot open ${file.name}. This browser may not support its codec or format.`));
        const timeout = setTimeout(bad, 15000);
        el.addEventListener(event,ready); el.addEventListener('error',bad);
        el.src = url;
      });
      const width = el.videoWidth || el.naturalWidth, height = el.videoHeight || el.naturalHeight;
      if (!width || !height || (kind === 'video' && (!Number.isFinite(el.duration) || el.duration <= 0))) throw new Error(`No usable ${kind} track in ${file.name}.`);
      const asset = {el,width,height,close};
      if (kind === 'video' && !isSource) {
        // Photos always use the first decoded frame. Video previews keep a
        // separate last-good frame so a seek can't make the layer disappear.
        const scale = Math.min(1,1400/Math.max(width,height));
        const poster = Object.assign(document.createElement('canvas'),{width:Math.max(1,Math.round(width*scale)),height:Math.max(1,Math.round(height*scale))});
        const preview = Object.assign(document.createElement('canvas'),{width:poster.width,height:poster.height});
        const posterCtx = poster.getContext('2d'), previewCtx = preview.getContext('2d');
        posterCtx.drawImage(el,0,0,poster.width,poster.height);
        previewCtx.drawImage(poster,0,0);
        let capturedTime = el.currentTime;
        Object.assign(asset,{poster,preview,updatePreview() {
          if (el.seeking || el.readyState < 2 || el.currentTime === capturedTime) return;
          previewCtx.clearRect(0,0,preview.width,preview.height);
          previewCtx.drawImage(el,0,0,preview.width,preview.height);
          capturedTime = el.currentTime;
        }});
        for (const event of frameEvents) el.addEventListener(event,schedule);
      }
      return asset;
    } catch (err) { close(); throw err; }
  }

  async function switchSource(index) {
    const request = ++sourceRequest;
    state.media?.close(); state.media = null; state.current = index; state.compare = false;
    const entry = source();
    $('trimStart').value = entry?.trim?.start ?? '0';
    $('trimEnd').value = entry?.trim?.end ?? '';
    state.pending = Boolean(entry);
    refreshSources(); refreshInspector(); refreshExport(true); paint();
    if (!entry) return;
    report(`Opening ${entry.file.name}…`);
    try {
      const m = await openAsset(entry.file,entry.kind,true);
      if (request !== sourceRequest) { m.close(); return; }
      state.media = m;
      if (entry.kind === 'video') {
        for (const event of ['play','pause','ended','seeked','loadeddata','timeupdate']) m.el.addEventListener(event,schedule);
        $('scrub').max = m.el.duration;
      }
      report(`${entry.file.name} ready. Original unchanged.`);
      refreshInspector(false);
    } catch(err) { if (request === sourceRequest) fail(err); }
    finally { if (request === sourceRequest) { state.pending = false; refreshSources(); refreshExport(); paint(); } }
  }
  function addSources(fileList) {
    if (state.busy) return;
    const entries = [...fileList].map(file => ({file,kind:kindOf(file)})).filter(e => e.kind);
    if (!entries.length) { report('Choose a supported photo or video.',true); return; }
    const start = state.sources.length;
    const room = 100 - start;
    if (!room) { report('The source list is full (100 files). Clear sources to start another batch.',true); return; }
    state.sources.push(...entries.slice(0,room));
    void switchSource(start);
  }
  function refreshSources() {
    const options = state.sources.map((e,i) => new Option(e.file.name,i));
    $('sourceSelect').replaceChildren(...options);
    $('sourceSelect').value = state.current;
    $('sourcePicker').hidden = !options.length; $('sourceClear').hidden = !options.length;
    const m = state.media;
    $('sourceInfo').textContent = m ? `${m.width} × ${m.height} · ${isVideo() ? clock(m.el.duration) : 'Photo'} · ${options.length} source${options.length === 1 ? '' : 's'}` : state.pending ? 'Decoding source…' : options.length ? 'Pick another file or replace the unsupported source.' : 'Select multiple photos to process them as a batch.';
  }

  function releaseLayer(layer) { layer.asset?.close(); }
  function setLayers(next, save = true) {
    state.layers.forEach(releaseLayer); state.layers = next; state.selected = next.at(-1)?.id ?? null;
    refreshLayers(save); refreshInspector(); paint();
  }
  function addLayer(kind, values = {}) {
    if (state.layers.length >= maxLayers) { report(`This project already has ${maxLayers} layers.`,true); return null; }
    const l = makeLayer(kind,values); state.layers.push(l); state.selected = l.id;
    refreshLayers(); refreshInspector(); paint(); return l;
  }
  function refreshLayers(save = true) {
    if (save) persist();
    $('layers').replaceChildren(...[...state.layers].reverse().map(l => {
      const li = document.createElement('li'), pick = document.createElement('button'), eye = document.createElement('button');
      li.dataset.id = l.id;
      pick.className = 'pick'; pick.textContent = l.name || 'Untitled';
      pick.title = `${l.kind}: ${l.name} — drag to reorder, or use the arrows`;
      pick.setAttribute('aria-current',String(l.id === state.selected));
      pick.onclick = () => {
        if (suppressPickClick) { suppressPickClick = false; return; }
        state.selected = l.id; refreshLayers(false); refreshInspector(); paint();
      };
      pick.addEventListener('pointerdown', ev => startRowDrag(ev, l, pick, li));

      // The list shows front-to-back, so "forward" (toward the viewer) is +1
      // in state order and is unavailable once the layer is already on top.
      const mkMove = (label, title, delta, disabled) => {
        const b = document.createElement('button');
        b.className = 'move'; b.textContent = label;
        b.title = `${title} — ${l.name}`;
        b.setAttribute('aria-label', `${title}: ${l.name}`);
        b.disabled = disabled;
        b.onclick = ev => { ev.stopPropagation(); moveLayer(delta, l); };
        return b;
      };
      const front = state.layers.indexOf(l) === state.layers.length - 1;
      const back = state.layers.indexOf(l) === 0;
      const up = mkMove('↑','Bring forward', 1, front);
      const down = mkMove('↓','Send backward',-1, back);

      eye.className = 'eye'; eye.textContent = l.visible ? 'On' : 'Off'; eye.setAttribute('aria-pressed',String(l.visible)); eye.setAttribute('aria-label',`Visibility: ${l.name}`);
      eye.onclick = () => { l.visible = !l.visible; refreshLayers(); paint(); $('layers').querySelectorAll('.eye')[state.layers.length-1-state.layers.indexOf(l)]?.focus(); };
      li.append(pick,up,down,eye); return li;
    }));
  }
  function refreshInspector(populate = true) {
    const l = selected();
    $('layerControls').hidden = !l; $('noLayer').hidden = !!l; $('layerTag').textContent = l ? l.kind : 'None';
    canvas.classList.toggle('movable',l?.layout === 'anchor' && !state.compare);
    if (!l) return;
    const text = l.kind === 'text';
    $('textRow').hidden = !text; $('typography').hidden = !text; $('mediaRow').hidden = text;
    $('mediaLabel').textContent = l.source ? l.mediaName : l.mediaName ? `Not linked: ${l.mediaName}` : 'No file linked';
    const orbitOk = isVideo();
    const orbitOption = [...$('layout').options].find(o => o.value === 'orbit');
    if (orbitOption) {
      orbitOption.disabled = !orbitOk;
      orbitOption.textContent = orbitOk ? 'Orbit' : 'Orbit (video only)';
    }
    const orbitPreset = [...$('preset').options].find(o => o.value === 'orbit');
    if (orbitPreset) orbitPreset.disabled = !orbitOk;
    const shown = l.layout === 'orbit' && !orbitOk ? 'anchor' : l.layout;   // display only
    $('anchorRow').hidden = shown !== 'anchor'; $('gapRow').hidden = shown !== 'tile'; $('motionRow').hidden = shown !== 'orbit'; $('timing').hidden = !isVideo();
    $('raise').disabled = state.layers.at(-1) === l; $('lower').disabled = state.layers[0] === l;
    $('duplicate').disabled = state.layers.length >= maxLayers;
    if (!populate) return;
    $('layerName').value = l.name; $('layerText').value = l.text;
    for (const field of fields) {
      let value = l[field.dataset.prop];
      // Keep the stored value, but never show an unavailable placement.
      if (field.dataset.prop === 'layout' && value === 'orbit' && !isVideo()) value = 'anchor';
      if (field.type === 'checkbox') field.checked = value; else field.value = value ?? '';
    }
  }
  function pickLayerFile(kind, id = null) {
    if (state.busy) return;
    mediaRequest = {kind,id}; $('layerFile').accept = kind+'/*'; $('layerFile').click();
  }
  async function attach(file, request) {
    if (!file || !request || state.busy) return;
    if (kindOf(file) !== request.kind) throw new Error(`Choose a ${request.kind} file for this layer.`);
    const m = await openAsset(file,request.kind);
    if (state.busy) { m.close(); return; }
    const existing = state.layers.find(l => l.id === request.id);
    if (request.id !== null && !existing) { m.close(); return; }
    const folder = {file,asset:m,source:m.el,mediaName:file.name};
    if (existing) { releaseLayer(existing); Object.assign(existing,folder); persist(); refreshInspector(); paint(); }
    else if (!addLayer(request.kind,{...folder,name:stem(file.name).slice(0,60)})) { m.close(); return; }
    report(`${file.name} linked.${request.kind === 'video' && !isVideo() ? ' Photos use the first frame; videos play the layer on a loop.' : ''}`);
  }
  function moveLayer(delta, target = null) {
    const l = target || selected();
    const i = state.layers.indexOf(l), j = i + delta;
    if (!l || i < 0 || j < 0 || j >= state.layers.length) return;
    [state.layers[i],state.layers[j]] = [state.layers[j],state.layers[i]];
    state.selected = l.id;                    // reordering keeps the layer selected
    refreshLayers(); refreshInspector(); paint();
    focusMove(l.id, delta > 0 ? 0 : 1);      // keep keyboard/mouse focus on the same arrow
  }
  /* ----- drag to reorder ---------------------------------------------------
     A row's name button doubles as its grip. The list is shown front-to-back
     while state.layers is back-to-front, so a drop rebuilds the visible id
     order once and reverses it once, instead of juggling two index spaces. */
  let suppressPickClick = false;
  const layerRows = () => [...$('layers').children];
  function clearDropMarks() {
    for (const li of layerRows()) li.classList.remove('drop-before','drop-after');
  }
  function dropSlot(clientY, draggedId) {
    let slot = 0;
    for (const li of layerRows()) {
      if (li.dataset.id === String(draggedId)) continue;
      const r = li.getBoundingClientRect();
      if (clientY > r.top + r.height/2) slot++; else break;
    }
    return slot;
  }
  function markDrop(slot, draggedId) {
    clearDropMarks();
    const rest = layerRows().filter(li => li.dataset.id !== String(draggedId));
    const target = rest[slot];
    (target || rest.at(-1))?.classList.add(target ? 'drop-before' : 'drop-after');
  }
  function applyDrop(layer, slot) {
    const order = layerRows().map(li => +li.dataset.id).filter(id => id !== layer.id);
    order.splice(clamp(slot,0,order.length), 0, layer.id);
    const byId = new Map(state.layers.map(l => [l.id,l]));
    const next = order.map(id => byId.get(id)).filter(Boolean);
    if (next.length !== state.layers.length) return;   // refuse a partial reorder
    state.layers = next.reverse();                     // back to back-to-front
    state.selected = layer.id;
    refreshLayers(); refreshInspector(); paint();
    focusMove(layer.id, 0);
  }
  function startRowDrag(ev, layer, handle, li) {
    if (state.busy || (ev.pointerType === 'mouse' && ev.button !== 0)) return;
    const pointerId = ev.pointerId, startX = ev.clientX, startY = ev.clientY;
    const threshold = ev.pointerType === 'touch' ? 8 : 4;
    let dragging = false, slot = 0;
    const autoScroll = y => {
      const box = $('layers'), r = box.getBoundingClientRect();
      const step = y < r.top + 22 ? -8 : y > r.bottom - 22 ? 8 : 0;
      if (step) box.scrollTop += step;
    };
    const move = e => {
      if (e.pointerId !== pointerId) return;
      if (!dragging) {
        const dx = e.clientX - startX, dy = e.clientY - startY;
        if (Math.abs(dy) < threshold && Math.abs(dx) < threshold) return;
        if (Math.abs(dx) > Math.abs(dy) * 1.5) { cleanup(); return; }  // sideways: not a reorder
        dragging = true;
        li.classList.add('dragging');
        $('layers').classList.add('reordering');
      }
      slot = dropSlot(e.clientY, layer.id);
      markDrop(slot, layer.id);
      autoScroll(e.clientY);
      e.preventDefault();
    };
    const finish = apply => {
      const moved = dragging;
      cleanup();
      if (!moved) return;
      suppressPickClick = true;
      setTimeout(() => { suppressPickClick = false; }, 60);
      if (apply) applyDrop(layer, slot);
    };
    const up = e => { if (e.pointerId === pointerId) finish(true); };
    const cancel = e => { if (e.pointerId === pointerId) finish(false); };
    function cleanup() {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', cancel);
      li.classList.remove('dragging');
      $('layers').classList.remove('reordering');
      clearDropMarks();
      if (handle.hasPointerCapture?.(pointerId)) handle.releasePointerCapture(pointerId);
    }
    handle.setPointerCapture?.(pointerId);
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', cancel);
  }

  /* After a reorder the list is rebuilt, so focus would fall back to <body>.
     Put it back on the same arrow of the same layer, or on the row picker. */
  function focusMove(id, which) {
    const row = $('layers').children[state.layers.length - 1 - state.layers.findIndex(l => l.id === id)];
    if (!row) return;
    const arrows = row.querySelectorAll('.move');
    const el = arrows[which];
    (el && !el.disabled ? el : row.querySelector('.pick'))?.focus();
  }
  function visibleLayers(list, video) {
    return list.filter(l => l.visible).map(l => video ? l
      : {...l, start:0, end:null, layout:l.layout === 'orbit' ? 'anchor' : l.layout,
         source:l.kind === 'video' ? l.asset?.poster : l.source});
  }

  function schedule() { if (!frame) frame = requestAnimationFrame(() => { frame = 0; paint(); }); }
  function clock(seconds) { const s = Math.max(0,Math.floor(seconds || 0)); return `${Math.floor(s/60)}:${String(s%60).padStart(2,'0')}`; }
  function syncPreviewVideos(t, running) {
    for (const l of state.layers) {
      if (l.kind !== 'video' || !l.source) continue;
      const v = l.source;
      if (!isVideo() || !state.media || state.compare || state.busy || !l.visible || t < l.start || (l.end != null && t >= l.end)) { v.pause(); continue; }
      v.loop = true; v.muted = true; v.volume = 0;
      const target = (t-l.start)%v.duration;
      const distance = Math.abs(v.currentTime-target);
      if (!v.seeking && distance > (running ? .16 : .025)) {
        v.currentTime = target;
      }
      if (running && v.paused) v.play().catch(() => {});
      if (!running && !v.paused) v.pause();
      l.asset.updatePreview();
    }
  }
  function paint() {
    const m = state.media, v = isVideo(), t = time(), running = !!(m && v && !m.el.paused && !m.el.ended);
    const vars = personVars(source());
    $('proofCode').textContent = vars.proof;
    $('transport').hidden = !(v && m); $('compare').disabled = !m;
    $('compare').setAttribute('aria-pressed',String(state.compare)); $('compare').textContent = state.compare ? 'Show watermarked' : 'Show original';
    canvas.hidden = !m; $('empty').hidden = !!m;
    const videoLayer = selected()?.kind === 'video' ? selected() : null;
    const dragHint = 'In Anchor mode, drag on the preview to position the selected layer.';
    $('hint').textContent = state.compare ? 'Showing the original. Select “Show watermarked” to preview layers.'
      : videoLayer && !videoLayer.source ? 'Relink this video layer to see it in the preview.'
      : state.layers.some(l => l.visible && l.layout === 'orbit') && !v ? 'Orbit needs a video source, so orbiting layers show as Anchor on photos. Motion resumes on video.'
      : videoLayer?.visible && v && (t < videoLayer.start || (videoLayer.end != null && t >= videoLayer.end)) ? 'This layer is outside its time range. Scrub to its start time or change Layer timing.'
      : !v && m && state.layers.some(l => l.visible && l.kind === 'video') ? `Photos use the first frame of video layers. ${dragHint}` : dragHint;
    if (v && m) {
      $('scrub').value = t; $('clock').textContent = `${clock(t)} / ${clock(m.el.duration)}`;
      $('play').textContent = running ? 'Pause' : 'Play'; $('play').setAttribute('aria-label', running ? 'Pause preview' : 'Play preview');
      m.el.muted = false; m.el.volume = +$('volume').value/100;
    }
    syncPreviewVideos(t,running);
    if (!m) return;
    const box = $('viewport');
    const scale = Math.min(Math.max(1,box.clientWidth-16)/m.width,Math.max(1,box.clientHeight-16)/m.height,1400/Math.max(m.width,m.height));
    const width = Math.max(1,Math.round(m.width*scale)), height = Math.max(1,Math.round(m.height*scale));
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
    const layers = state.compare ? [] : visibleLayers(state.layers,v);
    WMRender.draw(ctx,m.el,v ? layers.map(l => l.kind === 'video' ? {...l,source:l.asset?.preview} : l) : layers,t,vars);
    if (running) schedule();
  }

  function download(blob,name) {
    const url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url),30000);
  }
  /* ======================= custom fonts =================================
     A brand font is the difference between "your app" and "their app".
     Fonts are registered with the FontFace API and stored in localStorage
     as base64, so a reload keeps them. Everything stays local and free. */
  const FONT_STORE = 'wm-studio-font-v1';
  const MAX_FONT_BYTES = 1500000;          // ~1.5 MB; brand WOFF2 files are far smaller
  const customFonts = new Map();           // family -> { base64, format }

  const familyFromName = name => {
    const base = String(name || 'Custom').replace(/\.[^.]+$/, '');
    const cleaned = base.replace(/[^A-Za-z0-9 _-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 48);
    return cleaned || 'Custom font';
  };
  const fontFormat = name => {
    const ext = String(name || '').split('.').pop().toLowerCase();
    return ext === 'woff2' ? 'woff2' : ext === 'woff' ? 'woff'
      : ext === 'otf' ? 'opentype' : 'truetype';
  };
  function toBase64(bytes) {
    let out = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      out += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(out);
  }
  function fromBase64(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }
  function fontOption(family) {
    const sel = $('font');
    if (![...sel.options].some(o => o.value === family)) sel.append(new Option(family, family));
  }
  async function registerFont(family, buffer) {
    const face = new FontFace(family, buffer, { display: 'swap' });
    await face.load();                       // resolve before any canvas measurement
    document.fonts.add(face);
    fontOption(family);
    return family;
  }
  async function installFont(input, name) {
    const bytes = new Uint8Array(input instanceof ArrayBuffer ? input : await input.arrayBuffer());
    if (!bytes.length) throw new Error('That font file is empty.');
    if (bytes.byteLength > MAX_FONT_BYTES) {
      throw new Error(`That font is ${(bytes.byteLength / 1048576).toFixed(1)} MB; the limit is 1.5 MB. Use a WOFF2 build, which is usually under 100 KB.`);
    }
    const family = familyFromName(name);
    await registerFont(family, bytes.slice(0));
    customFonts.set(family, { base64: toBase64(bytes), format: fontFormat(name) });
    saveFonts();
    const layer = selected();
    if (layer && layer.kind === 'text') { layer.font = family; refreshInspector(); paint(); persist(); }
    return family;
  }
  function saveFonts() {
    try {
      const payload = {};
      for (const [family, data] of customFonts) payload[family] = data;
      localStorage.setItem(FONT_STORE, JSON.stringify(payload));
    } catch { report('Fonts loaded for this session, but too large to remember after a reload.', true); }
  }
  async function restoreFonts() {
    let saved;
    try { saved = JSON.parse(localStorage.getItem(FONT_STORE) || 'null'); } catch { return; }
    if (!saved || typeof saved !== 'object') return;
    for (const [family, data] of Object.entries(saved)) {
      if (!data || typeof data.base64 !== 'string') continue;
      try {
        const bytes = fromBase64(data.base64);
        if (bytes.byteLength > MAX_FONT_BYTES) continue;
        await registerFont(family, bytes);
        customFonts.set(family, { base64: data.base64, format: data.format || 'woff2' });
      } catch { /* a corrupt entry must never block startup */ }
    }
  }

  /* ==================== metadata preservation ===========================
     Canvas re-encoding drops EXIF and the ICC profile, which is the one
     complaint a colour-conscious photographer will raise. These helpers copy
     the useful segments back into the encoded file. The pixels are already
     upright, so EXIF orientation is reset to 1 to avoid double rotation. */
  function setExifOrientation(seg, tiff) {
    const b = seg;
    if (tiff + 10 > b.length) return;
    const little = b[tiff] === 0x49 && b[tiff + 1] === 0x49;
    const big = b[tiff] === 0x4D && b[tiff + 1] === 0x4D;
    if (!little && !big) return;
    const u16 = o => little ? (b[o] | (b[o + 1] << 8)) : ((b[o] << 8) | b[o + 1]);
    const u32 = o => little
      ? (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0
      : ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
    if (u16(tiff + 2) !== 0x2A) return;
    const ifd = tiff + u32(tiff + 4);
    if (ifd + 2 > b.length) return;
    const count = u16(ifd);
    for (let k = 0; k < count; k++) {
      const e = ifd + 2 + k * 12;
      if (e + 12 > b.length) return;
      if (u16(e) === 0x0112) {                       // Orientation
        b[e + 8] = little ? 1 : 0;
        b[e + 9] = little ? 0 : 1;
        return;
      }
    }
  }
  function jpegMetaSegments(src) {
    const found = [];
    if (src.length < 4 || src[0] !== 0xFF || src[1] !== 0xD8) return found;
    let i = 2;
    while (i + 4 <= src.length) {
      if (src[i] !== 0xFF) { i++; continue; }
      const marker = src[i + 1];
      if (marker === 0x01 || (marker >= 0xD0 && marker <= 0xD9)) { i += 2; continue; }
      if (marker === 0xDA) break;                    // start of scan: metadata is behind us
      const len = (src[i + 2] << 8) | src[i + 3];
      if (len < 2) break;
      const end = i + 2 + len;
      if (end > src.length) break;
      const isExif = marker === 0xE1 && src[i + 4] === 0x45 && src[i + 5] === 0x78 && src[i + 6] === 0x69 && src[i + 7] === 0x66;
      const isIcc = marker === 0xE2 && src[i + 4] === 0x49 && src[i + 5] === 0x43 && src[i + 6] === 0x43;
      if (isExif) {
        const copy = src.slice(i, end);
        setExifOrientation(copy, 10);                // FF E1 len len "Exif" -> TIFF at +10
        found.push(copy);
      } else if (isIcc) {
        found.push(src.slice(i, end));
      }
      i = end;
    }
    return found;
  }
  function pngMetaChunks(src) {
    const found = [];
    const sig = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
    if (src.length < 8 || sig.some((v, k) => src[k] !== v)) return found;
    let i = 8;
    while (i + 12 <= src.length) {
      const len = ((src[i] << 24) | (src[i + 1] << 16) | (src[i + 2] << 8) | src[i + 3]) >>> 0;
      const type = String.fromCharCode(src[i + 4], src[i + 5], src[i + 6], src[i + 7]);
      const end = i + 12 + len;
      if (end > src.length) break;
      if (type === 'eXIf') {
        const copy = src.slice(i, end);
        setExifOrientation(copy, 8);        // 4 length + 4 type, then the TIFF block
        // Mutating the payload invalidates the chunk CRC, and a bad CRC makes
        // the whole PNG unreadable. Recompute it over type + payload.
        const crc = crc32(copy.subarray(4, copy.length - 4));
        const o = copy.length - 4;
        copy[o] = (crc >>> 24) & 255;
        copy[o + 1] = (crc >>> 16) & 255;
        copy[o + 2] = (crc >>> 8) & 255;
        copy[o + 3] = crc & 255;
        found.push(copy);
      } else if (type === 'iCCP') {
        found.push(src.slice(i, end));
      }
      if (type === 'IEND') break;
      i = end;
    }
    return found;
  }
  /* Chromium's encoder writes its own ICC profile (and sometimes an APP0 only).
     Splicing the original on top would leave two competing profiles, so the
     encoder's EXIF/ICC segments are removed first and exactly one of each is
     inserted from the source file. */
  function jpegRebuild(src, drop) {
    const parts = [src.slice(0, 2)];                 // SOI
    let i = 2;
    while (i + 4 <= src.length) {
      if (src[i] !== 0xFF) break;
      const marker = src[i + 1];
      if (marker === 0xDA) { parts.push(src.slice(i)); break; }   // SOS + entropy data
      if (marker === 0x01 || (marker >= 0xD0 && marker <= 0xD9)) { parts.push(src.slice(i, i + 2)); i += 2; continue; }
      const len = (src[i + 2] << 8) | src[i + 3];
      if (len < 2) { parts.push(src.slice(i)); break; }
      const end = i + 2 + len;
      if (end > src.length) { parts.push(src.slice(i)); break; }
      const exif = marker === 0xE1 && src[i + 4] === 0x45 && src[i + 5] === 0x78 && src[i + 6] === 0x69 && src[i + 7] === 0x66;
      const icc = marker === 0xE2 && src[i + 4] === 0x49 && src[i + 5] === 0x43 && src[i + 6] === 0x43;
      if (!((drop.exif && exif) || (drop.icc && icc))) parts.push(src.slice(i, end));
      i = end;
    }
    return parts;
  }
  function pngRebuild(src, drop) {
    const parts = [src.slice(0, 8)];
    let i = 8;
    while (i + 12 <= src.length) {
      const len = ((src[i] << 24) | (src[i + 1] << 16) | (src[i + 2] << 8) | src[i + 3]) >>> 0;
      const type = String.fromCharCode(src[i + 4], src[i + 5], src[i + 6], src[i + 7]);
      const end = i + 12 + len;
      if (end > src.length) { parts.push(src.slice(i)); break; }
      if (!((drop.icc && type === 'iCCP') || (drop.exif && type === 'eXIf'))) parts.push(src.slice(i, end));
      i = end;
      if (type === 'IEND') break;
    }
    return parts;
  }

  async function preserveMetadata(blob, file, mime) {
    if (!file || (mime !== 'image/jpeg' && mime !== 'image/png')) return blob;
    try {
      const src = new Uint8Array(await file.arrayBuffer());
      const extra = mime === 'image/jpeg' ? jpegMetaSegments(src) : pngMetaChunks(src);
      if (!extra.length) return blob;
      const out = new Uint8Array(await blob.arrayBuffer());
      if (mime === 'image/jpeg') {
        const parts = jpegRebuild(out, { exif: true, icc: true });
        return new Blob([parts[0], ...extra, ...parts.slice(1)], { type: mime });
      }
      const parts = pngRebuild(out, { exif: true, icc: true });
      // PNG chunks: signature, then IHDR, then our metadata, then the rest.
      return new Blob([parts[0], parts[1], ...extra, ...parts.slice(2)], { type: mime });
    } catch { return blob; }
  }

  const recipeProps = ['kind','name','text','visible','layout','blend','x','y','size','opacity','angle','gap','motion','start','end','font','weight','fill','outline','outlineWidth','shadow','plate','mediaName'];

  /* One validator shared by recipe import and session restore, so a corrupt or
     hostile JSON blob can never inject an out-of-range value or an unknown kind. */
  function sanitizeLayer(raw) {
    if (!raw || !['text','image','video'].includes(raw.kind)) throw new Error('Invalid layer.');
    const l = makeLayer(raw.kind);
    for (const [k,max] of Object.entries({name:60,text:600,mediaName:255})) if (typeof raw[k] === 'string') l[k] = raw[k].slice(0,max);
    for (const key of ['visible','shadow','plate']) if (typeof raw[key] === 'boolean') l[key] = raw[key];
    for (const [key,range] of Object.entries(limits)) if (typeof raw[key] === 'number' && Number.isFinite(raw[key])) l[key] = clamp(raw[key],...range);
    for (const key of ['layout','blend','font','weight']) if ([...$(key).options].some(o => o.value === raw[key])) l[key] = raw[key];
    for (const key of ['fill','outline']) if (/^#[a-f0-9]{6}$/i.test(raw[key])) l[key] = raw[key];
    return l;
  }

  /* Settings survive a reload. Media files cannot be stored, so image and video
     layers are restored with their geometry and remembered filename but need a
     relink — exactly like a recipe. */
  const STORE = 'wm-studio-v2';
  let persistTimer = 0;
  function persist() {
    clearTimeout(persistTimer);
    persistTimer = setTimeout(flushSave,250);
  }
  function flushSave() {
    if (!persistTimer) return;
    clearTimeout(persistTimer);
    persistTimer = 0;
    try {
      localStorage.setItem(STORE, JSON.stringify({
        layers: state.layers.map(l => Object.fromEntries(recipeProps.map(k => [k,l[k]]))),
        client: $('client').value, project: $('project').value
      }));
    } catch { /* private mode or quota: persistence is optional */ }
  }
  function restore() {
    let saved;
    try { saved = JSON.parse(localStorage.getItem(STORE) || 'null'); } catch (e) { return false; }
    if (!saved || !Array.isArray(saved.layers) || saved.layers.length > maxLayers) return false;
    let next;
    try { next = saved.layers.map(sanitizeLayer); } catch (e) { return false; }
    if (typeof saved.client === 'string') $('client').value = saved.client.slice(0,100);
    if (typeof saved.project === 'string') $('project').value = saved.project.slice(0,100);
    setLayers(next,false);
    const missing = next.filter(l => l.kind !== 'text').length;
    if (missing) report(`${next.length} layer${next.length === 1 ? '' : 's'} restored. Relink ${missing} media layer${missing === 1 ? '' : 's'} before exporting.`);
    else report(next.length ? 'Your layers were restored from last time.' : 'Your empty layer stack was restored.');
    return true;
  }
  /* Start over. Sources, layers, client details and the saved session all
     return to what a first-time visitor sees. The user's files are never
     touched; only the editor state and the localStorage copy are cleared. */
  function applyReset() {
    state.sources = [];
    state.compare = false;
    void switchSource(-1);
    setLayers(looks.proof(), false);
    for (const id of ['client','project','recipients','trimEnd']) $(id).value = '';
    $('trimStart').value = '0';
    $('preset').value = 'proof';
    $('edge').value = '0';
    $('quality').value = '90';
    $('fps').value = '30';
    $('audio').checked = true;
    $('volume').value = '100';
    $('scrub').value = '0';
    try { localStorage.removeItem(STORE); } catch { /* storage may be blocked */ }
    refreshExport(true);
    paint();
  }
  function resetAll() {
    if (state.busy) { report('Cancel or finish the export before resetting.', true); return; }
    if (!confirm('Reset everything? This clears your sources, layers, client details and saved settings. Your original files are not touched.')) return;
    applyReset();
    report('Reset to defaults. Add a photo or video to start again.');
  }
  function saveRecipe() {
    const layers = state.layers.map(l => Object.fromEntries(recipeProps.map(key => [key,l[key]])));
    download(new Blob([JSON.stringify({schema:'watermark-studio/1',layers},null,2)+'\n'],{type:'application/json'}),'watermark-recipe.json');
    report('Recipe download requested. Media and recipient fields were not embedded.');
  }
  async function importRecipe(file) {
    if (!file || state.busy) return;
    if (file.size > 100000) throw new Error('Recipe exceeds the 100 KB limit.');
    let r;
    try {
      r = JSON.parse(await file.text());
    } catch {
      throw new Error('That file is not valid JSON, so it is not a Watermark Studio recipe.');
    }
    if (state.busy) return;
    if (r?.schema !== 'watermark-studio/1' || !Array.isArray(r.layers) || r.layers.length > maxLayers) throw new Error('This is not a supported Watermark Studio recipe.');
    let next;
    try { next = r.layers.map(sanitizeLayer); } catch (e) { throw new Error('Invalid layer in recipe.'); }
    if (state.layers.length && !confirm('Replace your current layers with this recipe?')) return;
    setLayers(next); report('Recipe loaded. Relink any image or video layers before exporting.');
  }

  function trimRange(duration) {
    const first = $('trimStart'), last = $('trimEnd');
    const start = first.value === '' ? 0 : first.valueAsNumber;
    const end = last.value === '' ? duration : last.valueAsNumber;
    if (first.validity.badInput || last.validity.badInput || !(start >= 0 && end > start && end <= duration)) {
      return {error:'Trim start must be before trim end, within the source duration.'};
    }
    if (end - start < 0.05) return {error:'Choose a trim range of at least 0.05 seconds.'};
    return {start,end};
  }
  const formatSeconds = seconds => Number(seconds.toFixed(3)).toString();
  function updateTrim(id) {
    if (!isVideo() || !source() || state.busy) return;
    if (id && state.media) {
      // Floor to milliseconds so a point at the very end never exceeds duration.
      $(id).value = formatSeconds(Math.floor(time()*1000)/1000);
    }
    source().trim = {start:$('trimStart').value,end:$('trimEnd').value};
    refreshExport();
  }
  function formats() {
    if (!isVideo()) return imageFormats;
    const all = WMVideo.formats();
    // A video-only codec string silently drops an added audio track, so when the
    // user asks to keep source audio only offer formats that can actually carry it.
    return $('audio').checked ? all.filter(f => f.audio !== false) : all;
  }
  function refreshExport(reset = false) {
    const options = formats();
    const current = $('format').value;
    const signature = options.map(f => f.mime).join('|');
    if (reset || signature !== $('format').dataset.signature) {
      $('format').replaceChildren(...options.map(f => new Option(f.label,f.mime)));
      $('format').dataset.signature = signature;
      if (options.some(f => f.mime === current)) $('format').value = current;
      if (!options.length) $('format').append(new Option('Not supported',''));
    }
    document.querySelectorAll('.metaRow').forEach(e => { e.hidden = isVideo() || !state.media; });
    $('videoSettings').hidden = !isVideo();
    $('recipientDetails').hidden = isVideo();
    $('exportBatch').hidden = isVideo();
    const video = isVideo() && state.media;
    const range = video ? trimRange(state.media.el.duration) : null;
    $('trimHint').textContent = range?.error ?? (range ? `Clip length: ${formatSeconds(range.end-range.start)} s. Export runs in real time.` : 'Load a video to set its trim range.');
    $('trimHint').dataset.error = Boolean(range?.error);
    $('setTrimStart').disabled = $('setTrimEnd').disabled = !video || !!state.busy;
    $('exportOne').disabled = !state.media || state.pending || !!state.busy || !$('format').value || Boolean(range?.error);
    $('exportBatch').disabled = !!state.busy || !state.sources.some(e => e.kind === 'image');
    $('qualityRow').hidden = $('format').value === 'image/png';
    $('qualityValue').textContent = $('quality').value+'%';
    $('cancel').hidden = !state.busy; $('progress').hidden = !state.busy; $('exportSettings').disabled = !!state.busy;
    $('resetAll').disabled = !!state.busy;
  }
  function usableLayers(list, entry, vars) {
    const video = entry.kind === 'video';
    const layers = visibleLayers(list,video).filter(l => l.opacity > 0);
    if (layers.some(l => l.kind !== 'text' && !l.source)) throw new Error('Relink or turn off missing media layers before exporting.');
    if (video && layers.some(l => l.end != null && l.end <= l.start)) throw new Error('Each visible layer must disappear after it appears.');
    const marks = layers.filter(l => l.kind !== 'text' || WMRender.expand(l.text,vars).trim());
    if (!marks.length) throw new Error(`No visible ${video ? '' : 'photo '}watermark layer. Add a mark before exporting.`);
    return marks;
  }
  function dimensions(media,edge,video) {
    const scale = edge ? Math.min(1,edge/Math.max(media.width,media.height)) : 1;
    const limit = video ? 16777216 : 40000000;
    const convert = value => video ? Math.max(2,Math.round(value*scale/2)*2) : Math.max(1,Math.round(value*scale));
    const width = convert(media.width), height = convert(media.height);
    if (width*height > limit || Math.max(width,height) > (video ? 8192 : 16384)) throw new Error('That output is too large for reliable browser export. Pick a smaller long edge.');
    return {width,height};
  }
  function photoBlob(media, entry, settings, recipient) {
    const {format,edge,quality,project,date,layers} = settings;
    const vars = personVars(entry,recipient,project,date);
    const marks = usableLayers(layers,entry,vars);
    const c = document.createElement('canvas'); Object.assign(c,dimensions(media,edge,false));
    const context = c.getContext('2d');
    if (!context) throw new Error('Could not allocate an export canvas. Try a smaller long edge.');
    WMRender.draw(context,media.el,marks,0,vars);
    if (format.mime === 'image/jpeg') { context.globalCompositeOperation = 'destination-over'; context.fillStyle = '#fff'; context.fillRect(0,0,c.width,c.height); }
    return new Promise((resolve,reject) => c.toBlob(blob => {
      c.width = c.height = 1;
      if (blob?.type === format.mime) resolve({blob,ext:format.ext}); else reject(new Error('Image encoder failed. Try PNG or a smaller size.'));
    },format.mime,quality));
  }
  function opts() {
    return {format:formats().find(f => f.mime === $('format').value), edge:+$('edge').value, quality:+$('quality').value/100, client:$('client').value.trim(), project:$('project').value.trim(), date:today(), layers:state.layers.map(l => ({...l})), fps:+$('fps').value,audio:$('audio').checked};
  }
  function startJob() {
    const controller = new AbortController(); state.busy = controller;
    if (isVideo()) state.media?.el.pause();
    for (const l of state.layers) if (l.kind === 'video') l.source?.pause();
    document.querySelectorAll('.workspace>aside:first-child,.proofcard,#inspector').forEach(e => e.inert = true);
    $('progress').value = 0; refreshExport(); return controller.signal;
  }
  function endJob() {
    state.busy = null; document.querySelectorAll('.workspace>aside:first-child,.proofcard,#inspector').forEach(e => e.inert = false); refreshExport(); schedule();
  }
  async function exportOne() {
    if (state.busy || !state.media) return;
    const entry = source(), m = state.media, settings = opts();
    if (!settings.format) throw new Error('No suitable output format in this browser.');
    const range = entry.kind === 'video' ? trimRange(m.el.duration) : null;
    if (range?.error) throw new Error(range.error);
    const signal = startJob();
    report(`Exporting ${entry.file.name}…`);
    try {
      let out;
      if (entry.kind === 'video') {
        const vars = personVars(entry,settings.client,settings.project,settings.date);
        const layers = usableLayers(settings.layers,entry,vars);
        const {start,end} = range;
        if (!layers.some(l => l.start < end && (l.end ?? Infinity) > start)) throw new Error('No visible watermark overlaps the selected trim range.');
        out = await WMVideo.exportClip({file:entry.file,...dimensions(m,settings.edge,true),fps:settings.fps,start,end,format:settings.format,quality:settings.quality,audio:settings.audio,layers,signal,onProgress:p => $('progress').value = p,render:(context,base,exportLayers,t) => WMRender.draw(context,base,exportLayers,t,vars)});
      } else {
        out = await photoBlob(m,entry,settings,settings.client);
        if ($('preserveMeta').checked) out = { ...out, blob: await preserveMetadata(out.blob, entry.file, settings.format.mime) };
      }
      abortCheck(signal);
      const name = `${safe(stem(entry.file.name))}-proof.${out.ext}`;
      download(out.blob,name); report(`Download requested: ${name}`);
    } finally { endJob(); }
  }

  // Uncompressed UTF-8 ZIP32: images already use compression. No library or server.
  const crcTable = Uint32Array.from({length:256},(_,i) => { for(let n=0;n<8;n++) i = (i>>>1)^((i&1) ? 0xedb88320 : 0); return i>>>0; });
  function crc32(bytes) { let c = 0xffffffff; for (const b of bytes) c = (c>>>8)^crcTable[(c^b)&255]; return (c^0xffffffff)>>>0; }
  const header = size => { const b = new Uint8Array(size), d = new DataView(b.buffer); return {b, u:(i,v)=>d.setUint16(i,v,true), w:(i,v)=>d.setUint32(i,v,true)}; };
  function zip(entries) {
    let offset = 0, dirSize = 0; const body = [], central = [], enc = new TextEncoder();
    for (const {name,data} of entries) {
      const path = enc.encode(name), crc = crc32(data), lh = header(30), ch = header(46);
      lh.w(0,0x04034b50); lh.u(4,20); lh.u(6,2048); lh.u(12,33); lh.w(14,crc); lh.w(18,data.length); lh.w(22,data.length); lh.u(26,path.length);
      ch.w(0,0x02014b50); ch.u(4,20); ch.u(6,20); ch.u(8,2048); ch.u(14,33); ch.w(16,crc); ch.w(20,data.length); ch.w(24,data.length); ch.u(28,path.length); ch.w(42,offset);
      body.push(lh.b,path,data); central.push(ch.b,path); offset += lh.b.length+path.length+data.length; dirSize += ch.b.length+path.length;
    }
    const end = header(22); end.w(0,0x06054b50); end.u(8,entries.length); end.u(10,entries.length); end.w(12,dirSize); end.w(16,offset);
    return new Blob([...body,...central,end.b],{type:'application/zip'});
  }
  async function exportBatch() {
    if (state.busy || isVideo()) return;
    const photos = state.sources.filter(e => e.kind === 'image'), settings = opts();
    if (!photos.length || !settings.format) throw new Error('Add photos before exporting a batch.');
    const roster = [...new Set($('recipients').value.split(/\r?\n/).map(p => p.trim().slice(0,100)).filter(Boolean))];
    const recipients = roster.length ? roster : [settings.client];
    const total = photos.length*recipients.length;
    if (total > 100) throw new Error('Batch limit: 100 photo × recipient exports. Split this batch into smaller groups.');
    if (recipients.length > 1 && !settings.layers.some(l => l.visible && l.opacity > 0 && l.kind === 'text' && /\{(?:client|proof)\}/.test(l.text))) throw new Error('Add a visible {client} or {proof} token before exporting to multiple recipients.');
    const signal = startJob(), entries = [];
    let bytes = 0;
    try {
      for (const [i,entry] of photos.entries()) {
        abortCheck(signal);
        const m = await openAsset(entry.file,'image');
        try {
          for (const [j,recipient] of recipients.entries()) {
            abortCheck(signal);
            report(`Creating proof ${entries.length+1}/${total}…`);
            let out = await photoBlob(m,entry,settings,recipient);
            if ($('preserveMeta').checked) out = { ...out, blob: await preserveMetadata(out.blob, entry.file, settings.format.mime) };
            bytes += out.blob.size;
            if (bytes > 150*1024*1024) throw new Error('Batch exceeds 150 MiB. Lower the long edge or split into smaller groups.');
            const label = roster.length ? `${j+1}-${safe(recipient)}/` : '';
            entries.push({name:`${label}${i+1}-${safe(stem(entry.file.name))}-proof.${out.ext}`,data:new Uint8Array(await out.blob.arrayBuffer())});
            $('progress').value = entries.length/total;
            await new Promise(resolve => setTimeout(resolve,0));
          }
        } finally { m.close(); }
      }
      abortCheck(signal); download(zip(entries),'watermark-proofs.zip'); report(`ZIP download requested: ${entries.length} proof${entries.length === 1 ? '' : 's'}.`);
    } finally { endJob(); }
  }

  listen('sourceDrop','click',()=>$('sourceInput').click());
  listen('sourceInput','change', e=>{ addSources(e.target.files); e.target.value=''; });
  listen('sourceSelect','change', e=>void switchSource(+e.target.value));
  listen('resetAll','click',resetAll);
  listen('fontUpload','click',()=>$('fontFile').click());
  listen('fontFile','change', e=>{
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    installFont(file, file.name)
      .then(family => { $('fontName').textContent = family + ' · saved on this device'; report(`Font “${family}” loaded.`); })
      .catch(err => fail(err));
  });
  listen('sourceClear','click',()=>{ state.sources=[]; void switchSource(-1); report('Sources cleared. Layers kept.'); });
  for (const event of ['dragenter','dragover','dragleave','drop']) document.addEventListener(event,e=>{
    if (!e.dataTransfer?.types.includes('Files')) return;
    e.preventDefault(); $('sourceDrop').classList.toggle('hot',event === 'dragenter' || event === 'dragover');
    if(event === 'drop') addSources(e.dataTransfer.files);
  });
  document.addEventListener('paste',e=>{
    if (e.target.closest?.('input,textarea,[contenteditable]')) return;
    if(e.clipboardData?.files?.length){ e.preventDefault(); addSources(e.clipboardData.files); }
  });
  listen('addText','click',()=>addLayer('text'));
  listen('addImage','click',()=>pickLayerFile('image'));
  listen('addVideo','click',()=>pickLayerFile('video'));
  listen('replaceMedia','click',()=>{ const l=selected(); if(l) pickLayerFile(l.kind,l.id); });
  listen('layerFile','change', e=>{ const f=e.target.files[0]; e.target.value=''; void attach(f,mediaRequest).catch(fail); });
  listen('applyPreset','click',()=>{
    const key = $('preset').value;
    if (key === 'orbit' && !isVideo()) { report('The Orbit look needs a video source. Add a video to use it.', true); return; }
    if (!state.layers.length || confirm('Replace your current layers with this look?')) {
      setLayers(looks[key]()); report('Look applied. Customize any layer.');
    }
  });
  listen('saveRecipe','click',saveRecipe);
  listen('openRecipe','click',()=>$('recipeFile').click());
  listen('recipeFile','change',e=>{ const f=e.target.files[0]; e.target.value=''; void importRecipe(f).catch(fail); });
  listen('layerName','input',e=>{ const l=selected(); if(l){ l.name=e.target.value; refreshLayers(); } });
  listen('layerText','input',e=>{ const l=selected(); if(l){ l.text=e.target.value; persist(); schedule(); } });
  for (const field of fields) field.addEventListener('input',()=>{
    const l=selected(); if(!l) return;
    const k=field.dataset.prop;
    if (field.type === 'checkbox') l[k]=field.checked;
    else if (field.type === 'number') {
      if (k === 'end' && field.value === '' && !field.validity.badInput) l[k]=null;
      else if (Number.isFinite(field.valueAsNumber)) l[k]=clamp(field.valueAsNumber,...limits[k]);
    } else l[k]=field.value;
    persist(); refreshInspector(false); schedule();
  });
  for (const field of fields.filter(f=>f.type==='number')) field.addEventListener('change',()=>{ const l=selected(); if(l) field.value=l[field.dataset.prop] ?? ''; });
  for (const button of document.querySelectorAll('[data-pos]')) button.onclick=()=>{ const l=selected(); if(l){ [l.x,l.y]=button.dataset.pos.split(',').map(Number); persist(); refreshInspector(); schedule(); } };
  listen('raise','click',()=>moveLayer(1)); listen('lower','click',()=>moveLayer(-1));
  listen('deleteLayer','click',()=>{ const l=selected(); if(!l) return; releaseLayer(l); state.layers=state.layers.filter(x=>x!==l); state.selected=state.layers.at(-1)?.id ?? null; refreshLayers(); refreshInspector(); paint(); });
  listen('duplicate','click',async()=>{
    const l=selected(); if(!l) return;
    let asset;
    try {
      if(l.file) asset=await openAsset(l.file,l.kind);
      if (state.busy) { asset?.close(); return; }
      const {id,kind,...values}=l;
      if (!addLayer(kind,{...values,name:(l.name+' copy').slice(0,60),asset:asset || null,source:asset?.el || null})) asset?.close();
    } catch(err) { asset?.close(); fail(err); }
  });
  function position(e) { const l=selected(); if(!l || state.busy || state.compare || l.layout!=='anchor') return; const r=canvas.getBoundingClientRect(); l.x=+clamp((e.clientX-r.left)/r.width*100,0,100).toFixed(1); l.y=+clamp((e.clientY-r.top)/r.height*100,0,100).toFixed(1); $('x').value=l.x; $('y').value=l.y; persist(); schedule(); }
  canvas.onpointerdown=e=>{ if (e.button===0 && !state.busy && selected()?.layout==='anchor' && !state.compare) { canvas.setPointerCapture(e.pointerId); position(e); } };
  canvas.onpointermove=e=>{ if (canvas.hasPointerCapture(e.pointerId)) position(e); };
  listen('compare','click',()=>{ state.compare=!state.compare; refreshInspector(false); paint(); });
  listen('play','click',()=>{ const v=state.media?.el; if (!isVideo() || !v || state.busy) return; if(v.paused){ if(v.ended) v.currentTime=0; v.play().catch(fail); } else v.pause(); });
  listen('scrub','input',e=>{ if (isVideo() && state.media && !state.busy) { state.media.el.currentTime=+e.target.value; schedule(); } });
  for(const id of ['client','project']) listen(id,'input',()=>{ persist(); schedule(); });
  for (const id of ['trimStart','trimEnd']) listen(id,'input',()=>updateTrim());
  listen('setTrimStart','click',()=>updateTrim('trimStart'));
  listen('setTrimEnd','click',()=>updateTrim('trimEnd'));
  for(const id of ['format','quality','audio']) listen(id,'input',()=>refreshExport());
  listen('exportOne','click',()=>void exportOne().catch(fail)); listen('exportBatch','click',()=>void exportBatch().catch(fail));
  listen('cancel','click',()=>{ state.busy?.abort(); report('Canceling export…'); });
  addEventListener('resize',schedule);
  addEventListener('pagehide',flushSave);
  document.addEventListener('visibilitychange',()=>{
    if (!document.hidden) return;
    flushSave();
    if (state.busy && isVideo()) { state.busy.abort(); report('Video export canceled because the tab lost visibility.'); }
  });
  /* =========================================================================
     AGENT API — window.WatermarkStudio
     A promise-based surface for scripts and AI agents. It drives the same
     state, renderer and encoders as the UI, so output is identical to the
     button's. Nothing here touches a native dialog.
     ======================================================================= */
  const api = {};
  let apiReadyResolve;
  api.ready = new Promise(resolve => { apiReadyResolve = resolve; });

  const EXT_BY_TYPE = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif',
                         'image/avif': 'avif', 'image/bmp': 'bmp', 'image/svg+xml': 'svg',
                         'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov' };
  /* Raw bytes carry no MIME type, but agents pass ArrayBuffers constantly.
     Identify the format from its magic number instead of trusting metadata. */
  function sniffType(bytes) {
    const b = bytes;
    const at = (o, text) => { for (let i = 0; i < text.length; i++) if (b[o + i] !== text.charCodeAt(i)) return false; return true; };
    if (b.length >= 3 && b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return 'image/jpeg';
    if (b.length >= 8 && b[0] === 0x89 && at(1, 'PNG')) return 'image/png';
    if (b.length >= 4 && at(0, 'GIF8')) return 'image/gif';
    if (b.length >= 12 && at(0, 'RIFF') && at(8, 'WEBP')) return 'image/webp';
    if (b.length >= 2 && b[0] === 0x42 && b[1] === 0x4D) return 'image/bmp';
    if (b.length >= 12 && at(4, 'ftyp')) {
      if (at(8, 'avif') || at(8, 'avis')) return 'image/avif';
      if (at(8, 'qt  ')) return 'video/quicktime';
      return 'video/mp4';
    }
    if (b.length >= 4 && b[0] === 0x1A && b[1] === 0x45 && b[2] === 0xDF && b[3] === 0xA3) return 'video/webm';
    try {
      const head = new TextDecoder().decode(b.subarray(0, 80)).trimStart();
      if (head.startsWith('<?xml') || head.startsWith('<svg') || head.startsWith('<!--')) return 'image/svg+xml';
    } catch { /* not text */ }
    return '';
  }
  const asFile = (data, name) => {
    if (data instanceof File) return data;
    if (data instanceof Blob) {
      const ext = EXT_BY_TYPE[data.type] || (data.type.startsWith('video/') ? 'mp4' : 'png');
      return new File([data], name || ('source.' + ext), { type: data.type || 'application/octet-stream' });
    }
    return new File([data], name || 'source.bin');
  };

  async function apiLoad(input) {
    if (!input) throw new Error('load() needs a File, Blob, ArrayBuffer or URL.');
    // Always end up with a named File: a bare Blob has no .name, and the
    // export path derives the output filename from it.
    let file;
    if (typeof input === 'string') {
      const res = await fetch(input);
      if (!res.ok) throw new Error(`Could not download ${input} (HTTP ${res.status}).`);
      const blob = await res.blob();
      if (!/^(image|video)\//.test(blob.type) && blob.type) {
        throw new Error(`${input} returned ${blob.type}, not an image or video. Check the URL points at the media file itself.`);
      }
      const name = input.split('?')[0].split('/').pop() || 'source';
      file = new File([blob], name, { type: blob.type });
    } else {
      file = asFile(input);
    }
    // A File, Blob or ArrayBuffer may have no type (or a generic one).
    if (!kindOf(file)) {
      const head = new Uint8Array(await file.slice(0, 80).arrayBuffer());
      const guess = sniffType(head);
      if (guess) {
        const ext = EXT_BY_TYPE[guess] || 'bin';
        file = new File([file], 'source.' + ext, { type: guess });
      }
    }
    const kind = kindOf(file);
    if (!kind) throw new Error(`Unsupported file type: ${file.name || file.type}. Use an image or a video.`);
    if (state.busy) throw new Error('An export is running. Await it before loading new media.');
    state.sources = [{file, kind}];
    await switchSource(0);
    if (!state.media) throw new Error(`The browser could not decode ${file.name}. Try a different codec or format.`);
    return {kind, width: state.media.width, height: state.media.height, duration: kind === 'video' ? state.media.el.duration : null};
  }

  function apiSetLayers(specs) {
    if (!Array.isArray(specs)) throw new Error('setLayers() needs an array of layer objects.');
    if (specs.length > maxLayers) throw new Error(`Too many layers: ${specs.length} of ${maxLayers} allowed.`);
    const next = specs.map(spec => sanitizeLayer(spec && spec.kind ? spec : {...spec, kind: 'text'}));
    setLayers(next);
    return next.length;
  }

  function apiAddLayer(spec) {
    const layer = sanitizeLayer(spec && spec.kind ? spec : {...spec, kind: 'text'});
    if (!addLayer(layer.kind, layer)) throw new Error('Could not add the layer (limit reached).');
    return state.layers.at(-1).id;
  }

  function apiRemoveLayer(id) {
    const i = state.layers.findIndex(l => l.id === id);
    if (i < 0) return false;
    releaseLayer(state.layers[i]);
    state.layers.splice(i, 1);
    state.selected = state.layers.at(-1)?.id ?? null;
    refreshLayers(); refreshInspector(); paint();
    return true;
  }

  function apiApplyPreset(name) {
    if (!looks[name]) throw new Error(`Unknown preset “${name}”. Use one of: ${Object.keys(looks).join(', ')}.`);
    if (name === 'orbit' && !isVideo()) throw new Error('The orbit preset needs a video source.');
    setLayers(looks[name]());
    return name;
  }

  function apiSetProof({client, project, date} = {}) {
    if (typeof client === 'string') $('client').value = client.slice(0, 100);
    if (typeof project === 'string') $('project').value = project.slice(0, 100);
    persist();
    schedule();
    return {client: $('client').value, project: $('project').value, date: date || today()};
  }

  function apiResolveFormat(kind, mime) {
    const list = kind === 'video' ? WMVideo.formats() : imageFormats;
    if (!list.length) throw new Error(kind === 'video' ? 'This browser cannot record video.' : 'This browser cannot encode images.');
    if (!mime) return list[0];
    const found = list.find(f => f.mime === mime) || list.find(f => f.mime.split(';')[0] === mime.split(';')[0]);
    if (!found) throw new Error(`Unsupported format “${mime}”. Available: ${list.map(f => f.mime).join(', ')}.`);
    return found;
  }

  async function apiExportImage(options = {}) {
    if (!state.media) throw new Error('Load an image first with WatermarkStudio.load().');
    if (isVideo()) throw new Error('The current source is a video. Use exportVideo().');
    const format = apiResolveFormat('image', options.format || 'image/png');
    const settings = {
      format, edge: +options.longEdge || 0,
      quality: options.quality == null ? 0.92 : clamp(+options.quality, 0.01, 1),
      project: options.project ?? $('project').value.trim(),
      date: options.date || today(),
      layers: state.layers.map(l => ({...l}))
    };
    const entry = source();
    let out = await photoBlob(state.media, entry, settings, options.client ?? $('client').value.trim());
    if (options.preserveMetadata !== false) out = { ...out, blob: await preserveMetadata(out.blob, entry.file, format.mime) };
    return {blob: out.blob, ext: out.ext, filename: `${safe(stem(entry.file.name))}-proof.${out.ext}`, mime: format.mime};
  }

  async function apiExportVideo(options = {}) {
    if (!state.media) throw new Error('Load a video first with WatermarkStudio.load().');
    if (!isVideo()) throw new Error('The current source is an image. Use exportImage().');
    const entry = source(), media = state.media, duration = media.el.duration;
    const format = apiResolveFormat('video', options.format);
    const start = options.start == null ? 0 : Math.max(0, +options.start);
    const end = options.end == null ? duration : Math.min(duration, +options.end);
    if (!(end > start)) throw new Error('The trim end must be after the trim start.');
    const vars = personVars(entry, options.client ?? $('client').value.trim(), options.project ?? $('project').value.trim(), options.date || today());
    const layers = usableLayers(state.layers.map(l => ({...l})), entry, vars);
    if (!layers.some(l => l.start < end && (l.end ?? Infinity) > start)) throw new Error('No visible watermark overlaps the trimmed range.');
    if (state.busy) throw new Error('An export is already running.');
    state.busy = new AbortController();
    try {
      const out = await WMVideo.exportClip({
        file: entry.file, ...dimensions(media, +options.longEdge || 0, true),
        fps: +options.fps || 30, start, end, format,
        quality: options.quality == null ? 0.9 : clamp(+options.quality, 0.25, 1),
        audio: options.audio !== false, layers, signal: state.busy.signal,
        onProgress: options.onProgress, render: (ctx, base, ls, t) => WMRender.draw(ctx, base, ls, t, vars)
      });
      return {blob: out.blob, ext: out.ext, filename: `${safe(stem(entry.file.name))}-proof.${out.ext}`, mime: format.mime};
    } finally { state.busy = null; refreshExport(); }
  }

  async function apiExportBatch(options = {}) {
    if (!state.sources.some(e => e.kind === 'image')) throw new Error('Add photos first; batches are image-only.');
    const format = apiResolveFormat('image', options.format || 'image/png');
    const roster = (Array.isArray(options.recipients) ? options.recipients : []).map(r => String(r).trim().slice(0, 100)).filter(Boolean);
    const recipients = roster.length ? [...new Set(roster)] : [options.client ?? $('client').value.trim()];
    const photos = state.sources.filter(e => e.kind === 'image');
    if (photos.length * recipients.length > 100) throw new Error('Batch limit is 100 exports.');
    const settings = {
      format, edge: +options.longEdge || 0,
      quality: options.quality == null ? 0.92 : clamp(+options.quality, 0.01, 1),
      project: options.project ?? $('project').value.trim(),
      date: options.date || today(),
      layers: state.layers.map(l => ({...l}))
    };
    if (recipients.length > 1 && !settings.layers.some(l => l.visible && l.opacity > 0 && l.kind === 'text' && /\{(?:client|proof)\}/.test(l.text)))
      throw new Error('Add a visible {client} or {proof} token before exporting to several recipients.');
    const entries = [];
    for (const [i, entry] of photos.entries()) {
      const media = await openAsset(entry.file, 'image');
      try {
        for (const [j, recipient] of recipients.entries()) {
          const out = await photoBlob(media, entry, settings, recipient);
          const folder = roster.length ? `${j + 1}-${safe(recipient)}/` : '';
          entries.push({name: `${folder}${i + 1}-${safe(stem(entry.file.name))}-proof.${out.ext}`, data: new Uint8Array(await out.blob.arrayBuffer())});
        }
      } finally { media.close(); }
    }
    return {blob: zip(entries), ext: 'zip', filename: 'watermark-proofs.zip', count: entries.length};
  }

  Object.assign(api, {
    version: '2.0',
    load: apiLoad,
    getState: () => ({
      source: source() ? {name: source().file.name, kind: source().kind, width: state.media?.width ?? null, height: state.media?.height ?? null} : null,
      layers: state.layers.map(l => ({
        id: l.id, kind: l.kind, name: l.name, visible: l.visible, text: l.text,
        layout: l.layout, x: l.x, y: l.y, size: l.size, opacity: l.opacity, angle: l.angle,
        start: l.start, end: l.end, blend: l.blend, plate: l.plate
      })),
      proof: {client: $('client').value, project: $('project').value, date: today()},
      presets: Object.keys(looks),
      limits: {maxLayers, batch: 100},
      formats: {image: imageFormats.map(f => f.mime), video: WMVideo.formats().map(f => f.mime)},
      busy: Boolean(state.busy)
    }),
    setLayers: apiSetLayers,
    addLayer: apiAddLayer,
    removeLayer: apiRemoveLayer,
    applyPreset: apiApplyPreset,
    setProof: apiSetProof,
    exportImage: apiExportImage,
    exportVideo: apiExportVideo,
    exportBatch: apiExportBatch,
    reset: () => { applyReset(); return true; },
    loadFont: async (data, name) => {
      const bytes = data instanceof ArrayBuffer ? data : await data.arrayBuffer();
      return installFont(bytes, name || 'custom-font.woff2');
    },
    listFonts: () => [...new Set([...$('font').options].map(o => o.value))],
    describe: () => Object.freeze({
      name: 'Watermark Studio', version: '2.0',
      methods: ['load', 'getState', 'setLayers', 'addLayer', 'removeLayer', 'applyPreset', 'setProof', 'exportImage', 'exportVideo', 'exportBatch', 'reset', 'loadFont', 'listFonts', 'ready'],
      layerFields: recipeProps.concat(['kind']),
      layout: ['anchor', 'tile', 'orbit'],
      tokens: ['client', 'project', 'file', 'date', 'proof']
    })
  });
  window.WatermarkStudio = Object.freeze(api);

  if (!window.WMRender || !window.WMVideo) { report('The editor files are incomplete. Unzip all files and reopen index.html.',true); return; }
  (async () => {
    await restoreFonts();                       // custom families must exist before layers resolve
    if (!restore()) setLayers(looks.proof(),false);
    refreshSources(); refreshExport(true);
    apiReadyResolve(window.WatermarkStudio);
    window.dispatchEvent(new CustomEvent('watermarkstudio:ready'));
  })();
})();
