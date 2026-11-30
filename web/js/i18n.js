/* Korean and English copy for the studio, with automatic language detection. */
(function (global) {
  'use strict';

  var DICT = {
    ko: {
      'doc.title': 'Moody Studio',
      'mode.photo': '사진',
      'mode.video': '영상',
      'action.open': '불러오기',
      'action.save': '저장',
      'hint.drag': '좌우로 밀면 원본과 비교됩니다',
      'cmp.before': '원본',
      'cmp.after': '필터',
      'aria.preview': '사진 미리보기',
      'aria.presets': '프리셋 목록',
      'aria.categories': '카테고리',
      'aria.compare': '원본과 비교',
      'aria.file': '사진 또는 영상 선택',
      'hero.kicker': 'Moody Studio',
      'hero.title': '한 번 누르면, 프로 톤',
      'hero.body': '43가지 프리셋. 사진을 고르면 바로 입혀집니다.',
      'hero.open': '사진 불러오기',
      'hero.camera': '카메라로 촬영',
      'hero.note': '가입 없이 무료로 미리보기, 원본 화질은 저장할 때만',
      'cta.sample': '내 사진으로 해보기',
      'panel.cat': '다크',
      'panel.strength': '강도',
      'panel.compare': '원본 비교',
      'panel.compareOff': '전체 보기',
      'panel.save': '저장',
      'panel.free': '무료',
      'panel.pro': '언락됨',
      'panel.saveHD': '원본 화질로 저장',
      'panel.saveSD': '기본 화질 저장',
      'panel.saveMeta': '1080px까지 무료, 원본은 언락',
      'panel.saveMetaImg': '{w}×{h}, {note}',
      'panel.noteFree': '원본은 {max}px까지',
      'panel.noteOK': '원본 화질 저장 가능',
      'panel.tip': '<b>팁</b> 사진을 불러온 뒤 좌우로 밀면 필터가 어디까지 다른지 바로 보입니다.',
      'sheet.camera': '카메라',
      'sheet.file': '사진 또는 영상 불러오기',
      'sheet.close': '닫기',
      'save.kicker': '저장',
      'save.title': '{w} × {h} 사진을 어떻게 저장할까요',
      'save.free': '웹 공유용',
      'save.badgeFree': '무료',
      'save.pro': '원본 화질',
      'save.badgeLocked': '잠금',
      'save.badgeSave': '바로 저장',
      'save.proMeta': '{w} × {h} 원본, 화소 {x}배',
      'pay.kicker': '원본 화질 저장',
      'pay.title': '지금 톤 그대로, 원본 해상도로',
      'pay.body': '미리보기는 무료입니다. 저장만 열면 됩니다. 4096px까지, 워터마크 없이.',
      'pay.day': '24시간 패스',
      'pay.dayPrice': '3,900원',
      'pay.dayNote': '하루 동안 원본 사진과 영상 무제한 저장',
      'pay.life': '평생 소장',
      'pay.lifePrice': '29,000원',
      'pay.lifeNote': '한 번 결제로 영구 사용',
      'pay.tag': '추천',
      'pay.methods': '카카오페이, 네이버페이, 카드',
      'pay.key': '라이선스 키',
      'pay.apply': '등록',
      'pay.msg': '결제 연결 전입니다. 데모 키 STUDIO-DEMO로 언락 흐름을 확인할 수 있습니다.',
      'pay.msgVideo': '영상 저장은 언락 후 가능합니다. 데모 키 STUDIO-DEMO로 흐름을 확인할 수 있습니다.',
      'pay.msgPick': '결제는 아직 연결 전입니다. 라이선스 키로 먼저 열 수 있어요.',
      'pay.msgMethod': '카카오페이, 네이버페이, 카드 연결을 준비 중입니다.',
      'pay.msgKeyOk': '언락되었습니다. 이제 원본 화질과 영상 저장이 열립니다.',
      'pay.msgKeyBad': '키를 확인해 주세요. 데모 키는 STUDIO-DEMO 입니다.',
      'result.photo': '사진 저장 준비',
      'result.video': '영상 저장 준비',
      'result.share': '공유 / 사진첩 저장',
      'result.download': '파일 다운로드',
      'result.close': '계속 편집',
      'result.pro': '원본 화질은 잠금 상태입니다',
      'result.proBtn': '원본으로 저장',
      'cam.opening': '카메라를 켜는 중',
      'cam.openingBody': '권한을 허용해 주세요.',
      'cam.denied': '카메라 권한이 필요합니다',
      'cam.deniedBody': '주소창의 카메라 아이콘에서 허용으로 바꾸거나, 사진을 불러와 주세요.',
      'cam.deniedToast': '카메라 권한이 거부되었습니다',
      'cam.none': '카메라를 찾지 못했습니다',
      'cam.noneBody': '사진을 불러와서 편집할 수 있습니다.',
      'cam.busy': '카메라를 쓸 수 없습니다',
      'cam.busyBody': '다른 앱이 카메라를 쓰고 있는지 확인해 주세요.',
      'cam.fail': '카메라를 열 수 없습니다',
      'cam.failBody': '사진을 불러와서 편집할 수 있습니다.',
      'cam.noSupport': '이 브라우저에서는 카메라를 열 수 없습니다',
      'toast.loading': '프리셋을 불러오는 중입니다',
      'toast.openFail': '이 사진은 열 수 없습니다',
      'toast.videoFail': '이 영상은 브라우저에서 열 수 없습니다',
      'toast.recUnsupported': '이 브라우저는 영상 녹화를 지원하지 않습니다',
      'toast.recFail': '녹화를 시작할 수 없습니다',
      'toast.recEmpty': '녹화된 내용이 없습니다',
      'toast.frameFail': '프레임을 읽지 못했습니다',
      'toast.saveFail': '사진을 저장하지 못했습니다',
      'toast.downloaded': '다운로드했습니다',
      'toast.noShare': '공유를 지원하지 않습니다. 다운로드를 사용해 주세요',
      'toast.exporting': '처음부터 재생하며 저장합니다',
      'toast.duration': '영상 길이를 읽지 못했습니다',
      'toast.unlocked': '원본 화질 저장이 열렸습니다',
      'toast.needVideo': '영상 모드에서는 카메라나 영상 파일이 필요합니다',
      'toast.tapPlay': '화면을 눌러 재생하세요',
      'toast.manifestFail': '프리셋을 불러오지 못했습니다',
      'toast.manifestBody': '잠시 후 새로고침해 주세요.',
      'webgl.title': 'WebGL을 사용할 수 없습니다',
      'webgl.body': '이 브라우저에서는 필터를 그릴 수 없습니다.',
      'lang.switch': 'English',
      'lang.aria': '언어 바꾸기'
    },
    en: {
      'doc.title': 'Moody Studio',
      'mode.photo': 'Photo',
      'mode.video': 'Video',
      'action.open': 'Open',
      'action.save': 'Save',
      'hint.drag': 'Drag across to compare with the original',
      'cmp.before': 'Original',
      'cmp.after': 'Filter',
      'aria.preview': 'Photo preview',
      'aria.presets': 'Preset list',
      'aria.categories': 'Categories',
      'aria.compare': 'Compare with the original',
      'aria.file': 'Choose a photo or video',
      'hero.kicker': 'Moody Studio',
      'hero.title': 'One tap, pro tone',
      'hero.body': '43 presets. Pick a photo and the look is already on.',
      'hero.open': 'Choose a photo',
      'hero.camera': 'Use the camera',
      'hero.note': 'Free to preview. You only pay to save at full size.',
      'cta.sample': 'Try with my photo',
      'panel.cat': 'Dark',
      'panel.strength': 'Strength',
      'panel.compare': 'Compare',
      'panel.compareOff': 'Full filter',
      'panel.save': 'Save',
      'panel.free': 'Free',
      'panel.pro': 'Unlocked',
      'panel.saveHD': 'Save full resolution',
      'panel.saveSD': 'Save web size',
      'panel.saveMeta': 'Free up to 1080px, full size unlocked',
      'panel.saveMetaImg': '{w}×{h}, {note}',
      'panel.noteFree': 'full size up to {max}px',
      'panel.noteOK': 'full resolution ready',
      'panel.tip': '<b>Tip</b> Open a photo and drag across it to see exactly where the filter lands.',
      'sheet.camera': 'Camera',
      'sheet.file': 'Photo or video',
      'sheet.close': 'Close',
      'save.kicker': 'Save',
      'save.title': 'How should we save your {w} × {h} photo?',
      'save.free': 'For sharing',
      'save.badgeFree': 'Free',
      'save.pro': 'Full resolution',
      'save.badgeLocked': 'Locked',
      'save.badgeSave': 'Save',
      'save.proMeta': '{w} × {h} original, {x}× the pixels',
      'pay.kicker': 'Full resolution',
      'pay.title': 'Keep this exact tone, at full size',
      'pay.body': 'Previewing is free. You only unlock the save. Up to 4096px, no watermark.',
      'pay.day': '24-hour pass',
      'pay.dayPrice': '$2.99',
      'pay.dayNote': 'One day of unlimited full-size photos and video',
      'pay.life': 'Lifetime',
      'pay.lifePrice': '$19.99',
      'pay.lifeNote': 'Pay once, keep it forever',
      'pay.tag': 'Best',
      'pay.methods': 'Kakao Pay, Naver Pay, Card',
      'pay.key': 'License key',
      'pay.apply': 'Apply',
      'pay.msg': 'Payments are not connected yet. Use the demo key STUDIO-DEMO to try the unlock.',
      'pay.msgVideo': 'Video export unlocks with the pass. Demo key STUDIO-DEMO works here too.',
      'pay.msgPick': 'Payments are not connected yet. A license key can unlock it now.',
      'pay.msgMethod': 'Kakao Pay, Naver Pay and card checkout is being connected.',
      'pay.msgKeyOk': 'Unlocked. Full resolution and video export are open.',
      'pay.msgKeyBad': 'Check the key. The demo key is STUDIO-DEMO.',
      'result.photo': 'Photo ready',
      'result.video': 'Video ready',
      'result.share': 'Share / Save to Photos',
      'result.download': 'Download file',
      'result.close': 'Keep editing',
      'result.pro': 'Full resolution is locked',
      'result.proBtn': 'Save full size',
      'cam.opening': 'Starting the camera',
      'cam.openingBody': 'Allow access to continue.',
      'cam.denied': 'Camera access needed',
      'cam.deniedBody': 'Allow the camera in the address bar, or open a photo instead.',
      'cam.deniedToast': 'Camera permission was denied',
      'cam.none': 'No camera found',
      'cam.noneBody': 'You can open a photo and edit it here.',
      'cam.busy': 'Camera is busy',
      'cam.busyBody': 'Another app may be using it.',
      'cam.fail': 'Could not start the camera',
      'cam.failBody': 'You can open a photo and edit it here.',
      'cam.noSupport': 'This browser cannot open the camera',
      'toast.loading': 'Loading the preset',
      'toast.openFail': 'This photo could not be opened',
      'toast.videoFail': 'This video cannot be opened in the browser',
      'toast.recUnsupported': 'This browser cannot record video',
      'toast.recFail': 'Recording could not start',
      'toast.recEmpty': 'Nothing was recorded',
      'toast.frameFail': 'Could not read that frame',
      'toast.saveFail': 'Could not save the photo',
      'toast.downloaded': 'Downloaded',
      'toast.noShare': 'Sharing is not supported here. Use Download.',
      'toast.exporting': 'Recording while it plays from the start',
      'toast.duration': 'Could not read the video length',
      'toast.unlocked': 'Full resolution is unlocked',
      'toast.needVideo': 'Video mode needs the camera or a video file',
      'toast.tapPlay': 'Tap to play',
      'toast.manifestFail': 'Could not load the presets',
      'toast.manifestBody': 'Please refresh in a moment.',
      'webgl.title': 'WebGL is not available',
      'webgl.body': 'This browser cannot render the filters.',
      'lang.switch': '한국어',
      'lang.aria': 'Switch language'
    }
  };

  var lang = 'ko';

  function detect() {
    var q = null;
    try { q = new URLSearchParams(location.search).get('lang'); } catch (e) {}
    if (q === 'en' || q === 'ko') { set(q); return; }
    var saved = null;
    try { saved = localStorage.getItem('moody.lang'); } catch (e) {}
    if (saved === 'en' || saved === 'ko') { set(saved); return; }
    var nav = (navigator.language || navigator.userLanguage || 'ko').toLowerCase();
    set(nav.indexOf('ko') === 0 ? 'ko' : 'en');
  }

  function t(key, vars) {
    var s = (DICT[lang] && DICT[lang][key]) || (DICT.ko[key]) || key;
    if (vars) {
      Object.keys(vars).forEach(function (k) {
        s = s.split('{' + k + '}').join(String(vars[k]));
      });
    }
    return s;
  }

  function apply(root) {
    var scope = root || document;
    Array.prototype.forEach.call(scope.querySelectorAll('[data-i18n]'), function (el) {
      var key = el.getAttribute('data-i18n');
      var attr = el.getAttribute('data-i18n-attr');
      if (attr) { el.setAttribute(attr, t(key)); }
      else { el.innerHTML = t(key); }
    });
    Array.prototype.forEach.call(scope.querySelectorAll('[data-i18n-aria]'), function (el) {
      el.setAttribute('aria-label', t(el.getAttribute('data-i18n-aria')));
    });
    document.documentElement.lang = lang;
    document.title = t('doc.title');
    var btn = document.getElementById('btnLang');
    if (btn) { btn.textContent = t('lang.switch'); btn.setAttribute('aria-label', t('lang.aria')); }
  }

  function set(next) {
    if (next !== 'ko' && next !== 'en') { return; }
    lang = next;
    try { localStorage.setItem('moody.lang', lang); } catch (e) {}
    document.documentElement.lang = lang;
  }

  global.I18N = {
    detect: detect,
    set: set,
    get lang() { return lang; },
    t: t,
    apply: apply
  };
})(window);
