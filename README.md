# Sonare

내 음악 라이브러리를 위한 미니멀 뮤직 플레이어 (웹앱 / PWA). 빌드 과정 없이 정적 파일만으로 동작합니다.

## 실행

정적 서버로 이 폴더를 열면 됩니다. 폴더 연결과 앱 설치는 HTTPS(또는 localhost)에서만 동작합니다.

```
npx serve .          # 또는 python3 -m http.server 8080
```

## 설치

- Windows 11 / macOS: Chrome·Edge 주소창의 설치 아이콘 → 독립 앱으로 실행
- macOS Safari: 파일 → Dock에 추가
- iPhone: Safari 공유 → 홈 화면에 추가

## 구조

| 파일 | 역할 |
| --- | --- |
| `js/tags.js` | FLAC, MP3(ID3v2), M4A/ALAC, WAV, AIFF, OGG/Opus 태그·앨범아트·포맷 읽기. EUC-KR 태그 자동 인식 |
| `js/library.js` | 가져오기(폴더 연결 / 파일 복사), IndexedDB 저장, 앨범·아티스트·장르·작곡가·태그 인덱스, 플레이리스트 |
| `js/player.js` | 재생 엔진: 대기열, 근접 갭리스 프리로드, 셔플/반복, 라디오, EQ·ReplayGain(Web Audio), 시그널 패스, 출력 장치, 잠금화면 제어 |
| `js/app.js` | 화면: 홈, 앨범, 아티스트, 트랙, 장르, 작곡가, 태그, 플레이리스트, 즐겨찾기, 기록, 검색, 설정, Now Playing, 대기열 |
| `js/practice.js`, `js/practice-core.js` | 피아노 연습: 코드마다 노래를 멈추고 맞는 건반을 누르면 진행, 구간 반복 |
| `js/practice-log.js`, `js/chord-edit.js` | 연습 기록, 잘못 분석된 코드 고치기 |
| `js/records.js`, `js/backup.js` | 파일을 옮겨도 즐겨찾기·재생 기록 유지, 백업 파일 저장과 복원 |
| `js/midi.js`, `js/piano.js`, `samples/piano/` | MIDI 피아노 입력(Web MIDI), 내장 피아노 소리. 샘플은 Salamander Grand Piano V3 (Alexander Holm, CC BY 3.0) |
| `js/youtube.js`, `js/youtube-core.js` | YouTube 재생목록·좋아요·검색(YouTube Data API v3) |
| `js/youtube-auth.js`, `js/qr.js` | Google 로그인과 자동 갱신, 다른 기기로 로그인을 옮기는 링크와 QR 코드 |
| `js/youtube-player.js`, `js/youtube-page.js` | 공식 YouTube 플레이어 연결, 검색·플레이리스트·설정에 들어가는 YouTube 부분 |
| `js/demo.js` | 데모 라이브러리(생성한 커버와 합성 오디오) |
| `sw.js`, `manifest.webmanifest` | 오프라인 캐시와 앱 설치 정보 |

## 테스트

```
node --test tests/*.mjs
```

## 플랫폼별 메모

- 폴더 연결(파일을 복사하지 않고 원래 위치에서 재생)은 Chrome·Edge(Windows, macOS)에서 지원됩니다. 다른 브라우저는 선택한 파일을 앱 저장공간(IndexedDB)에 복사합니다.
- iCloud Drive 폴더(macOS 14 이상, Chrome·Edge)는 ‘iCloud 폴더 연결’로 추가합니다. 스캔할 때는 파일 내용을 읽지 않아 내려받지 않고, 재생할 때 그 곡을 받으며 다음 두 곡을 미리 받습니다. 곡 정보와 앨범아트는 처음 재생할 때 채워집니다. 내려받은 파일을 비우는 일은 macOS의 ‘Mac 저장 공간 최적화’가 맡습니다.
- 재생할 수 없는 파일(손상, 지원하지 않는 형식)은 라이브러리에 넣지 않고, 이미 0:00으로 남아 있던 곡도 자동으로 뺍니다. 원본은 건드리지 않으며 설정에서 목록을 볼 수 있고, 다시 스캔할 때 재생할 수 있으면 돌아옵니다.
- iPhone에서는 DSP 엔진(EQ)을 기본으로 꺼 둡니다. 켜면 화면이 잠겼을 때 재생이 멈출 수 있습니다.
- 피아노 연습의 MIDI 연결은 Chrome·Edge(Windows, macOS)에서 동작합니다. Safari와 iPhone은 Web MIDI를 지원하지 않아 화면 건반만 쓸 수 있습니다.
- Kontakt로 소리를 내려면 연습 화면의 ‘건반 소리’를 Kontakt로 바꾸고 Kontakt에서 같은 피아노를 MIDI 입력으로 고릅니다. 두 앱이 피아노를 함께 쓰지 못하면 가상 MIDI 포트(macOS IAC, Windows loopMIDI 등)를 ‘신호 전달’로 고릅니다.
- YouTube 로그인에는 Google Cloud에서 만든 OAuth 클라이언트 ID와 보안 비밀번호가 필요하며, 설정의 YouTube에서 한 번 입력합니다. 다른 기기는 QR 코드나 링크로 이어받습니다. YouTube 정책상 API 자격 증명을 공개 저장소에 넣을 수 없으니 코드에 적지 마세요.
- 로그인은 기기에 저장한 갱신 토큰(읽기 전용 권한)으로 서버 없이 유지합니다. Google 앱을 ‘개인용(Personal)’으로 만들면 만료가 없고, ‘외부’ 앱의 테스트 상태에서는 7일마다 끝납니다. 6개월 동안 쓰지 않거나 권한을 거두면 다시 로그인해야 합니다.
- YouTube 곡은 공식 플레이어로 재생하며 정책에 따라 영상이 항상 화면에 보입니다. 소리를 앱이 받을 수 없어 EQ, 코드 분석, 피아노 연습은 적용되지 않습니다. 광고 여부는 브라우저의 youtube.com 로그인(Premium)을 따릅니다. Safari와 iPhone 홈 화면 앱은 앱 안의 YouTube에 로그인 쿠키를 보내지 않아 Premium이어도 광고가 나올 수 있습니다.
- ALAC은 Safari에서만, Opus/Vorbis는 Chrome·Edge·최신 Safari에서 재생됩니다.
- 네이티브 앱(exe/dmg/App Store)이 필요하면 같은 코드를 Tauri로 감쌀 수 있습니다.
