/* Real-time local video export using independent media decoders.
 * Classic script for file:// use: no modules, no network, no dependencies.
 * Public contract: window.WMVideo = { formats(), exportClip(opts) }
 */
(() => {
  'use strict';

  // MP4 first (best compatibility for sharing), WebM as the wide fallback.
  const candidates = [
    {mime:'video/mp4;codecs=avc1.42E01E,mp4a.40.2',ext:'mp4',label:'MP4 · H.264 + AAC'},
    {mime:'video/mp4;codecs=avc1.42001E',ext:'mp4',label:'MP4 · H.264 (no audio codec)'},
    {mime:'video/mp4',ext:'mp4',label:'MP4 · Browser default'},
    {mime:'video/webm;codecs=vp9,opus',ext:'webm',label:'WebM · VP9 + Opus'},
    {mime:'video/webm;codecs=vp8,opus',ext:'webm',label:'WebM · VP8 + Opus'},
    {mime:'video/webm',ext:'webm',label:'WebM · Browser default'}
  ];

  function formats() {
    try {
      if (typeof window === 'undefined') return [];
      if (!window.MediaRecorder || typeof window.MediaRecorder.isTypeSupported !== 'function') return [];
      if (typeof HTMLCanvasElement === 'undefined' || !HTMLCanvasElement.prototype || typeof HTMLCanvasElement.prototype.captureStream !== 'function') return [];
      // Deduplicate by container extension, but prefer an audio-capable codec
      // string for that container. Otherwise the picker can offer a video-only
      // MP4 while "Keep source audio" is checked, silently dropping the sound.
      const byExt = new Map();
      for (const f of candidates) {
        let ok = false;
        try { ok = window.MediaRecorder.isTypeSupported(f.mime); } catch { ok = false; }
        if (!ok) continue;
        const entry = {mime:f.mime,ext:f.ext,label:f.label,audio:audioCapable(f.mime)};
        const prev = byExt.get(f.ext);
        if (!prev || (!prev.audio && entry.audio)) byExt.set(f.ext, entry);
      }
      return [...byExt.values()];
    } catch { return []; }
  }

  const canceled = () => new DOMException('Export canceled','AbortError');
  const check = signal => { if (signal && signal.aborted) throw canceled(); };
  const baseType = mime => String(mime || '').split(';')[0].trim().toLowerCase();
  const extFor = type => ({'video/webm':'webm','video/mp4':'mp4','video/x-matroska':'mkv','video/quicktime':'mov'}[baseType(type)] || '');
  const audioCapable = mime => /opus|mp4a|vorbis/i.test(String(mime || ''));
  // A video-only codec string can silently drop an added audio track. Find a
  // sibling codec string that advertises audio, or fail loudly.
  function audioMime(format) {
    if (audioCapable(format.mime)) return format.mime;
    const base = baseType(format.mime);
    const suffix = base === 'video/mp4' ? 'mp4a.40.2' : base === 'video/webm' ? 'opus' : null;
    if (!suffix) return null;
    const video = (format.mime.split(';')[1] || '').replace(/^codecs=/i,'').split(',')[0];
    const candidate = base + ';codecs=' + [video,suffix].filter(Boolean).join(',');
    try {
      if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(candidate)) return candidate;
    } catch {}
    return null;
  }

  const active = (layer,t) => t >= (layer.start ?? 0) && t < (layer.end ?? Infinity);
  const localTime = (layer,t,duration) => duration > 0 ? (Math.max(0,t-(layer.start ?? 0)) % duration) : 0;

  function waitFor(el,event,signal,message,timeout = 20000) {
    return new Promise((resolve,reject) => {
      let timer = 0, done = false;
      const finish = error => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        el.removeEventListener(event,ready);
        el.removeEventListener('error',bad);
        if (signal) signal.removeEventListener('abort',abort);
        if (error) reject(error); else resolve();
      };
      const ready = () => finish();
      const bad = () => finish(new Error(message));
      const abort = () => finish(canceled());
      if (signal && signal.aborted) { abort(); return; }
      el.addEventListener(event,ready,{once:true});
      el.addEventListener('error',bad,{once:true});
      if (signal) signal.addEventListener('abort',abort,{once:true});
      timer = setTimeout(() => finish(new Error(message + ' (timed out)')),timeout);
    });
  }

  function makeDecoder(file,resources) {
    const el = document.createElement('video');
    const url = URL.createObjectURL(file);
    el.preload = 'auto';
    el.playsInline = true;
    el.muted = true;
    el.setAttribute('muted','');
    el.crossOrigin = 'anonymous';
    el.style.position = 'absolute';
    el.style.width = el.style.height = '1px';
    el.style.opacity = '0';
    el.style.pointerEvents = 'none';
    // Never attached to the document: a standalone hidden decoder.
    resources.push(() => {
      try { el.pause(); } catch {}
      try { el.removeAttribute('src'); el.load(); } catch {}
      try { URL.revokeObjectURL(url); } catch {}
    });
    return {el,url};
  }

  async function loadDecoder(decoder,file,signal) {
    const ready = waitFor(decoder.el,'loadeddata',signal,`Cannot decode ${file.name} in this browser.`);
    decoder.el.src = decoder.url;
    await ready;
    if (!decoder.el.videoWidth || !decoder.el.videoHeight) throw new Error(`No usable video track in ${file.name}.`);
    if (!Number.isFinite(decoder.el.duration) || decoder.el.duration <= 0) throw new Error(`This browser could not read the duration of ${file.name}.`);
  }

  async function seekTo(el,time,signal) {
    if (Math.abs(el.currentTime-time) < 0.001 && !el.seeking) return;
    const ready = waitFor(el,'seeked',signal,'Could not seek to the requested video time.');
    el.currentTime = Math.max(0,time);
    await ready;
  }

  // Best-effort probe: is there actually an audio stream in the file?
  // Deprecated APIs where present, plus a decoded-byte heuristic.
  function hasAudioTrack(el) {
    try {
      const moz = el.mozHasAudio; if (typeof moz === 'boolean') return moz;
    } catch {}
    try {
      const decoded = el.webkitAudioDecodedByteCount; if (typeof decoded === 'number') return decoded > 0;
    } catch {}
    try {
      const audio = el.webkitAudioDecodedByteCount;
      if (typeof audio === 'number') return audio > 0;
    } catch {}
    try {
      if (el.audioTracks && typeof el.audioTracks.length === 'number') return el.audioTracks.length > 0;
    } catch {}
    try {
      if (typeof el.mozHasAudio === 'boolean') return el.mozHasAudio;
    } catch {}
    return null;
  }

  function makeOpaque(ctx,width,height) {
    // Paint black behind whatever the render callback left, so codecs without
    // alpha still produce a well defined background.
    ctx.save();
    try {
      ctx.setTransform(1,0,0,1,0,0);
      ctx.globalCompositeOperation = 'destination-over';
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#000';
      ctx.fillRect(0,0,width,height);
    } finally { ctx.restore(); }
  }

  async function exportClip(opts) {
    opts = opts || {};
    const {file,width,height,fps,format,signal,render} = opts;
    const audioRequested = opts.audio !== false;
    const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : () => {};

    if (!file || typeof file.name !== 'string') throw new Error('No source video was provided.');
    const formatOk = !!format && typeof format.mime === 'string' && (
      (typeof MediaRecorder !== 'undefined' && typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(format.mime)) ||
      formats().some(f => f.mime === format.mime)
    );
    if (!formatOk) throw new Error('This browser cannot encode the selected video format. Try WebM in a current Chrome, Edge or Firefox.');
    if (!Number.isInteger(width) || !Number.isInteger(height) || Math.min(width,height) < 2 || Math.max(width,height) > 8192 || width*height > 16777216) {
      throw new Error('Invalid video output size.');
    }
    if (!Number.isFinite(fps) || fps < 1 || fps > 60) throw new Error('The frame rate cap must be between 1 and 60 fps.');
    if (typeof render !== 'function') throw new Error('The export needs a render callback.');
    if (opts.start != null && (!Number.isFinite(opts.start) || opts.start < 0)) throw new Error('Trim start must be zero or greater.');
    if (opts.end != null && (!Number.isFinite(opts.end) || opts.end <= 0)) throw new Error('Trim end must be greater than zero.');

    const resources = [];
    let recorder = null, stream = null, audioStream = null, audioGraph = null;
    let canvas = null, context = null, recorded = null, failure = null, successful = false;

    const rejectRecording = err => { failure = failure || err; try { if (recorder && recorder.state !== 'inactive') recorder.stop(); } catch {} };

    try {
      check(signal);

      // Request audio context first, inside the initiating click, before any await.
      let audioReady = null;
      const AudioCtor = window.AudioContext || window.webkitAudioContext;
      if (audioRequested) {
        if (!AudioCtor) throw new Error('Keeping source audio requires the Web Audio API. Turn off source audio or use another browser.');
        audioGraph = new AudioCtor();
        audioReady = audioGraph.resume().then(() => null, err => err || new Error('Audio activation failed.'));
      }

      const base = makeDecoder(file,resources);
      await loadDecoder(base,file,signal);
      const duration = base.el.duration;
      const start = Number.isFinite(opts.start) ? Math.max(0,opts.start) : 0;
      const end = opts.end == null ? duration : opts.end;
      if (!Number.isFinite(end)) throw new Error('The clip end time is not a finite number.');
      if (end > duration + 0.25) throw new Error('The trim range is outside the source video.');
      if (end <= start) throw new Error('The trim end must be after the trim start.');
      if (end - start < 0.05) throw new Error('Choose a trim range of at least 0.05 seconds.');
      check(signal);

      // Build export-layer snapshots plus a standalone decoder per video layer.
      const exportLayers = [], overlays = [];
      for (const layer of opts.layers || []) {
        if (!layer || layer.visible === false) continue;
        if ((layer.end ?? Infinity) <= start || (layer.start ?? 0) >= end) continue;
        if (layer.kind !== 'video') { exportLayers.push(layer ?? {}); continue; }
        if (!layer.file) throw new Error('Relink the video watermark before exporting.');
        const dec = makeDecoder(layer.file,resources);
        await loadDecoder(dec,layer.file,signal);
        dec.el.loop = true;
        const scale = Math.min(1,Math.max(width,height)/Math.max(dec.el.videoWidth,dec.el.videoHeight));
        const hold = document.createElement('canvas');
        hold.width = Math.max(1,Math.round(dec.el.videoWidth*scale));
        hold.height = Math.max(1,Math.round(dec.el.videoHeight*scale));
        const holdCtx = hold.getContext('2d');
        if (!holdCtx) throw new Error('Could not allocate a video watermark frame. Reduce the output size.');
        const update = () => {
          try {
            holdCtx.clearRect(0,0,hold.width,hold.height);
            if (dec.el.readyState >= 2) holdCtx.drawImage(dec.el,0,0,hold.width,hold.height);
          } catch { /* a frame miss just keeps the previous one */ }
        };
        await seekTo(dec.el,localTime(layer,start,dec.el.duration),signal);
        update();
        exportLayers.push(Object.assign({},layer,{source:hold}));
        overlays.push({el:dec.el,layer,update,last:-1});
        resources.push(() => { hold.width = hold.height = 1; });
      }

      await seekTo(base.el,start,signal);
      check(signal);

      canvas = document.createElement('canvas');
      canvas.width = width; canvas.height = height;
      context = canvas.getContext('2d');
      if (!context) throw new Error('Could not allocate the export canvas. Pick a smaller long edge.');

      const paint = t => {
        render(context,base.el,exportLayers,t);
        makeOpaque(context,width,height);
      };
      paint(start);
      onProgress(0);

      stream = canvas.captureStream(fps);
      const videoTracks = stream.getVideoTracks();
      if (!videoTracks.length) throw new Error('The browser did not provide a canvas recording track.');

      // Audio: only through Web Audio, and only if the graph and the source both
      // really provide sound. Never claim silence is audio.
      if (audioRequested) {
        const audioError = await Promise.race([audioReady, new Promise(resolve => {
          const timer = setTimeout(() => resolve(new Error('Audio activation timed out.')),4000);
          resources.push(() => clearTimeout(timer));
        })]);
        check(signal);
        if (audioError) throw audioError instanceof Error ? audioError : new Error('Could not start Web Audio.');
        if (!audioGraph || audioGraph.state !== 'running') throw new Error('Source audio could not be activated. Turn off source audio and try again.');
        const probe = hasAudioTrack(base.el);
        if (probe === false) throw new Error(`${file.name} has no audio track to keep. Turn off source audio to export.`);
        try {
          const destination = audioGraph.createMediaStreamDestination();
          const source = audioGraph.createMediaElementSource(base.el);
          // Only the recording destination is connected: no speaker playback.
          source.connect(destination);
          base.el.muted = false;
          base.el.volume = 1;
          audioStream = destination.stream;
          const track = audioStream.getAudioTracks()[0];
          if (!track) throw new Error('No audio capture track');
          stream.addTrack(track);
        } catch (err) {
          throw new Error(err && err.message === 'No audio capture track'
            ? 'The browser produced no audio capture track. Turn off source audio.'
            : 'Could not capture source audio in this browser. Turn off source audio and retry.');
        }
      }

      const quality = Math.max(0.25,Math.min(1,Number(opts.quality) || 0.9));
      const bits = Math.max(300000,Math.min(50000000,Math.round(width*height*Math.max(1,Math.min(60,fps))*(0.035+quality*0.16))));
      const wantsAudioTrack = stream.getAudioTracks().length > 0;
      let recorderMime = format.mime;
      if (wantsAudioTrack && !audioCapable(recorderMime)) {
        const upgraded = audioMime(format);
        if (!upgraded) throw new Error('The selected format cannot carry audio in this browser. Pick WebM or turn off source audio.');
        recorderMime = upgraded;
      }
      try {
        const options = {mimeType:recorderMime,videoBitsPerSecond:bits};
        if (wantsAudioTrack) options.audioBitsPerSecond = 128000;
        recorder = new MediaRecorder(stream,options);
      } catch {
        throw new Error('This codec could not start. Try WebM or a smaller output.');
      }

      const chunks = [];
      let bytes = 0;
      recorded = new Promise(resolve => {
        recorder.addEventListener('dataavailable',event => {
          if (!event.data || !event.data.size) return;
          bytes += event.data.size;
          if (bytes > 250*1024*1024) { rejectRecording(new Error('Video export exceeded 250 MiB. Trim the clip or lower the quality.')); resolve(); return; }
          chunks.push(event.data);
        });
        recorder.addEventListener('error',() => { failure = failure || new Error('Video encoder failed. Try a smaller output or a different format.'); resolve(); });
        recorder.addEventListener('stop',resolve,{once:true});
      });
      resources.push(() => { try { recorder.removeEventListener('stop',()=>{}); } catch {} });

      let raf = 0, lastFrame = -Infinity;
      const finish = () => {
        try { base.el.pause(); } catch {}
        for (const o of overlays) { try { o.el.pause(); } catch {} }
        try { if (recorder && recorder.state === 'recording') recorder.stop(); } catch {}
      };
      const stopError = message => { failure = failure || new Error(message); finish(); };
      const stopAbort = () => { failure = failure || canceled(); finish(); };
      resources.push(() => { try { signal.removeEventListener('abort',stopAbort); } catch {} });
      if (signal) signal.addEventListener('abort',stopAbort,{once:true});

      const sourceError = () => stopError(`Playback failed while reading ${file.name}.`);
      base.el.addEventListener('error',sourceError);
      resources.push(() => base.el.removeEventListener('error',sourceError));

      let lastAdvance = performance.now(), lastTime = start;
      const watchdog = setInterval(() => {
        if (recorder.state !== 'recording') return;
        if (performance.now()-lastAdvance > 15000) stopError('Video playback stopped advancing. Keep this tab in the foreground and try again.');
      },1000);
      resources.push(() => clearInterval(watchdog));

      const loop = now => {
        if (!recorder || recorder.state !== 'recording') return;
        const t = base.el.currentTime;
        if (t > lastTime + 0.002) { lastTime = t; lastAdvance = now; }
        if (t >= end - 0.0005 || base.el.ended) { finish(); return; }
        try {
          const frameInterval = 1000/Math.max(1,fps) * 0.95;
          if (now - lastFrame >= frameInterval) {
            lastFrame = now;
            for (const o of overlays) {
              const {el,layer} = o;
              if (!active(layer,t)) {
                if (!el.paused) { try { el.pause(); } catch {} }
                continue;
              }
              const target = localTime(layer,t,el.duration);
              const delta = Math.abs(el.currentTime-target);
              if (!el.seeking && Math.min(delta,Math.abs(el.duration-delta)) > 0.14) el.currentTime = target;
              if (el.paused && !el.seeking) el.play().catch(() => stopError(`Could not play the video watermark inside ${layer.file ? layer.file.name : 'the clip'}.`));
              if (!el.seeking && el.readyState >= 2 && el.currentTime !== o.last) { o.update(); o.last = el.currentTime; }
            }
            paint(t);
            onProgress(Math.max(0,Math.min(1,(t-start)/(end-start))));
          }
          raf = requestAnimationFrame(loop);
        } catch (err) { failure = failure || err; finish(); }
      };

      recorder.start(500);
      try { videoTracks[0].requestFrame && videoTracks[0].requestFrame(); } catch {}
      base.el.play().catch(() => stopError('Could not start video playback. Try another browser or turn off source audio.'));
      raf = requestAnimationFrame(loop);

      await recorded;
      if (failure) throw failure;
      check(signal);

      const actualType = baseType(recorder.mimeType || chunks[0]?.type || format.mime);
      const ext = extFor(actualType);
      if (!chunks.length || !ext) throw new Error('The browser produced no usable video output.');
      successful = true;
      onProgress(1);
      return {blob:new Blob(chunks,{type:actualType}),ext};
    } finally {
      try { if (recorder && recorder.state !== 'inactive') recorder.stop(); } catch {}
      for (let i = resources.length-1; i >= 0; i--) { try { resources[i](); } catch {} }
      for (const s of [stream,audioStream]) { try { s && s.getTracks().forEach(track => track.stop()); } catch {} }
      // No audio nodes are connected to audioGraph.destination, so closing it stops sound capture only.
      if (audioGraph) { try { await audioGraph.close(); } catch {} }
      if (canvas) canvas.width = canvas.height = 1;
      if (!successful) check(signal);
    }
  }

  window.WMVideo = Object.freeze({formats,exportClip});
})();
