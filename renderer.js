/* Watermark Studio renderer — single compositor shared by preview and export.
 * Plain classic script, no build, file:// safe. Exposes window.WMRender.
 *
 *   window.WMRender = {
 *     draw(ctx, base, layers, time, vars),  // full clear+compose
 *     expand(text, vars)                    // {client}{project}{file}{date}{proof}
 *   }
 */
(function () {
  'use strict';

  // ---- small numeric / type helpers ----------------------------------
  function num(v, min, max, fallback) {
    return typeof v === 'number' && Number.isFinite(v)
      ? Math.min(max, Math.max(min, v))
      : fallback;
  }
  function str(v, fallback) {
    return typeof v === 'string' ? v : fallback;
  }
  function own(obj, key) {
    return obj != null && Object.prototype.hasOwnProperty.call(obj, key);
  }

  // ---- font / color / blend validation -------------------------------
  // We accept a wide set of CSS blend modes but only those the canvas spec
  // defines as globalCompositeOperation, so a typed value can never silently
  // become `source-over` unless it is genuinely invalid.
  var BLENDS = (function () {
    var list = [
      'source-over', 'source-in', 'source-out', 'source-atop',
      'destination-over', 'destination-in', 'destination-out', 'destination-atop',
      'lighter', 'copy', 'xor',
      'multiply', 'screen', 'overlay', 'darken', 'lighten',
      'color-dodge', 'color-burn', 'hard-light', 'soft-light',
      'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity'
    ];
    var set = Object.create(null);
    for (var i = 0; i < list.length; i++) set[list[i]] = true;
    return set;
  })();

  // Font families are sanitized: we strip chars that could break the CSS
  // font shorthand or smuggle separators. No code can run inside ctx.font.
  var FONT_CLEAN = /[^A-Za-z0-9 _.,'"\-]/g;
  function sanitizeFamily(f) {
    if (typeof f !== 'string') return 'system-ui';
    var cleaned = f.replace(FONT_CLEAN, '').replace(/\s+/g, ' ').trim();
    return cleaned || 'system-ui';
  }
  var WEIGHT_RE = /^(normal|bold|bolder|lighter|[1-9]00)$/;

  // Colour probe: a 1x1 offscreen canvas lets us rely on the browser's own
  // color parser to tell us whether a CSS color string is valid. If no DOM/
  // canvas is available (tests) we fall back to a conservative check.
  var probe = null;
  function getProbe() {
    if (probe !== null) return probe;
    try {
      if (typeof document !== 'undefined' && document.createElement) {
        probe = document.createElement('canvas');
        probe.width = probe.height = 1;
      } else {
        probe = false;
      }
    } catch (_) { probe = false; }
    return probe;
  }
  function validColor(v, fallback) {
    if (typeof v !== 'string' || !v.trim()) return fallback;
    var c = v.trim();
    if (c.length > 64) return fallback;          // absurd length guard
    var p = getProbe();
    if (p && p.getContext) {
      try {
        var pc = p.getContext('2d');
        if (!pc) return fallback;
        pc.fillStyle = '#000000';
        var prev = pc.fillStyle;
        pc.fillStyle = c;                         // invalid values are ignored
        if (pc.fillStyle !== prev || /^#000000$/i.test(c)) {
          // When c normalizes to a valid color, the probe stores it.
          // A genuine '#000000' equals prev which is fine — accept it.
          return c;
        }
      } catch (_) { /* fall through to conservative check */ }
    }
    // Conservative string check for headless tests / no DOM.
    if (/^#[0-9a-f]{3,8}$/i.test(c)) return c;
    if (/^(rgb|rgba|hsl|hsla)\([0-9.,%\s/+-]+\)$/i.test(c)) return c;
    if (/^[a-z]{3,30}$/i.test(c)) return c;      // CSS named colour
    return fallback;
  }

  // ---- token expansion -----------------------------------------------
  var TOKEN_RE = /\{(client|project|file|date|proof)\}/g;
  var KNOWN = { client: true, project: true, file: true, date: true, proof: true };

  /**
   * Expand {client}, {project}, {file}, {date}, {proof} from vars.
   * Keys are case-sensitive. Unknown tokens are left untouched so the user
   * can see that a value is missing rather than silently losing text.
   * Values are plain strings — never HTML — the renderer never parses them.
   */
  function expand(text, vars) {
    var src = text == null ? '' : String(text);
    if (!src || src.indexOf('{') === -1) return src;
    var v = vars && typeof vars === 'object' ? vars : {};
    return src.replace(TOKEN_RE, function (match, key) {
      if (!own(v, key)) return match;              // leave literal
      var val = v[key];
      if (val === undefined || val === null) return match;
      try { return String(val); } catch (_) { return match; }
    });
  }

  // ---- media source helpers ------------------------------------------
  function mediaReady(src) {
    if (!src) return false;
    // HTMLImageElement: complete && naturalWidth > 0
    if (typeof src.naturalWidth === 'number') {
      if (src.complete === false && src.readyState === undefined) return false;
      return src.naturalWidth > 0 && src.naturalHeight > 0;
    }
    // Video: readyState >= 2 && not seeking
    if (typeof src.readyState === 'number') {
      if (src.seeking === true) return false;
      if (src.readyState < 2) return false;
      return (src.videoWidth || src.width || 0) > 0 &&
             (src.videoHeight || src.height || 0) > 0;
    }
    // ImageBitmap / OffscreenCanvas / generic
    if (src.width > 0 && src.height > 0) return true;
    return false;
  }
  function mediaSize(src) {
    if (!src) return { w: 0, h: 0 };
    var w = src.videoWidth || src.naturalWidth || src.width || 0;
    var h = src.videoHeight || src.naturalHeight || src.height || 0;
    return { w: w, h: h };
  }

  // ---- text block building -------------------------------------------
  var MAX_LINES = 24;
  var MAX_CHARS = 4000;
  function textLines(layer, vars) {
    var raw = expand(layer.text, vars);
    if (!raw) return [];
    var text = raw.length > MAX_CHARS ? raw.slice(0, MAX_CHARS) : raw;
    text = text.replace(/\r\n?/g, '\n');
    var lines = text.split('\n').slice(0, MAX_LINES);
    // trim trailing empty lines to avoid an all-blank block
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    return lines;
  }

  function makeFont(layer, px) {
    var weight = WEIGHT_RE.test(str(layer.weight, '')) ? layer.weight : '700';
    var fam = sanitizeFamily(layer.font);
    return weight + ' ' + px + 'px ' + fam;
  }

  /**
   * Build a stamp for a text layer: measured box plus a paint() that draws
   * the plate, shadow, outline and fill centred at the current origin.
   * Returns null when there is nothing to draw.
   */
  function textStamp(ctx, layer, vars, frameW, frameH) {
    var lines = textLines(layer, vars);
    if (!lines.length || !lines.some(function (ln) { return ln.trim().length; })) {
      return null;
    }
    var sizePct = num(layer.size, 0, 200, 8);
    var shortEdge = Math.min(frameW, frameH);
    var px = Math.max(1, shortEdge * (sizePct / 100));

    ctx.save();
    try {
      ctx.font = makeFont(layer, px);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';

      var lineHeight = px * 1.22;
      var outlineFrac = num(layer.outlineWidth, 0, 50, 4) / 100;
      var outlineW = Math.max(0, px * outlineFrac);
      var hasOutline = outlineW > 0;
      var plate = layer.plate === true;
      var shadow = layer.shadow === true;
      var pad = px * (plate ? 0.32 : shadow ? 0.26 : 0.14);

      var maxWidth = 0;
      for (var i = 0; i < lines.length; i++) {
        var m = ctx.measureText(lines[i]);
        var w = m.width;
        // Account for outline/shadow bleed beyond the glyph box.
        if (hasOutline) w += outlineW;
        if (shadow) w += px * 0.22;
        if (w > maxWidth) maxWidth = w;
      }
      var boxW = maxWidth + pad * 2;
      var boxH = lineHeight * lines.length + pad * 2;

      var fill = validColor(layer.fill, '#ffffff');
      var outline = validColor(layer.outline, '#000000');
      var plateColor = validColor(layer.plateFill, 'rgba(14,20,26,0.78)');

      return {
        width: boxW,
        height: boxH,
        paint: function () {
          // The font set during measurement is undone by the enclosing
          // ctx.restore() before paint() ever runs, which silently fell back to
          // the canvas default 10px font and made the mark size-invariant.
          // Re-apply every text state property here, at draw time.
          ctx.font = makeFont(layer, px);
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.lineJoin = 'round';
          ctx.lineWidth = outlineW;
          if (plate) {
            ctx.fillStyle = plateColor;
            ctx.fillRect(-boxW / 2, -boxH / 2, boxW, boxH);
          }
          if (shadow) {
            ctx.shadowColor = 'rgba(0,0,0,0.72)';
            ctx.shadowBlur = px * 0.22;
            ctx.shadowOffsetX = 0;
            ctx.shadowOffsetY = px * 0.10;
          }
          ctx.fillStyle = fill;
          if (hasOutline) ctx.strokeStyle = outline;
          ctx.lineWidth = outlineW;
          for (var j = 0; j < lines.length; j++) {
            var y = (j - (lines.length - 1) / 2) * lineHeight;
            if (hasOutline) ctx.strokeText(lines[j], 0, y);
            ctx.fillText(lines[j], 0, y);
          }
          if (shadow) {                        // do not leak shadow into siblings
            ctx.shadowColor = 'rgba(0,0,0,0)';
            ctx.shadowBlur = 0;
            ctx.shadowOffsetY = 0;
          }
        }
      };
    } finally {
      ctx.restore();
    }
  }

  /**
   * Build a stamp for an image/video layer. Media that is not ready yields
   * null so the frame is composited cleanly — no half-loaded logos.
   * Aspect ratio is preserved; width is size% of frame width, then clamped to
   * a bounded fraction of the frame so extreme size values cannot blow up.
   */
  function mediaStamp(ctx, layer, frameW, frameH) {
    var src = layer.source;
    if (!mediaReady(src)) return null;
    var sz = mediaSize(src);
    if (!(sz.w > 0 && sz.h > 0)) return null;

    var sizePct = num(layer.size, 0, 200, 24);
    var wantW = frameW * (sizePct / 100);
    var capW = frameW * 0.98;
    var capH = frameH * 0.98;
    var w = Math.min(wantW, capW);
    var h = w * (sz.h / sz.w);
    if (h > capH) { h = capH; w = h * (sz.w / sz.h); }
    if (!(w > 0 && h > 0) || !Number.isFinite(w) || !Number.isFinite(h)) return null;

    return {
      width: w,
      height: h,
      paint: function () {
        try { ctx.drawImage(src, -w / 2, -h / 2, w, h); } catch (_) { /* tainted or detached */ }
      }
    };
  }

  function buildStamp(ctx, layer, vars, frameW, frameH) {
    if (layer.kind === 'text') return textStamp(ctx, layer, vars, frameW, frameH);
    if (layer.kind === 'image' || layer.kind === 'video') return mediaStamp(ctx, layer, frameW, frameH);
    return null;
  }

  // ---- placement strategies ------------------------------------------
  function stampAt(ctx, item, scale, angleRad) {
    return function (x, y) {
      ctx.save();
      try {
        ctx.translate(x, y);
        if (angleRad) ctx.rotate(angleRad);
        if (scale !== 1) ctx.scale(scale, scale);
        item.paint();
      } finally {
        ctx.restore();
      }
    };
  }

  function drawAnchor(ctx, layer, item, angleRad, frameW, frameH) {
    // Fit the rotated stamp within the frame; cap extreme overflow.
    var a = Math.abs(Math.cos(angleRad)), b = Math.abs(Math.sin(angleRad));
    var rw = item.width * a + item.height * b;
    var rh = item.width * b + item.height * a;
    var scale = 1;
    var marginW = frameW * 0.98, marginH = frameH * 0.98;
    if (rw > marginW) scale = Math.min(scale, marginW / rw);
    if (rh > marginH) scale = Math.min(scale, marginH / rh);
    if (!(scale > 0) || !Number.isFinite(scale)) scale = 1;

    var halfW = rw * scale / 2, halfH = rh * scale / 2;
    var cx = frameW * (num(layer.x, 0, 100, 50) / 100);
    var cy = frameH * (num(layer.y, 0, 100, 50) / 100);
    // Clamp the centre so the stamp stays inside the frame when it fits.
    if (halfW * 2 <= frameW) cx = Math.min(frameW - halfW, Math.max(halfW, cx));
    else cx = frameW / 2;
    if (halfH * 2 <= frameH) cy = Math.min(frameH - halfH, Math.max(halfH, cy));
    else cy = frameH / 2;

    stampAt(ctx, item, scale, angleRad)(cx, cy);
  }

  function drawTile(ctx, layer, item, angleRad, frameW, frameH) {
    var a = Math.abs(Math.cos(angleRad)), b = Math.abs(Math.sin(angleRad));
    var rw = item.width * a + item.height * b;
    var rh = item.width * b + item.height * a;
    var scale = 1;
    var marginW = frameW * 0.98, marginH = frameH * 0.98;
    if (rw > marginW) scale = Math.min(scale, marginW / rw);
    if (rh > marginH) scale = Math.min(scale, marginH / rh);

    var sw = item.width * scale;
    var sh = item.height * scale;
    var shortEdge = Math.min(frameW, frameH);
    var gap = shortEdge * (num(layer.gap, 0, 200, 10) / 100);

    // Step chosen so stamps never overlap and never leave visible holes.
    var stepX = Math.max(sw + gap, 8);
    var stepY = Math.max(sh + gap, 8);

    // Bounded work: limit total stamps irrespective of frame or size.
    var MAX_STAMPS = 400;
    var projectSpan = (frameW + rw) * (frameH + rh);
    var cellArea = stepX * stepY;
    var est = Math.ceil(projectSpan / cellArea);
    if (est > MAX_STAMPS) {
      var grow = Math.sqrt(est / MAX_STAMPS);
      stepX *= grow;
      stepY *= grow;
    }

    // Work in rotated frame space so symmetry holds for any angle.
    var spanX = frameW * a + frameH * b;
    var spanY = frameW * b + frameH * a;
    var cols = Math.ceil(spanX / stepX) + 2;
    var rows = Math.ceil(spanY / stepY) + 2;
    var stamp = stampAt(ctx, item, scale, angleRad);

    ctx.save();
    try {
      ctx.translate(frameW / 2, frameH / 2);
      ctx.rotate(angleRad);
      // Use unrotated paint: rotation was applied by ctx.rotate already.
      var paintUnrotated = stampAt(ctx, item, scale, 0);
      for (var row = -rows; row <= rows; row++) {
        for (var col = -cols; col <= cols; col++) {
          // Alternate rows by half a step for a denser, symmetric look.
          var ox = (col + ((row & 1) ? 0.5 : 0)) * stepX;
          var oy = row * stepY;
          // Skip stamps whose rotated centre falls well outside the frame.
          // Transform back to screen space to test efficiently.
          var sx = frameW / 2 + ox * Math.cos(angleRad) - oy * Math.sin(angleRad);
          var sy = frameH / 2 + ox * Math.sin(angleRad) + oy * Math.cos(angleRad);
          if (sx < -sw || sx > frameW + sw || sy < -sh || sy > frameH + sh) continue;
          paintUnrotated(ox, oy);
        }
      }
    } finally { ctx.restore(); }
    void stamp;
  }

  function drawOrbit(ctx, layer, item, angleRad, frameW, frameH, time, start) {
    var a = Math.abs(Math.cos(angleRad)), b = Math.abs(Math.sin(angleRad));
    var rw = item.width * a + item.height * b;
    var rh = item.width * b + item.height * a;
    var scale = 1;
    var marginW = frameW * 0.98, marginH = frameH * 0.98;
    if (rw > marginW) scale = Math.min(scale, marginW / rw);
    if (rh > marginH) scale = Math.min(scale, marginH / rh);

    var halfW = rw * scale / 2, halfH = rh * scale / 2;
    // Safe ellipse: the stamp centre can reach every point on the path while
    // the stamp itself stays fully inside the frame, so nothing clips.
    var radiusX = Math.max(0, frameW / 2 - halfW - Math.min(frameW, frameH) * 0.02);
    var radiusY = Math.max(0, frameH / 2 - halfH - Math.min(frameW, frameH) * 0.02);

    var period = num(layer.motion, 0.1, 3600, 7);   // seconds per circuit
    var elapsed = Math.max(0, time - start);
    var theta = (elapsed / period) * Math.PI * 2 - Math.PI / 2; // start at top

    var cx = frameW / 2 + Math.cos(theta) * radiusX;
    var cy = frameH / 2 + Math.sin(theta) * radiusY;
    stampAt(ctx, item, scale, angleRad)(cx, cy);
  }

  // ---- per-layer dispatch --------------------------------------------
  function drawLayer(ctx, layer, time, vars, frameW, frameH) {
    if (!layer || typeof layer !== 'object') return;
    if (layer.visible === false) return;
    if (layer.kind !== 'text' && layer.kind !== 'image' && layer.kind !== 'video') return;

    var start = num(layer.start, -1e9, 1e9, 0);
    var endRaw = layer.end;
    var end = (endRaw === null || endRaw === undefined)
      ? Infinity
      : num(endRaw, -1e9, 1e9, Infinity);
    if (time < start || time >= end) return;      // [start, end) half-open

    var opacity = num(layer.opacity, 0, 100, 100) / 100;
    if (!(opacity > 0)) return;

    var item = buildStamp(ctx, layer, vars, frameW, frameH);
    if (!item) return;

    var angleRad = (num(layer.angle, -3600, 3600, 0) * Math.PI) / 180;
    var blend = typeof layer.blend === 'string' && BLENDS[layer.blend]
      ? layer.blend : 'source-over';

    ctx.save();
    try {
      ctx.globalAlpha = opacity;
      ctx.globalCompositeOperation = blend;
      var layout = layer.layout === 'tile' ? 'tile'
        : layer.layout === 'orbit' ? 'orbit' : 'anchor';
      if (layout === 'tile') drawTile(ctx, layer, item, angleRad, frameW, frameH);
      else if (layout === 'orbit') drawOrbit(ctx, layer, item, angleRad, frameW, frameH, time, start);
      else drawAnchor(ctx, layer, item, angleRad, frameW, frameH);
    } finally {
      ctx.restore();
    }
  }

  // ---- public draw ----------------------------------------------------
  /**
   * Clear and compose a frame. Safe with malformed input: any missing piece
   * simply leaves that portion of the frame empty rather than throwing.
   * @param {CanvasRenderingContext2D} ctx  target context
   * @param {CanvasImageSource|null} base   optional base media (scaled to fill)
   * @param {Array} layers                  ordered, top-drawn-last array
   * @param {number} time                   seconds on the layer timeline
   * @param {object} vars                   expansion values
   */
  function draw(ctx, base, layers, time, vars) {
    if (!ctx || typeof ctx !== 'object' || !ctx.canvas) return;
    var frameW = ctx.canvas.width | 0;
    var frameH = ctx.canvas.height | 0;
    if (!(frameW > 0 && frameH > 0)) return;

    var t = Number.isFinite(time) ? time : 0;
    var v = vars && typeof vars === 'object' ? vars : {};

    // Reset state so one frame cannot leak into the next (alpha, blend, ...).
    ctx.save();
    try {
      if (typeof ctx.setTransform === 'function') ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      ctx.clearRect(0, 0, frameW, frameH);

      if (base && mediaReady(base)) {
        try { ctx.drawImage(base, 0, 0, frameW, frameH); }
        catch (_) { /* ignore tainted / detached sources */ }
      }

      if (layers && typeof layers.length === 'number') {
        for (var i = 0; i < layers.length; i++) {
          try { drawLayer(ctx, layers[i], t, v, frameW, frameH); }
          catch (_) { /* a single bad layer must not abort the frame */ }
        }
      }
    } finally {
      ctx.restore();
    }
  }

  window.WMRender = { draw: draw, expand: expand };
})();
