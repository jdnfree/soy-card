(function () {
  'use strict';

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
    sourceLabel: $('#sourceLabel')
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
  var MAX_RECORD_MS = 180000;

  /* ---------------------------------------------------------------- helpers */
  function toast(message, ms) {
    els.toast.textContent = message;
    els.toast.hidden = false;
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(function () { els.toast.hidden = true; }, ms || 2200);
  }

  function pad(n) { return n < 10 ? '0' + n : String(n); }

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
    var res = await fetch('luts/manifest.json', { cache: 'no-cache' });
    var data = await res.json();
    state.lutSize = data.size || 33;
    var images = await Promise.all(data.presets.map(function (p) { return loadImage(p.atlas); }));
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
  }

  /* ----------------------------------------------------------------- source */
  function setSource(source) {
    state.source = source;
    els.sourceLabel.textContent = source.label;
    els.flip.disabled = source.kind !== 'camera';
    updateShutterAppearance();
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

  async function openCamera(facing) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      toast('이 브라우저에서는 카메라를 열 수 없습니다');
      return;
    }
    stopRecording();
    stopCamera();
    try {
      var stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: facing || 'environment' },
          width: { ideal: 3840 },
          height: { ideal: 2160 }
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
      await video.play();
      state.stream = stream;
      state.facing = facing || 'environment';
      setSource({ kind: 'camera', el: video, label: state.facing === 'user' ? '전면 카메라' : '후면 카메라' });
      revokeSourceURL();
    } catch (error) {
      var name = error && error.name ? error.name : '';
      if (name === 'NotAllowedError') {
        toast('카메라 권한이 거부되었습니다. 설정에서 허용해 주세요', 3200);
      } else if (name === 'NotFoundError') {
        toast('카메라를 찾지 못했습니다');
      } else {
        toast('카메라를 열 수 없습니다. HTTPS 주소에서 다시 시도해 주세요', 3200);
      }
    }
  }

  async function openSample() {
    stopRecording();
    stopCamera();
    revokeSourceURL();
    var img = await loadImage('sample/before.jpg');
    setSource({ kind: 'image', el: img, label: '샘플' });
  }

  function openFile(file) {
    if (!file) { return; }
    stopRecording();
    stopCamera();
    var previousURL = state.objectURL;
    var url = URL.createObjectURL(file);
    state.objectURL = url;
    if (file.type.indexOf('video') === 0) {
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
        setSource({ kind: 'video', el: video, label: '불러온 영상' });
        if (previousURL) { URL.revokeObjectURL(previousURL); }
        if (state.mode === 'photo') {
          video.pause();
          if (video.duration > 0.15) { video.currentTime = 0.1; }
        } else {
          video.play().catch(function () { toast('화면을 눌러 재생하세요'); });
        }
      };
      video.addEventListener('loadeddata', onReady);
      video.addEventListener('error', function () { toast('이 영상은 브라우저에서 열 수 없습니다', 3000); });
    } else {
      var img = new Image();
      img.onload = function () {
        setSource({ kind: 'image', el: img, label: '불러온 사진' });
        if (previousURL) { URL.revokeObjectURL(previousURL); }
      };
      img.onerror = function () { toast('이 사진은 열 수 없습니다', 3000); };
      img.src = url;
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
  }

  function updateShutterAppearance() {
    els.shutter.classList.toggle('video', state.mode === 'video');
    els.shutter.classList.toggle('recording', state.recording);
    els.shutter.setAttribute('aria-label', state.recording ? '녹화 중지' : (state.mode === 'video' ? '녹화 시작' : '사진 촬영'));
  }

  /* --------------------------------------------------------------- compare */
  function setCompare(on) {
    state.compareActive = on;
    if (renderer) { renderer.setBypass(on); }
    els.compare.classList.toggle('is-on', on);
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
  function captureStill() {
    var source = state.source;
    if (!source) { return; }
    var preset = state.presets[state.presetIndex];
    if (!preset) { toast('프리셋을 아직 불러오지 못했습니다'); return; }
    var lut = state.luts[preset.id];
    var result = LutRenderer.renderStill(source.el, lut.image, state.lutSize, state.intensity);
    if (!result) {
      toast('프레임을 읽지 못했습니다. 잠시 후 다시 시도해 주세요', 2600);
      return;
    }
    flash();
    result.canvas.toBlob(function (blob) {
      result.renderer.dispose();
      if (!blob) { toast('저장할 수 없습니다', 2400); return; }
      var file = new File([blob], 'dark-moody-' + stamp() + '.jpg', { type: 'image/jpeg' });
      showResult(file, 'image');
    }, 'image/jpeg', 0.95);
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
    if (!source) { return; }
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
      else if (action === 'sample') { openSample(); }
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
      stage.addEventListener(name, function (event) {
        clearTimeout(pressTimer);
        var held = state.compareActive;
        setCompare(false);
        if (!held && name === 'pointerup' && state.source && state.source.kind === 'video') {
          var video = state.source.el;
          if (video.paused) { video.play().catch(function () {}); } else { video.pause(); }
        }
        void event;
      });
    });

    document.addEventListener('visibilitychange', function () {
      if (document.hidden && state.recording) { stopRecording(); }
    });
  }

  /* ------------------------------------------------------------------- loop */
  var lastStillKey = '';

  function loop() {
    if (renderer && state.source) {
      var still = state.source.kind === 'image';
      var key = state.presetIndex + '|' + state.intensity + '|' + (state.compareActive ? 1 : 0) + '|' +
        els.canvas.clientWidth + 'x' + els.canvas.clientHeight;
      if (still && key === lastStillKey) {
        requestAnimationFrame(loop);
        return;
      }
      lastStillKey = still ? key : '';
      var mirror = state.source.kind === 'camera' && state.facing === 'user';
      renderer.setMirror(mirror);
      renderer.render(state.source.el, { fit: state.source.kind === 'camera' ? 'cover' : 'contain' });
    }
    requestAnimationFrame(loop);
  }

  /* ------------------------------------------------------------------- main */
  async function main() {
    try {
      renderer = new LutRenderer(els.canvas);
    } catch (error) {
      toast('이 브라우저에서는 WebGL을 사용할 수 없습니다', 5000);
      console.error(error);
      return;
    }
    bind();
    try {
      await loadLuts();
    } catch (error) {
      toast('프리셋을 불러오지 못했습니다', 4000);
      console.error(error);
    }
    await openSample();
    requestAnimationFrame(loop);

    var params = new URLSearchParams(location.search);
    if (params.get('camera') === '1') { openCamera('environment'); }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', main);
  } else {
    main();
  }
})();
