# Family OS 배포

가족 대시보드(`../../dashboard/deploy`)와 같은 방식입니다.

- main에 `family-os/**`가 들어오면 self-hosted runner가 테스트 → `deploy-family-os.sh` 실행.
- 릴리스: `~/Applications/jamongene-family-os/releases/<sha>`, `current` 심볼릭 링크로 원자적 전환, 최근 5개 보관.
- 서버: launchd `com.jamongene.family-os`, `127.0.0.1:39200`, 배포 후 `/api/health` 확인.
- 식단 확인: launchd `com.jamongene.family-os-menu`, 매일 09:10.
- 옷방 ESL: launchd `com.jamongene.family-os-closet`, 21:00(내일), 03:00·08:00(오늘 다시 확인). 내용이 바뀐 경우에만 전송.
- 데이터: `~/Library/Application Support/JamongeneFamilyOS/data` (배포가 건드리지 않음).
- 개인 설정: `~/.config/family-os/kidsnote.env`, `~/.config/family-os/family.json` (저장소 밖).
- 선택 env 파일: `~/Library/Application Support/JamongeneFamilyOS/family-os.env`
  (`FAMILY_OS_PORT`, `FAMILY_OS_DATA_DIR`, `FAMILY_OS_LLM=off` 등). `HOST`는 쓰지 않습니다 — zsh가 기기 이름을 넣어 둡니다.
- 터널로 들어왔는데 Cloudflare Access 인증 헤더가 없는 요청은 서버가 403으로 거절합니다(안전장치). Access 앱 자체를 대신하지 않습니다.

## 한 번만 하는 설정 (순서대로)

1. **Cloudflare Access 먼저**: Zero Trust → Access → Applications → Self-hosted, 도메인 `pantry.jamongene.fyi`,
   home과 같은 Allow 정책(허용 이메일 + One-time PIN).
2. **첫 배포**: PR 병합 → Actions가 릴리스를 설치합니다(서비스가 아직 없으면 설치만 하고 성공 처리).
3. **launchd 등록**
   ```sh
   mkdir -p ~/Library/Logs/JamongeneFamilyOS "$HOME/Library/Application Support/JamongeneFamilyOS/data"
   cp family-os/deploy/com.jamongene.family-os.plist.template ~/Library/LaunchAgents/com.jamongene.family-os.plist
   cp family-os/deploy/com.jamongene.family-os-menu.plist.template ~/Library/LaunchAgents/com.jamongene.family-os-menu.plist
   cp family-os/deploy/com.jamongene.family-os-closet.plist.template ~/Library/LaunchAgents/com.jamongene.family-os-closet.plist
   launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.jamongene.family-os.plist
   launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.jamongene.family-os-menu.plist
   launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.jamongene.family-os-closet.plist
   curl -s http://127.0.0.1:39200/api/health
   ```
4. **터널**: `~/.cloudflared/config.yml`의 마지막 `http_status:404` 규칙 **위**에 추가
   ```yaml
     - hostname: pantry.jamongene.fyi
       service: http://127.0.0.1:39200
   ```
   ```sh
   cloudflared tunnel route dns jamongene pantry.jamongene.fyi
   launchctl kickstart -k gui/$(id -u)/com.jamongene.jamongene-tunnel   # home·ha가 몇 초 끊김
   ```
5. **확인**: 시크릿 창에서 `https://pantry.jamongene.fyi/menu.html` → Access 로그인 화면이 먼저 떠야 합니다.

## 식단 작업 수동 실행

```sh
~/Applications/jamongene-family-os/bin/run-menu-monthly.sh --dry-run          # 알림 없이 결과만
~/Applications/jamongene-family-os/bin/run-menu-monthly.sh --month 2027-01
tail -f ~/Library/Logs/JamongeneFamilyOS/menu.out.log
```

## 되돌리기

```sh
ls -t ~/Applications/jamongene-family-os/releases
ln -sfn releases/<이전 sha> ~/Applications/jamongene-family-os/current
launchctl kickstart -k gui/$(id -u)/com.jamongene.family-os
```

## 옷방 ESL 수동 실행

```sh
~/Applications/jamongene-family-os/bin/run-esl-closet.sh --dry-run   # HA 미리보기 이미지만 갱신(전송 안 함)
~/Applications/jamongene-family-os/bin/run-esl-closet.sh --force     # 내용이 같아도 전송
```
`family.json`: `ha.url`, `ha.tokenFile`, `esl.closet.entity_id`(옷방날씨 라벨의 아무 ble_esl 엔티티), `weather.latitude/longitude`.
4.2" 라벨 3대는 `esl.fridge_prep` · `esl.fridge_kids` · `esl.door`의 `entity_id`로 지정하고, 서버(com.jamongene.family-os)가 갱신합니다.
주방 식기세척기 라벨은 코드에서 막혀 있어 지정해도 거부됩니다.
