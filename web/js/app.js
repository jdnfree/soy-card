(function () {
  'use strict';

  var VERSION = '8';

  // Diagnostics: keeps a short list of runtime failures so the page can be
  // health-checked without a console (window.__errors.length === 0 means clean).
  window.__errors = [];
  window.addEventListener('error', function (event) {
    window.__errors.push(String(event.message || 'error'));
  });
  window.addEventListener('unhandledrejection', function (event) {
    window.__errors.push('rejection: ' + String(event.reason));
  });

  var $ = function (sel) { return document.querySelector(sel); };

  var els = {
    canvas: $('#view'),
    presets: $('#presets'),
    intensity: $('#intensity'),
    intensityOut: $('#intensityOut'),
    shutter: $('#btnShutter'),
    flip: $('#btnFlip'),
    library: $('#btnLibrary'),
    compare: $('#btnCompare'),
    info: $('#btnInfo'),
    sheet: $('#sheet'),
    infoSheet: $('#info'),
    fileInput: $('#fileInput'),
    toast: $('#toast'),
    recBadge: $('#recBadge'),
    recTime: $('#recTime'),
    empty: $('#empty'),
    emptyTitle: $('#emptyTitle'),
    emptyBody: $('#emptyBody'),
    emptyCamera: $('#emptyCamera'),
    emptyFile: $('#emptyFile')
  };

  var state = {
    presets: [],
    luts: {},
    lutSize: 33,
    presetIndex: 0,
    intensity: 1,
    mode: 'photo',
    source: null,
    facing: 'environment',
    stream: null,
    recording: false,
    recorder: null,
    chunks: [],
    recStart: 0,
    recTimer: null,
    recAutoStop: null,
    recKind: null,
    compareActive: false,
    pending: null,
    objectURL: null,
    resultURL: null,
    toastTimer: null
  };

  var renderer = null;
  var cameraBusy = false;
  var rafLive = 0;
  var rafStill = 0;
  var MAX_RECORD_MS = 180000;

  // preview sizes: enough to look sharp on a phone, small enough that the GPU
  // never has to push a full-resolution photo around at 60fps.
  var MAX_PREVIEW_IMAGE = 1600;
  var MAX_PREVIEW_CAMERA = 1440;

  /* ---------------------------------------------------------------- helpers */
  function toast(message, ms) {
    els.toast.textContent = message;
    els.toast.hidden = false;
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(function () { els.toast.hidden = true; }, ms || 2200);
  }

  function pad(n) { return n < 10 ? '0' + n : String(n); }

  // Lightweight timing marks (read back with performance.getEntriesByName).
  function mark(name) {
    try { performance.mark(name); } catch (e) { /* unsupported */ }
  }

  // Invariants the page can be health-checked with: __frames counts paints and
  // __uploads counts source texture uploads.
  window.__frames = 0;
  window.__lastRenderMs = 0;

  function stamp() {
    var d = new Date();
    return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' +
      pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds());
  }

  function download(file) {
    var url = URL.createObjectURL(file);
    var a = document.createElement('a');
    a.href = url;
    a.download = file.name;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 15000);
  }

  function flash() {
    var node = document.createElement('div');
    node.className = 'flash';
    document.body.appendChild(node);
    requestAnimationFrame(function () {
      node.style.opacity = '0';
      setTimeout(function () { node.remove(); }, 260);
    });
  }

  /* ------------------------------------------------------------ empty state */
  function showEmpty(title, body, waiting) {
    els.emptyTitle.textContent = title;
    els.emptyBody.textContent = body;
    els.empty.hidden = false;
    els.empty.classList.toggle('waiting', !!waiting);
  }

  function hideEmpty() {
    els.empty.hidden = true;
    els.empty.classList.remove('waiting');
  }

  /* ------------------------------------------------------------------- LUTs */
  function loadImage(src) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error('failed to load ' + src)); };
      img.src = src;
    });
  }

  async function loadLuts() {
    var res = await fetch('luts/manifest.json?v=' + VERSION);
    var data = await res.json();
    state.lutSize = data.size || 33;
    // manifest and the four atlases go out together; the PNGs are also
    // <link rel=preload>ed, so by now they are usually already in cache.
    var images = await Promise.all(data.presets.map(function (p) {
      return loadImage(p.atlas + '?v=' + VERSION);
    }));
    data.presets.forEach(function (p, i) {
      state.luts[p.id] = { image: images[i], meta: p };
    });
    state.presets = data.presets;
    renderer.lutSize = state.lutSize;

    images.forEach(function (img, i) {
      renderer.addLut(data.presets[i].id, img, state.lutSize);
    });
    renderPresets();
    selectPreset(0);
  }

  function renderPresets() {
    els.presets.innerHTML = '';
    state.presets.forEach(function (p, i) {
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'preset' + (i === 0 ? ' on' : '');
      button.textContent = p.name;
      button.setAttribute('role', 'tab');
      button.setAttribute('aria-selected', i === 0 ? 'true' : 'false');
      button.addEventListener('click', function () { selectPreset(i); });
      els.presets.appendChild(button);
    });
  }

  function selectPreset(index) {
    state.presetIndex = index;
    var preset = state.presets[index];
    if (renderer && preset) { renderer.useLut(preset.id); }
    Array.prototype.forEach.call(els.presets.children, function (node, i) {
      node.classList.toggle('on', i === index);
      node.setAttribute('aria-selected', i === index ? 'true' : 'false');
    });
    requestRender();
  }

  /* --------------------------------------------------------------- schedule */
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

  function liveTick() {
    rafLive = requestAnimationFrame(liveTick);
    drawFrame();
  }

  function startLive() {
    if (!rafLive) { rafLive = requestAnimationFrame(liveTick); }
  }

  function stopLive() {
    if (rafLive) { cancelAnimationFrame(rafLive); rafLive = 0; }
  }

  function isLive() {
    var source = state.source;
    if (!source) { return false; }
    if (source.kind === 'camera') { return true; }
    if (source.kind === 'video') { return !source.el.paused && !source.el.ended; }
    return false;
  }

  function syncLoop() {
    if (isLive()) { startLive(); } else { stopLive(); }
  }

  // One paint per change: no rAF loop while a still is on screen.
  function requestRender() {
    if (rafLive || rafStill) { return; }
    rafStill = requestAnimationFrame(function () {
      rafStill = 0;
      drawFrame();
    });
  }

  /* ----------------------------------------------------------------- source */
  function setSource(source) {
    state.source = source;
    stopLive();
    syncLoop();
    hideEmpty();
    els.flip.disabled = source.kind !== 'camera';
    updateShutterAppearance();
    requestRender();
    if (source.kind === 'image') { mark('dm-photo-ready'); }
  }

  function revokeSourceURL() {
    if (state.objectURL) {
      URL.revokeObjectURL(state.objectURL);
      state.objectURL = null;
    }
  }

  function stopCamera() {
    if (state.stream) {
      state.stream.getTracks().forEach(function (track) { track.stop(); });
      state.stream = null;
    }
  }

  function cleanPreviousSource() {
    stopRecording();
    stopCamera();
    stopLive();
    var previous = state.source;
    state.source = null;
    if (previous && previous.kind === 'video') {
      try { previous.el.pause(); } catch (e) { /* already stopped */ }
    }
    if (previous) {
      // drop the decoded still so a 48MP photo does not stay in memory
      previous.full = null;
    }
  }

  function cameraFailure(title, body, message) {
    if (state.source) {
      toast(message, 3000);
    } else {
      showEmpty(title, body, false);
    }
  }

  async function openCamera(facing) {
    if (cameraBusy) { return; }
    cameraBusy = true;
    var wanted = facing || state.facing || 'environment';
    cleanPreviousSource();

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      cameraBusy = false;
      cameraFailure('카메라를 열 수 없습니다', 'HTTPS 주소에서는 카메라를, 지금은 사진 · 영상을 불러와 주세요.', '이 브라우저에서는 카메라를 열 수 없습니다');
      return;
    }

    if (!state.source) { showEmpty('카메라 여는 중', '권한을 허용해 주세요.', true); }

    try {
      var stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: wanted },
          width: { ideal: 1920 },
          height: { ideal: 1080 }
        },
        audio: false
      });
      var video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.setAttribute('playsinline', '');
      video.setAttribute('webkit-playsinline', '');
      video.autoplay = true;
      video.srcObject = stream;
      try { await video.play(); } catch (playError) { /* first frame still arrives */ }
      state.stream = stream;
      state.facing = wanted;
      setSource({ kind: 'camera', el: video, label: wanted === 'user' ? '전면 카메라' : '후면 카메라' });
      revokeSourceURL();
    } catch (error) {
      var name = error && error.name ? error.name : '';
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        cameraFailure('카메라 권한이 필요합니다', '주소창의 카메라 아이콘에서 허용으로 바꾸거나, 사진 · 영상을 불러와 주세요.', '카메라 권한이 거부되었습니다. 설정에서 허용해 주세요');
      } else if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'DevicesNotFoundError') {
        cameraFailure('카메라를 찾지 못했습니다', '사진 · 영상을 불러와서 편집할 수 있습니다.', '카메라를 찾지 못했습니다');
      } else if (name === 'NotReadableError' || name === 'TrackStartError') {
        cameraFailure('카메라를 사용할 수 없습니다', '다른 앱이 카메라를 쓰고 있는지 확인해 주세요. 사진 · 영상도 불러올 수 있습니다.', '카메라를 사용할 수 없습니다');
      } else {
        cameraFailure('카메라를 열 수 없습니다', 'HTTPS 주소에서 열거나, 사진 · 영상을 불러와 주세요.', '카메라를 열 수 없습니다. HTTPS 주소에서 다시 시도해 주세요');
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
    canvas.width = pw;
    canvas.height = ph;
    var ctx = canvas.getContext('2d', { alpha: false });
    ctx.imageSmoothingEnabled = true;
    if ('imageSmoothingQuality' in ctx) { ctx.imageSmoothingQuality = 'high'; }
    ctx.drawImage(img, 0, 0, pw, ph);
    return canvas;
  }

  async function openImageFile(file) {
    mark('dm-photo-select');
    var url = URL.createObjectURL(file);
    var previousURL = state.objectURL;
    var img = new Image();
    img.decoding = 'async';
    img.src = url;
    try {
      // async decode keeps the main thread free while a 12–48MP photo unpacks
      await img.decode();
    } catch (error) {
      URL.revokeObjectURL(url);
      toast('이 사진은 열 수 없습니다', 3000);
      return;
    }
    mark('dm-photo-decoded');
    cleanPreviousSource();
    state.objectURL = url;
    if (previousURL && previousURL !== url) { URL.revokeObjectURL(previousURL); }
    var preview = imagePreviewCanvas(img);
    mark('dm-photo-preview');
    setSource({
      kind: 'image',
      el: preview,
      full: img,
      width: img.naturalWidth,
      height: img.naturalHeight,
      label: '불러온 사진'
    });
  }

  function openVideoFile(file) {
    var url = URL.createObjectURL(file);
    var video = document.createElement('video');
    video.src = url;
    video.loop = true;
    video.muted = true;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.setAttribute('webkit-playsinline', '');
    video.preload = 'auto';
    var onReady = function () {
      video.removeEventListener('loadeddata', onReady);
      var previousURL = state.objectURL;
      cleanPreviousSource();
      state.objectURL = url;
      if (previousURL && previousURL !== url) { URL.revokeObjectURL(previousURL); }
      setSource({ kind: 'video', el: video, label: '불러온 영상' });
      if (state.mode === 'photo') {
        video.pause();
        if (video.duration > 0.15) { video.currentTime = 0.1; }
      } else {
        video.play().catch(function () { toast('화면을 눌러 재생하세요'); });
      }
    };
    video.addEventListener('loadeddata', onReady);
    video.addEventListener('error', function () { toast('이 영상은 브라우저에서 열 수 없습니다', 3000); });
    ['play', 'pause', 'ended', 'seeked', 'loadedmetadata'].forEach(function (name) {
      video.addEventListener(name, function () {
        if (state.source && state.source.el === video) {
          syncLoop();
          requestRender();
        }
      });
    });
  }

  function openFile(file) {
    if (!file) { return; }
    if (file.type.indexOf('video') === 0) {
      openVideoFile(file);
    } else {
      openImageFile(file);
    }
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
    updateShutterAppearance();
    var source = state.source;
    if (source && source.kind === 'video') {
      if (mode === 'photo') { source.el.pause(); }
      else { source.el.play().catch(function () {}); }
    }
  }

  function updateShutterAppearance() {
    els.shutter.classList.toggle('video', state.mode === 'video');
    els.shutter.classList.toggle('recording', state.recording);
    els.shutter.setAttribute('aria-label', state.recording ? '녹화 중지' : (state.mode === 'video' ? '녹화 시작' : '사진 촬영'));
  }

  /* --------------------------------------------------------------- compare */
  function setCompare(on) {
    if (state.compareActive === on) { return; }
    state.compareActive = on;
    if (renderer) { renderer.setBypass(on); }
    els.compare.classList.toggle('is-on', on);
    requestRender();
  }

  /* --------------------------------------------------------------- recording */
  function pickMimeType() {
    if (!window.MediaRecorder) { return null; }
    var candidates = [
      'video/mp4;codecs=avc1.42E01E',
      'video/mp4',
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp8',
      'video/webm'
    ];
    for (var i = 0; i < candidates.length; i++) {
      try {
        if (MediaRecorder.isTypeSupported(candidates[i])) { return candidates[i]; }
      } catch (e) { /* keep looking */ }
    }
    return '';
  }

  function startRecording(kind) {
    if (state.recording) { return false; }
    if (!window.MediaRecorder || !els.canvas.captureStream) {
      toast('이 브라우저는 영상 녹화를 지원하지 않습니다', 3000);
      return false;
    }
    var mime = pickMimeType();
    if (mime === null) {
      toast('이 브라우저는 영상 녹화를 지원하지 않습니다', 3000);
      return false;
    }
    try {
      var stream = els.canvas.captureStream(30);
      state.recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    } catch (error) {
      toast('녹화를 시작할 수 없습니다', 2600);
      return false;
    }
    state.chunks = [];
    state.recKind = kind;
    state.recording = true;
    state.recStart = Date.now();
    state.recorder.ondataavailable = function (event) {
      if (event.data && event.data.size > 0) { state.chunks.push(event.data); }
    };
    state.recorder.onstop = function () { finishRecording(); };
    state.recorder.start(250);

    updateShutterAppearance();
    els.recBadge.hidden = false;
    els.recTime.textContent = '00:00';
    state.recTimer = setInterval(function () {
      var elapsed = Date.now() - state.recStart;
      var total = Math.floor(elapsed / 1000);
      els.recTime.textContent = pad(Math.floor(total / 60)) + ':' + pad(total % 60);
    }, 500);
    state.recAutoStop = setTimeout(function () { stopRecording(); }, MAX_RECORD_MS);
    return true;
  }

  function stopRecording() {
    if (!state.recording || !state.recorder) { return; }
    if (state.recorder.state !== 'inactive') {
      try { state.recorder.stop(); } catch (e) { /* already stopped */ }
    }
    state.recording = false;
    clearInterval(state.recTimer);
    clearTimeout(state.recAutoStop);
    els.recBadge.hidden = true;
    updateShutterAppearance();
  }

  function finishRecording() {
    var mime = state.recorder && state.recorder.mimeType ? state.recorder.mimeType : 'video/mp4';
    var type = mime.split(';')[0] || 'video/mp4';
    var extension = type.indexOf('mp4') >= 0 ? 'mp4' : 'webm';
    var blob = new Blob(state.chunks, { type: type });
    state.chunks = [];
    var wasExport = state.recKind === 'export';
    state.recKind = null;
    if (!blob.size) {
      toast('녹화된 내용이 없습니다', 2400);
      return;
    }
    var file = new File([blob], 'dark-moody-' + stamp() + '.' + extension, { type: type });
    showResult(file, type.indexOf('video') === 0 ? 'video' : 'file');
    if (wasExport && state.source && state.source.kind === 'video') {
      state.source.el.currentTime = 0;
      state.source.el.loop = true;
    }
  }

  /* ---------------------------------------------------------------- capture */
  async function captureStill() {
    var source = state.source;
    if (!source) {
      openCamera(state.facing);
      return;
    }
    var preset = state.presets[state.presetIndex];
    var lut = preset ? state.luts[preset.id] : null;
    if (!lut) { toast('프리셋을 아직 불러오지 못했습니다'); return; }
    if (source.kind === 'video' && source.el.readyState < 2) {
      toast('영상 프레임을 읽지 못했습니다. 잠시 후 다시 시도해 주세요', 2600);
      return;
    }

    if (els.shutter.classList.contains('busy')) { return; }
    els.shutter.classList.add('busy');
    flash();
    // full resolution only here: the preview texture is the small one
    var el = source.kind === 'image' ? (source.full || source.el) : source.el;
    try {
      var result = await LutRenderer.renderStill(el, lut.image, state.lutSize, state.intensity);
      if (!result) {
        toast('프레임을 읽지 못했습니다. 잠시 후 다시 시도해 주세요', 2600);
        return;
      }
      var blob = await new Promise(function (resolve) {
        result.canvas.toBlob(resolve, 'image/jpeg', 0.95);
      });
      result.renderer.dispose();
      if (!blob) { toast('저장할 수 없습니다', 2400); return; }
      var file = new File([blob], 'dark-moody-' + stamp() + '.jpg', { type: 'image/jpeg' });
      showResult(file, 'image');
    } catch (error) {
      toast('사진을 저장하지 못했습니다', 2600);
    } finally {
      els.shutter.classList.remove('busy');
    }
  }

  function exportFilteredVideo() {
    var source = state.source;
    if (!source || source.kind !== 'video') { return; }
    if (state.recording) { stopRecording(); return; }
    var video = source.el;
    if (!video.duration || !isFinite(video.duration)) {
      toast('영상 길이를 읽지 못했습니다', 2400);
      return;
    }
    video.pause();
    video.loop = false;
    try { video.currentTime = 0; } catch (error) { /* first frame not ready yet */ }
    if (!startRecording('export')) {
      video.loop = true;
      return;
    }
    toast('처음부터 재생하며 저장합니다', 2600);

    var finished = false;
    var safety = null;
    var onEnded = function () {
      if (finished) { return; }
      finished = true;
      video.removeEventListener('ended', onEnded);
      if (safety) { clearTimeout(safety); }
      stopRecording();
    };
    video.addEventListener('ended', onEnded);
    // stop even if the media never reports its end (stalled decode, looping asset)
    safety = setTimeout(onEnded, Math.min(300000, video.duration * 1000 + 4000));
    var playback = video.play();
    if (playback && typeof playback.catch === 'function') {
      playback.catch(function () {
        toast('재생을 시작하지 못했습니다', 2400);
        onEnded();
      });
    }
  }

  /* ------------------------------------------------------------ result sheet */
  function showResult(file, kind) {
    state.pending = file;
    var sheet = document.getElementById('result');
    var preview = document.getElementById('resultPreview');
    var name = document.getElementById('resultName');
    if (state.resultURL) { URL.revokeObjectURL(state.resultURL); }
    var url = URL.createObjectURL(file);
    state.resultURL = url;

    if (kind === 'image') {
      preview.innerHTML = '<img src="' + url + '" alt="">';
    } else {
      preview.innerHTML = '<video src="' + url + '" playsinline muted loop autoplay></video>';
    }
    var size = file.size > 1048576 ? (file.size / 1048576).toFixed(1) + ' MB' : Math.round(file.size / 1024) + ' KB';
    name.textContent = file.name.replace('dark-moody-', '') + ' · ' + size;
    sheet.hidden = false;

    document.getElementById('resultShare').onclick = function () { sharePending(); };
    document.getElementById('resultSave').onclick = function () { savePending(); };
    document.getElementById('resultClose').onclick = function () {
      sheet.hidden = true;
      preview.innerHTML = '';
      state.pending = null;
    };
  }

  function savePending() {
    if (!state.pending) { return; }
    download(state.pending);
    toast('다운로드했습니다. 사진첩은 공유 시트로 저장됩니다', 2800);
  }

  async function sharePending() {
    if (!state.pending) { return; }
    var file = state.pending;
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
        return;
      } catch (error) {
        if (error && error.name === 'AbortError') { return; }
      }
    }
    toast('이 브라우저는 공유를 지원하지 않습니다. 다운로드를 사용해 주세요', 3000);
  }

  /* --------------------------------------------------------------- shutter */
  function onShutter() {
    if (state.recording) {
      if (state.recKind === 'export' && state.source && state.source.kind === 'video') {
        state.source.el.pause();
      }
      stopRecording();
      return;
    }
    var source = state.source;
    if (!source) {
      if (state.mode === 'photo') { openCamera(state.facing); }
      return;
    }
    if (state.mode === 'photo') {
      captureStill();
      return;
    }
    if (source.kind === 'camera') {
      startRecording('camera');
      return;
    }
    if (source.kind === 'video') {
      exportFilteredVideo();
      return;
    }
    toast('영상 모드에서는 카메라나 영상 파일이 필요합니다', 2600);
  }

  /* ------------------------------------------------------------------- wire */
  function bind() {
    els.intensity.addEventListener('input', function () {
      var value = Number(els.intensity.value);
      state.intensity = value / 100;
      if (renderer) { renderer.setIntensity(state.intensity); }
      els.intensityOut.textContent = String(value);
      els.intensity.style.setProperty('--fill', value + '%');
      requestRender();
    });
    els.intensity.style.setProperty('--fill', '100%');

    els.shutter.addEventListener('click', onShutter);

    els.flip.addEventListener('click', function () {
      if (!state.source || state.source.kind !== 'camera') { return; }
      openCamera(state.facing === 'user' ? 'environment' : 'user');
    });

    els.library.addEventListener('click', function () {
      els.sheet.hidden = false;
    });

    els.emptyCamera.addEventListener('click', function () { openCamera(state.facing); });
    els.emptyFile.addEventListener('click', function () { els.fileInput.click(); });

    els.info.addEventListener('click', function () { els.infoSheet.hidden = false; });

    els.sheet.addEventListener('click', function (event) {
      var button = event.target.closest('[data-action]');
      if (!button) {
        if (event.target === els.sheet) { els.sheet.hidden = true; }
        return;
      }
      var action = button.getAttribute('data-action');
      els.sheet.hidden = true;
      if (action === 'camera') { openCamera(state.facing); }
      else if (action === 'file') { els.fileInput.click(); }
    });

    els.infoSheet.addEventListener('click', function (event) {
      if (event.target === els.infoSheet || event.target.closest('[data-action="close-info"]')) {
        els.infoSheet.hidden = true;
      }
    });

    els.fileInput.addEventListener('change', function () {
      var file = els.fileInput.files && els.fileInput.files[0];
      els.fileInput.value = '';
      openFile(file);
    });

    Array.prototype.forEach.call(document.querySelectorAll('.mode'), function (node) {
      node.addEventListener('click', function () { setMode(node.getAttribute('data-mode')); });
    });

    els.compare.addEventListener('pointerdown', function (event) {
      event.preventDefault();
      setCompare(true);
    });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (name) {
      els.compare.addEventListener(name, function () { setCompare(false); });
    });

    // press and hold on the preview to peek at the original
    var pressTimer = null;
    var stage = els.canvas;
    stage.addEventListener('pointerdown', function () {
      pressTimer = setTimeout(function () { setCompare(true); }, 180);
    });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (name) {
      stage.addEventListener(name, function () {
        clearTimeout(pressTimer);
        var held = state.compareActive;
        setCompare(false);
        if (!held && name === 'pointerup' && state.source && state.source.kind === 'video') {
          var video = state.source.el;
          if (video.paused) { video.play().catch(function () {}); } else { video.pause(); }
        }
      });
    });

    // iOS Safari keeps pinch-zooming the whole page even with user-scalable=no,
    // and the browser's zoom cannot be scaled back down from inside the page,
    // so the gesture has to be refused before it starts. Safari reports a
    // pinch as its own `gesture*` events; other engines only send the touches.
    ['gesturestart', 'gesturechange', 'gestureend'].forEach(function (name) {
      document.addEventListener(name, function (event) { event.preventDefault(); }, { passive: false });
    });

    document.addEventListener('touchstart', function (event) {
      if (event.touches.length > 1) { event.preventDefault(); }
    }, { passive: false, capture: true });

    document.addEventListener('touchmove', function (event) {
      if (event.touches.length > 1) { event.preventDefault(); }
    }, { passive: false, capture: true });

    // Double tap: the second tap inside 300ms is refused so Safari cannot zoom.
    // Cancelling its touchend would also cancel the tap's click, so anything
    // that is meant to be pressed keeps its taps — touch-action in the CSS
    // already covers double-tap zoom there.
    var lastTapAt = 0;
    document.addEventListener('touchend', function (event) {
      if (event.touches.length) { return; }
      var now = Date.now();
      var isDoubleTap = now - lastTapAt < 300;
      lastTapAt = now;
      if (!isDoubleTap) { return; }
      var target = event.target;
      if (target && target.closest &&
          target.closest('button, input, label, a, [role="tab"], .sheet-item')) { return; }
      event.preventDefault();
    }, { passive: false });

    window.addEventListener('resize', requestRender);
    window.addEventListener('orientationchange', function () { setTimeout(requestRender, 120); });

    document.addEventListener('visibilitychange', function () {
      if (document.hidden && state.recording) { stopRecording(); }
      if (document.hidden) { stopLive(); }
      else { syncLoop(); requestRender(); }
    });
  }

  /* ------------------------------------------------------------------- main */
  async function main() {
    try {
      renderer = new LutRenderer(els.canvas);
    } catch (error) {
      showEmpty('WebGL을 사용할 수 없습니다', '이 브라우저에서는 카메라 필터를 그릴 수 없습니다.', false);
      console.error(error);
      return;
    }
    bind();
    updateShutterAppearance();
    els.flip.disabled = true;

    // camera first (it is what the user came for), LUTs in parallel
    var camera = openCamera('environment');
    try {
      await loadLuts();
    } catch (error) {
      toast('프리셋을 불러오지 못했습니다', 4000);
      console.error(error);
    }
    await camera;
    requestRender();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', main);
  } else {
    main();
  }
})();
