/* Dependency-free node tests for video-export.js.
 * Run: node site-tests/video-export.test.js
 * These exercise the pure contract surface (formats, input validation,
 * cancellation, codec support gating) with stubbed browser globals. They do
 * NOT claim frame accuracy or real encoder coverage; see the browser harness
 * note in the README for that.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

function makeSandbox({supported = null, captureStream = true, mediaRecorder = true, audioCtor = null} = {}) {
  const support = supported || (() => true);
  class MediaRecorderStub {
    static isTypeSupported(mime) { return support(mime); }
    constructor(stream, options) { this.stream = stream; this.mimeType = options && options.mimeType; this.state = 'inactive'; }
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; this.dispatchEvent({type:'stop'}); }
    addEventListener(type, fn) { (this._l ||= {})[type] = fn; }
    removeEventListener() {}
    dispatchEvent(event) { const fn = (this._l || {})[event.type]; if (fn) fn(event); }
  }
  let ctorCount = 0;
  class AudioContextStub {
    constructor() { ctorCount++; this.state = 'suspended'; }
    resume() { this.state = 'running'; return Promise.resolve(); }
    close() { this.state = 'closed'; return Promise.resolve(); }
    createMediaStreamDestination() { return {stream:{getAudioTracks:() => [{stop(){}}]}}; }
    createMediaElementSource() { return {connect(){}}; }
  }
  const doc = {
    createElement(tag) {
      if (tag === 'video') {
        return {
          muted:true, preload:'', playsInline:false, crossOrigin:'', style:{}, readyState:0, seeking:false, paused:true, ended:false,
          currentTime:0, duration:10, videoWidth:16, videoHeight:16, loop:false, volume:1,
          setAttribute(){}, removeAttribute(){}, load(){}, pause(){}, play(){ return Promise.resolve(); },
          addEventListener(){}, removeEventListener(){}, _src:'' ,
          set src(v) { this._src = v; },
          get src() { return this._src; }
        };
      }
      if (tag === 'canvas') {
        return {
          width:1, height:1,
          getContext() { return {save(){},restore(){},clearRect(){},fillRect(){},setTransform(){},drawImage(){}}; },
          captureStream() {
            if (!captureStream) throw new Error('no captureStream');
            return {getVideoTracks:() => [{requestFrame(){}}], getAudioTracks:() => [], addTrack(){}, getTracks(){ return [{stop(){}}]; }};
          }
        };
      }
      return {};
    }
  };
  const sandbox = {
    window: {},
    document: doc,
    URL: {createObjectURL: () => 'blob:x', revokeObjectURL: () => {}},
    DOMException,
    Blob,
    performance: {now: () => Date.now()},
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: () => {},
    setTimeout, clearTimeout, setInterval, clearInterval,
    console,
  };
  sandbox.window.document = doc;
  if (mediaRecorder) sandbox.window.MediaRecorder = MediaRecorderStub;
  if (audioCtor) sandbox.window.AudioContext = AudioContextStub;
  sandbox.MediaRecorder = MediaRecorderStub;
  sandbox.HTMLCanvasElement = {prototype:{}};
  if (captureStream) sandbox.HTMLCanvasElement.prototype.captureStream = function(){};
  sandbox.__audioCtorCount = () => ctorCount;
  return vm.createContext(sandbox);
}

function load(sandbox) {
  const src = fs.readFileSync(path.join(__dirname, '..', 'video-export.js'), 'utf8');
  vm.runInContext(src, sandbox, {filename:'video-export.js'});
  return sandbox.window.WMVideo;
}

const tests = [];
const test = (name, fn) => tests.push({name, fn});

const file = {name:'source.webm', type:'video/webm', size:1234};
const fakeFile = (name = file.name) => ({name, type:'video/webm', size:1234});

function baseOpts(overrides = {}) {
  return Object.assign({
    file: fakeFile(),
    width: 320, height: 180, fps: 30, start: 0, end: null,
    format: {mime:'video/webm;codecs=vp8,opus', ext:'webm', label:'WebM'},
    quality: 0.8, audio: false, signal: new AbortController().signal,
    onProgress: () => {},
    render: () => {},
    layers: []
  }, overrides);
}

// ---- formats() ----
test('formats returns [] without MediaRecorder', () => {
  const sandbox = makeSandbox({mediaRecorder:false});
  const api = load(sandbox);
  assert.deepStrictEqual(Array.from(api.formats()), []);
});

test('formats returns [] without captureStream', () => {
  const sandbox = makeSandbox({captureStream:false});
  const api = load(sandbox);
  assert.deepStrictEqual(Array.from(api.formats()), []);
});

test('formats prefers MP4 when supported and dedupes by ext', () => {
  const sandbox = makeSandbox({supported: () => true});
  const api = load(sandbox);
  const list = api.formats();
  assert.strictEqual(list[0].ext, 'mp4');
  assert.strictEqual(list.filter(f => f.ext === 'mp4').length, 1);
  assert.ok(list.some(f => f.ext === 'webm'));
  for (const f of list) {
    assert.strictEqual(typeof f.mime, 'string');
    assert.ok(f.mime.length > 0);
    assert.strictEqual(typeof f.label, 'string');
  }
});

test('formats falls back to WebM only when MP4 unsupported', () => {
  const sandbox = makeSandbox({supported: mime => !mime.startsWith('video/mp4')});
  const api = load(sandbox);
  const list = api.formats();
  assert.ok(list.length >= 1);
  assert.ok(list.every(f => f.ext === 'webm'));
});

test('formats returns [] when nothing is supported', () => {
  const sandbox = makeSandbox({supported: () => false});
  const api = load(sandbox);
  assert.deepStrictEqual(Array.from(api.formats()), []);
});

// ---- exportClip validation ----
async function expectReject(promise, match) {
  let error = null;
  try { await promise; } catch (err) { error = err; }
  assert.ok(error, 'expected rejection');
  if (match) assert.match(String(error.message || error), match);
  return error;
}

test('exportClip rejects unsupported format', async () => {
  const sandbox = makeSandbox({supported: mime => !mime.includes('vp8')});
  const api = load(sandbox);
  await expectReject(api.exportClip(baseOpts({audio:false})), /encode the selected video format|unsupported|format/i);
});

test('exportClip rejects invalid dimensions', async () => {
  const sandbox = makeSandbox();
  const api = load(sandbox);
  await expectReject(api.exportClip(baseOpts({width:0})), /size|Invalid/i);
  await expectReject(api.exportClip(baseOpts({height:0})), /size|Invalid/i);
  await expectReject(api.exportClip(baseOpts({width:99999})), /size|Invalid/i);
});

test('exportClip rejects invalid fps', async () => {
  const sandbox = makeSandbox();
  const api = load(sandbox);
  await expectReject(api.exportClip(baseOpts({fps:0})), /frame rate|fps/i);
  await expectReject(api.exportClip(baseOpts({fps:120})), /frame rate|fps/i);
});

test('exportClip requires render callback', async () => {
  const sandbox = makeSandbox();
  const api = load(sandbox);
  await expectReject(api.exportClip(baseOpts({render:null})), /render/i);
});

test('exportClip rejects negative trim start', async () => {
  const sandbox = makeSandbox();
  const api = load(sandbox);
  await expectReject(api.exportClip(baseOpts({start:-1})), /Trim start/i);
});

test('exportClip honors an already-aborted signal', async () => {
  const sandbox = makeSandbox();
  const api = load(sandbox);
  const controller = new AbortController(); controller.abort();
  const err = await expectReject(api.exportClip(baseOpts({signal: controller.signal})), /cancel/i);
  assert.strictEqual(err.name, 'AbortError');
  assert.strictEqual(sandbox.__audioCtorCount(), 0, 'audio context must not be created when aborted');
});

// ---- run ----
(async () => {
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log('ok   -', t.name); }
    catch (err) { failed++; console.error('FAIL -', t.name, '\n      ', err.message); }
  }
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
