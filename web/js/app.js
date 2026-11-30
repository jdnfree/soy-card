(function () {
  'use strict';

  var VERSION = '39';
  var FREE_MAX_SIDE = 1080;
  var PRO_MAX_SIDE = 4096;
  var MAX_RECORD_MS = 180000;
  var MAX_PREVIEW_IMAGE = 1600;
  var MAX_PREVIEW_CAMERA = 1440;
  var LICENSES = ['STUDIO-DEMO'];
  // One representative per category, so the first screen shows the whole
  // tonal range instead of ten dark presets in a row.
  var FEATURED = ['dark-moody-presets', 'vintage-film-presets', 'golden-presets', 'clean-presets',
                  'dreamy-presets', 'candy-preset', 'forest-presets', 'selfie-presets', 'night-drive'];
  var SAMPLE = 'samples/cafe-portrait.jpg';

  window.__errors = [];
  window.addEventListener('error', function (e) { window.__errors.push(String(e.message || 'error')); });
  window.addEventListener('unhandledrejection', function (e) { window.__errors.push('rejection: ' + String(e.reason)); });

  var $ = function (s) { return document.querySelector(s); };
  var T = function (k, v) { return window.I18N ? window.I18N.t(k, v) : k; };
  var isEn = function () { return window.I18N && window.I18N.lang === 'en'; };
  function presetName(p) { return isEn() && p.en ? p.en : p.ko; }
  function presetNote(p) { return isEn() && p.en_note ? p.en_note : p.note; }
  function catLabel(id) {
    var c = state.cats.filter(function (x) { return x.id === id; })[0];
    if (!c) { return id === 'featured' ? (isEn() ? 'Featured' : '추천') : id; }
    return isEn() && c.label_en ? c.label_en : c.label;
  }

  var els = {
    app: $('#app'),
    stage: $('#stage'),
    canvas: $('#view'),
    compareUI: $('#compareUI'),
    cmpLine: $('#cmpLine'),
    empty: $('#empty'), emptyTitle: $('#emptyTitle'), emptyBody: $('#emptyBody'),
    emptyCamera: $('#emptyCamera'), emptyFile: $('#emptyFile'),
    cats: $('#cats'), chips: $('#chips'), presets: $('#presets'),
    railChips: $('#railChips'), presetGrid: $('#presetGrid'), sampleCta: $('#sampleCta'),
    saveSheet: $('#saveSheet'), saveFree: $('#saveFree'), saveOriginal: $('#saveOriginal'),
    saveFreeMeta: $('#saveFreeMeta'), saveProMeta: $('#saveProMeta'),
    saveProBadge: $('#saveProBadge'), saveSheetTitle: $('#saveSheetTitle'), saveSheetClose: $('#saveSheetClose'),
    presetName: $('#presetName'), presetNote: $('#presetNote'), presetCat: $('#presetCat'),
    intensity: $('#intensity'), intOut: $('#intOut'),
    compare: $('#btnCompare'), cmpLabel: $('#cmpLabel'),
    flip: $('#btnFlip'), full: $('#btnFull'),
    open: $('#btnOpen'), saveTop: $('#btnSaveTop'),
    saveHD: $('#btnSaveHD'), saveSD: $('#btnSaveSD'), saveMeta: $('#saveMeta'), saveBadge: $('#saveBadge'),
    sheet: $('#sheet'), fileInput: $('#fileInput'),
    toast: $('#toast'), hint: $('#hint'),
    recBadge: $('#recBadge'), recTime: $('#recTime'),
    paywall: $('#paywall'), payClose: $('#payClose'), payMsg: $('#payMsg'),
    keyInput: $('#keyInput'), keyApply: $('#keyApply'),
    result: $('#result'), resultPreview: $('#resultPreview'), resultName: $('#resultName'),
    resultInfo: $('#resultInfo'), resultShare: $('#resultShare'), resultSave: $('#resultSave'),
    resultClose: $('#resultClose'),
    railCount: $('#railCount'), btnLang: $('#btnLang')
  };

  var state = {
    presets: [], byId: {}, cats: [],
    cat: 'dark',
    index: 0,
    intensity: 1,
    mode: 'photo',
    source: null,
    facing: 'environment',
    stream: null,
    loadedLut: {},        // id -> image
    lutPromise: {},
    compare: false,
    split: 0.5,
    bypass: false,
    premium: false,
    pending: null,
    pendingAction: null,
    objectURL: null,
    resultURL: null,
    recording: false, recorder: null, chunks: [], recStart: 0, recTimer: null, recAutoStop: null, recKind: null,
    toastTimer: null,
    interacted: false,
    lastTap: 0
  };
  window.__studio = state;

  var renderer = null;
  var cameraBusy = false;
  var rafLive = 0;
  var rafStill = 0;
  var splitAnim = 0;

  /* -------------------------------------------------------------- helpers */
  function toast(msg, ms) {
    els.toast.textContent = msg;
    els.toast.hidden = false;
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(function () { els.toast.hidden = true; }, ms || 2200);
  }
  function pad(n) { return n < 10 ? '0' + n : String(n); }
  function stamp() {
    var d = new Date();
    return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds());
  }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function ease(t) { return 1 - Math.pow(1 - t, 3); }

  window.__frames = 0;
  window.__lastRenderMs = 0;

  /* --------------------------------------------------------------- storage */
  function readLicense() {
    try { return LICENSES.indexOf((localStorage.getItem('moody.license') || '').trim().toUpperCase()) >= 0; }
    catch (e) { return false; }
  }
  function saveLicense(key) {
    try { localStorage.setItem('moody.license', key.trim().toUpperCase()); } catch (e) { /* private mode */ }
  }

  /* ---------------------------------------------------------------- manifest */
  function loadImage(src) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.decoding = 'async';
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error('failed to load ' + src)); };
      img.src = src;
    });
  }

  async function loadManifest() {
    var res = await fetch('luts/manifest.json?v=' + VERSION);
    var data = await res.json();
    state.cats = data.categories.filter(function (c) { return c.id !== 'all'; });
    state.presets = data.presets;
    data.presets.forEach(function (p) { state.byId[p.id] = p; });
    els.railCount.textContent = String(data.presets.length);
  }

  function ensureLut(id) {
    if (state.loadedLut[id]) { return Promise.resolve(state.loadedLut[id]); }
    if (state.lutPromise[id]) { return state.lutPromise[id]; }
    var meta = state.byId[id];
    if (!meta) { return Promise.resolve(null); }
    var p = loadImage(meta.atlas + '?v=' + VERSION).then(function (img) {
      state.loadedLut[id] = img;
      if (renderer) { renderer.addLut(id, img, 33); }
      return img;
    });
    state.lutPromise[id] = p;
    return p;
  }

  function preloadCat(cat) {
    var ids = state.presets.filter(function (p) { return p.cat === cat; }).map(function (p) { return p.id; });
    return Promise.all(ids.map(function (id) { return ensureLut(id).catch(function () { return null; }); }));
  }

  function renderHero() {
    var box = document.getElementById('heroThumbs');
    if (!box) { return; }
    var picks = ['dark-moody-presets', 'golden-presets', 'clean-presets', 'candy-preset', 'night-drive', 'rich-black-presets'];
    box.innerHTML = '';
    picks.forEach(function (id) {
      var p = state.byId[id];
      if (!p) { return; }
      var b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('data-id', id);
      b.innerHTML = '<img src="' + p.thumb + '?v=' + VERSION + '" alt="" loading="lazy" decoding="async">';
      b.addEventListener('click', function () {
        selectPreset(id, false);
        Array.prototype.forEach.call(box.children, function (n) { n.classList.toggle('on', n === b); });
      });
      box.appendChild(b);
    });
  }

  /* -------------------------------------------------------------------- UI */
  function renderCats() {
    els.cats.innerHTML = '';
    els.chips.innerHTML = '';
    if (els.railChips) { els.railChips.innerHTML = ''; }
    var counts = {};
    state.presets.forEach(function (p) { counts[p.cat] = (counts[p.cat] || 0) + 1; });

    var entries = [{ id: 'featured', label: isEn() ? 'Featured' : '추천' }].concat(state.cats.filter(function (c) { return c.id !== 'all'; }));

    entries.forEach(function (c) {
      [els.chips, els.railChips].forEach(function (host) {
        if (!host) { return; }
        var chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'chip' + (c.id === state.cat ? ' on' : '');
        chip.textContent = c.id === 'featured' ? c.label : catLabel(c.id);
        chip.setAttribute('role', 'tab');
        chip.setAttribute('aria-selected', c.id === state.cat ? 'true' : 'false');
        chip.dataset.cat = c.id;
        chip.addEventListener('click', function () { setCat(c.id); });
        host.appendChild(chip);
      });
    });
    var allBtn = document.getElementById('btnAll');
    if (allBtn) { allBtn.classList.toggle('on', state.cat === 'all'); }
  }

  function listFor(cat) {
    if (cat === 'all') { return state.presets; }
    if (cat === 'featured') {
      return FEATURED.map(function (id) { return state.byId[id]; }).filter(Boolean);
    }
    return state.presets.filter(function (p) { return p.cat === cat; });
  }

  function renderPresets() {
    var list = listFor(state.cat);
    els.presets.innerHTML = '';
    if (els.presetGrid) { els.presetGrid.innerHTML = ''; }

    list.forEach(function (p) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'preset' + (p.id === state.activeId ? ' on' : '');
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', p.id === state.activeId ? 'true' : 'false');
      b.dataset.id = p.id;
      b.innerHTML = '<span class="thumb"><img loading="lazy" decoding="async" src="' + p.thumb + '?v=' + VERSION + '" alt=""></span>' +
                    '<span class="pname">' + presetName(p) + '</span>';
      b.addEventListener('click', function () { selectPreset(p.id, true); });
      els.presets.appendChild(b);

      if (els.presetGrid) {
        var g = document.createElement('button');
        g.type = 'button';
        g.className = 'grid-card' + (p.id === state.activeId ? ' on' : '');
        g.setAttribute('role', 'tab');
        g.setAttribute('aria-selected', p.id === state.activeId ? 'true' : 'false');
        g.dataset.id = p.id;
        g.innerHTML = '<span class="thumb"><img loading="lazy" decoding="async" src="' + p.thumb + '?v=' + VERSION + '" alt=""></span>' +
                      '<span class="pname">' + presetName(p) + '</span>';
        g.addEventListener('click', function () { selectPreset(p.id, true); });
        els.presetGrid.appendChild(g);
      }
    });
  }

  function markPreset() {
    [els.presets, els.presetGrid].forEach(function (host) {
      if (!host) { return; }
      Array.prototype.forEach.call(host.children, function (node) {
        var on = node.dataset.id === state.activeId;
        node.classList.toggle('on', on);
        node.setAttribute('aria-selected', on ? 'true' : 'false');
      });
    });
    [els.chips, els.railChips].forEach(function (host) {
      if (!host) { return; }
      Array.prototype.forEach.call(host.children, function (node) {
        var on = node.dataset.cat === state.cat;
        node.classList.toggle('on', on);
        node.setAttribute('aria-selected', on ? 'true' : 'false');
      });
    });
  }

  async function setCat(cat, silent) {
    state.cat = cat;
    renderCats();
    renderPresets();
    if (cat === 'all') {
      state.presets.forEach(function (p) {
        setTimeout(function () { ensureLut(p.id).catch(function () {}); }, 30);
      });
    } else {
      listFor(cat).forEach(function (p) { ensureLut(p.id).catch(function () {}); });
    }
    if (!silent) {
      var first = listFor(cat)[0] || state.presets[0];
      if (first) { selectPreset(first.id, true); }
    }
  }

  async function selectPreset(id, animate) {
    var p = state.byId[id];
    if (!p) { return; }
    state.activeId = id;
    state.index = state.presets.indexOf(p);
    els.presetName.textContent = presetName(p);
    els.presetNote.textContent = presetNote(p);
    els.presetCat.textContent = catLabel(p.cat);
    markPreset();

    var img = await ensureLut(id).catch(function () { return null; });
    if (!img || !renderer) { return; }
    renderer.useLut(id);
    if (animate) {
      reveal();
      if (navigator.vibrate) { try { navigator.vibrate(6); } catch (e) {} }
    } else { requestRender(); }
    saveState();
  }

  function hideHint() {
    if (els.hint && !els.hint.classList.contains('gone')) { els.hint.classList.add('gone'); }
  }

  function reveal() {
    if (!renderer) { return; }
    hideHint();
    var camera = state.source && state.source.kind === 'camera';
    var hold = camera ? 0 : 130;
    var dur = camera ? 320 : 620;
    var t0 = performance.now();
    cancelAnimationFrame(splitAnim);
    state.compare = true;
    els.compareUI.hidden = false;
    els.compareUI.classList.add('sweeping');
    renderer.setSplit(true, 1);
    state.split = 1;
    paintSplit();
    function step(now) {
      var elapsed = now - t0;
      if (elapsed < hold) { splitAnim = requestAnimationFrame(step); return; }
      var t = clamp((elapsed - hold) / dur, 0, 1);
      var v = 1 - (1 - Math.pow(1 - t, 4));
      state.split = v;
      renderer.setSplit(true, v);
      paintSplit();
      requestRender();
      if (t < 1) { splitAnim = requestAnimationFrame(step); return; }
      els.compareUI.classList.remove('sweeping');
      els.compareUI.classList.add('fading');
      state.split = 0;
      renderer.setSplit(false, 0);
      state.compare = false;
      requestRender();
      setTimeout(function () {
        els.compareUI.hidden = true;
        els.compareUI.classList.remove('fading');
      }, 190);
    }
    splitAnim = requestAnimationFrame(step);
  }

  function paintSplit() {
    var pct = (state.split * 100).toFixed(2) + '%';
    els.cmpLine.style.left = pct;
    var left = els.compareUI.querySelector('.cmp-side.left');
    var right = els.compareUI.querySelector('.cmp-side.right');
    if (left) { left.style.opacity = state.split < 0.16 ? '0' : '1'; }
    if (right) { right.style.opacity = state.split > 0.84 ? '0' : '1'; }
    els.cmpLine.setAttribute('aria-valuenow', String(Math.round(state.split * 100)));
  }

  function setSplit(v) {
    state.split = clamp(v, 0, 1);
    if (renderer) { renderer.setSplit(state.compare, state.split); }
    paintSplit();
    requestRender();
  }

  function setCompare(on) {
    state.compare = !!on;
    els.compareUI.hidden = !on;
    if (on && (state.split >= 0.995 || state.split <= 0.02)) { state.split = 0.5; }
    if (renderer) { renderer.setSplit(on, state.split); }
    els.compare.classList.toggle('is-on', on);
    els.cmpLabel.textContent = on ? T('panel.compareOff') : T('panel.compare');
    paintSplit();
    requestRender();
  }

  function setBypass(on) {
    state.bypass = !!on;
    if (renderer) { renderer.setBypass(on); }
    requestRender();
  }

  function saveState() {
    try {
      localStorage.setItem('moody.preset', state.activeId || '');
      localStorage.setItem('moody.cat', state.cat);
    } catch (e) { /* ignore */ }
  }

  /* ------------------------------------------------------------- scheduling */
  function drawFrame() {
    var source = state.source;
    if (!renderer || !source) { return; }
    var isCamera = source.kind === 'camera';
    var mirror = isCamera && state.facing === 'user';
    renderer.setMirror(mirror);
    var started = performance.now();
    renderer.render(source.el, {
      fit: isCamera ? 'cover' : 'contain',
      maxLongSide: isCamera ? MAX_PREVIEW_CAMERA : MAX_PREVIEW_IMAGE
    });
    window.__lastRenderMs = Math.round((performance.now() - started) * 100) / 100;
    window.__frames += 1;
  }

  function liveTick() { rafLive = requestAnimationFrame(liveTick); drawFrame(); }
  function startLive() { if (!rafLive) { rafLive = requestAnimationFrame(liveTick); } }
  function stopLive() { if (rafLive) { cancelAnimationFrame(rafLive); rafLive = 0; } }
  function isLive() {
    var s = state.source;
    if (!s) { return false; }
    if (s.kind === 'camera') { return true; }
    if (s.kind === 'video') { return !s.el.paused && !s.el.ended; }
    return false;
  }
  function syncLoop() { if (isLive()) { startLive(); } else { stopLive(); } }
  function requestRender() {
    if (rafLive || rafStill) { return; }
    rafStill = requestAnimationFrame(function () { rafStill = 0; drawFrame(); });
  }

  /* ----------------------------------------------------------------- source */
  function showEmpty(title, body, waiting) {
    els.emptyTitle.textContent = title;
    els.emptyBody.textContent = body;
    els.empty.hidden = false;
    els.empty.classList.toggle('waiting', !!waiting);
  }
  function hideEmpty() { els.empty.hidden = true; els.empty.classList.remove('waiting'); }

  function setSource(source) {
    state.source = source;
    stopLive();
    syncLoop();
    hideEmpty();
    els.flip.disabled = source.kind !== 'camera';
    els.flip.style.opacity = source.kind === 'camera' ? '1' : '.35';
    requestRender();
  }

  function revokeSourceURL() {
    if (state.objectURL) { URL.revokeObjectURL(state.objectURL); state.objectURL = null; }
  }
  function stopCamera() {
    if (state.stream) {
      state.stream.getTracks().forEach(function (t) { t.stop(); });
      state.stream = null;
    }
  }
  function cleanPreviousSource() {
    stopRecording();
    stopCamera();
    stopLive();
    var prev = state.source;
    state.source = null;
    if (prev && prev.kind === 'video') { try { prev.el.pause(); } catch (e) {} }
    if (prev) { prev.full = null; }
  }
  function cameraFailure(title, body, msg) {
    if (state.source) { toast(msg, 3000); } else { showEmpty(title, body, false); }
  }

  async function openCamera(facing) {
    if (cameraBusy) { return; }
    cameraBusy = true;
    var wanted = facing || state.facing || 'environment';
    cleanPreviousSource();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      cameraBusy = false;
      cameraFailure(T('cam.fail'), T('cam.failBody'), T('cam.noSupport'));
      return;
    }
    if (!state.source) { showEmpty(T('cam.opening'), T('cam.openingBody'), true); }
    try {
      var stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: wanted }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false
      });
      var video = document.createElement('video');
      video.muted = true; video.playsInline = true; video.autoplay = true;
      video.setAttribute('playsinline', ''); video.setAttribute('webkit-playsinline', '');
      video.srcObject = stream;
      try { await video.play(); } catch (e) {}
      state.stream = stream;
      state.facing = wanted;
      hideEmpty();
      setSource({ kind: 'camera', el: video, label: wanted === 'user' ? '전면 카메라' : '후면 카메라' });
      revokeSourceURL();
    } catch (error) {
      var name = error && error.name ? error.name : '';
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        cameraFailure(T('cam.denied'), T('cam.deniedBody'), T('cam.deniedToast'));
      } else if (name === 'NotFoundError' || name === 'OverconstrainedError') {
        cameraFailure(T('cam.none'), T('cam.noneBody'), T('cam.none'));
      } else if (name === 'NotReadableError') {
        cameraFailure(T('cam.busy'), T('cam.busyBody'), T('cam.busy'));
      } else {
        cameraFailure(T('cam.fail'), T('cam.failBody'), T('cam.fail'));
      }
    } finally {
      cameraBusy = false;
    }
  }

  function imagePreviewCanvas(img) {
    var w = img.naturalWidth || img.width;
    var h = img.naturalHeight || img.height;
    var scale = Math.min(1, MAX_PREVIEW_IMAGE / Math.max(w, h));
    var pw = Math.max(1, Math.round(w * scale));
    var ph = Math.max(1, Math.round(h * scale));
    var canvas = document.createElement('canvas');
    canvas.width = pw; canvas.height = ph;
    var ctx = canvas.getContext('2d', { alpha: false });
    ctx.imageSmoothingEnabled = true;
    if ('imageSmoothingQuality' in ctx) { ctx.imageSmoothingQuality = 'high'; }
    ctx.drawImage(img, 0, 0, pw, ph);
    return canvas;
  }

  async function openImageFile(file) {
    var url = URL.createObjectURL(file);
    var previousURL = state.objectURL;
    var img = new Image();
    img.decoding = 'async';
    img.src = url;
    try { await img.decode(); }
    catch (e) { URL.revokeObjectURL(url); toast(T('toast.openFail'), 3000); return; }
    cleanPreviousSource();
    state.objectURL = url;
    if (previousURL && previousURL !== url) { URL.revokeObjectURL(previousURL); }
    var preview = imagePreviewCanvas(img);
    state.isSample = false;
    if (els.sampleCta) { els.sampleCta.hidden = true; }
    setSource({ kind: 'image', el: preview, full: img, width: img.naturalWidth, height: img.naturalHeight, label: '불러온 사진' });
    reveal();
    updateSaveMeta();
  }

  function openVideoFile(file) {
    var url = URL.createObjectURL(file);
    var video = document.createElement('video');
    video.src = url; video.loop = true; video.muted = true; video.playsInline = true;
    video.setAttribute('playsinline', ''); video.setAttribute('webkit-playsinline', '');
    video.preload = 'auto';
    video.addEventListener('loadeddata', function () {
      var previousURL = state.objectURL;
      cleanPreviousSource();
      state.objectURL = url;
      if (previousURL && previousURL !== url) { URL.revokeObjectURL(previousURL); }
      setSource({ kind: 'video', el: video, label: '불러온 영상' });
      if (state.mode === 'photo') { video.pause(); if (video.duration > 0.15) { video.currentTime = 0.1; } }
      else { video.play().catch(function () { toast(T('toast.tapPlay')); }); }
      updateSaveMeta();
    });
    video.addEventListener('error', function () { toast(T('toast.videoFail'), 3000); });
    ['play', 'pause', 'ended', 'seeked', 'loadedmetadata'].forEach(function (name) {
      video.addEventListener(name, function () {
        if (state.source && state.source.el === video) { syncLoop(); requestRender(); }
      });
    });
  }

  async function loadSample() {
    try {
      var img = new Image();
      img.decoding = 'async';
      img.src = SAMPLE + '?v=' + VERSION;
      await img.decode();
      state.isSample = true;
      setSource({ kind: 'image', el: imagePreviewCanvas(img), full: img, width: img.naturalWidth, height: img.naturalHeight, label: '샘플 사진' });
      if (els.sampleCta) { els.sampleCta.hidden = false; }
      hideEmpty();
      updateSaveMeta();
      setTimeout(reveal, 260);
    } catch (e) {
      showEmpty(T('hero.title'), T('hero.body'), false);
    }
  }

  function openFile(file) {
    if (!file) { return; }
    if (file.type.indexOf('video') === 0) { openVideoFile(file); } else { openImageFile(file); }
  }

  /* ------------------------------------------------------------------- mode */
  function setMode(mode) {
    if (mode === 'video' && state.recording) { return; }
    state.mode = mode;
    Array.prototype.forEach.call(document.querySelectorAll('.mode'), function (node) {
      var on = node.getAttribute('data-mode') === mode;
      node.classList.toggle('on', on);
      node.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    var s = state.source;
    if (s && s.kind === 'video') {
      if (mode === 'photo') { s.el.pause(); } else { s.el.play().catch(function () {}); }
    }
    updateSaveMeta();
  }

  function updateSaveMeta() {
    var s = state.source;
    var meta = T('panel.saveMeta');
    if (s && s.kind === 'image') {
      var long = Math.max(s.width, s.height);
      var note = state.premium ? T('panel.noteOK') : (long > FREE_MAX_SIDE ? T('panel.noteFree', { max: PRO_MAX_SIDE }) : T('panel.noteOK'));
      meta = s.width + '×' + s.height + ', ' + note;
    } else if (s && s.kind === 'video') {
      meta = state.premium ? T('panel.noteOK') : T('panel.noteFree', { max: FREE_MAX_SIDE });
    } else if (s && s.kind === 'camera') {
      meta = state.premium ? T('panel.noteOK') : T('panel.saveMeta');
    }
    if (isEn()) { meta = meta.replace('px까지', 'px'); }
    els.saveMeta.textContent = meta;
    els.saveBadge.textContent = state.premium ? T('panel.pro') : T('panel.free');
    els.saveBadge.classList.toggle('pro', state.premium);
  }

  /* --------------------------------------------------------------- recording */
  function pickMimeType() {
    if (!window.MediaRecorder) { return null; }
    var c = ['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
    for (var i = 0; i < c.length; i++) {
      try { if (MediaRecorder.isTypeSupported(c[i])) { return c[i]; } } catch (e) {}
    }
    return '';
  }

  function startRecording(kind) {
    if (state.recording) { return false; }
    if (!window.MediaRecorder || !els.canvas.captureStream) { toast(T('toast.recUnsupported'), 3000); return false; }
    var mime = pickMimeType();
    if (mime === null) { toast(T('toast.recUnsupported'), 3000); return false; }
    try {
      var stream = els.canvas.captureStream(30);
      state.recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    } catch (e) { toast(T('toast.recFail'), 2600); return false; }
    state.chunks = [];
    state.recKind = kind;
    state.recording = true;
    state.recStart = Date.now();
    state.recorder.ondataavailable = function (ev) { if (ev.data && ev.data.size) { state.chunks.push(ev.data); } };
    state.recorder.onstop = finishRecording;
    state.recorder.start(250);
    els.recBadge.hidden = false;
    els.recTime.textContent = '00:00';
    state.recTimer = setInterval(function () {
      var t = Math.floor((Date.now() - state.recStart) / 1000);
      els.recTime.textContent = pad(Math.floor(t / 60)) + ':' + pad(t % 60);
    }, 500);
    state.recAutoStop = setTimeout(stopRecording, MAX_RECORD_MS);
    return true;
  }

  function stopRecording() {
    if (!state.recording || !state.recorder) { return; }
    if (state.recorder.state !== 'inactive') { try { state.recorder.stop(); } catch (e) {} }
    state.recording = false;
    clearInterval(state.recTimer);
    clearTimeout(state.recAutoStop);
    els.recBadge.hidden = true;
  }

  function finishRecording() {
    var mime = state.recorder && state.recorder.mimeType ? state.recorder.mimeType : 'video/mp4';
    var type = mime.split(';')[0] || 'video/mp4';
    var ext = type.indexOf('mp4') >= 0 ? 'mp4' : 'webm';
    var blob = new Blob(state.chunks, { type: type });
    state.chunks = [];
    var wasExport = state.recKind === 'export';
    state.recKind = null;
    if (!blob.size) { toast(T('toast.recEmpty'), 2400); return; }
    var file = new File([blob], 'moody-' + stamp() + '.' + ext, { type: type });
    showResult(file, 'video');
    if (wasExport && state.source && state.source.kind === 'video') {
      state.source.el.currentTime = 0;
      state.source.el.loop = true;
    }
  }

  /* ---------------------------------------------------------------- capture */
  async function captureStill(maxSide) {
    var s = state.source;
    if (!s) { openCamera(state.facing); return; }
    var preset = state.byId[state.activeId];
    var img = state.loadedLut[state.activeId];
    if (!preset) { return; }
    if (!img) { toast(T('toast.loading'), 1600); return; }
    if (s.kind === 'video' && s.el.readyState < 2) { toast(T('toast.frameFail'), 2600); return; }
    if (els.saveTop.disabled) { return; }
    els.saveTop.disabled = true;
    var el = s.kind === 'image' ? (s.full || s.el) : s.el;
    try {
      var result = await LutRenderer.renderStill(el, img, 33, state.intensity, maxSide);
      if (!result) { toast(T('toast.frameFail'), 2600); return; }
      var blob = await new Promise(function (res) { result.canvas.toBlob(res, 'image/jpeg', 0.95); });
      result.renderer.dispose();
      if (!blob) { toast(T('toast.saveFail'), 2400); return; }
      var ok = await finishImage(blob, result.width, result.height);
      if (ok) { song(); }
    } catch (e) {
      toast(T('toast.saveFail'), 2600);
    } finally {
      els.saveTop.disabled = false;
    }
  }

  function finishImage(blob, w, h) {
    return new Promise(function (resolve) {
      var file = new File([blob], 'moody-' + stamp() + '.jpg', { type: 'image/jpeg' });
      showResult(file, 'image', w, h);
      resolve(true);
    });
  }

  function song() { /* flash hook kept small */ }

  function exportFilteredVideo() {
    var s = state.source;
    if (!s || s.kind !== 'video') { return; }
    if (!state.premium) { openPaywall('video'); return; }
    if (state.recording) { stopRecording(); return; }
    var v = s.el;
    if (!v.duration || !isFinite(v.duration)) { toast(T('toast.duration'), 2400); return; }
    v.pause(); v.loop = false;
    try { v.currentTime = 0; } catch (e) {}
    if (!startRecording('export')) { v.loop = true; return; }
    toast(T('toast.exporting'), 2600);
    var done = false;
    var safety = null;
    var onEnd = function () {
      if (done) { return; }
      done = true;
      v.removeEventListener('ended', onEnd);
      if (safety) { clearTimeout(safety); }
      stopRecording();
    };
    v.addEventListener('ended', onEnd);
    safety = setTimeout(onEnd, Math.min(300000, v.duration * 1000 + 4000));
    var p = v.play();
    if (p && p.catch) { p.catch(function () { onEnd(); }); }
  }

  /* ----------------------------------------------------------------- result */
  function showResult(file, kind, w, h) {
    state.pending = file;
    if (state.resultURL) { URL.revokeObjectURL(state.resultURL); }
    var url = URL.createObjectURL(file);
    state.resultURL = url;
    els.resultPreview.innerHTML = kind === 'image'
      ? '<img src="' + url + '" alt="">'
      : '<video src="' + url + '" playsinline muted loop autoplay></video>';
    var size = file.size > 1048576 ? (file.size / 1048576).toFixed(1) + ' MB' : Math.round(file.size / 1024) + ' KB';
    els.resultName.textContent = kind === 'image' ? T('result.photo') : T('result.video');
    els.resultInfo.textContent = (w && h ? w + '×' + h + ', ' : '') + size;
    els.result.hidden = false;
    els.resultShare.onclick = sharePending;
    els.resultSave.onclick = downloadPending;
    els.resultClose.onclick = function () { els.result.hidden = true; els.resultPreview.innerHTML = ''; state.pending = null; };
    var proBox = document.getElementById('resultPro');
    var proBtn = document.getElementById('resultProBtn');
    if (proBox && proBtn) {
      var dim = sourceSize();
      var showPro = !state.premium && dim && Math.max(dim.w, dim.h) > FREE_MAX_SIDE;
      proBox.hidden = !showPro;
      proBtn.onclick = function () { els.result.hidden = true; els.resultPreview.innerHTML = ''; openPaywall('hd'); };
    }
  }

  function downloadPending() {
    if (!state.pending) { return; }
    var a = document.createElement('a');
    a.href = state.resultURL;
    a.download = state.pending.name;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    toast(T('toast.downloaded'), 2200);
  }

  async function sharePending() {
    if (!state.pending) { return; }
    if (navigator.canShare && navigator.canShare({ files: [state.pending] })) {
      try { await navigator.share({ files: [state.pending] }); return; }
      catch (e) { if (e && e.name === 'AbortError') { return; } }
    }
    toast(T('toast.noShare'), 2800);
  }

  /* ---------------------------------------------------------------- paywall */
  function openPaywall(reason) {
    state.pendingAction = reason || null;
    els.paywall.hidden = false;
    if (reason === 'video') {
      els.payMsg.textContent = T('pay.msgVideo');
      els.payMsg.classList.remove('ok');
    }
  }
  function closePaywall() { els.paywall.hidden = true; state.pendingAction = null; }

  function applyKey() {
    var key = (els.keyInput.value || '').trim().toUpperCase();
    if (LICENSES.indexOf(key) >= 0) {
      state.premium = true;
      saveLicense(key);
      els.payMsg.textContent = T('pay.msgKeyOk');
      els.payMsg.classList.add('ok');
      updateSaveMeta();
      toast(T('toast.unlocked'), 2400);
      var action = state.pendingAction;
      setTimeout(function () {
        closePaywall();
        if (action === 'video') { exportFilteredVideo(); }
      }, 700);
    } else {
      els.payMsg.textContent = T('pay.msgKeyBad');
      els.payMsg.classList.remove('ok');
    }
  }

  /* ---------------------------------------------------------------- actions */
  function sourceSize() {
    var s = state.source;
    if (!s) { return null; }
    if (s.kind === 'image') { return { w: s.width, h: s.height }; }
    if (s.kind === 'camera') { return { w: s.el.videoWidth || 1920, h: s.el.videoHeight || 1080 }; }
    if (s.kind === 'video') { return { w: s.el.videoWidth || 1280, h: s.el.videoHeight || 720 }; }
    return null;
  }

  function freeSize(w, h) {
    var k = Math.min(1, FREE_MAX_SIDE / Math.max(w, h));
    return { w: Math.round(w * k), h: Math.round(h * k) };
  }

  function openSaveSheet() {
    var s = state.source;
    if (!s) { openCamera(state.facing); return; }
    if (state.mode === 'video' || s.kind === 'video') {
      if (s.kind === 'camera') { state.recording ? stopRecording() : startRecording('camera'); return; }
      exportFilteredVideo();
      return;
    }
    var dim = sourceSize();
    if (!dim) { return; }
    var maxEdge = Math.max(dim.w, dim.h);
    if (maxEdge <= FREE_MAX_SIDE) {
      // The free save is already the original: a paywall here would be a lie.
      captureStill(FREE_MAX_SIDE);
      return;
    }
    var f = freeSize(dim.w, dim.h);
    var ratioNum = (dim.w * dim.h) / Math.max(1, f.w * f.h);
    var ratio = ratioNum.toFixed(1);
    els.saveFreeMeta.textContent = f.w + ' × ' + f.h + ' JPEG';
    els.saveProMeta.textContent = ratioNum >= 1.8
      ? T('save.proMeta', { w: dim.w, h: dim.h, x: ratio })
      : dim.w + ' × ' + dim.h + ' ' + (isEn() ? 'without recompression' : '재압축 없는 원본');
    els.saveProBadge.textContent = state.premium ? T('save.badgeSave') : (isEn() ? 'From $2.99' : '3,900원부터');
    els.saveProBadge.classList.toggle('pro', !state.premium);
    els.saveSheetTitle.textContent = T('save.title', { w: dim.w, h: dim.h });
    els.saveSheet.hidden = false;
  }

  function requestSaveHD() {
    openSaveSheet();
  }

  function requestSaveSD() {
    var s = state.source;
    if (!s) { openCamera(state.facing); return; }
    if (state.mode === 'video') { requestSaveHD(); return; }
    els.saveSheet.hidden = true;
    captureStill(FREE_MAX_SIDE);
  }

  function onShutter() {
    if (state.recording) { stopRecording(); return; }
    if (state.mode === 'video') { requestSaveHD(); return; }
    requestSaveHD();
  }

  function refreshLang() {
    renderCats();
    renderPresets();
    var p = state.byId[state.activeId];
    if (p) {
      els.presetName.textContent = presetName(p);
      els.presetNote.textContent = presetNote(p);
      els.presetCat.textContent = catLabel(p.cat);
    }
    updateSaveMeta();
    els.cmpLabel.textContent = state.compare ? T('panel.compareOff') : T('panel.compare');
    if (els.keyInput) { els.keyInput.placeholder = T('pay.key'); }
    var note = document.querySelector('.rail-note');
    if (note) { note.textContent = isEn() ? 'reverse-engineered tones' : 'Edital 톤 역설계'; }
  }

  /* ------------------------------------------------------------------- wire */
  function bindSplit() {
    var dragging = false;
    var moved = false;
    var startX = 0;

    function point(e) {
      var r = els.stage.getBoundingClientRect();
      var x = (e.clientX - r.left) / r.width;
      return clamp(x, 0, 1);
    }

    els.stage.addEventListener('pointerdown', function (e) {
      if (e.target.closest('button, .sheet, .modal')) { return; }
      if (!state.source) { return; }
      dragging = true;
      moved = false;
      startX = e.clientX;
      els.stage.setPointerCapture(e.pointerId);
    });

    els.stage.addEventListener('pointermove', function (e) {
      if (!dragging) { return; }
      if (!moved && Math.abs(e.clientX - startX) > 6) {
        moved = true;
        setCompare(true);
      }
      if (moved) { setSplit(point(e)); }
    });

    function end(e) {
      if (!dragging) { return; }
      dragging = false;
      if (moved) {
        state.interacted = true;
        if (state.split < 0.02) { setCompare(false); }
      } else if (state.source && state.source.kind === 'video') {
        var v = state.source.el;
        if (v.paused) { v.play().catch(function () {}); } else { v.pause(); }
      }
    }
    els.stage.addEventListener('pointerup', end);
    els.stage.addEventListener('pointercancel', end);

    // drag the knob itself
    els.cmpLine.addEventListener('pointerdown', function (e) {
      e.stopPropagation();
      dragging = true;
      moved = true;
      els.cmpLine.setPointerCapture(e.pointerId);
    });
    els.cmpLine.addEventListener('pointermove', function (e) {
      if (dragging && moved) { setSplit(point(e)); }
    });
    els.cmpLine.addEventListener('pointerup', function () { dragging = false; });
    els.cmpLine.addEventListener('keydown', function (e) {
      var step = e.shiftKey ? 0.1 : 0.04;
      if (e.key === 'ArrowLeft') { setCompare(true); setSplit(state.split - step); e.preventDefault(); }
      else if (e.key === 'ArrowRight') { setCompare(true); setSplit(state.split + step); e.preventDefault(); }
      else if (e.key === 'Home') { setCompare(true); setSplit(1); e.preventDefault(); }
      else if (e.key === 'End') { setCompare(true); setSplit(0); e.preventDefault(); }
    });
  }

  function maybeNudge() {
    if (state.nudged) { return; }
    state.nudged = true;
    els.saveHD.classList.add('nudge');
    setTimeout(function () { els.saveHD.classList.remove('nudge'); }, 2600);
    toast('마음에 들면 원본 화질로 저장하세요', 2400);
  }

  function bind() {
    if (els.btnLang) {
      els.btnLang.addEventListener('click', function () {
        window.I18N.set(window.I18N.lang === 'ko' ? 'en' : 'ko');
        window.I18N.apply();
        refreshLang();
      });
    }

    els.intensity.addEventListener('input', function () {
      var v = Number(els.intensity.value);
      state.intensity = v / 100;
      if (renderer) { renderer.setIntensity(state.intensity); }
      els.intOut.textContent = String(v);
      els.intensity.style.setProperty('--fill', v + '%');
      requestRender();
    });
    els.intensity.style.setProperty('--fill', '100%');

    els.compare.addEventListener('click', function () {
      setCompare(!state.compare);
      if (state.compare) { els.cmpLabel.textContent = T('panel.compareOff'); }
    });

    els.flip.addEventListener('click', function () {
      if (!state.source || state.source.kind !== 'camera') { return; }
      openCamera(state.facing === 'user' ? 'environment' : 'user');
    });

    els.full.addEventListener('click', function () {
      var on = els.app.classList.toggle('theater');
      els.full.setAttribute('aria-label', on ? (isEn() ? 'Restore' : '화면 복원') : (isEn() ? 'Full screen' : '화면 크게'));
      setTimeout(function () { requestRender(); }, 60);
    });

    var allBtn = document.getElementById('btnAll');
    if (allBtn) { allBtn.addEventListener('click', function () { setCat('all'); }); }
    els.open.addEventListener('click', function () { els.sheet.hidden = false; });
    els.saveTop.addEventListener('click', openSaveSheet);
    els.saveSheetClose.addEventListener('click', function () { els.saveSheet.hidden = true; });
    els.saveSheet.addEventListener('click', function (e) { if (e.target === els.saveSheet) { els.saveSheet.hidden = true; } });
    els.saveFree.addEventListener('click', function () { els.saveSheet.hidden = true; captureStill(FREE_MAX_SIDE); });
    els.saveOriginal.addEventListener('click', function () {
      if (!state.premium) { els.saveSheet.hidden = true; openPaywall('hd'); return; }
      els.saveSheet.hidden = true;
      captureStill(PRO_MAX_SIDE);
    });
    var panelSave = document.getElementById('panelSave');
    if (panelSave) { panelSave.addEventListener('click', openSaveSheet); }
    els.saveHD.addEventListener('click', openSaveSheet);
    els.saveSD.addEventListener('click', requestSaveSD);

    if (els.sampleCta) { els.sampleCta.addEventListener('click', function () { els.fileInput.click(); }); }
    els.emptyCamera.addEventListener('click', function () { openCamera(state.facing); });
    els.emptyFile.addEventListener('click', function () { els.fileInput.click(); });

    els.sheet.addEventListener('click', function (e) {
      var b = e.target.closest('[data-action]');
      if (!b) { if (e.target === els.sheet) { els.sheet.hidden = true; } return; }
      var a = b.getAttribute('data-action');
      els.sheet.hidden = true;
      if (a === 'camera') { openCamera(state.facing); }
      else if (a === 'file') { els.fileInput.click(); }
    });

    els.fileInput.addEventListener('change', function () {
      var f = els.fileInput.files && els.fileInput.files[0];
      els.fileInput.value = '';
      openFile(f);
    });

    Array.prototype.forEach.call(document.querySelectorAll('.mode'), function (n) {
      n.addEventListener('click', function () { setMode(n.getAttribute('data-mode')); });
    });

    els.payClose.addEventListener('click', closePaywall);
    els.paywall.addEventListener('click', function (e) { if (e.target === els.paywall) { closePaywall(); } });
    els.keyApply.addEventListener('click', applyKey);
    els.keyInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') { applyKey(); } });
    Array.prototype.forEach.call(document.querySelectorAll('.plan'), function (p) {
      p.addEventListener('click', function () {
        els.payMsg.textContent = T('pay.msgPick');
        els.payMsg.classList.remove('ok');
        els.keyInput.focus();
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll('.pay-link'), function (b) {
      b.addEventListener('click', function () {
        els.payMsg.textContent = T('pay.msgMethod');
        els.payMsg.classList.remove('ok');
      });
    });

    // iOS Safari zoom guards
    ['gesturestart', 'gesturechange', 'gestureend'].forEach(function (n) {
      document.addEventListener(n, function (e) { e.preventDefault(); }, { passive: false });
    });
    document.addEventListener('touchstart', function (e) { if (e.touches.length > 1) { e.preventDefault(); } }, { passive: false, capture: true });
    document.addEventListener('touchmove', function (e) { if (e.touches.length > 1) { e.preventDefault(); } }, { passive: false, capture: true });
    document.addEventListener('touchend', function (e) {
      if (e.touches.length) { return; }
      var now = Date.now();
      var dbl = now - state.lastTap < 300;
      state.lastTap = now;
      if (!dbl) { return; }
      var t = e.target;
      if (t && t.closest && t.closest('button, input, label, a, [role="tab"], .sheet-item')) { return; }
      e.preventDefault();
    }, { passive: false });

    ['dragenter', 'dragover'].forEach(function (n) {
      els.stage.addEventListener(n, function (e) { e.preventDefault(); els.stage.classList.add('dragover'); });
    });
    ['dragleave', 'dragend'].forEach(function (n) {
      els.stage.addEventListener(n, function () { els.stage.classList.remove('dragover'); });
    });
    els.stage.addEventListener('drop', function (e) {
      e.preventDefault();
      els.stage.classList.remove('dragover');
      var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) { openFile(f); }
    });

    if ('ResizeObserver' in window) {
      var ro = new ResizeObserver(function () { requestRender(); });
      ro.observe(els.stage);
    }
    window.addEventListener('orientationchange', function () { setTimeout(requestRender, 160); });
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) { if (state.recording) { stopRecording(); } stopLive(); }
      else { syncLoop(); requestRender(); }
    });
  }

  /* -------------------------------------------------------------------- boot */
  async function main() {
    try {
      renderer = new LutRenderer(els.canvas);
    } catch (e) {
      showEmpty(T('webgl.title'), T('webgl.body'), false);
      return;
    }
    state.premium = readLicense();
    window.I18N.detect();
    window.I18N.apply();
    bind();
    refreshLang();
    setTimeout(hideHint, 7000);
    bindSplit();
    updateSaveMeta();

    // Landing first: a sample photo and a sweep, no camera prompt. The
    // permission dialog opens only when the visitor asks for the camera.
    try {
      await loadManifest();
    } catch (e) {
      showEmpty(T('toast.manifestFail'), T('toast.manifestBody'), false);
      return;
    }
    renderHero();

    renderCats();
    state.cat = 'featured';
    renderPresets();

    var last = null;
    try { last = localStorage.getItem('moody.preset'); } catch (e) {}
    await selectPreset(last && state.byId[last] ? last : 'dark-moody-presets', false);
    preloadCat('featured');
    loadSample();

    // warm the next category in the background
    setTimeout(function () { preloadCat('dark'); }, 1200);
  }

  if (document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', main); }
  else { main(); }
})();
