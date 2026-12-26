# 소개
Stable Diffusion 계열 API와 모델을 사용하기 편하게 해주는 프론트앤드 프로그램입니다. 모든 씬을 여러번 생성 예약을 해놓고 딴거하다가 와서 이미지를 이미지 월드컵으로 선택하고 리터칭하는 작업 흐름에 맞춰져 있습니다.

![](images/img1.png)

![](images/img2.png)

## 주요 기능

### 씬 별 이미지 생성
![](images/img3.png)

### 이미지 월드컵 기능

![](images/img8.png)
	
### 이미지 인페인팅 기능

![](images/img4.png)

### 자동 배경 제거 기능

![](images/img6.png)

### 포토샵 연동 기능

![](images/img5.png)

### 이미지 변형 기능

![](images/img9.png)

### 태그 자동 완성

![](images/img10.png)

###  프롬프트 조각 및 구문 하이라이팅 기능

![](images/img111.png)

### 프롬프트 조합 기능

![](images/img7.png)

## 설치와 데이터 위치

- **데이터 기본 위치**: PC 판은 `%APPDATA%\SDStudio\SDStudio` 에 프로젝트·이미지·설정을 저장합니다. 환경설정 「저장경로」에서 다른 폴더로 바꿀 수 있습니다.
- **설치 폴더와 작업 폴더를 분리하세요**: 예를 들어 프로그램은 `D:\Apps\SDStudio`, 데이터는 `D:\SDStudioData`에 둘 수 있습니다. 저장·동기화 폴더를 고를 때는 설치 폴더 자체와 그 상위·하위 폴더, 같은 위치를 가리키는 연결 폴더를 피하세요. 기존 저장 위치가 겹치면 앱 실행 시 백업과 이전 방법을 안내합니다.
- **저장 경로를 바꿔도 기존 데이터는 자동으로 옮겨지지 않습니다**: 새 경로는 앱을 다시 시작한 뒤부터 적용됩니다. 옮기기 전에 휴지통에서 필요한 항목을 복원하고 「전체 백업 / 불러오기」에서 이미지 포함 백업을 만드세요. 작가 라이브러리와 환경설정은 각각 작가 라이브러리 탭과 환경설정의 드라이브 탭에서 따로 내보내세요. 백업은 설치·저장 폴더 밖에 보관하세요. 새 위치에서 복원 결과와 직접 넣은 파일까지 확인하기 전에는 원본 폴더를 지우지 마세요.
- **기존 동기화 폴더가 설치 위치와 겹치거나 확인되지 않으면** 해당 폴더는 사용하지 않습니다. 프로젝트 교체 전 임시 백업은 다운로드 폴더에 저장을 시도하고, 그곳에도 저장할 수 없으면 교체를 중단합니다.
- **설치 경로 이름에 주의하세요**: 고른 설치 경로 이름에 `SDStudio` 가 들어 있으면 하위 폴더를 만들지 않고 그 폴더에 바로 설치됩니다. 기존 작업 폴더(예: 데이터가 든 `SDStudio` 폴더)를 설치 위치로 고르지 마세요.
- **macOS 에서 처음 열 때**: macOS 판은 Apple 개발자 서명·공증이 없어 처음 열 때 「확인되지 않은 개발자」 경고가 뜹니다. `SDStudio.app` 을 응용 프로그램(Applications) 폴더로 복사한 뒤 우클릭 → 「열기」로 실행하거나, 시스템 설정 → 개인정보 보호 및 보안에서 「그래도 열기」를 누르세요. 그래도 「손상되었기 때문에 열 수 없습니다」가 뜨면 터미널에서 아래 두 명령을 실행한 뒤 다시 여세요.
  ```
  xattr -cr /Applications/SDStudio.app
  codesign --force --deep --sign - /Applications/SDStudio.app
  ```
- **Windows 설치와 업데이트**: 작업을 저장하고 SDStudio를 완전히 종료하세요. 처음 설치할 때는 작업 폴더 밖의 빈 전용 폴더를 선택하세요. 업데이트는 기존 설치 위치와 같은 사용자 범위에서만 가능합니다. 이전 폴더에 남아 있는 구버전 제거 프로그램은 새 설치 위치의 파일까지 지울 수 있으므로 실행하지 마세요.
- **프로그램 파일이 사라졌을 때**: 설치 관리자를 다시 실행하세요. 폴더 선택 화면이 나오면 기존 설치 폴더를 지정하세요. Windows에 기록된 위치와 남은 파일을 확인할 수 있으면 같은 위치에 다시 설치합니다. 복구에 실패해도 기존 폴더나 `SDStudio-old-`로 시작하는 폴더를 임의로 지우지 마세요.
- **설치가 중단될 때**: 이전 설치 폴더에 프로그램 외의 파일이 있거나 설치 경로에 연결 폴더가 있는지 확인하세요. 작업물을 먼저 백업하고 프로그램 폴더 밖으로 옮겨 주세요. 특히 5.5.0 이하의 제거 프로그램은 설치 폴더 전체를 지우므로 백업 전에 직접 제거하지 마세요.

## NovelAI 이용에 관한 안내

> **주의**: SDStudio 는 NovelAI 와 무관한 비공식 프로그램입니다. NovelAI 는 공식 사이트(novelai.net) 밖의 프로그램을 지원하지 않으며, SDStudio 를 쓰다 생긴 문제로 NovelAI 의 지원이나 환불을 받을 수 없습니다.

- **문의는 NovelAI 가 아니라 이 저장소로**: SDStudio 의 오류와 사용법은 이 저장소의 이슈로 알려 주세요. SDStudio 나 다른 자동화 도구에서 생긴 문제를 NovelAI 고객 지원에 문의하지 마세요.
- **생성량과 계정에 대한 책임은 사용자에게 있습니다**: NovelAI 는 개별 생성을 사람이 직접 시작할 것을 강하게 권고하며, 스크립트·반복·일괄·예약 방식의 생성과 서비스에 과도한 부하를 주는 사용을 이용약관(9.1.6)으로 금지합니다. 생성 예약이나 부스트 모드처럼 여러 장을 이어서 생성하는 기능을 얼마나 쓸지는 사용자가 정하며, 그에 따른 제재·계정 정지를 포함한 모든 책임은 사용자에게 있습니다. 특히 할당량이나 Anlas 가 들지 않는 생성을 대량으로 돌리는 것은 피하세요.
- **약관은 바뀔 수 있습니다**: 최신 내용은 [NovelAI 이용약관](https://novelai.net/terms)에서 확인하세요.

## 부스트 모드(여러 계정 동시 생성)

> **주의**: 한 기기에서 여러 NovelAI 계정으로 동시에 생성하는 것은 NovelAI 정책상 제재·계정 정지 대상이 될 수 있습니다. 이에 따른 모든 책임은 사용자에게 있습니다.

- **무엇인가요**: 환경설정 「로그인」 탭에 저장한 토큰(계정)이 2개 이상일 때, 여러 계정이 예약을 함께 처리해 생성을 빠르게 합니다. 같은 탭의 「부스트 모드」에서 켭니다. 처음 켤 때 경고 창이 뜨며, 확인 버튼을 눌러야 켜집니다(「다시 보지 않음」을 고르면 그 기기에서는 다시 묻지 않습니다).
- **방식 A / B**
  - A: 모든 계정이 같은 예약을 받아 계정 수만큼 생성합니다(예: 3계정 · 30장 예약 → 90장). 씬 예약 수가 참여 계정 수만큼 늘어납니다.
  - B: 예약을 계정 수로 나눠 생성합니다(예: 3계정 · 30장 예약 → 총 30장).
- **참여 범위**(3가지 중 하나)
  - 무료 할당만: Opus 무료 할당량이 남은 계정만 참여합니다.
  - 추가 충전 할당까지: 무료 또는 추가 충전(Usage Boost) 할당량이 남은 계정이 참여합니다.
  - Anlas 까지: 로그인할 수 있는 모든 계정이 참여하며, **각 계정의 Anlas 가 차감됩니다**.
  - 실제로 참여할 계정은 생성을 시작할 때 할당량을 확인해 정합니다. 생성 도중 참여 범위의 할당량을 다 쓴 계정은 빠집니다.
- **변형 작업**: 인페인트·I2I·미러 등 변형 작업까지 나눌지는 「변형 작업에도 적용」으로 따로 정합니다(기본 꺼짐).
- **자동 순회와 함께 쓸 수 없습니다**: 부스트 모드와 「V5 할당량 기반 자동 순회」는 한쪽이 켜져 있으면 다른 쪽을 켤 수 없습니다. 부스트로 생성하는 동안에는 계정 전환·토큰 로그인·토큰 삭제도 막힙니다(생성을 멈춘 뒤 바꿔 주세요).
- **계정 표시**: 어느 계정이 만든 이미지인지는 SDStudio 이미지 상세 정보에서만 보입니다. 이미지 파일의 메타데이터에는 기록하지 않습니다.

## AI 에이전트(PC)

> **주의**: 에이전트를 쓰면 프로젝트의 내용(씬 이름, 프롬프트, 축소된 이미지 등)이 연결한 AI 도구나 등록한 API 의 제공자에게 전송됩니다. 그 제공자의 이용약관과 요금이 적용되며, 이에 따른 책임은 사용자에게 있습니다.

- **무엇인가요**: AI 가 프로젝트를 읽고 씬과 프롬프트 편집, 프리셋과 조각 정리, 프로젝트 만들기, 이미지 검수, 생성 예약을 돕는 기능입니다. 환경설정 「에이전트」 탭에서 설정하며, PC 판에서만 쓸 수 있습니다. 켜지 않으면 아무것도 전송되지 않습니다.
- **쓰는 방법 두 가지**
  - MCP: Claude 데스크톱, Claude Code, Codex 같은 외부 AI 도구를 SDStudio 에 연결합니다. 「MCP 연결 켜기」를 켠 뒤 도구별 안내(확장 설치, 연결 명령 복사, 설정 복사)를 따르세요. 접속점은 이 PC 안(127.0.0.1)에서만 열리고, 스위치를 끄면 닫힙니다.
  - API: 자신의 API 키를 등록해 SDStudio 안에서 바로 대화합니다(Claude, OpenAI, Gemini, Vertex AI, OpenRouter, OpenAI 호환 주소). 상단 「에이전트」 탭이나 작은 대화 창에서 씁니다. 키는 등록할 때 암호화해 저장하고 다시 보여 주지 않으며, 백업과 내보내기에 들어가지 않습니다.
- **권한은 사용자가 정합니다**: 「권한」 구획의 설정은 두 방법에 똑같이 적용되고, 에이전트는 이 설정을 바꿀 수 없습니다.
  - 권한 모드: 「계획」은 바뀔 내용을 미리 보여 주기만 하고, 「편집 허용」은 편집과 만들기와 생성 예약을, 「전체 허용」은 휴지통 삭제까지 실행합니다. 「권한 무시」는 사용자가 입력 중인 칸도 기다리지 않고 편집하므로 뜻을 알고 쓰세요.
  - 프로젝트 열람 범위: 에이전트가 볼 수 있는 프로젝트를 전체, 지금 폴더, 지금 프로젝트 가운데 고릅니다.
  - 생성 맡기기: 켜야 에이전트가 이미지 생성을 시작할 수 있습니다(기본 꺼짐, 「전체 허용」에서만 동작, 최대 장수 한도). 위 「NovelAI 이용에 관한 안내」가 그대로 적용됩니다.
- **되돌릴 수 있습니다**: 에이전트의 편집은 SDStudio 의 되돌리기로 되돌릴 수 있고, 지운 것은 휴지통으로 갑니다. 에이전트는 영구 삭제를 할 수 없습니다.
- **업데이트한 뒤에는 새 대화에서 쓰세요**: 외부 AI 도구는 대화를 시작할 때 받은 도구 설명을 그 대화가 끝날 때까지 씁니다. SDStudio 를 업데이트한 뒤 이전 대화를 이어 쓰면 바뀐 도구를 알지 못할 수 있습니다.

## 직접 빌드하기

저장소를 받아 직접 빌드할 수 있습니다. 아래 순서는 GitHub Actions(`.github/workflows/build-win.yml`)가 깨끗한 체크아웃에서 쓰는 순서와 같고, Windows 에서 비밀 설정 파일 없이 처음부터 끝까지 빌드되는 것을 확인했습니다.

### 준비물

- **Node.js 22** (CI 기준. `package.json` 의 `engines` 는 22 이상 25 미만)
- **Git** — Windows 에서는 저장소 경로가 길면 일부 파일을 받지 못합니다(`Filename too long`). 짧은 경로(예: `C:\src\SDStudio`)에 받거나 `git clone -c core.longpaths=true …` 로 받으세요.
- **C++ 빌드 도구** — 네이티브 모듈(`src/native`)을 node-gyp 로 컴파일합니다. Windows 는 Visual Studio 2022 Build Tools(「C++를 사용한 데스크톱 개발」)와 Python 3 이 필요합니다. CI 는 node-gyp 가 아직 인식하지 못하는 VS 2026 을 피해 `windows-2022` 이미지를 씁니다.
- **Android 앱을 빌드할 때만**: Android Studio(동봉 JBR 사용), Android SDK Platform 34, Build-Tools 33 이상(서명용 `apksigner`·`zipalign`), NDK 25.1.8937393, CMake 3.22.1

### 설치와 PC 빌드

```bash
# 1) 네이티브 모듈과 내장 Capacitor 플러그인 준비
cd src/native && npm ci && cd ../..
cd externals/capacitor-background-mode && npm ci && npm run build && cd ../..

# 2) 의존성 설치(설치 스크립트는 건너뛰고) → 앱용 네이티브 의존성 설치·재빌드
npm ci --legacy-peer-deps --ignore-scripts
npx electron-builder install-app-deps

# 3) 검사·테스트·빌드·패키징
npm run typecheck
npm test
npm run build
npx electron-builder build --publish never --dir   # → release/build/win-unpacked/SDStudio.exe
```

주의: 저장소 루트에서 옵션 없이 `npm install`/`npm ci` 를 실행하면 의존성 peer 충돌(`ERESOLVE`)로 멈추고, 내장 플러그인(`externals/capacitor-background-mode`)도 빌드되지 않습니다. 위 순서대로 실행하세요.

개발 모드 실행은 `npm run build:dll` 을 한 번 실행한 뒤 `npm start` 입니다.

### Google 드라이브 연동 설정(선택)

`.env` 파일이 없어도 빌드는 성공합니다. 이때 Google 드라이브 연동은 환경설정에서 「설정 없음」으로 표시되고 연결할 수 없으며, 나머지 기능은 그대로 쓸 수 있습니다.

드라이브 연동을 쓰려면 **자신의 Google Cloud 프로젝트**가 필요합니다.

1. Google Cloud 콘솔에서 프로젝트를 만들고 **Google Drive API** 를 사용 설정합니다.
2. OAuth 동의 화면을 구성하고 범위 `https://www.googleapis.com/auth/drive.file` 을 추가합니다. 테스트 상태로 두면 인증이 7일마다 만료되므로 오래 쓰려면 게시(프로덕션)합니다.
3. PC: OAuth 클라이언트(유형 **데스크톱 앱**)를 만들고 `.env.example` 을 `.env` 로 복사해 클라이언트 ID·보안 비밀번호를 채운 뒤 `npm run build` 합니다. `.env` 는 커밋하지 마세요.
4. Android: 같은 프로젝트에 OAuth 클라이언트(유형 **Android**)를 만들고 앱의 패키지 이름과 **APK 서명 키의 SHA-1** 을 등록합니다(SHA-1 은 아래 `npm run apk:check` 가 보여 줍니다). 등록되지 않은 서명으로 연결하면 「이 빌드의 서명이 Google 프로젝트에 등록되어 있지 않습니다」 안내가 나옵니다.

`drive.file` 권한은 **Google Cloud 프로젝트 단위**입니다. 직접 빌드한 앱은 공식 배포판이 드라이브에 올린 백업을 볼 수 없고, 반대도 마찬가지입니다. 같은 백업을 PC 와 Android 에서 함께 쓰려면 두 클라이언트를 같은 프로젝트에 만드세요.

### Android 빌드와 서명

```bash
npm run build
npx cap sync android
cd android
# JAVA_HOME = Android Studio 의 jbr 폴더, Android SDK 위치 = ANDROID_HOME 환경 변수 또는 android/local.properties 의 sdk.dir
./gradlew assembleDebug     # 디버그 키로 서명된 시험용 APK
./gradlew assembleRelease   # 서명하지 않은 APK(app-release-unsigned.apk)
```

Android SDK 위치를 찾지 못하면 Gradle 이 `SDK location not found` 로 멈춥니다. Android Studio 로 `android` 폴더를 한 번 열면 `local.properties` 가 만들어집니다.

release APK 는 서명되지 않은 상태로 나오므로 `sign-apk.cjs` 로 서명합니다. 직접 빌드할 때는 **단일 키 모드**를 씁니다.

1. 자기 서명 키를 저장소 밖에 만듭니다(`keytool -genkeypair …`, 예시는 `android/keystore.properties.example`).
2. `android/keystore.properties.example` 을 `android/keystore.properties` 로 복사하고 `releaseStoreFile`·`releaseStorePassword` 만 채웁니다(`originalStoreFile` 줄이 없으면 단일 키 모드). 이 파일은 커밋하지 마세요.
3. 저장소 루트에서 `npm run apk:check` 로 모드·키·SHA-1 을 확인하고, `npm run apk:sign -- --out <저장할 APK 경로>` 로 서명·검증합니다.

키 회전 모드(`originalStoreFile` 포함)는 공식 배포 전용이며 공식 서명 키가 아니면 거부됩니다.

### 포크를 배포할 때

- **앱 ID 를 바꾸세요.** Android 는 `android/app/build.gradle` 의 `applicationId`(와 `capacitor.config.ts` 의 `appId`), PC 는 `package.json` 의 `build.appId` 입니다. Android 에서 공식 앱과 ID 가 같으면 서명이 달라 공식 설치본 위에 설치되지 않습니다(같은 ID 로는 두 앱을 함께 설치할 수 없습니다).
- **PC 데이터 폴더는 앱 이름으로 정해집니다.** 데이터는 Electron `userData`(Windows 는 `%APPDATA%\SDStudio`) 아래에 저장되며 이 경로는 앱 이름(`build.productName`, `release/app/package.json` 의 `name`)에서 나옵니다. 이름을 그대로 두면 공식 설치본과 같은 데이터 폴더를 함께 씁니다.
- **업데이트 알림.** 앱은 자동 업데이트(electron-updater)를 하지 않습니다. 대신 공식 저장소의 최신 GitHub 릴리스 번호를 확인해 새 버전 알림과 릴리스 페이지 링크를 보여 줍니다(`src/renderer/models/AppUpdateNoticeService.ts`, 링크는 `App.tsx`·`ConfigScreen.tsx`). 포크에서는 이 저장소 이름을 자기 저장소로 바꾸세요.

### 라이선스

MIT 라이선스입니다. 자세한 내용은 [LICENSE](LICENSE) 를 참고하세요.

## 크래딧

- 원작: [sunho/SDStudio](https://github.com/sunho/SDStudio)
- 이미지 씬 기능은 https://dendenai.xyz 의 프리셋 기능에서 파생되었습니다.
