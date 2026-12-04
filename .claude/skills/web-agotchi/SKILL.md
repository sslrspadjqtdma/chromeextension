---
name: web-agotchi
description: Web-agotchi(웹서핑으로 키우는 아기 공룡 픽셀 펫, Chrome MV3 확장) 저장소에서 기능을 추가·수정·테스트하거나 커밋할 때 사용한다. 지금까지 구현된 범위, 파일별 책임, 저장 데이터, 핵심 설계 결정, 테스트 방법, 작업 규칙과 함정을 담고 있다.
---

# Web-agotchi 개발 스킬

이 저장소에서 작업하기 전에 **`AGENTS.md`(개발 규칙)와 `PRD.md`(요구사항, 현재 v1.22)를 먼저 읽는다.** 이 문서는 그 둘을 대신하지 않고, 지금까지 만든 내용과 작업하며 정한 결정·함정을 정리한 것이다. 충돌하면 PRD·AGENTS가 우선한다.

## 1. 진행 상황 (2026-12-05 기준)

PRD 10장 일정 기준. `main`에는 P0 기능이 통합되어 있다. 현재 브랜치는 `feat/lcd-ui`이며 추천 카드의 사용자별 매치 점수와 근거 표시를 개선했다.

| 단계 | 상태 | 브랜치 |
|---|---|---|
| 스캐폴드, 팝업 3탭 뼈대 | 완료 | main |
| 도트 스프라이트(아기 공룡) + `renderPet()` | 완료 | feat/baby-dino-sprites |
| 페이지 펫(Shadow DOM, 표정, 말풍선 겉모습) | 완료 | feat/baby-dino-sprites |
| 날씨 API, 도시 선택, 강제 전환, 우산, 펫 말투 규칙 | 완료 | feat/weather |
| 탭·idle 추적, 도메인 분류, 수집 제외, 부화, EXP·레벨 | 완료 | feat/tracking |
| 성향 이름, 모드별 idle 기준, 자동 테스트 | 완료 | feat/tracking |
| 진화 판정, 포만감·간식, 배고픔/굶주림/진화 알림, 알 포만감 유지 | 완료 | feat/tracking → main |
| 검색어 수집(구글·네이버·다음·유튜브·야후·Bing), 리포트 탭, `summarize()`·일일 요약, 7일 보관, 서브도메인 합치기, AI 도구 분류 | 완료 | feat/report |
| 제목 키워드 수집, 관심사 프로필, 큐레이션 추천·캐시·추천 UI | 완료 | feat/recommend |
| 말풍선 간격 규칙(FR-24), 초기화 흐름 | 완료 | feat/p0-polish |
| P0 데모 준비: 권한 최소화, 5분 Fast Mode 확인 | 완료 | feat/demo-prep |
| LCD 팝업 스타일과 추천 매치 점수·근거 UI | 완료 | feat/lcd-ui |
| 리포트 카테고리 무늬·퍼센트 범례·최소 표시 폭 | 완료 | feat/lcd-ui |
| 페이지 펫 클릭 인사말: 시간대·사이트·알 상태별 대사, iframe 중복 방지·비동기 로드 대기·실패 fallback | 완료 | feat/lcd-ui |
| **README** | **다음 단계** | — |

아직 없는 것: `README.md`. 추천 정렬은 원 가중 Jaccard 점수로 유지하고, 화면 점수는 사용자 프로필의 이상적 매치 점수에 대한 비율로 정규화한다. 기존 추천 캐시는 `matchScore`가 없을 수 있으므로 팝업은 캐시 내 최고 원 유사도 기준의 정규화 점수를 임시 표시한다. 리포트 카테고리 막대와 범례는 같은 무늬를 쓴다: 공부=단색, 시청=점무늬, 트렌드=체커, 커뮤니티=세로 줄무늬, 기타=빈 배경. 범례는 0% 항목을 숨기고 정수 퍼센트를 표시하며, 막대는 비영 항목을 최소 2% 폭(무늬 한 칸과 2px 구분선이 보이는 크기)으로 표시하도록 비율을 재분배한다. 현재 전체 자동 테스트 66개 통과. `host_permissions`는 OpenWeatherMap만 남겼고, 위키백과·Advice Slip 권한은 미구현 P1이므로 제거했다. 일반/Fast idle 기준 문서 불일치도 각각 300초/60초로 정정했다. 자동 말풍선은 `bubble.lastShownAt`을 공유하며 설정 간격 안이면 재전송 없이 버린다. 진화·굶주림·버튼 요약은 간격 예외이고, 조용히 모드의 비 시작은 알림으로 대체한다. 페이지 펫 클릭은 quiet mode 설정과 관계없이 페이지 말풍선으로 직접 표시하고 Chrome 알림을 만들지 않는다. Fast Mode 포만감은 90초마다 5% 감소하므로 5분 데모에서 배고픔·굶주림을 확인할 때는 서비스 워커 콘솔에서 포만감과 `lastFullnessCalcAt`을 사전 설정한다. P1(위키, 한마디, 쓰다듬기 버프, 채팅·응원단장, 제목 보정, 리포트 카테고리 수정, 검색어 개별 삭제, 고급 말풍선 설정, 팝업 진화 축하 연출)과 P2는 요청 전에는 만들지 않는다.
페이지 펫 클릭 인사말은 `data/messages.json`의 대사를 content.js에서 로드하고, `data/categories.json`의 현재 hostname 매칭으로 watch/study/trend 문맥을 결정한다. 두 JSON은 manifest `web_accessible_resources`에 `<all_urls>` 매치로 등록한다. 클릭은 데이터 로드 완료를 기다리고, 로드가 실패한 경우에만 content.js의 다양한 fallback 대사를 쓴다. 페이지 클릭은 `quietMode`와 관계없이 직접 말풍선으로 표시하며, `PET_CLICKED` 메시지나 `chrome.notifications`/`announce()`를 사용하지 않는다. 페이지 펫은 최상위 프레임에 한 번만 추가한다.

## 2. 파일별 책임

| 파일 | 역할 |
|---|---|
| `manifest.json` | MV3. 권한 `storage, tabs, idle, alarms, notifications`. `background.js`는 `type: module`. content script는 `sprites.js` → `content.js` 순서. `data/messages.json`, `data/categories.json`은 content script fetch를 위해 `web_accessible_resources`로 공개. 아이콘 16/48/128 |
| `background.js` | 서비스 워커. 날씨, 방문 추적·체류 정산, 분류·제외, 검색어·제목 키워드, EXP·부화·진화, 포만감, 알림, 일일 요약, 큐레이션 추천·캐시, 7일 정리, 메시지 처리 |
| `recommender.js` | 제목 토큰화, 최근 7일 관심사 프로필, 가중 Jaccard 큐레이션 추천 |
| `report.js` | 전역 `self.WebagotchiReport`. `summarize(dateKey)`(비동기, storage·데이터 파일을 직접 읽음), 순수 함수 `buildSummary()`, `formatDuration`, `siteKey`/`registrableDomain`, `displayName`, `aggregateDay`, `loadReportData`(messages·names·knownDomains 캐시). background와 popup이 같이 쓴다 |
| `sprites.js` | 전역 `self.SPRITES`, `self.renderPet()`. 16x16 레이어(몸통 + 눈 4~6행 + 액세서리), 비 오면 20x20 캔버스 + 우산. `resolvePetForm(pet)`, `isRainyWeather(weather, settings)`, `formLabels` |
| `content.js` | 최상위 프레임에서만 펫을 만들고 실행 중복·기존 호스트를 검사한다. Shadow DOM(closed), 내부 `<style>`만. `data/messages.json`·`data/categories.json`을 fetch해 클릭 대사를 시간대·현재 hostname 카테고리·알 상태 후보에서 무작위 선택하고 직전 대사를 피한다. 클릭은 데이터 로드 완료를 기다리며 로드 실패에만 로컬 fallback을 사용한다. 클릭은 `happy` 3초 반응과 페이지 말풍선만 사용하며 알림 API/백그라운드 메시지는 호출하지 않는다. 전체화면이면 말풍선 응답 `shown:false`; 링크 오류 대사도 말투 규칙 준수 |
| `popup.html/js/css` | 상태/추천/리포트 탭 + 설정 패널. 리포트 카테고리 막대/범례는 동일한 구별 무늬를 쓰고, 0% 항목은 숨기며 비영 막대는 최소 2% 폭과 2px 구분선을 보장한다. 첫 실행·초기화 후 도시 선택 화면. `petVisible`, `petCorner`, `hiddenDomains`, `bubbleIntervalMin`, `quietMode`, 도시, `fastMode`, `weatherOverride`를 즉시 저장하고 storage 변경으로 동기화. 초기화는 확인 모달 → `RESET` → storage clear 및 기본값 재생성 |
| `data/categories.json` | `{ study, watch, trend, community: [도메인], names: { 도메인: 표시 이름 } }`. study에 AI 도구 포함 |
| `data/sensitive_domains.json` | `{ domains:[] }` 은행·증권·카드·간편결제·`gov.kr`·`go.kr` |
| `data/curated_sites.json` | 카테고리별 큐레이션 사이트·태그·추천 사유 |
| `data/stopwords.json` | 제목 키워드 불용어와 사이트명 |
| `data/messages.json` | `click.{general, meal, night, dawn, watch, study, trend, egg}` 페이지 펫 클릭 인사말과 `summary.{dayLabels, withSearch, withSearchOnce, withoutSearch, withoutSearchFirst, verbs, comments, empty}` 요약 템플릿 |
| `sprite-preview.html` | 형태 6 × 표정 4 × 맑음/비 48칸 미리보기(개발용) |
| `tests/` | Node 내장 `node:test` 자동 테스트 |
| `tests/content.test.mjs` | VM의 최소 DOM mock으로 content script의 fullscreen 거부, 문맥 인사말 선택, 로딩 및 fallback, 중복 렌더링을 검증 |
| `config.json` | 로컬 OpenWeatherMap 키. `.gitignore`의 `config.json*`로 제외. **읽거나 출력하지 않는다** |

## 3. 저장 데이터 (AGENTS.md 5장 + 추가된 의미)

- `pet.exp`: **부화 후 누적 EXP**. `level = 1 + floor(exp / 10)`. 부화 전에는 쌓지 않는다.
- `pet.hatchVisits`: 부화 전 방문한 서로 다른 비-`etc` 사이트 키. 3곳이면 부화.
- `pet.lastJudgedLevel`: 진화를 판정한 10의 배수(10, 20, …).
- `pet.reaction`: `{ expression: "happy", at, effect? }`. 모든 탭이 `storage.onChanged`로 감지해 3초간 반응. 진화는 `effect: "evolve"`.
- `weather`: `{ city, main, description, temp, fetchedAt, status }`. `city`는 영문, 기본 `""`. `status`: `"" | ok | no_key | config_error | invalid_key | offline | rate_limited | error`.
- `daily["YYYY-MM-DD"]`(**로컬 날짜**): `sites[사이트 키] = { count, dwellMs, category, lastVisitAt }`, `searches[검색어] = 횟수`. 오늘 포함 최근 7일만 보관. 전체 URL은 저장하지 않고, 제외 페이지는 도메인 이름도 저장하지 않는다.
- **사이트 키**(`report.js`의 `siteKey`): 도메인 사전 항목과 맞으면 가장 구체적인 항목(`m.youtube.com` → `youtube.com`, `chzzk.naver.com`은 그대로), 없으면 등록 도메인(`search.yahoo.com` → `yahoo.com`, `news.example.co.kr` → `example.co.kr`). 예전 방식으로 따로 저장된 기록은 리포트·요약에서 `aggregateDay(record, { knownDomains })`로 합쳐 보여 준다(저장값은 그대로).
- `session`: 매 이벤트마다 저장. `lastActiveAt`은 직전 정산 시각이자 포만감 상한 기준. `recentSearches`: 검색어 → 마지막 **집계** 시각(5분 중복 판정, 지난 항목 정리).
- `bubble.lastShownAt`: 마지막으로 실제 표시한 말풍선 시각. 자동 말풍선은 `bubbleIntervalMin`을 공유하며 버튼 요약도 표시 성공 시 갱신한다.
- `bubble.lastSummaryDate`: 자동 요약을 표시·조용히 모드 알림·간격 폐기 처리했거나 어제 기록이 없었던 날짜.

## 4. 핵심 설계 결정

**서비스 워커와 상태**
- 모든 상태는 `chrome.storage.local`. 메모리에는 작업 큐(`enqueue`)와 고정 데이터 캐시뿐이다.
- storage를 읽고-고치고-쓰는 작업(정산, 간식, 초기화, 반응 저장, 일일 요약, 정리)은 `enqueue()`로 한 줄로 세운다. 새 쓰기 작업도 반드시 큐를 거친다.
- `storage.onChanged` 처리에서 "변경 후" 값은 **그 이벤트의 `newValue`** 로 판단한다(현재 값을 다시 읽으면 늦게 처리된 이벤트가 중복 동작한다).

**체류 정산 (`syncSession`)**
- 순서: 포만감 감소 → 이전 상태 정산 → 연속 체류 보너스 → 현재 탭·포커스·idle → 연속 타이머 → 방문·EXP·부화 → 검색어 → 진화 판정 → 저장 → 알림.
- 이벤트: `tabs.onActivated`, `tabs.onUpdated`(`changeInfo.url`·`audible`, `status`는 기다리지 않음), `windows.onFocusChanged`, `idle.onStateChanged`, `tick` 알람, `SETTLE_NOW`.
- 방문 1회: 활성 탭 URL 변경(SPA 포함) 또는 다른 사이트 탭으로 전환·복귀. 같은 사이트 탭 전환과 새로고침은 아님.
- 세는 조건: 창 포커스 + 수집 대상 + (`active` 또는 `idle`이면서 `audible`). `locked`는 무조건 중단. 멈추면 `streakStartAt = 0`.
- 연속 체류 타이머는 탭 전환(같은 카테고리여도)·카테고리 변경·세기 재개 시 초기화.
- 한 번 정산 최대 15분. `onStartup`(reason `startup`)은 꺼져 있던 시간을 정산하지 않고, `onInstalled`(reason `installed`, 확장 새로고침 포함)는 정상 정산한다.
- idle 기준: 일반 300초, Fast 60초. Fast Mode 전환 시 바로 다시 설정하고 재정산.

**분류·제외**
- 분류: `www.` 제거 후 호스트 → 상위 도메인 순으로 사전을 찾아 가장 구체적인 항목. 없으면 `etc`(기록하지만 EXP·성향 제외). 기록 키는 3장의 사이트 키.
- 제외: 시크릿, http(s)가 아닌 페이지, 민감 도메인(상위 매칭), URL에 `login|signin|checkout|payment`(검색어 안에 들어 있어도 제외됨), 숨긴 사이트(상위 매칭).

**검색어**
- 활성 탭 URL 변경에서만 추출. 구글 `google.com|google.co.kr` `/search` `q`, 네이버 `search.naver.com` `query`, 다음 `search.daum.net` `q`, 유튜브 `youtube.com/results` `search_query`, 야후 `search.yahoo.com/search` `p`, Bing `bing.com/search` `q`(모바일 호스트 일부 포함).
- 공백 정리·영문 소문자·최대 100자. 같은 검색어 5분 안은 1회(마지막 집계 시각 기준). 제외 규칙은 방문과 동일.

**성장**
- EXP: 신규 방문 +2 / Fast +20(같은 사이트 30분 안 재방문 제외, 어제 기록도 확인), 연속 체류 10분 +3 / Fast 1분 +30 반복. `etc`와 포만감 0%는 지급 안 함.
- 부화: 서로 다른 비-`etc` 사이트 3곳 → `baby`, Lv.1, exp 0, 포만감 100%, `lastFullnessCalcAt` = 부화 시각.
- 진화: 레벨이 10의 배수를 처음 넘을 때 1회. 최근 7일 체류로 `EVOLUTION_RULES`를 위에서부터 적용(developer: 지능 ≥ 흥미 → streamer: watch ≥ trend → explorer). 응원단장(P1-4)은 developer와 streamer 사이에 한 줄 추가. 형태가 같으면 조용히 유지.
- 성향 이름(팝업): 진화 전 "아직 몰라요" / "공부 쪽이야"(지능 ≥ 60%) / "놀이 쪽이야"(흥미 ≥ 60%) / "반반이야", 진화 후 형태 이름.

**포만감**
- `lastFullnessCalcAt` 기준 경과 시간으로 일반 15분 / Fast 90초마다 -5%. 알(Lv.0)은 줄지 않고 알림·말풍선도 없음.
- 직전 정산 이후 tick 주기 × 3을 넘는 공백은 관측 못 한 시간으로 보고 뺀다. **상한을 전체 경과 시간에 걸면 일반 모드에서 영영 줄지 않는다**(실제로 났던 버그).
- 50% 이하·0%에서 알림 + 말풍선 각 1회. 간식은 감소분을 먼저 반영한 뒤 +15%, 50% 초과일 때만 플래그 초기화.

**날씨**
- `config.json`은 `fetch(chrome.runtime.getURL("config.json"))`로 읽는다(**import 금지**). 없거나 비면 `no_key`, JSON 오류는 `config_error`(오류 메시지를 그대로 로그하지 않음).
- 호출: 설치·시작 1회, `weather` 알람 30분, 도시 변경 즉시. 429면 다음 알람까지 대기. 응답 중 도시가 바뀌면 결과 버림.
- 우산: Fast Mode 강제 "비"면 데이터 없이도 표시. 자동이면 `fetchedAt > 0`인 실제 날씨가 비일 때만. 비 시작 말풍선은 비가 아니었다가 비가 될 때만.
- 자동 비 시작 말풍선은 공통 최소 간격을 따르며, quiet mode에서는 `web-agotchi-rain` 알림으로 대체한다.

**리포트·일일 요약**
- 리포트 한 줄: "오늘 웹서핑 ○ · 가장 오래 머문 곳 ○○"(체류 시간 1위, 요약과 같은 기준). 사이트 Top 5는 체류 시간 순(같으면 방문 횟수), 이름은 `names`(상위 도메인으로도 찾음).
- 시간 표시: "2시간 5분", "2시간", "12분", 1분 미만은 "1분 미만".
- `summarize(dateKey)`: 가장 오래 머문 사이트 + 1위 검색어(1회면 "검색했네", 없으면 1위 사이트 카테고리의 뒷반응). 동사·뒷반응 모두 1위 사이트 카테고리 기준(PRD v1.14). "오늘은/어제는/11월 30일에는". 을/를 자동. 60자를 넘으면 검색어를 "…"로 줄이고, 검색어가 없으면 뒷반응 문장을 먼저 뺀 뒤 그래도 넘으면 사이트 이름을 "…"로 줄임. 기록 없으면 `null`.
- 자동 요약: content가 펫을 그린 뒤 `PAGE_READY` → 활성 탭이고 `lastSummaryDate !== 오늘`이면 어제 요약. 실제 표시 실패(전체화면·펫 숨김·content script 없음)는 다음 페이지에서 재시도하지만, 최소 간격에 걸려 버린 요약은 그날 재시도하지 않는다. 어제 기록이 없거나 조용히 모드 알림을 보낸 경우도 날짜를 갱신한다.
- FR-24: 성공적으로 표시한 자동 말풍선과 버튼 요약은 `bubble.lastShownAt`을 갱신한다. 자동 말풍선은 `bubbleIntervalMin`을 공유하며, 표시 실패한 요약만 재시도한다.
- [오늘 요약 듣기](`PLAY_SUMMARY`): 정산 후 활성 탭 말풍선. 펫이 없는 페이지면 `{ shown: false, text }`로 팝업이 직접 표시. 기록이 없으면 `summary.empty`.
- 7일 보관: `cleanup` 알람 24시간 + 설치·브라우저 시작 때 1회. 오늘 포함 최근 7일만 남김. 펫은 건드리지 않음.

**알림·말풍선**
- `announce({ notificationId, text, tabId, settings, reaction })`가 부화·진화·배고픔·굶주림 공통 처리. 자동 말풍선은 최소 간격을 따르고, 진화·굶주림은 우회한다. `PLAY_SUMMARY`도 버튼 요청이므로 간격을 우회한다.
- quiet mode에서는 자동 말풍선을 띄우지 않고 알림을 보낸다. 일일 요약·배고픔·진화·굶주림은 기존 알림 처리, 비 시작은 `web-agotchi-rain` 알림으로 대체한다. 사이트탐색은 FR-20에 따라 `recommend` 반응만 표시하고 말풍선은 띄우지 않는다.
- 알림 아이콘은 `images/icon128.png`.


## 5. 펫 대사 (AGENTS.md 8장 말투 규칙)

친근한 반말 + 끝에 "크앙", 느낌표·물음표는 2~3개씩, 이모지 없음, 30자 이내. **예외: 일일 요약 말풍선만 60자·두 문장까지.** 버튼·배지 아이콘·오류 안내는 규칙과 무관.

| 상황 | 대사 |
|---|---|
| 부화 | 알에서 나왔어!! 반가워, 크앙!!! |
| 진화 | 공부를 열심히 해서 개발자가 됐어!! 크앙!!! / 영상을 많이 봐서 스트리머가 됐어!! 크앙!!! / 여기저기 구경해서 탐험가가 됐어!! 크앙!!! |
| 배고픔 / 굶주림 | 배고파!! 간식 줘, 크앙!! / 배고파서 힘이 없어... 크앙!! |
| 비 시작 | 비 온다!! 우산 챙겨, 크앙!!! |
| 펫 클릭 - 일반 | 심심해?? 놀자, 크앙!! / 오늘도 화이팅!! 크앙!! |
| 펫 클릭 - 식사 시간 (07–09, 11–14, 17–20) | 밥 먹었어?? 크앙!! / 맛있는 거 먹었어?? 크앙!! |
| 펫 클릭 - 밤 (22–23) / 새벽 (00–05) | 이제 자야지!! 크앙!! / 왜 안 자고 있어?? 크앙!! |
| 펫 클릭 - 사이트 `watch` / `study` / `trend` | 재밌어?? 크앙!! / 집중 잘 돼?? 크앙!! / 구경 재밌어?? 크앙!! |
| 펫 클릭 - 알 | 꿈틀꿈틀... 곧 나올래, 크앙!! |
| 펫 클릭 동작 | 일반 대사에 해당 시간대·사이트 대사를 더해 무작위 선택하고, 알 상태면 알 대사도 후보에 추가한다. 바로 앞 대사는 반복하지 않으며 `happy` 반응은 3초간 유지한다. P1 쓰다듬기 버프·삐짐은 포함하지 않는다. |
| 간식(팝업) | 냠냠 맛있어!! 포만감 +15%, 크앙!!! |
| 링크 열기 오류 | 새로고침해 줘!! 크앙!! / 새 탭을 못 열었어!! 크앙!! |
| 일일 요약 (검색 있음) | 어제는 GitHub에서 2시간 공부했어!! 'react'를 5번이나 검색했어, 크앙!! |
| 일일 요약 `study` | 어제는 GitHub에서 2시간 공부했어!! 대단한걸, 크앙!! |
| 일일 요약 `watch` | 어제는 유튜브에서 1시간 봤어!! 재밌었겠다, 크앙!! |
| 일일 요약 `trend` | 어제는 쿠팡에서 20분 구경했어!! 좋은 거 찾았어?? 크앙!! |
| 일일 요약 `community` | 어제는 에펨코리아에서 30분 수다 떨었어!! 재밌는 얘기 많았어?? 크앙!! |
| 일일 요약 `etc` | 어제는 구글에서 10분 돌아다녔어!! 바빴구나, 크앙!! |
| 리포트 빈 상태 | 아직 오늘의 기록이 없어. 크앙!! |

## 6. 메시지

| 방향 | 타입 | 상태 |
|---|---|---|
| popup → bg | `GET_STATE`, `SETTLE_NOW`, `FEED`, `RESET` | 구현 |
| popup → bg | `PLAY_SUMMARY` → `{ ok, text, shown }` | 구현 |
| popup → bg | `RECOMMEND` | 구현: 추천 계산·캐시·3초 `recommend` 반응 |
| content → bg | `OPEN_TAB`(http/https만), `PAGE_READY` → `{ ok, shown }` | 구현 |
| content → bg | `PET_CLICKED`, `CHAT_SENT`(P1) | 미구현 |
| bg → content | `SHOW_BUBBLE { text, link? }` → `{ ok, shown }` | 구현 |

## 7. 테스트

```
node --test tests/
```
- Node 22 이상 필요. 루트에 `package.json`이 없어 Node의 ES 모듈 자동 감지로 실제 `background.js`(와 `sprites.js`, `report.js`)를 불러온다. **루트에 `package.json`을 만들지 않는다.**
- `tests/helpers/fake-chrome.mjs`: 가짜 `storage/tabs/windows/idle/alarms/notifications/runtime`과 가짜 시계.
  - `env.stay(ms, { active })`: 10초씩 진행하며 tick과 idle(설정된 초 동안 입력 없음)을 흉내 낸다.
  - `env.restartServiceWorker()`: storage는 유지하고 새 모듈 인스턴스로 다시 불러온다.
  - `env.sendMessage(message, sender)`: 팝업·content 메시지. content 메시지는 `{ tab }`을 sender로 넘긴다.
  - `env.bubbleShown`: `false`면 말풍선 표시 실패, `"missing"`이면 content script 없음.
  - `content.test.mjs`: VM mock에서 실제 `content.js` 메시지 핸들러를 실행해 fullscreen 거부를 검증한다.
  - 테스트 안에서는 `globalThis.WebagotchiReport`로 report.js 함수를 직접 쓸 수 있다.
- 전체 자동 테스트는 `node --test tests/*.test.mjs`로 실행한다. `content.test.mjs`는 fullscreen 거부, greeting resource 선언·로드, 시간대별 선택(0~23시), 사이트·알 상태별 선택, 반복 클릭의 대사 다양성, quiet mode에서도 알림 없이 페이지 말풍선으로 표시, 데이터 로딩 대기·실패 fallback, iframe 및 중복 실행 방지를 확인한다.
- 가짜 시계에서 tick은 마지막 tick + 주기 시점에 온다. "15분 뒤" 같은 검사는 다음 tick이 지나도록 여유(+30초)를 둔다. 정렬 기대값은 동점 처리 규칙까지 맞춘다.
- 테스트가 실패하면 원인(코드 버그인지 테스트 기대값 문제인지)을 먼저 설명한다. 기존 동작을 바꾸는 수정은 사용자에게 물어본 뒤 한다.

서비스 워커 콘솔에서 바로 상태를 바꾸는 예:
```js
(await chrome.storage.local.get(['daily','session','pet','bubble']))
const { pet } = await chrome.storage.local.get('pet');
await chrome.storage.local.set({ pet: { ...pet, fullness: 51, hungerNotified: false, starvingNotified: false } }); // 배고픔 직전
await chrome.storage.local.set({ pet: { ...pet, form: 'baby', level: 9, exp: 89, lastJudgedLevel: 0, fullness: 100 } }); // 진화 직전

const dk = (daysAgo) => { const d = new Date(Date.now() - daysAgo * 864e5); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
const { daily = {} } = await chrome.storage.local.get('daily');
daily[dk(1)] = { sites: { 'github.com': { count: 12, dwellMs: 2 * 3600e3, category: 'study', lastVisitAt: 0 } }, searches: { react: 5 }, titleKeywords: {}, chatCount: 0 };
await chrome.storage.local.set({ daily });                                              // 어제 가짜 기록
const { bubble = {} } = await chrome.storage.local.get('bubble');
await chrome.storage.local.set({ bubble: { ...bubble, lastSummaryDate: dk(1) } });      // 다음 페이지에서 어제 요약
chrome.alarms.create('cleanup', { when: Date.now() + 1000, periodInMinutes: 1440 });    // 정리 알람 1초 뒤 실행
```

## 8. 작업 규칙과 함정

- **범위:** 사용자가 지정한 파일만 고친다. 기존 코드는 유지하고 빠진 부분만 추가한 뒤, 끝나면 "이미 있던 것 / 새로 추가한 것", 수정한 파일, 직접 확인할 테스트 순서(필요하면 콘솔 명령)를 알려 준다.
- **문서 동기화:** 동작·데이터가 바뀌면 PRD 해당 절과 변경 이력(버전 한 줄)을 갱신한다. 스키마나 키 의미가 바뀌면 PRD 6.3과 AGENTS.md 5장을 함께 고친다. 큰 단계가 끝나면 이 SKILL.md도 갱신한다.
- **요구가 기존 규칙과 충돌하면** 그대로 따르지 말고 충돌을 짚은 뒤 안전한 해석을 제안한다(예: "서브도메인은 상위 도메인으로 합치기"를 그대로 하면 `chzzk.naver.com`이 `naver.com`에 섞여서, 사전 항목 우선 규칙으로 정함).
- **줄바꿈:** 대부분 파일이 CRLF다(`data/*.json`, `report.js`, 테스트 파일은 LF). Git Bash의 `sed -i`는 파일 전체를 LF로 바꿔 버린다. 여러 줄 수정은 Edit 도구나 줄바꿈을 보존하는 Node 스크립트로 하고, 끝나면 `file`로 확인한다.
- **전역 이름 충돌:** 팝업·content는 classic script라 최상위 함수가 전역에 붙는다. `renderPet` 같은 공유 전역 이름을 다시 선언하지 않는다(팝업 함수는 `renderStatus`). report.js 함수는 `Report.` 네임스페이스로 쓴다.
- **팝업 레이아웃:** 팝업은 고정 높이(560px)다. 긴 탭은 내용 영역만 스크롤하고, 버튼은 스크롤 영역 밖에 둔다(sticky 버튼은 카드를 가렸음).
- **키 보호:** API 키, 키가 들어간 URL은 로그·오류·화면·대화에 남기지 않는다. 키 동작 확인이 필요하면 키를 읽어 호출만 하고 결과만 출력하는 스크립트를 쓴다.
- **커밋:**
  - 단계마다 `feat/<단계>` 브랜치를 쓴다. 사용자가 요청할 때만 커밋·push하고, `main`은 요청이 있을 때 fast-forward로 합친다.
  - 커밋 전에 스테이징 목록에 config 관련 파일이 없는지, 키처럼 보이는 문자열이 없는지 확인하고 결과를 알린다.
  - 이 PC에는 git 사용자 정보가 설정돼 있지 않다. 기존 커밋과 같은 작성자를 `git -c user.name=... -c user.email=...`로 커밋할 때만 지정하고 설정은 바꾸지 않는다.
  - 한 파일에 두 단계 변경이 섞였으면, 앞 단계 부분만 남긴 버전으로 먼저 커밋하고 원본을 복원해 다음 커밋을 만든다. 각 커밋에서 테스트가 통과하는지 확인한다.
  - push 때 나오는 `git-credential-manager ... C:Program` 경고는 자격 증명 저장 실패일 뿐 push는 된다.
- **미리보기 확인:** `file://`은 Playwright에서 막힌다. 스크래치패드의 작은 Node 정적 서버로 띄운다(루트 경로는 `path.resolve`로 정규화). 팝업은 확장 API가 없으면 로컬 상태로 동작하므로 `mergeState({...})`로 데이터를 넣어 확인할 수 있다.
- **SKILL.md 갱신(사용자 요청, 2026-12-05부터):** 기능 수정·추가를 마칠 때마다 이 SKILL.md의 진행 상황·파일 책임·설계 결정·테스트·함정 중 해당 부분을 같이 갱신한다.

## 9. 사용자에게 아직 확인할 것

- 해결됨: PRD 12장 결정 기록 #8을 실제 idle 기준(일반 300초 / Fast 60초)으로 수정했다.
- 해결됨: `manifest.json`의 `host_permissions`에서 P1 위키백과·Advice Slip 도메인을 제거했다. P0에서는 날씨 API만 허용한다.
- 검색어 URL에 `login|signin|checkout|payment`가 들어가면(예: "payment api" 검색) 페이지 전체가 수집 제외되어 검색어도 기록되지 않는다.
- 야후 지역 도메인(`kr.search.yahoo.com` 등)은 검색어 추출 대상이 아니다(요청 범위가 `search.yahoo.com`).
