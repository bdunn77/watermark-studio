/* Renderer test harness — no build, runs under Node OR a browser.
 *
 *   Node:      node tests/renderer.test.js     (from watermark-studio/)
 *   Browser:   <script src="renderer.test.js"></script>
 *
 * It exercises window.WMRender from ../renderer.js against a MockCtx that
 * records every call the real canvas API would receive.
 */
(function () {
  'use strict';

  // --- environment detection ------------------------------------------
  var isNode = typeof process !== 'undefined' && process.versions && process.versions.node;
  var fs, path, vm;

  function loadRenderer() {
    if (typeof window !== 'undefined' && window.WMRender) return window.WMRender;
    if (!isNode) throw new Error('WMRender must be loaded before tests in a browser.');
    fs = require('fs');
    path = require('path');
    vm = require('vm');
    var here = __dirname;
    var src = fs.readFileSync(path.join(here, '..', 'renderer.js'), 'utf8');
    var sandbox = { window: {}, document: undefined };
    sandbox.window.window = sandbox.window;
    sandbox.self = sandbox.window;
    sandbox.console = console;
    sandbox.Number = Number;
    sandbox.Math = Math;
    sandbox.String = String;
    sandbox.Object = Object;
    sandbox.Array = Array;
    sandbox.Error = Error;
    vm.runInNewContext(src, sandbox, { filename: 'renderer.js' });
    return sandbox.window.WMRender;
  }

  // --- MockCtx --------------------------------------------------------
  function MockCtx(w, h) {
    this.canvas = { width: w, height: h };
    this._stack = [];
    this.ops = [];
    this.globalAlpha = 1;
    this.globalCompositeOperation = 'source-over';
    this.fillStyle = '#000000';
    this.strokeStyle = '#000000';
    this.lineWidth = 1;
    this.font = '10px sans-serif';
    this.textAlign = 'start';
    this.textBaseline = 'alphabetic';
    this.lineJoin = 'miter';
    this.shadowColor = 'rgba(0,0,0,0)';
    this.shadowBlur = 0;
    this.shadowOffsetX = 0;
    this.shadowOffsetY = 0;
    this._t = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  }
  MockCtx.prototype._push = function (op) { this.ops.push(op); };
  MockCtx.prototype.save = function () {
    this._stack.push({
      ga: this.globalAlpha, gco: this.globalCompositeOperation,
      t: { a: this._t.a, b: this._t.b, c: this._t.c, d: this._t.d, e: this._t.e, f: this._t.f }
    });
    this._push({ op: 'save' });
  };
  MockCtx.prototype.restore = function () {
    var s = this._stack.pop();
    if (s) { this.globalAlpha = s.ga; this.globalCompositeOperation = s.gco; this._t = s.t; }
    this._push({ op: 'restore' });
  };
  MockCtx.prototype.setTransform = function (a, b, c, d, e, f) {
    this._t = { a: a, b: b, c: c, d: d, e: e, f: f };
    this._push({ op: 'setTransform', a: a, b: b, c: c, d: d, e: e, f: f });
  };
  MockCtx.prototype.clearRect = function (x, y, w, h) { this._push({ op: 'clearRect', x: x, y: y, w: w, h: h }); };
  MockCtx.prototype.drawImage = function () {
    var args = Array.prototype.slice.call(arguments);
    this._push({ op: 'drawImage', args: args });
  };
  MockCtx.prototype.measureText = function (text) {
    var px = 10;
    var m = /([0-9.]+)px/.exec(String(this.font));
    if (m) px = parseFloat(m[1]);
    return { width: String(text).length * px * 0.55 };
  };
  MockCtx.prototype.fillRect = function (x, y, w, h) { this._push({ op: 'fillRect', x: x, y: y, w: w, h: h, fillStyle: this.fillStyle }); };
  MockCtx.prototype.translate = function (x, y) {
    this._t.e = this._t.a * x + this._t.c * y + this._t.e;
    this._t.f = this._t.b * x + this._t.d * y + this._t.f;
    this._push({ op: 'translate', x: x, y: y, tx: this._t.e, ty: this._t.f });
  };
  MockCtx.prototype.rotate = function (r) {
    var ca = Math.cos(r), sa = Math.sin(r), t = this._t;
    this._t = { a: t.a * ca + t.c * sa, b: t.b * ca + t.d * sa, c: t.c * ca - t.a * sa, d: t.d * ca - t.b * sa, e: t.e, f: t.f };
    this._push({ op: 'rotate', r: r });
  };
  MockCtx.prototype.scale = function (sx, sy) {
    this._t.a *= sx; this._t.b *= sx; this._t.c *= sy; this._t.d *= sy;
    this._push({ op: 'scale', sx: sx, sy: sy });
  };
  MockCtx.prototype.fillText = function (text, x, y) {
    this._push({ op: 'fillText', text: text, x: x, y: y, tx: this._t.e, ty: this._t.f, ga: this.globalAlpha, gco: this.globalCompositeOperation, fillStyle: this.fillStyle });
  };
  MockCtx.prototype.strokeText = function (text, x, y) {
    this._push({ op: 'strokeText', text: text, x: x, y: y, ga: this.globalAlpha, gco: this.globalCompositeOperation, strokeStyle: this.strokeStyle, lineWidth: this.lineWidth });
  };
  MockCtx.prototype.matchOps = function (name) {
    return this.ops.filter(function (o) { return o.op === name; });
  };

  // --- fake sources ---------------------------------------------------
  function fakeImage(w, h, ready) {
    return {
      naturalWidth: ready === false ? 0 : w,
      naturalHeight: ready === false ? 0 : h,
      width: w, height: h,
      complete: ready !== false
    };
  }
  function fakeVideo(w, h, state, seeking) {
    return {
      videoWidth: w, videoHeight: h, width: w, height: h,
      readyState: state, seeking: !!seeking
    };
  }

  // --- tiny reporter --------------------------------------------------
  var results = { pass: 0, fail: 0, failures: [] };
  function ok(cond, msg) {
    if (cond) { results.pass++; }
    else { results.fail++; results.failures.push(msg); }
  }
  function eq(a, b, msg) { ok(a === b, msg + ' (expected ' + JSON.stringify(b) + ', got ' + JSON.stringify(a) + ')'); }
  function approx(a, b, tol, msg) {
    ok(Math.abs(a - b) <= tol, msg + ' (expected ~' + b + ', got ' + a + ')');
  }
  function test(name, fn) {
    try { fn(); }
    catch (e) { results.fail++; results.failures.push(name + ' THREW: ' + (e && e.stack || e)); }
  }

  // --- run ------------------------------------------------------------
  var WMRender = loadRenderer();
  var expand = WMRender.expand;
  var draw = WMRender.draw;

  test('expand: replaces every known token', function () {
    var out = expand('{client}|{project}|{file}|{date}|{proof}', {
      client: 'ACME', project: 'Film', file: 'a.mp4', date: '2026-12-05', proof: 'WS-1'
    });
    eq(out, 'ACME|Film|a.mp4|2026-12-05|WS-1', 'expand all');
  });

  test('expand: leaves unknown literal when key is missing', function () {
    eq(expand('Hi {client}', {}), 'Hi {client}', 'missing client');
    eq(expand('{proof}', { client: 'A' }), '{proof}', 'missing proof');
    eq(expand('{nope}', { nope: 'x' }), '{nope}', 'unknown key not in whitelist');
  });

  test('expand: case-sensitive keys', function () {
    eq(expand('{Client}', { client: 'A', Client: 'B' }), '{Client}', 'upper C is not a known token');
    eq(expand('{CLIENT}', { client: 'A' }), '{CLIENT}', 'all-caps not matched');
  });

  test('expand: values are strings, never HTML', function () {
    var val = '<img src=x onerror=alert(1)>';
    eq(expand('{client}', { client: val }), val, 'raw value preserved');
    eq(expand('{client}', { client: 42 }), '42', 'number coerced');
  });

  test('expand: tolerant of null/undefined input and vars', function () {
    eq(expand(null, null), '', 'null text');
    eq(expand(undefined), '', 'undefined text');
    eq(expand('plain', { client: 'x' }), 'plain', 'no tokens');
    eq(expand('{client}', null), '{client}', 'null vars leaves literal');
  });

  test('draw: ignores malformed ctx', function () {
    draw(null, null, [], 0, {});
    draw({}, null, [], 0, {});
    draw({ canvas: { width: 0, height: 0 } }, null, [], 0, {});
    var c = new MockCtx(0, 0); draw(c, null, [], 0, {});
    eq(c.ops.length, 0, 'zero-size canvas draws nothing');
  });

  test('draw: clears full canvas and resets state', function () {
    var c = new MockCtx(320, 180);
    c.globalAlpha = 0.2; c.globalCompositeOperation = 'multiply';
    draw(c, null, [], 0, {});
    var clears = c.matchOps('clearRect');
    eq(clears.length, 1, 'one clearRect');
    eq(clears[0].w, 320, 'clear width');
    eq(clears[0].h, 180, 'clear height');
    var st = c.matchOps('setTransform')[0];
    eq(st && st.a, 1, 'identity setTransform');
    eq(c.globalAlpha, 0.2, 'caller alpha preserved (non-destructive)');
    eq(c.globalCompositeOperation, 'multiply', 'caller blend preserved');
  });

  test('draw: base scaled to full frame and skips unready base', function () {
    var c = new MockCtx(200, 100);
    draw(c, fakeImage(50, 50, true), [], 0, {});
    var di = c.matchOps('drawImage');
    eq(di.length, 1, 'base drawn once');
    eq(di[0].args[1], 0, 'dx 0');
    eq(di[0].args[2], 0, 'dy 0');
    eq(di[0].args[3], 200, 'dw = canvas width');
    eq(di[0].args[4], 100, 'dh = canvas height');

    var c2 = new MockCtx(200, 100);
    draw(c2, fakeImage(50, 50, false), [], 0, {});
    eq(c2.matchOps('drawImage').length, 0, 'unready base skipped');
  });

  test('draw: hidden layer skipped', function () {
    var c = new MockCtx(300, 200);
    draw(c, null, [{ kind: 'text', visible: false, text: 'X', size: 10 }], 0, {});
    eq(c.matchOps('fillText').length, 0, 'hidden text not drawn');
  });

  test('draw: multiline text with outline and plate', function () {
    var c = new MockCtx(400, 300);
    draw(c, null, [{
      kind: 'text', visible: true, text: 'Line A\nLine B', size: 10,
      font: 'system-ui', weight: '700', fill: '#ffffff', outline: '#000000',
      outlineWidth: 5, plate: true, layout: 'anchor', x: 50, y: 50,
      opacity: 100, angle: 0, gap: 10, blend: 'source-over',
      motion: 7, start: 0, end: null
    }], 0, {});
    var texts = c.matchOps('fillText').map(function (o) { return o.text; });
    ok(texts.indexOf('Line A') !== -1, 'draws Line A');
    ok(texts.indexOf('Line B') !== -1, 'draws Line B');
    ok(c.matchOps('strokeText').length >= 2, 'outline for each line');
    ok(c.matchOps('fillRect').length >= 1, 'plate drawn');
  });

  test('draw: angle, opacity, blend applied', function () {
    var c = new MockCtx(400, 300);
    draw(c, null, [{
      kind: 'text', visible: true, text: 'X', size: 8, opacity: 40,
      angle: 30, blend: 'multiply', layout: 'anchor', x: 50, y: 50
    }], 0, {});
    ok(c.matchOps('rotate').some(function (o) { return Math.abs(o.r - 30 * Math.PI / 180) < 1e-9; }), 'angle applied');
    var ft = c.matchOps('fillText')[0];
    approx(ft.ga, 0.4, 1e-6, 'opacity applied');
    eq(ft.gco, 'multiply', 'blend applied');
  });

  test('draw: invalid blend falls back to source-over', function () {
    var c = new MockCtx(300, 200);
    draw(c, null, [{ kind: 'text', visible: true, text: 'X', size: 10, blend: 'not-a-blend' }], 0, {});
    eq(c.matchOps('fillText')[0].gco, 'source-over', 'fallback blend');
  });

  test('draw: timeline [start, end)', function () {
    var layer = { kind: 'text', visible: true, text: 'T', size: 10, start: 2, end: 5 };
    function count(t) {
      var c = new MockCtx(300, 200); draw(c, null, [layer], t, {});
      return c.matchOps('fillText').length;
    }
    eq(count(1.99), 0, 'before start');
    eq(count(2), 1, 'at start');
    eq(count(4.9), 1, 'inside');
    eq(count(5), 0, 'at end');
    layer.end = null;
    eq(count(1e6), 1, 'null end never expires');
  });

  test('draw: video skipped until readyState >= 2, seeking blocked', function () {
    var l = { kind: 'video', visible: true, source: fakeVideo(100, 50, 1, false), size: 20 };
    var c1 = new MockCtx(300, 200); draw(c1, null, [l], 0, {});
    eq(c1.matchOps('drawImage').length, 0, 'readyState 1 skipped');
    l.source = fakeVideo(100, 50, 2, true);
    var c2 = new MockCtx(300, 200); draw(c2, null, [l], 0, {});
    eq(c2.matchOps('drawImage').length, 0, 'seeking skipped');
    l.source = fakeVideo(100, 50, 2, false);
    var c3 = new MockCtx(300, 200); draw(c3, null, [l], 0, {});
    eq(c3.matchOps('drawImage').length, 1, 'ready drawn');
  });

  test('draw: image preserves aspect ratio and stays within frame', function () {
    var src = fakeImage(200, 100, true);
    var c = new MockCtx(400, 300);
    draw(c, null, [{ kind: 'image', visible: true, source: src, size: 50, layout: 'anchor', x: 50, y: 50 }], 0, {});
    var di = c.matchOps('drawImage')[0];
    var w = di.args[3], h = di.args[4];
    approx(h / w, 0.5, 0.02, 'aspect ratio preserved');
    approx(w, 200, 2, 'width = size% of frame');
  });

  test('draw: extreme size is capped within frame', function () {
    var src = fakeImage(200, 100, true);
    var c = new MockCtx(400, 300);
    draw(c, null, [{ kind: 'image', visible: true, source: src, size: 500, x: 50, y: 50 }], 0, {});
    var di = c.matchOps('drawImage')[0];
    ok(di.args[3] <= 400 * 0.99, 'width capped');
    ok(di.args[4] <= 300 * 0.99, 'height capped');
  });

  test('draw: tile layout bounded and multi-position', function () {
    var c = new MockCtx(500, 400);
    draw(c, null, [{ kind: 'text', visible: true, text: 'PROOF', size: 3, layout: 'tile', gap: 10, angle: -30 }], 0, {});
    var fills = c.matchOps('fillText');
    ok(fills.length > 1, 'tile draws multiple stamps');
    ok(fills.length <= 500, 'tile bounded work (<=500)');
    var xs = {}; fills.forEach(function (o) { xs[o.tx.toFixed(1)] = true; });
    ok(Object.keys(xs).length > 1, 'multiple distinct x positions');
  });

  test('draw: orbit stamp stays inside frame over a full circuit', function () {
    var src = fakeImage(40, 40, true);
    var c = new MockCtx(400, 300);
    draw(c, null, [{ kind: 'image', visible: true, source: src, size: 10, layout: 'orbit', motion: 2, start: 0, x: 50, y: 50 }], 1.7, {});
    ok(c.matchOps('drawImage').length === 1, 'orbit draws once per frame');
    // Inspect the recorded translate for the stamp and confirm its extents.
    var t = c.matchOps('translate').filter(function (o) { return o.op === 'translate'; }).pop();
    ok(t && t.tx >= 0 && t.tx <= 400 && t.ty >= 0 && t.ty <= 300, 'orbit centre inside frame');
  });

  test('draw: malformed layers skipped without throwing', function () {
    var c = new MockCtx(300, 200);
    var bad = [null, undefined, 42, 'text', {}, { kind: 'unknown' }, { kind: 'text', visible: true }];
    draw(c, null, bad, 0, {});
    eq(c.matchOps('fillText').length, 0, 'malformed layers skipped');
  });

  test('draw: text with unresolved tokens renders literal', function () {
    var c = new MockCtx(400, 300);
    draw(c, null, [{ kind: 'text', visible: true, text: '{client}', size: 8 }], 0, {});
    var fills = c.matchOps('fillText');
    ok(fills.some(function (o) { return o.text === '{client}'; }), 'literal placeholder drawn');
  });

  test('draw: empty text layer draws nothing', function () {
    var c = new MockCtx(300, 200);
    draw(c, null, [{ kind: 'text', visible: true, text: '\n\n', size: 8 }], 0, {});
    eq(c.matchOps('fillText').length, 0, 'all-blank skipped');
  });

  test('draw: order is preserved (later layers on top)', function () {
    var c = new MockCtx(300, 200);
    draw(c, null, [
      { kind: 'text', visible: true, text: 'FIRST', size: 6 },
      { kind: 'text', visible: true, text: 'SECOND', size: 6 }
    ], 0, {});
    var order = c.matchOps('fillText').map(function (o) { return o.text; });
    eq(order.indexOf('FIRST') < order.indexOf('SECOND'), true, 'later layer drawn last');
  });

  // --- report ---------------------------------------------------------
  var summary = results.pass + '/' + (results.pass + results.fail) + ' passed';
  if (isNode) {
    results.failures.forEach(function (f) { console.error('FAIL:', f); });
    console.log(summary);
    if (results.fail) process.exit(1);
  } else {
    var msg = summary + (results.failures.length ? '\n' + results.failures.join('\n') : '');
    if (typeof document !== 'undefined' && document.body) {
      var pre = document.createElement('pre');
      pre.textContent = msg;
      pre.style.whiteSpace = 'pre-wrap';
      document.body.appendChild(pre);
    } else if (typeof console !== 'undefined') {
      console.log(msg);
    }
  }
})();
