---
name: web-agotchi
description: Web-agotchi(웹서핑으로 키우는 아기 공룡 픽셀 펫, Chrome MV3 확장) 저장소에서 기능을 추가·수정·테스트하거나 커밋할 때 사용한다. 지금까지 구현된 범위, 파일별 책임, 저장 데이터, 핵심 설계 결정, 테스트 방법, 작업 규칙과 함정을 담고 있다.
---

# Web-agotchi 개발 스킬

이 저장소에서 작업하기 전에 **`AGENTS.md`(개발 규칙)와 `PRD.md`(요구사항, 현재 v1.10)를 먼저 읽는다.** 이 문서는 그 둘을 대신하지 않고, 지금까지 만든 내용과 작업하며 정한 결정·함정을 정리한 것이다. 충돌하면 PRD·AGENTS가 우선한다.

## 1. 진행 상황 (2026-12-04 기준, `main` = `81fb306`)

PRD 10장 일정 기준.

| 단계 | 상태 | 브랜치 |
|---|---|---|
| 스캐폴드, 팝업 3탭 뼈대 | 완료 | main |
| 도트 스프라이트(아기 공룡) + `renderPet()` | 완료 | feat/baby-dino-sprites |
| 페이지 펫(Shadow DOM, 표정, 말풍선 겉모습) | 완료 | feat/baby-dino-sprites |
| 날씨 API, 도시 선택, 강제 전환, 우산, 펫 말투 규칙 | 완료 | feat/weather |
| 탭·idle 추적, 도메인 분류, 수집 제외, 부화, EXP·레벨 | 완료 | feat/tracking |
| 성향 이름, 모드별 idle 기준, 자동 테스트 | 완료 | feat/tracking |
| 진화 판정, 포만감·간식, 배고픔/굶주림/진화 알림 | 완료 | feat/tracking |
| **검색어 수집, 리포트 탭, `summarize()`·일일 요약, 말풍선 간격 규칙** | **다음 단계** | feat/report |
| 큐레이션 추천, 초기화 마무리, README | 남음 | — |

아직 없는 것: `recommender.js`, `report.js`, `data/curated_sites.json`, `data/messages.json`, `data/stopwords.json`, `README.md`, 7일 지난 `daily` 정리 알람(`cleanup`), 말풍선 최소 간격(FR-24), `RECOMMEND`·`PLAY_SUMMARY`·`PAGE_READY` 메시지 처리. P1(위키, 한마디, 쓰다듬기 버프, 채팅·응원단장, 제목 보정, 고급 말풍선 설정)과 P2는 요청 전에는 만들지 않는다.

## 2. 파일별 책임

| 파일 | 역할 |
|---|---|
| `manifest.json` | MV3. 권한 `storage, tabs, idle, alarms, notifications`. `background.js`는 `type: module`. content script는 `sprites.js` → `content.js` 순서. 아이콘 16/48/128 |
| `background.js` | 서비스 워커. 날씨, 방문 추적·체류 정산, 분류·제외, EXP·부화·진화, 포만감, 알림, 메시지 처리. `import "./sprites.js"`로 비 판정 함수를 공유 |
| `sprites.js` | 전역 `self.SPRITES`, `self.renderPet()`. 16x16 레이어(몸통 + 눈 4~6행 + 액세서리), 비 오면 20x20 캔버스 + 우산. `resolvePetForm(pet)`, `isRainyWeather(weather, settings)`, `formLabels` |
| `content.js` | 페이지 펫. Shadow DOM(closed), 내부 `<style>`만. 표정·반응(happy, 진화 연출), `showBubble(text, { link })`, `SHOW_BUBBLE` 수신, 링크는 `OPEN_TAB` |
| `popup.html/js/css` | 상태/추천/리포트 탭 + 설정 패널. 첫 실행 도시 선택 화면. 열 때 `SETTLE_NOW` → `GET_STATE`, 이후 `storage.onChanged`로 갱신 |
| `data/categories.json` | `{ study:[], watch:[], trend:[], community:[] }` 도메인 사전 |
| `data/sensitive_domains.json` | `{ domains:[] }` 은행·증권·카드·간편결제·`gov.kr`·`go.kr` |
| `sprite-preview.html` | 형태 6 × 표정 4 × 맑음/비 48칸 미리보기(개발용) |
| `tests/` | Node 내장 `node:test` 자동 테스트. 확장 프로그램은 참조하지 않음 |
| `config.json` | 로컬 OpenWeatherMap 키. `.gitignore`의 `config.json*`로 제외. **읽거나 출력하지 않는다** |

## 3. 저장 데이터 (AGENTS.md 5장 + 추가된 의미)

- `pet.exp`: **부화 후 누적 EXP**. `level = 1 + floor(exp / 10)`. 부화 전에는 쌓지 않는다.
- `pet.hatchVisits`: 부화 전 방문한 서로 다른 비-`etc` 도메인. 3곳이면 부화.
- `pet.lastJudgedLevel`: 진화를 판정한 10의 배수(10, 20, …).
- `pet.reaction`: `{ expression: "happy", at, effect? }`. 모든 탭이 `storage.onChanged`로 감지해 3초간 반응. 진화는 `effect: "evolve"`(깜빡임 + 점프).
- `weather`: `{ city, main, description, temp, fetchedAt, status }`. `city`는 영문, 기본 `""`(첫 실행 시 선택). `status`: `"" | ok | no_key | config_error | invalid_key | offline | rate_limited | error`.
- `daily["YYYY-MM-DD"]`(**로컬 날짜**)`.sites[domain] = { count, dwellMs, category, lastVisitAt }`. 전체 URL은 저장하지 않는다. 제외 페이지는 도메인 이름도 저장하지 않는다.
- `session`: 매 이벤트마다 저장. `lastActiveAt`은 직전 정산 시각이자 포만감 상한 계산 기준.

## 4. 핵심 설계 결정

**서비스 워커와 상태**
- 모든 상태는 `chrome.storage.local`. 메모리에는 작업 큐(`enqueue`)와 고정 데이터 캐시뿐이다.
- storage를 읽고-고치고-쓰는 작업(정산, 간식, 초기화, 반응 저장)은 `enqueue()`로 한 줄로 세운다. 새 쓰기 작업도 반드시 큐를 거친다.
- `storage.onChanged` 처리에서 "변경 후" 값은 **그 이벤트의 `newValue`** 로 판단한다. 현재 storage를 다시 읽으면 늦게 처리된 이벤트가 최신 값을 보고 중복 동작한다(비 말풍선 2회 버그의 원인이었음).

**체류 정산 (`syncSession`)**
- 순서: 포만감 감소 → 이전 상태 정산 → 연속 체류 보너스 → 현재 탭·포커스·idle → 연속 타이머 → 방문·EXP·부화 → 진화 판정 → 저장 → 알림.
- 이벤트: `tabs.onActivated`, `tabs.onUpdated`(`changeInfo.url`·`audible`, `status`는 기다리지 않음), `windows.onFocusChanged`, `idle.onStateChanged`, `tick` 알람, `SETTLE_NOW`.
- 방문 1회: 활성 탭 URL 변경(SPA 포함) 또는 다른 도메인 탭으로 전환·복귀. 같은 도메인 탭 전환과 새로고침은 아님.
- 세는 조건: 창 포커스 + 수집 대상 + (`active` 또는 `idle`이면서 `audible`). `locked`는 무조건 중단. 멈추면 `streakStartAt = 0`.
- 연속 체류 타이머는 탭 전환(같은 카테고리여도)·카테고리 변경·세기 재개 시 초기화. 같은 탭 안 이동은 유지.
- 한 번 정산 최대 15분(`MAX_SETTLE_MS`). `onStartup`(reason `startup`)은 꺼져 있던 시간을 정산하지 않고, `onInstalled`(reason `installed`, 확장 새로고침 포함)는 정상 정산한다.
- idle 기준: 일반 300초, Fast 60초. Fast Mode 전환 시 `setDetectionInterval`을 바로 다시 설정하고 현재 상태로 재정산.

**분류·제외**
- `www.` 제거 후 호스트 → 상위 도메인 순으로 사전을 찾아 가장 구체적인 항목 사용(`chzzk.naver.com`=watch, `naver.com`=study). 없으면 `etc`(기록하지만 EXP·성향 제외).
- 제외: 시크릿, http(s)가 아닌 페이지, 민감 도메인(상위 매칭), URL에 `login|signin|checkout|payment`, 숨긴 사이트(상위 매칭).

**성장**
- EXP: 신규 방문 +2 / Fast +20(같은 도메인 30분 안 재방문 제외, 어제 기록도 확인), 연속 체류 10분 +3 / Fast 1분 +30 반복. `etc`와 포만감 0%는 지급 안 함.
- 부화: 서로 다른 비-`etc` 도메인 3곳 → `baby`, Lv.1, exp 0, **포만감 100%, `lastFullnessCalcAt` = 부화 시각**.
- 진화: 레벨이 10의 배수를 처음 넘을 때 1회. 최근 7일 체류로 `EVOLUTION_RULES`를 위에서부터 적용(developer: 지능 ≥ 흥미 → streamer: watch ≥ trend → explorer). 응원단장(P1-4)은 developer와 streamer 사이에 한 줄 추가. 형태가 같으면 조용히 유지.
- 성향 이름(팝업): 진화 전 "아직 몰라요" / "공부 쪽이야"(지능 ≥ 60%) / "놀이 쪽이야"(흥미 ≥ 60%) / "반반이야", 진화 후 형태 이름.

**포만감**
- `lastFullnessCalcAt` 기준 경과 시간으로 일반 15분 / Fast 90초마다 -5%. 알(Lv.0)은 줄지 않음.
- 직전 정산(`session.lastActiveAt`) 이후 tick 주기 × 3을 넘는 공백은 관측 못 한 시간(종료·절전)으로 보고 뺀다. **상한을 전체 경과 시간에 걸면 일반 모드에서 영영 줄지 않는다**(실제로 났던 버그).
- 50% 이하·0%에서 알림 + 말풍선 각 1회. 한 번에 0%가 되면 배고픔은 건너뜀. 간식은 감소분을 먼저 반영한 뒤 +15%, 50% 초과일 때만 플래그 초기화.

**날씨**
- `config.json`은 `fetch(chrome.runtime.getURL("config.json"))`로 읽는다(**import 금지**). 없거나 비면 `no_key`, JSON 오류는 `config_error`(오류 메시지에 파일 내용이 섞일 수 있어 그대로 로그하지 않음).
- 호출: 설치·시작 1회, `weather` 알람 30분, 도시 변경 즉시. 429면 다음 알람까지 대기. 응답 중 도시가 바뀌면 결과 버림.
- 우산: Fast Mode 강제 "비"면 데이터 없이도 표시(PRD FR-16). 자동이면 `fetchedAt > 0`인 실제 날씨가 Rain/Drizzle/Thunderstorm일 때만.
- 비 시작 말풍선: 비가 아니었다가 비가 될 때만(강제 전환 포함), 조용히 모드면 안 보냄.

**알림·말풍선**
- `announce({ notificationId, text, tabId, settings, reaction })`가 부화·진화·배고픔·굶주림 공통 처리. 탭 로드를 기다린 뒤 반응 저장 → 말풍선(재시도 4회). 조용히 모드면 말풍선만 생략.
- 알림 ID: `web-agotchi-hatch | -evolve | -hunger | -starving`. 아이콘 `images/icon128.png`.

## 5. 펫 대사 (AGENTS.md 8장 말투 규칙)

친근한 반말 + 끝에 "크앙", 느낌표·물음표는 2~3개씩, 이모지 없음, 30자 이내. 버튼·배지 아이콘·오류 안내는 예외.

| 상황 | 대사 |
|---|---|
| 부화 | 알에서 나왔어!! 반가워, 크앙!!! |
| 진화 | 공부를 열심히 해서 개발자가 됐어!! 크앙!!! / 영상을 많이 봐서 스트리머가 됐어!! 크앙!!! / 여기저기 구경해서 탐험가가 됐어!! 크앙!!! |
| 배고픔 / 굶주림 | 배고파!! 간식 줘, 크앙!! / 배고파서 힘이 없어... 크앙!! |
| 비 시작 | 비 온다!! 우산 챙겨, 크앙!!! |
| 펫 클릭 | 반가워!! 크앙!! |
| 간식(팝업) | 냠냠 맛있어!! 포만감 +15%, 크앙!!! |

미해결: 일일 요약 예시("어제는 GitHub에서 2시간 놀았어!! 'react'를 5번이나 검색했어, 크앙!!")가 47자라 30자 규칙과 충돌한다. 리포트 단계에서 사용자에게 확인할 것.

## 6. 메시지

| 방향 | 타입 | 상태 |
|---|---|---|
| popup → bg | `GET_STATE`, `SETTLE_NOW`, `FEED`, `RESET` | 구현 |
| popup → bg | `RECOMMEND`, `PLAY_SUMMARY` | 미구현(`RECOMMEND`는 오류 응답) |
| content → bg | `OPEN_TAB`(http/https만) | 구현 |
| content → bg | `PAGE_READY`, `PET_CLICKED`, `CHAT_SENT`(P1) | 미구현 |
| bg → content | `SHOW_BUBBLE { text, link? }` | 구현 |

## 7. 테스트

```
node --test tests/
```
- Node 22 이상 필요. 루트에 `package.json`이 없어 Node의 ES 모듈 자동 감지로 실제 `background.js`를 불러온다. **루트에 `package.json`을 만들지 않는다.**
- `tests/helpers/fake-chrome.mjs`: 가짜 `storage/tabs/windows/idle/alarms/notifications/runtime`과 가짜 시계. idle은 설정된 초 동안 입력이 없을 때만 `idle`이 된다. `env.stay(ms, { active })`는 10초씩 진행하며 tick과 idle을 흉내 낸다. 서비스 워커 재시작은 `env.restartServiceWorker()`(storage 유지, 새 모듈 인스턴스).
- 현재 27개: 방문 추적 11개(`tracking.test.mjs`), 진화·포만감 16개(`evolution-fullness.test.mjs`).
- 가짜 시계에서 tick은 마지막 tick + 주기 시점에 온다. "15분 뒤" 같은 검사는 다음 tick이 지나도록 여유(+30초)를 둔다.
- 테스트가 실패하면 원인과 수정안을 먼저 설명한다. 기존 동작을 바꾸는 수정은 사용자에게 물어본 뒤 한다.

서비스 워커 콘솔에서 바로 상태를 바꾸는 예:
```js
(await chrome.storage.local.get(['daily','session','pet']))
const { pet } = await chrome.storage.local.get('pet');
await chrome.storage.local.set({ pet: { ...pet, fullness: 51, hungerNotified: false, starvingNotified: false } }); // 배고픔 직전
await chrome.storage.local.set({ pet: { ...pet, form: 'baby', level: 9, exp: 89, lastJudgedLevel: 0, fullness: 100 } }); // 진화 직전
```

## 8. 작업 규칙과 함정

- **범위:** 사용자가 지정한 파일만 고친다. 기존 코드는 유지하고 빠진 부분만 추가한 뒤, 끝나면 "이미 있던 것 / 새로 추가한 것", 수정한 파일, 직접 확인할 테스트 순서를 알려 준다.
- **문서 동기화:** 동작·데이터가 바뀌면 PRD 해당 절과 변경 이력(버전 한 줄)을 갱신한다. 스키마가 바뀌면 PRD 6.3과 AGENTS.md 5장을 함께 고친다.
- **줄바꿈:** 대부분 파일이 CRLF다. Git Bash의 `sed -i`는 파일 전체를 LF로 바꿔 버린다. 여러 줄 수정은 Edit 도구나 `\r\n`을 보존하는 Node 스크립트로 하고, 끝나면 `file`로 CRLF를 확인한다.
- **전역 이름 충돌:** 팝업·content는 classic script라 최상위 함수가 전역에 붙는다. `renderPet` 같은 `sprites.js` 전역 이름을 다시 선언하지 않는다(팝업 함수는 `renderStatus`).
- **키 보호:** API 키, 키가 들어간 URL은 로그·오류·화면·대화에 남기지 않는다. 키 동작 확인이 필요하면 키를 읽어 호출만 하고 결과만 출력하는 스크립트를 쓴다.
- **커밋:**
  - 단계마다 `feat/<단계>` 브랜치를 쓴다. 사용자가 요청할 때만 커밋·push하고, `main`은 요청이 있을 때 fast-forward로 합친다.
  - 커밋 전에 스테이징 목록에 config 관련 파일이 없는지, 키처럼 보이는 문자열이 없는지 확인한다.
  - 이 PC에는 git 사용자 정보가 설정돼 있지 않다. 기존 커밋과 같은 작성자를 `git -c user.name=... -c user.email=...`로 커밋할 때만 지정하고 설정은 바꾸지 않는다.
  - 한 파일에 두 단계 변경이 섞였으면, 앞 단계 부분만 남긴 버전으로 먼저 커밋하고 원본을 복원해 다음 커밋을 만든다. 각 커밋에서 테스트가 통과하는지 확인한다.
  - push 때 나오는 `git-credential-manager ... C:Program` 경고는 자격 증명 저장 실패일 뿐 push는 된다.
- **미리보기 확인:** `file://`은 Playwright에서 막힌다. 스크래치패드의 작은 Node 정적 서버로 띄운다. 루트 경로는 `path.resolve`로 정규화한다(한글 경로·역슬래시).

## 9. 사용자에게 아직 확인할 것

- PRD 12장 결정 기록 #8은 아직 "`chrome.idle` 60초"로 적혀 있다(실제는 일반 5분 / Fast 60초).
- `manifest.json`의 `host_permissions`에 P1 도메인(위키백과, Advice Slip)이 미리 들어 있다(AGENTS 최소 권한 원칙과 다름).
- 일일 요약 대사 30자 규칙 충돌(5장 참고).
- 7일 지난 `daily` 정리 알람이 없어 기록이 계속 쌓인다.
