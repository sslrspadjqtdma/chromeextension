# Web-agotchi 개발 지침

이 문서는 프로젝트의 구현·리뷰에서 반드시 지킬 기준이다. 기능 범위와 우선순위는 `PRD.md`를 따른다. 문서와 PRD가 충돌하거나 요구사항이 불분명하면 임의로 범위를 넓히지 말고 사용자에게 확인한다.

## 저장소 상태와 명령

- 현재 저장소에는 PRD, 에이전트 지침, Manifest V3 설정, 기본 팝업 UI와 서비스 워커 뼈대가 있다. `README.md`, `CONTRIBUTING.md`, 패키지 매니페스트, 테스트·린트 설정은 아직 없다.
- 따라서 현재 저장소에서 실행할 수 있는 프로젝트 정의 빌드·테스트·린트 또는 단일 테스트 명령은 없다. 향후 도구 설정이 추가되면 해당 설정에 선언된 명령을 사용한다.

## 시스템 구조와 데이터 흐름

현재 구현은 기본 뼈대 단계이며, 아래 목표 구조는 `PRD.md`를 따른다. 구현 시 각 실행 컨텍스트의 책임을 분리한다.

- 현재 `background.js`는 기본 storage 상태와 팝업의 읽기·간식·초기화 메시지만 처리한다. 목표 구조에서는 탭·창 포커스·idle 이벤트를 처리하고 이전 추적 세션을 정산하며, 펫 성장, 포만감, 날씨·알림, 보조 알람도 관리한다.
- `chrome.storage.local`은 서비스 워커 재시작을 넘어 유지되는 단일 저장소다. 서비스 워커는 저장된 상태를 읽고 갱신하며, 팝업과 콘텐츠 스크립트는 변경을 구독해 화면을 동기화한다.
- `popup.html`/`popup.js`/`popup.css`는 상태·추천·리포트와 팝업 내 설정 UI의 기본 화면을 제공한다. `report.js`는 날짜별 집계와 `summarize(dateKey)`를, `recommender.js`는 프로필 기반 큐레이션을 담당한다.
- `content.js`는 페이지 펫과 말풍선을 Shadow DOM에 표시한다. 현재 콘텐츠 스크립트는 뼈대만 있으며, 모듈이 아니므로 manifest에서 `sprites.js`를 먼저 로드해 `self.SPRITES`를 공유한다.
- 주요 흐름은 `Chrome 이벤트 → background.js의 정산·집계 → chrome.storage.local → popup/content UI`다. 팝업 동작은 확장 메시지로 서비스 워커에 요청하고, 설정 변경과 표시 상태는 storage 변경으로 동기화한다.

## 구성요소 간 관례

- 추적 이벤트에서는 저장된 `session`의 이전 시간을 먼저 정산한 뒤 새 탭·도메인·카테고리 상태를 저장한다. `lastActiveAt`을 포함한 재시작 후 필요한 상태를 메모리에만 두지 않는다.
- 저장 키와 의미는 아래 `chrome.storage.local` 스키마를 공용 계약으로 취급한다. 스키마를 바꾸면 기본값, 모든 읽기·쓰기 지점, 초기화 경로, 직접 연관 문서를 함께 갱신한다.
- 사이트 방문 집계는 도메인만 저장하고, 검색 집계는 검색어만 저장한다. 전체 URL·페이지 내용·입력 키·채팅 내용은 저장하거나 외부로 보내지 않는다.
- 서비스 워커는 `changeInfo.url`과 `changeInfo.title` 변경을 각각 처리한다. SPA에서는 제목 갱신이 URL 변경보다 늦을 수 있으므로 `status === "complete"`에 의존하지 않는다.
- P0 구현을 먼저 완료한다. PRD에서 P1로 지정한 항목은 P0 완료 전 또는 사용자의 명시적 요청 전에는 추가하지 않는다.

## 1. 기술 및 코딩 규칙

- **순수 HTML, CSS, Vanilla JavaScript (ES2022+)만 사용한다.** React/Vue 등의 프레임워크와 Webpack/Vite 등의 외부 빌드 도구·번들러는 추가하지 않는다. 의존성이나 빌드 단계를 새로 도입하지 않는다.
- 브라우저가 직접 실행할 수 있는 파일로 구현하고, 기존 파일 구조와 작은 단위의 책임을 유지한다. 필요하지 않은 추상화나 중복 상태를 만들지 않는다.
- Manifest V3의 확장 API는 `chrome.*` API를 사용한다. 필요한 권한만 `manifest.json`에 선언하고, 기능을 위해 불필요한 호스트 접근 권한이나 개인정보 수집을 추가하지 않는다.
- 입력·메시지·저장 데이터의 형태를 검증하고, 비동기 오류는 적절히 처리해 사용자에게 보이는 기능에서는 실패 상태를 명확히 표현한다. 무관한 예외를 삼키거나 성공처럼 보이게 처리하지 않는다.
- 페이지 제목, URL, 검색어, 사이트 기록은 필요한 최소 정보만 처리한다. 전체 URL, 페이지 본문, 입력한 키, 채팅 내용은 저장하거나 전송하지 않는다.
- 새 기능은 먼저 P0 완성에 필요한지 확인한다. **P0가 모두 완료되기 전에는 P1 기능을 미리 구현하지 않는다.** 특히 P1로 표시된 항목은 사용자가 요청하기 전까지 추가하지 않는다. P2는 이번 버전 범위가 아니다.
- 구현 변경 시 직접 관련된 문서와 호출부를 함께 갱신하고, 변경된 동작을 가장 작은 적절한 검증으로 확인한다.

## 2. 프로젝트 파일 구조

PRD의 기본 구조를 따른다. 기능을 추가할 때 임의로 폴더·빌드 계층을 늘리지 않는다.

```text
web-agotchi/
├── manifest.json
├── config.json                 # 로컬 API 키, Git에 포함하지 않음
├── config.example.json         # 키가 비어 있는 템플릿, Git에 포함
├── background.js               # MV3 모듈 서비스 워커
├── recommender.js              # 관심사 프로필 및 큐레이션 추천
├── report.js                   # 리포트 집계와 summarize(dateKey)
├── popup.html
├── popup.js
├── popup.css
├── content.js                  # 페이지 펫, Shadow DOM, 내부 스타일
├── sprites.js                  # content script용 전역 self.SPRITES
├── data/
│   ├── categories.json
│   ├── curated_sites.json
│   ├── messages.json
│   ├── sensitive_domains.json
│   └── stopwords.json
├── images/
│   ├── icon16.png
│   ├── icon48.png
│   └── icon128.png
└── README.md
```

- 설정은 `options.html`로 분리하지 않는다. 설정 패널은 팝업 안에 둔다.
- `config.json`은 개인 API 키가 들어가는 로컬 파일이며 반드시 `.gitignore`에 포함한다. `config.example.json`에는 실제 키를 넣지 않는다.
- 콘텐츠 스크립트는 ES 모듈로 실행되지 않는다. `sprites.js`를 `content.js`보다 먼저 로드하고 `self.SPRITES`로 데이터를 공유한다.
- `content.css`를 만들거나 manifest의 전역 content-script `css` 항목으로 페이지에 주입하지 않는다.

## 3. Chrome Manifest V3 제약 및 설계

### 서비스 워커와 상태

- `background.js`는 `manifest.json`에서 `"background": { "service_worker": "background.js", "type": "module" }`로 등록한다.
- MV3 서비스 워커는 유휴 상태에서 종료되고 다시 시작될 수 있다. 전역 변수, `setInterval`, 메모리상의 타이머를 영속 상태나 시간 측정의 근거로 삼지 않는다.
- 펫 상태, 추적 세션, 설정, 집계 데이터 등 재시작 후 필요한 **모든 상태와 `lastActiveAt`을 `chrome.storage.local`에 저장**한다. 이벤트 처리 시 최신 저장 상태를 읽고 필요한 변경을 저장한다.
- 체류 시간은 틱 횟수나 실행 중인 타이머로 추정하지 않는다. 활성 탭, 창 포커스, idle 상태 등 관련 이벤트가 생길 때 이전 세션의 경과 시간 `Date.now() - lastActiveAt`을 정산하고 `lastActiveAt`을 현재 시각으로 갱신한다. 팝업 요청 및 `tick` 알람은 현재 탭의 미정산 시간을 보조 정산할 수 있지만, 주 계산 방식은 이벤트 기반이다.
- `chrome.idle`의 입력 상태도 이벤트 기반으로 반영한다. `locked`이면 체류를 중단한다. `idle` 중에는 활성 탭의 `audible === true`인 경우에만 체류를 계속 인정한다. 체류 중단 시 연속 체류 타이머 상태를 초기화한다.
- `chrome.alarms`는 재계산·정리·날씨 갱신 등 보조 작업에 사용한다. 알람이 정확한 실시간 타이머처럼 작동한다고 가정하지 않는다. 포만감은 `lastFullnessCalcAt`과 실제 경과 시간으로 계산하며, 브라우저 종료 시간 제외를 위해 `onStartup`에서 기준 시각을 조정한다.
- 설치 이후의 데이터만 추적한다. 과거 방문 기록을 조회하거나 가져오지 않는다.

### 탭·SPA 추적

- 활성 탭 변경은 `chrome.tabs.onActivated`, 브라우저 포커스 변화는 `chrome.windows.onFocusChanged`, 탭 정보 변경은 `chrome.tabs.onUpdated`에서 처리한다.
- `onUpdated`에서는 `changeInfo.url`을 확인해 페이지 이동·검색을 처리하고, `changeInfo.title`은 제목이 갱신되는 시점의 제목 판정에 사용한다. `status === "complete"`만 기다리지 않는다. 유튜브·치지직 등의 SPA는 새로고침 없이 URL 또는 제목이 바뀔 수 있다.
- URL이 바뀐 이벤트에서는 이전 세션을 먼저 정산한 후 새 페이지의 도메인·카테고리·수집 제외 여부를 반영한다. 제목은 URL보다 늦게 바뀔 수 있으므로 `changeInfo.title`을 별도 변경 이벤트로 처리한다.
- 시크릿 탭, `chrome://`, `chrome-extension://`, 민감 도메인·민감 경로, 사용자가 숨긴 도메인은 수집 대상에서 제외한다. 시크릿 데이터는 저장하지 않는다.
- 검색어는 PRD에 정의된 검색 사이트 및 URL 파라미터에서 검색어만 추출한다. 전체 URL을 저장하지 않는다. 같은 검색어의 5분 내 중복은 한 번으로 처리한다.

### 권한과 리소스 로드

- `manifest.json`에 필요한 최소 권한만 둔다. PRD의 P0 권한은 `storage`, `tabs`, `idle`, `alarms`, `notifications`이다. 외부 API 도메인은 실제 사용하는 경우에만 `host_permissions`로 제한한다.
- **`chrome.history` 권한은 절대 사용하지 않는다.** `history` API 및 설치 이전 기록 조회도 구현하지 않는다.
- `config.json`을 모듈에서 `import`하지 않는다. 선택적 로컬 설정 파일을 모듈 의존성으로 가져오면 파일이 없을 때 서비스 워커 등록 자체가 실패할 수 있다. 다음 방식으로 런타임에 로드한다.

  ```js
  const response = await fetch(chrome.runtime.getURL("config.json"));
  ```

- 설정 파일이 없거나 키가 비어 있는 경우 날씨 API 호출만 건너뛰고, 팝업에 해당 상태(예: 날씨 키 없음/정보 없음)를 표시한다. 날씨 외 기능은 계속 작동해야 한다. 예외 처리는 예상되는 선택 파일 누락에 한정하고, 예상하지 못한 오류를 조용히 숨기지 않는다.
- OpenWeatherMap 이외의 외부 API 연동(예: 위키백과, Advice Slip)은 P1이다. P0 완료 전 또는 사용자의 명시적 요청 전에는 추가하지 않는다. 외부 전송은 PRD의 개인정보 정책을 지킨다.

## 4. 콘텐츠 스크립트와 스타일 격리

- 페이지 펫과 말풍선은 `content.js`에서 Shadow DOM 내부에 렌더링한다.
- 스타일은 Shadow Root 안에 생성한 `<style>` 태그로만 제공한다. manifest의 전역 `content.css`는 선언하지 않는다. Shadow DOM 바깥 페이지 스타일과의 충돌을 막고 호스트 경계에는 필요한 초기화를 적용한다.
- 펫은 최상위 수준의 `z-index`와 설정된 모서리 여백을 사용한다. 전체 화면 상태와 숨김 도메인에서는 표시하지 않는다.
- 페이지와 확장 UI 사이의 상태 동기화는 `chrome.storage.onChanged`를 사용한다. 콘텐츠 스크립트는 필요한 데이터만 메시지로 서비스 워커에 전달한다.
- 페이지 입력 내용을 읽지 않는다. 라이브 채팅 입력 감지는 P1이므로 요청 전 구현하지 않는다.

## 5. `chrome.storage.local` 데이터 스키마

저장 데이터는 로컬 전용이며 아래 최상위 키 구조와 의미를 유지한다. 날짜 버킷 키는 `"YYYY-MM-DD"` 형식이다. 지능·흥미 게이지는 저장하지 않고 최근 7일 `daily` 기록으로 계산한다.

```js
{
  pet: {
    form: "egg" | "baby" | "developer" | "streamer" | "explorer" | "cheerleader",
    level: 0,
    exp: 0,
    fullness: 100,
    hatchVisits: [],             // 부화 전 방문한 서로 다른 도메인
    lastFullnessCalcAt: 0,
    hungerNotified: false,
    starvingNotified: false,
    lastJudgedLevel: 0
    // P1-3에서만 추가: buffUntil, buffCooldownUntil
  },
  daily: {
    "YYYY-MM-DD": {
      sites: {
        "github.com": {
          count: 0,
          dwellMs: 0,
          category: "study",
          lastVisitAt: 0
        }
      },
      searches: { "검색어": 0 },
      titleKeywords: { "키워드": 0 },
      chatCount: 0
    }
  },
  weather: {
    city: "Seoul",
    main: "Rain",
    temp: 4.2,
    fetchedAt: 0
  },
  settings: {
    petVisible: true,
    petCorner: "bottom-right",
    hiddenDomains: [],
    bubbleIntervalMin: 10,
    quietMode: false,
    fastMode: false,
    weatherOverride: "auto"
    // P1-6에서만 추가: petSize, bubbleTypes, stretchIntervalMin,
    // autoRecommendMax, bubbleDurationSec, petPositions
  },
  categoryOverrides: {},        // P1-5
  recommendation: {
    generatedAt: 0,
    basis: "",
    items: []
  },
  bubble: {
    lastShownAt: 0,
    lastSummaryDate: ""
  },
  session: {
    activeTabId: 0,
    domain: "",
    category: "",
    lastActiveAt: 0,
    counting: true,
    streakStartAt: 0,
    idleState: "active",
    audible: false
  }
}
```

- 실제 구현에서는 빈 값·기본값을 일관되게 초기화하고, 읽은 저장 데이터가 예상 구조와 다른 경우 검증 후 안전하게 처리한다. 데이터에 새 필드를 추가해야 하면 기본값, 읽기·쓰기 위치, 초기화 동작을 함께 갱신한다.
- `daily`에는 사이트별 방문 횟수·체류 시간, 검색어, 제목 키워드, P1 채팅 횟수만 기록한다. 7일이 지난 방문·검색·키워드 데이터는 정리하고 펫 레벨·EXP·진화 상태는 유지한다.
- 사이트 레코드에는 전체 URL이나 페이지 본문을 추가하지 않는다. 검색 레코드에는 검색어만 저장한다. 입력 키와 채팅 메시지 내용은 저장하지 않는다.
- 사용자의 초기화 요청은 확인 후 `chrome.storage.local.clear()`를 실행하고, 확장 기능에 필요한 기본 저장 상태를 다시 생성한다.

## 6. P0 범위 및 구현 순서

- P0는 방문 추적과 idle 보정, 검색어 집계, 도메인 카테고리 분류, EXP·레벨·진화, 포만감, 날씨·우산, 큐레이션 추천, 상태/추천/리포트 팝업, 말풍선 기본 규칙, 팝업 설정, 초기화와 Fast Mode다. 정확한 동작은 `PRD.md`를 따른다.
- P0가 지연되면 P1을 시작하지 않는다. P0 안에서도 일정이 위험하면 PRD의 범위 조정 원칙에 따라 핵심 흐름을 우선하고 대체안을 명시한다.
- P1 예시(요청 전 구현 금지): 위키 추천, 오늘의 한마디/Advice Slip, 쓰다듬기 버프, 라이브 채팅 감지·응원단장, 제목 키워드 카테고리 보정, 카테고리 사용자 수정, 고급 말풍선 설정.
- P2 졸업·도감 기능은 이번 버전에 구현하지 않는다.

## 7. 개인정보 및 오류 처리 기준

- 방문·검색·키워드 집계는 `chrome.storage.local`에서만 유지한다. 개발자 서버나 분석 서버로 보내지 않는다.
- 자동 제외 대상은 시크릿 모드, 민감 도메인(예: 금융·정부 서비스), URL에 `login`, `signin`, `checkout`, `payment`가 포함된 페이지, 사용자가 숨긴 사이트다.
- OpenWeatherMap에는 사용자가 선택한 도시 정보만 필요한 범위에서 보낸다. 실패 시 마지막 날씨를 유지하고 오프라인/정보 없음 상태를 표시한다.
- 서비스 워커가 재시작되어도 저장된 시각과 상태로 복구한다. 재시작 자체를 예외적인 데이터 손실로 취급하지 않는다.
- 기능에 필요한 API 실패는 기능별로 격리한다. 예를 들어 날씨 실패가 추적·리포트·성장을 막지 않도록 한다. 오류 상태를 숨기거나 실제로 성공하지 않은 작업을 성공으로 표시하지 않는다.
