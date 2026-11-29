# Dark Moody Camera

editalacademy.com의 **Dark Moody** 프리셋을 역설계해서 만든 33x33x33 3D LUT와, 그 LUT로 사진·영상을 찍고 편집하는 두 가지 앱입니다.

- **웹앱** (아이폰 사파리에서 바로): https://jdnfree.github.io/dark-moody-camera/
- **iOS 앱** (SwiftUI + AVFoundation + CoreImage): `ios/` — XcodeGen으로 프로젝트 생성 후 실행

## LUT

`before.jpg` → `after.jpg` 픽셀 매핑으로 역설계했습니다. 평균 오차 **2.87/255 (1.13%)**, 최대 오차는 하이라이트 경계에 국한됩니다.

| 프리셋 | 파일 | 성격 |
| --- | --- | --- |
| Dark Moody | `luts/dark-moody.cube` | 원본. 어두운 블랙 크러시, 블루·시안 감색, 스킨톤 보호 |
| Rich Black | `luts/rich-black.cube` | 대비 더 깊게, 블루·시안 완전 무채색, 감마 +0.12, 블랙 리프트 제거 |
| Warm Espresso | `luts/warm-espresso.cube` | 웜 브라운. R/G 게인 상승, 섀도우 웜 틴트 |
| Film Matte | `luts/film-matte.cube` | 블랙 포인트 +0.025, 부드러운 토, 필름 매트 |

원본 LUT는 다음 변환으로 만들어졌고, 나머지 세 개는 이 결과 위에 색 보정을 얹어 만들었습니다 (`tools/generate_luts.py`).

```
R' = 0.740 * R^1.68 + 0.015
G' = 0.767 * G^1.66 + 0.014
B' = 0.814 * B^1.56 + 0.008
→ HSV에서 Blue/Cyan/Green/Yellow 채도 감쇄, Orange(스킨톤) 보호
```

`tools/generate_luts.py` 하나로 네 개의 `.cube`, 웹용 2D-packed PNG(`web/luts/*.png`, 33x1089), 미리보기 JPEG를 모두 다시 만들 수 있습니다.

```
python3 tools/generate_luts.py
```

## 웹앱

`web/`을 GitHub Pages로 배포합니다. 아이폰 사파리에서 열면 바로 동작합니다. 카메라는 HTTPS에서만 열립니다.

- 카메라 실시간 프리뷰에 LUT 적용 (후면 4K 요청, 전/후면 전환)
- 샘플 사진, 사진첩 사진 불러오기, 기존 영상 불러오기 (`accept="image/*,video/*"`)
- 프리셋 4종, 강도 슬라이더 0~100%
- 화면을 길게 누르거나 상단 `원본`을 누르고 있으면 Before
- 사진 모드: 셔터음 없이 캔버스 캡처 → 공유 시트 또는 다운로드
- 영상 모드: `canvas.captureStream(30)` + `MediaRecorder`로 필터 입힌 채 녹화 (mp4 우선, webm 폴백), 기존 영상은 처음부터 다시 재생하며 같은 방식으로 내보냅니다

웹앱은 브라우저 안에서 실시간으로 다시 인코딩하므로, 1분짜리 영상은 1분 동안 재생하며 저장됩니다. 오디오는 담지 않습니다.

## iOS 앱

Xcode 15 이상, iOS 16.0+ 타겟.

```
brew install xcodegen
cd ios
xcodegen generate
open DarkMoodyCamera.xcodeproj
```

그 다음 시뮬레이터나 기기에 실행하면 됩니다. 카메라·마이크·사진첩 권한 문구는 `project.yml`에 들어 있습니다.

- `AVCaptureVideoDataOutput` 프레임을 Metal 프리뷰(`MTKView`)에 60fps로 그립니다.
- **무음 촬영**: `AVCapturePhotoOutput`을 쓰지 않고 최신 프레임을 받아 LUT를 적용해 저장합니다. 셔터음이 나지 않습니다. 세션은 4K(`hd4K3840x2160`)를 먼저 시도합니다.
- **영상 녹화**: 필터를 입힌 프레임을 `AVAssetWriter` + `AVAssetWriterInputPixelBufferAdaptor`로 기록하고 오디오도 함께 담습니다.
- **불러오기**: `PhotosPicker`로 사진과 영상을 모두 고를 수 있습니다. 사진은 바로 필터 미리보기 후 저장, 영상은 `AVMutableVideoComposition(asset:applyingCIFiltersWithHandler:)`으로 미리보기하고 `AVAssetExportSession`으로 내보내 사진첩에 저장합니다.

## 구조

```
luts/                     .cube 4종 (원본, iOS/웹 공용)
tools/generate_luts.py    LUT 생성 스크립트
web/                      GitHub Pages 웹앱
  js/lut-renderer.js      WebGL 2D-packed 3D LUT 렌더러 (trilinear)
  js/app.js               카메라, 업로드, 녹화, 캡처
ios/                      SwiftUI 앱 소스 + XcodeGen project.yml
```

## 출처

원본 이미지와 프리셋은 editalacademy.com의 Dark Moody를 참고해 역설계한 것입니다. 개인 테스트 용도로 공개하며, 원 저작자의 프리셋을 그대로 배포하는 것은 아닙니다.
