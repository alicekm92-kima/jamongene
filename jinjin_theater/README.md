# 진솔이의 작은 극장

어린이용 YouTube 영상을 캐릭터별로 찾아보고 시청 시간을 정할 수 있는 정적 웹 앱입니다. 검색과 즐겨찾기를 지원하며, 부모 설정에서 영상 언어, 한 편의 최대 길이, 다음 영상 자동 재생을 지정할 수 있습니다. 시청은 10~60분 또는 영상 한 편으로 시작할 수 있고, 시간제 모드에서는 실제 재생 시간만 차감합니다. 설정, 즐겨찾기, 시청 상태는 현재 브라우저에 저장됩니다.

## 로컬 실행

저장소 루트에서 다음 명령을 실행하고 브라우저에서 `http://localhost:8000/`을 엽니다. 앱이 HTTP로 `videos.json`을 불러오므로 로컬에서도 웹 서버를 통해 확인합니다.

```sh
python3 -m http.server 8000 --directory jinjin_theater
```

## Cloudflare에 배포

- **Workers Static Assets**의 자산 디렉터리를 저장소 기준 `./jinjin_theater`로 지정합니다.
- **Cloudflare Pages**를 사용한다면 빌드 명령을 비워 두고 빌드 출력 디렉터리를 `jinjin_theater`로 지정합니다.

별도의 빌드나 패키지 설치 없이 `index.html`, JavaScript, CSS, `videos.json`, 매니페스트, 아이콘을 같은 디렉터리 구조로 배포하면 됩니다. README는 앱이 사용하지 않는 문서이며 업로드 대상에서 빼도 됩니다.

앱은 YouTube IFrame API로 영상을 재생하고 `i.ytimg.com`에서 썸네일을 불러옵니다. 방문자 브라우저에서 YouTube에 접근할 수 있어야 하고, 영상별 임베드 허용 여부에 따라 재생이 제한될 수 있습니다.

## 영상 목록 갱신

현재 `videos.json`에는 영상 항목 1,045개가 있습니다. 목록을 바꾸려면 `schemaVersion: 1`과 `videos` 배열을 유지하세요. 각 항목에는 YouTube 영상 ID(`id`), 제목(`title`), 초 단위 재생 길이(`seconds`), `data.js`에 정의된 영상 카테고리(`cat`), 언어(`lang`, `ko` 또는 `en`)가 필요합니다. 제목에 Shorts·쇼츠·숏츠·숏폼 표기가 있으면 목록에서 제외되며, 90초 이하 영상은 `allowShort: true`인 경우에만 길이 필터의 예외가 됩니다.

갱신한 `videos.json`을 같은 위치에 다시 배포한 뒤, **부모 설정 → 영상 목록 관리 → 서버 목록 다시 불러오기**를 선택하면 됩니다.
