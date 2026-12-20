# 진솔이네 작은 집

거실 아이패드(가로)에서 쓰는 가족 대시보드입니다. 한 화면에 시계·날씨·달력·아이 기분·가족별 작은 방·오늘의 글자·놀이를 배치합니다. 글꼴은 제목·시계에 [주아](https://fonts.google.com/specimen/Jua), 본문에 [프리텐다드](https://github.com/orioncactus/pretendard) SemiBold를 씁니다(둘 다 SIL OFL 1.1, `public/fonts/`). 한국 시간으로 요일과 오늘의 글자 두 개를 표시하고, 가족 네 명의 평일·주말 시간표와 음성 우체통을 보여줍니다. 홈에서 가족사진, 친구 영상통화, 음악듣기를 열 수 있습니다. 사진과 편지는 가족이 직접 눌렀을 때만 표시하거나 재생합니다.

## 날씨

홈 화면의 날씨(맑음·흐림·비 등, 현재·최고·최저 기온, 비 올 확률)는 API 키가 필요 없는 [Open-Meteo](https://open-meteo.com/) 예보를 서버가 30분마다 받아 `/api/weather`로 전달합니다. 기본 위치는 서울시청이며 `DASHBOARD_LATITUDE`, `DASHBOARD_LONGITUDE`로 바꿀 수 있습니다. 맥미니가 `api.open-meteo.com`에 접속할 수 있어야 하고, 연결이 끊기면 최근 예보를 최대 6시간 동안 보여준 뒤 날씨 칸을 숨깁니다.

## 로컬 실행

Node.js 24 이상이 필요합니다. 설치할 패키지나 빌드 단계는 없습니다.

```sh
cd dashboard
npm start
```

브라우저에서 `http://localhost:3000`을 엽니다. 부모 설정을 사용하려면 서버를 시작하기 전에 실제 PIN을 환경 변수 `DASHBOARD_PIN`에 설정합니다. PIN은 4~12자리 숫자이며, 환경 변수는 저장소에 커밋하지 않습니다.

## 맥미니와 아이패드에서 운영

- 기본 서버 주소는 `127.0.0.1:3000`입니다. 포트를 바꾸려면 `PORT`를 지정합니다.
- 맥미니에서 Node 서버를 실행하고, 아이패드와 휴대폰이 신뢰하는 HTTPS 리버스 프록시를 통해 접속합니다. 프록시는 공개 주소의 `Host` 헤더를 유지하고 80 MiB 업로드와 미디어의 HTTP Range 요청을 허용해야 합니다. Safari에서 방문한 뒤 **공유 → 홈 화면에 추가**를 선택하면 됩니다. 녹음에는 HTTPS와 마이크 접근 허용이 필요합니다.
- 부모 설정의 PIN은 수정 권한을 제어합니다. 가족 화면에서 구성원을 고르는 방식은 가족 내부용입니다. 가족 데이터가 담긴 서비스를 공개 인터넷에 노출하려면 별도 접속 인증이나 가족 전용 사설 연결을 구성합니다.
- 사진, 음성, 음악과 SQLite는 기본적으로 `dashboard/data/`에 저장합니다. `DASHBOARD_DATA_DIR`에 외부 디렉터리를 지정할 수 있습니다. 백업은 서버를 중지한 뒤 해당 디렉터리 전체를 복사합니다.
- 네트워크가 끊기면 캐시된 홈 화면에서 날짜와 기본 시간표를 볼 수 있습니다. 개인 미디어와 API 응답은 서비스 워커 캐시에 넣지 않습니다.

## 맥미니 배포

맥미니의 운영 경로는 소스 체크아웃과 분리합니다. 따라서 GitHub 업데이트 중에도 실제 가족 데이터와 비밀값은 건드리지 않습니다.

- 배포 루트: `/Users/hakyungkim/Applications/jamongene-dashboard`
- 현재 릴리스: 위 경로의 `current` 심볼릭 링크
- 영구 데이터: `/Users/hakyungkim/Library/Application Support/JamongeneDashboard/data`
- 비밀 환경설정: `/Users/hakyungkim/Library/Application Support/JamongeneDashboard/dashboard.env` (권한 `600`)
- 로컬 전용 주소: `http://127.0.0.1:39100`
- launchd 서비스: `com.jamongene.dashboard`

`dashboard.env`에는 아래처럼 실제 PIN만 로컬에 둡니다. 이 파일과 데이터 디렉터리는 GitHub에 올리지 않습니다.

```sh
HOST=127.0.0.1
PORT=39100
DASHBOARD_DATA_DIR='/Users/hakyungkim/Library/Application Support/JamongeneDashboard/data'
DASHBOARD_PIN=4~12자리_숫자_PIN
```

초기 설치는 `dashboard/deploy/run-dashboard.sh`와 `dashboard/deploy/com.jamongene.dashboard.plist.template`을 배포 루트 및 `~/Library/LaunchAgents/`에 설치한 뒤 `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.jamongene.dashboard.plist`로 시작합니다. 서비스 상태 확인·재시작은 다음 명령을 사용합니다.

```sh
launchctl print gui/$(id -u)/com.jamongene.dashboard
launchctl kickstart -k gui/$(id -u)/com.jamongene.dashboard
tail -f ~/Library/Logs/JamongeneDashboard/dashboard.err.log
```

GitHub Actions의 `Deploy family dashboard` 워크플로는 `main`의 `dashboard/` 변경에만 반응해 self-hosted runner에서 `dashboard/deploy/deploy-dashboard.sh`를 실행합니다. 스크립트는 새 릴리스를 별도 디렉터리에 복사하고 Node 문법 검증을 통과한 경우에만 `current`를 교체합니다. 데이터·환경설정은 복사하거나 삭제하지 않으며, 과거 릴리스도 보존합니다. 이 워크플로는 pull request에서는 실행하지 않으므로 main 브랜치 쓰기 권한은 신뢰할 수 있는 사람에게만 부여합니다.

Runner도 `com.jamongene.actions-runner` launchd 서비스로 등록해 맥미니 재시작 뒤 자동으로 GitHub 작업을 수신합니다. 템플릿은 `dashboard/deploy/com.jamongene.actions-runner.plist.template`에 있으며, 상태는 `launchctl print gui/$(id -u)/com.jamongene.actions-runner`로 확인합니다.

외부 접속은 Cloudflare Named Tunnel `jamongene`을 통해 `https://home.jamongene.fyi`에서 제공합니다. Tunnel은 위의 `127.0.0.1:39100`에만 연결하며, Cloudflare Access의 Allow 정책(허용 이메일 + One-time PIN)을 먼저 적용합니다. 대시보드 자체의 부모 PIN은 설정 권한용이며, 외부 접속 인증을 대체하지 않습니다.

개인 도메인이 없는 경우에는 최신 `cloudflared`의 보호된 Quick Tunnel을 임시로 사용할 수 있습니다.

```sh
cloudflared tunnel --url http://127.0.0.1:39100 --allowed-mail family@example.com
```

`--allowed-mail`은 지정한 수신자에게만 Cloudflare One-Time PIN 인증을 허용합니다. 인증 없이 외부 URL이 대시보드를 직접 응답하면 안 됩니다. Quick Tunnel의 `trycloudflare.com` URL은 cloudflared 재시작 때 바뀔 수 있으므로, 매번 `~/Library/Logs/JamongeneDashboard/quick-tunnel.err.log`에서 현재 URL을 확인합니다. 맥미니에서는 `com.jamongene.dashboard-quick-tunnel` launchd 서비스로 자동 시작하며 상태와 재시작은 아래처럼 관리합니다.

```sh
launchctl print gui/$(id -u)/com.jamongene.dashboard-quick-tunnel
launchctl kickstart -k gui/$(id -u)/com.jamongene.dashboard-quick-tunnel
tail -f ~/Library/Logs/JamongeneDashboard/quick-tunnel.err.log
```

### Named Tunnel 운영

운영용 설정은 로컬 `~/.cloudflared/config.yml`에만 두고, 자격증명 JSON·Cloudflare 인증서·Access 정책 값은 GitHub에 올리지 않습니다. 추적 가능한 템플릿은 `deploy/cloudflared-jamongene.yml.template`과 `deploy/com.jamongene.jamongene-tunnel.plist.template`에 있습니다.

한 Tunnel에 앱을 추가할 때는 `config.yml`의 최종 `http_status:404` 규칙 **위**에 호스트명과 로컬 서비스를 한 쌍으로 추가합니다. 각 새 호스트명에는 별도의 Cloudflare Access Self-hosted 애플리케이션/Allow 정책을 먼저 만든 후 DNS 라우트를 연결합니다.

```sh
cloudflared tunnel route dns jamongene newapp.jamongene.fyi
launchctl print gui/$(id -u)/com.jamongene.jamongene-tunnel
launchctl kickstart -k gui/$(id -u)/com.jamongene.jamongene-tunnel
tail -f ~/Library/Logs/JamongeneDashboard/named-tunnel.err.log
```

## 홈 화면 구성

- **우리 가족의 집**: 가족마다 작은 방 카드가 있고, 지금 상태에 따라 방이 바뀝니다(자는 중, 노는 중, 밥 먹는 중, 어린이집 가는/오는 중, 출퇴근 중, 어린이집, 일하는 중, 그 밖에는 집). 상태 문장으로 장면을 고르는 규칙은 `public/family.js`의 `activityFor`, 방 그림은 `public/rooms.js`에 있습니다.
- **우체통**: 새 편지가 있으면 그 사람 카드에 ✉️가 뜨고, 카드를 누르면 그 사람의 방이 열립니다. 방 화면은 아이패드 가로에서 한 화면에 들어가며, 왼쪽에서 편지를 보내고 오른쪽에서 받은 편지 카드(▶ 듣기, ↩ 답장, ⭐ 보관)를 봅니다. 안 읽은 편지와 최근 3일 편지만 보이고, 그보다 오래된 편지는 "지난 편지 보기"로 엽니다. 읽은 지 30일이 지난 편지는 하루에 한 번 자동으로 지워지며, ⭐ 보관한 편지와 안 읽은 편지는 남습니다(`letterRecentDays`, `letterKeepDays`). 📮 우체통 버튼을 누르면 보내는 사람과 받는 사람을 미니미 얼굴로 골라 녹음합니다.
- **진솔·진휘 기분**: 카드를 눌러 감정 6가지 중 하나를 고릅니다. 서버에 저장되고 날짜가 바뀌면 다시 고르도록 비워집니다.
- **날씨**: 서버가 시작할 때와 30분마다 미리 받아 두어 바로 응답하고, 화면은 마지막으로 받은 날씨를 먼저 보여준 뒤 새 날씨로 바꿉니다.
- **시간대별 날씨**: 날씨 아래에 오전 9시·낮 12시·오후 3시·오후 6시·밤 9시의 날씨와 온도를 보여주고, 지난 시간은 흐리게, 지금 시간대는 강조합니다.
- **유튜브 재생**: 영상과 노래는 유튜브 기본 버튼을 끄고 화면 위를 막으로 덮어 제목·더보기·로고를 누를 수 없게 합니다. 아이패드에서 자동 재생이 막히면 처음 한 번만 가운데의 ▶를 누르면 됩니다. 영상이 끝나면 추천 화면 없이 닫힙니다.
- **신나는 동요**: 콩순이·타요·띠띠뽀(앨범 재생목록과 개별 곡) 중 하나를 고르면 노래를 섞어서 틀고, 화면에는 썸네일·제목·⏮ ▶ ⏭만 보입니다. 열 때마다 새로 섞고, 이 기기에서 최근 들은 노래는 뒤로 보내며, 제목에 반주·MR·Inst 등이 들어간 곡과 이번에 들은 노래의 다른 버전은 건너뜁니다. 한 번에 10분(듣던 노래까지) 들을 수 있고, 부모님 설정의 이용 시간·하루 횟수도 적용됩니다. 노래 목록과 시간은 `public/family.js`의 `musicSources`, `musicMinutes`에서 바꿉니다.
- **그림 그리기**: 놀이 타일의 🎨 그림 그리기를 누르면 화면 전체가 하얀 도화지가 됩니다. 사인펜 굵기 펜에 7색(빨주노초파남보)과 검정, 지우개, 새 도화지(한 번 더 확인), 저장이 있습니다. 저장한 그림은 가족 사진의 `그림` 앨범에 들어갑니다. 펜을 한 번 쓰면 손바닥 터치는 무시하고, 닫았다 다시 열면 그리던 그림이 남아 있습니다. 색과 굵기는 `public/draw.js`에서 바꿉니다.
- **가족 사진 추억**: 앨범(지난주·전체·앨범별)을 고르면 사진과 동영상을 옆으로 넘기면서 봅니다. ◀ ▶ 버튼과 키보드 화살표도 됩니다.
- **쉬는 시간**: 오후 6시~7시 30분에는 "저녁 먹고 목욕할 시간이에요" 화면이 모든 것을 덮습니다. 오른쪽 위 ✕를 눌러 부모님 PIN을 입력해야만 닫히고, 닫으면 그날 그 시간에는 다시 뜨지 않습니다. 시간과 문구는 `public/family.js`의 `quietTimes`에서 바꿉니다. 아이패드 홈으로 나가는 것은 웹에서 막을 수 없으므로 iPadOS의 **사용법 유도(Guided Access)**를 함께 사용합니다.
- **글자 소리**: 오늘의 한글·영어 카드에서 글자를 누르면 이름(예: ㅍ → "피읖", O → "O")을, 그림을 누르면 단어(포도, Orange)를 아이패드 음성으로 읽어 줍니다. 목소리는 iPad 설정 → 손쉬운 사용 → 읽기 및 말하기에서 한국어·영어 음성을 내려받으면 더 자연스럽습니다.
- **오늘의 글자 영상**: "▶ 오늘의 한글/영어" 제목을 누르면 유튜브 영상(youtube-nocookie)이 재생됩니다. 언어별로 하루 3번이고, 한글이든 영어든 하나를 틀면 둘 다 10분 동안 쉬며(`studyCooldownMinutes`), 목록을 섞은 순서를 다음 날에도 이어서 재생합니다. 3번째 영상을 닫거나 다 본 뒤 다시 누르면 "오늘은 공부를 다했어요~" 팝업이 5초 동안 뜹니다. 영상 목록과 횟수는 `public/family.js`의 `studyVideos`, `studyLimit`에서 바꿉니다.

## 가족사진 자동 가져오기 (구글 드라이브)

맥미니에 Google Drive 데스크톱 앱을 설치하고 드라이브에 사진용 폴더(예: `대시보드 사진`)를 만든 뒤, 맥미니에 동기화된 그 폴더 경로를 `dashboard.env`의 `DASHBOARD_PHOTO_INBOX`에 넣고 서비스를 다시 시작합니다.

```sh
DASHBOARD_PHOTO_INBOX='/Users/hakyungkim/Library/CloudStorage/GoogleDrive-계정/My Drive/대시보드 사진'
```

- 서버가 시작할 때와 5분마다 폴더를 확인해 새 사진·동영상(jpg, png, webp, gif, heic, mp4, mov, webm)을 앨범에 넣습니다. 하위 폴더 이름이 앨범 이름이 되고, 폴더 바로 아래 파일은 `가족` 앨범에 들어갑니다.
- 촬영 날짜는 사진의 EXIF 정보에서 읽고, 없으면 파일 날짜를 씁니다.
- 맥에서는 `sips`로 사진의 긴 변을 2048px로 줄이고 JPEG로 바꿔 저장합니다(HEIC 포함). 원본은 드라이브에 그대로 남습니다.
- 한 번 가져온 파일은 다시 가져오지 않고, 드라이브에서 지워도 대시보드 앨범에는 남습니다. 앨범에서 지우려면 부모님 설정의 보관 파일 관리에서 삭제합니다.
- 휴대폰(안드로이드·아이폰)에서는 갤러리에서 사진을 고른 뒤 공유 → 드라이브 → 해당 폴더로 저장하면 됩니다.

## 가족 콘텐츠와 일정

- **앨범**에서 부모 PIN으로 사진과 동영상을 추가하고 촬영일을 지정합니다. 지난주 앨범은 한국 시간 기준 지난 월요일부터 일요일까지의 항목을 모읍니다.
- **음성편지**는 가족 방에서 수신자를 선택하고, 녹음을 확인한 뒤 보냅니다. 상대방이 재생할 때 읽음으로 표시됩니다.
- **음악**은 부모 설정에서 파일을 추가할 때 앨범 이름에 `music`을 입력합니다. 서버는 이용 시작 횟수를 한국 날짜별로 세고, 이용권을 발급한 세션에서만 음악 요청을 허용합니다.
- **타요 영상통화** 서비스가 준비되면 `DASHBOARD_CALL_URL`에 연결할 HTTPS 주소를 설정합니다. 주소가 없으면 타일이 잠깁니다. 현재 연결 방식은 허용된 이용 시작 시 외부 주소를 제공하는 방식이며, 외부 서비스의 접근 제어는 해당 서비스와 별도로 연동해야 합니다.
- 부모 설정에서 콘텐츠별 이용 시간과 일일 횟수, 만료되는 가족 상태 메시지를 관리할 수 있습니다. 기본 평일·주말 시간표는 `public/family.js`에 있습니다.
- 앱 외부 이탈 제한과 화면 전원 예약은 iPadOS 또는 Home Assistant 운영 설정입니다. 음성 편지 녹음과 미디어 재생은 사용 중인 iPad Safari 버전에서도 확인해 주세요.
