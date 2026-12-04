// 페이지 플로팅 펫과 말풍선. sprites.js가 먼저 로드되어 self.SPRITES, self.renderPet을 제공한다.
// 스타일은 Shadow Root 내부 <style>로만 넣는다(manifest 전역 css 사용 안 함).
(function () {
  "use strict";

  if (window !== window.top) return;
  if (window.__webAgotchiPetInitialized || document.getElementById("web-agotchi-pet-host")) return;
  if (!self.SPRITES || typeof self.renderPet !== "function") {
    console.error("[Web-agotchi] sprites.js가 로드되지 않아 펫을 그릴 수 없습니다.");
    return;
  }
  window.__webAgotchiPetInitialized = true;

  const { resolvePetForm, isRainyWeather } = self.SPRITES;
  const PET_SIZE = 64; // 16x16 도트 × 4배
  const MARGIN = 16;
  const REACTION_MS = 3000;
  const BUBBLE_MS = 5000;
  const BUBBLE_MAX_LENGTH = 200;
  const CORNERS = ["bottom-right", "bottom-left", "top-right", "top-left"];
  const CLICK_GREETING_GROUPS = ["general", "meal", "night", "dawn", "watch", "study", "trend", "egg"];
  const SITE_CATEGORIES = ["study", "watch", "trend", "community"];
  const FALLBACK_GREETINGS = [
    "심심해?? 놀자, 크앙!!",
    "오늘도 화이팅!! 크앙!!",
    "나랑 같이 놀자!! 크앙!!"
  ];

  const view = { pet: null, weather: null, settings: null };
  let reaction = null; // { expression, until }
  let reactionTimer;
  let bubbleTimer;
  let lastGreeting = "";

  function loadGreetingData() {
    return Promise.all([
      fetch(chrome.runtime.getURL("data/messages.json")),
      fetch(chrome.runtime.getURL("data/categories.json"))
    ]).then(async ([messagesResponse, categoriesResponse]) => {
      if (!messagesResponse.ok || !categoriesResponse.ok) {
        throw new Error("인사말 데이터를 불러오지 못했습니다.");
      }
      const [messages, categories] = await Promise.all([
        messagesResponse.json(),
        categoriesResponse.json()
      ]);
      const greetings = messages?.click;
      if (!greetings || CLICK_GREETING_GROUPS.some((group) => (
        !Array.isArray(greetings[group])
        || greetings[group].length === 0
        || greetings[group].some((line) => typeof line !== "string" || line.trim() === "")
      ))) {
        throw new Error("messages.json의 클릭 대사 목록이 올바르지 않습니다.");
      }
      if (SITE_CATEGORIES.some((category) => (
        !Array.isArray(categories?.[category])
        || categories[category].some((domain) => typeof domain !== "string")
      ))) {
        throw new Error("categories.json의 도메인 목록이 올바르지 않습니다.");
      }
      return { greetings, categories };
    });
  }

  const greetingDataPromise = loadGreetingData().catch((error) => {
    console.error("[Web-agotchi] 클릭 인사말 데이터를 읽지 못했습니다.", error);
    return null;
  });

  const host = document.createElement("div");
  host.id = "web-agotchi-pet-host";
  const shadow = host.attachShadow({ mode: "closed" });
  shadow.innerHTML = `
    <style>
      :host { all: initial; }
      * { box-sizing: border-box; }
      .wrap {
        display: flex;
        flex-direction: column;     /* 아래쪽 모서리: 말풍선이 펫 위 */
        align-items: flex-end;
        gap: 10px;
      }
      .wrap.is-top { flex-direction: column-reverse; } /* 위쪽 모서리: 말풍선이 펫 아래 */
      .wrap.is-left { align-items: flex-start; }

      .pet-box { position: relative; line-height: 0; }
      .pet {
        display: block;
        margin: 0;
        padding: 0;
        border: 0;
        background: none;
        cursor: pointer;
        line-height: 0;
        filter: drop-shadow(0 2px 0 rgba(0, 0, 0, .18));
        animation: wa-float 2.4s ease-in-out infinite;
      }
      .pet:focus-visible { outline: 2px solid #5a3a2a; outline-offset: 2px; }
      .pet svg { display: block; }
      .pet.is-happy { animation: wa-jump .5s ease-out 3; }
      .pet.is-evolving { animation: wa-evolve .6s steps(6) 4; }
      .pet.is-sad { animation: wa-float 5s ease-in-out infinite; }

      .heart {
        position: absolute;
        top: -4px;
        left: 50%;
        width: 14px;
        height: 12px;
        margin-left: -7px;
        z-index: 1; /* 위쪽 모서리에서 아래로 떠오를 때 말풍선 위에 보이도록 */
        pointer-events: none;
        animation: wa-heart 1s ease-out forwards;
      }
      /* 위쪽 모서리: 화면 밖으로 잘리지 않게 하트가 아래로 떠오른다(말풍선과 같은 is-top 기준) */
      .is-top .heart {
        top: auto;
        bottom: -4px;
        animation-name: wa-heart-down;
      }

      .bubble {
        position: relative;
        max-width: 220px;
        margin: 0;
        padding: 8px 10px;
        color: #3b2a25;
        background: #fffaf0;
        border: 3px solid #5a3a2a;
        box-shadow: 3px 3px 0 rgba(90, 58, 42, .35);
        font: 600 13px/1.45 "Galmuri11", "DungGeunMo", "Malgun Gothic", system-ui, sans-serif;
        word-break: keep-all;
        overflow-wrap: anywhere;
        cursor: pointer;
        animation: wa-pop .18s steps(3) both;
      }
      .bubble[hidden] { display: none; }
      .bubble p { margin: 0; }
      /* 계단 모양 꼬리: 펫 쪽을 가리킨다 */
      .bubble::before, .bubble::after {
        position: absolute;
        content: "";
        background: #5a3a2a;
      }
      .bubble::before { width: 9px; height: 4px; bottom: -7px; right: 24px; }
      .bubble::after { width: 4px; height: 4px; bottom: -11px; right: 27px; }
      .is-left .bubble::before { right: auto; left: 24px; }
      .is-left .bubble::after { right: auto; left: 27px; }
      .is-top .bubble::before { bottom: auto; top: -7px; }
      .is-top .bubble::after { bottom: auto; top: -11px; }

      .bubble-link {
        display: inline-block;
        margin-top: 6px;
        padding: 3px 7px;
        color: #fffaf0;
        background: #4f8b3f;
        border: 2px solid #5a3a2a;
        font: inherit;
        font-size: 12px;
        cursor: pointer;
      }
      .bubble-link[hidden] { display: none; }
      .bubble-link:focus-visible { outline: 2px solid #3b2a25; outline-offset: 1px; }

      @keyframes wa-float { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-4px); } }
      @keyframes wa-jump { 0%, 100% { transform: translateY(0); } 40% { transform: translateY(-12px); } }
      @keyframes wa-evolve {
        0%, 100% { transform: translateY(0); opacity: 1; filter: brightness(1); }
        25% { opacity: .15; }
        50% { transform: translateY(-14px); opacity: 1; filter: brightness(1.8); }
        75% { opacity: .15; }
      }
      @keyframes wa-heart { from { opacity: 1; transform: translateY(0); } to { opacity: 0; transform: translateY(-22px); } }
      @keyframes wa-heart-down { from { opacity: 1; transform: translateY(0); } to { opacity: 0; transform: translateY(22px); } }
      @keyframes wa-pop { from { transform: scale(.6); opacity: 0; } to { transform: scale(1); opacity: 1; } }
      @media (prefers-reduced-motion: reduce) {
        .pet, .pet.is-happy, .pet.is-sad, .pet.is-evolving, .heart, .bubble { animation: none; }
      }
    </style>
    <div class="wrap">
      <div class="bubble" role="status" aria-live="polite" hidden>
        <p class="bubble-text"></p>
        <button class="bubble-link" type="button" hidden></button>
      </div>
      <div class="pet-box">
        <button class="pet" type="button" aria-label="Web-agotchi 펫 쓰다듬기"></button>
      </div>
    </div>
  `;
  const wrap = shadow.querySelector(".wrap");
  const petBox = shadow.querySelector(".pet-box");
  const petButton = shadow.querySelector(".pet");
  const bubble = shadow.querySelector(".bubble");
  const bubbleText = shadow.querySelector(".bubble-text");
  const bubbleLink = shadow.querySelector(".bubble-link");

  const HEART_SVG =
    '<svg class="heart" viewBox="0 0 7 6" shape-rendering="crispEdges" aria-hidden="true">' +
    '<path fill="#f5607a" d="M1 0h2v1h1V0h2v1h1v2H6v1H5v1H4v1H3V5H2V4H1V3H0V1h1z"/></svg>';

  // ---------- 상태 판단 ----------

  function isHiddenDomain(hiddenDomains) {
    if (!Array.isArray(hiddenDomains)) return false;
    const hostname = location.hostname.toLowerCase();
    return hiddenDomains.some((domain) => (
      typeof domain === "string" && domain !== "" && (hostname === domain || hostname.endsWith(`.${domain}`))
    ));
  }

  function shouldShow() {
    const { pet, settings } = view;
    return Boolean(pet) && settings?.petVisible !== false
      && !isHiddenDomain(settings?.hiddenDomains) && !document.fullscreenElement;
  }

  function isStarving() {
    return Number.isFinite(view.pet?.fullness) && view.pet.fullness <= 0;
  }

  function currentExpression() {
    if (isStarving()) return "sad"; // 포만감 0%면 회복될 때까지 sad 유지
    if (reaction && reaction.until > Date.now()) return reaction.expression;
    return "normal";
  }

  // ---------- 렌더링 ----------

  function applyPosition(corner) {
    const safeCorner = CORNERS.includes(corner) ? corner : "bottom-right";
    const [vertical, horizontal] = safeCorner.split("-");
    host.style.cssText = [
      "all: initial !important",
      "position: fixed !important",
      "z-index: 2147483647 !important",
      "display: block !important",
      `top: ${vertical === "top" ? `${MARGIN}px` : "auto"} !important`,
      `bottom: ${vertical === "bottom" ? `${MARGIN}px` : "auto"} !important`,
      `left: ${horizontal === "left" ? `${MARGIN}px` : "auto"} !important`,
      `right: ${horizontal === "right" ? `${MARGIN}px` : "auto"} !important`
    ].join("; ");
    wrap.classList.toggle("is-top", vertical === "top");
    wrap.classList.toggle("is-left", horizontal === "left");
  }

  function render() {
    if (!shouldShow()) {
      hideBubble();
      host.remove();
      return;
    }

    const form = resolvePetForm(view.pet);
    const expression = currentExpression();
    const rain = isRainyWeather(view.weather, view.settings);

    try {
      petButton.innerHTML = self.renderPet({ form, expression, rain, size: PET_SIZE });
    } catch (error) {
      console.error("[Web-agotchi] 펫을 그리지 못했습니다.", error);
      host.remove();
      return;
    }
    petButton.classList.toggle("is-sad", expression === "sad");
    if (expression !== "happy") petButton.classList.remove("is-happy");
    applyPosition(view.settings?.petCorner);

    if (!host.isConnected) (document.body || document.documentElement).append(host);
  }

  // ---------- 반응 ----------

  // happy 반응: 아기 이상은 표정 + 점프 + 하트, 알은 renderPet의 좌우 흔들림으로 대신한다.
  // evolve: 진화 연출(깜빡임 + 점프). background가 pet.reaction.effect = "evolve"로 알린다.
  function react(expression, { evolve = false } = {}) {
    reaction = { expression, until: Date.now() + REACTION_MS };
    clearTimeout(reactionTimer);
    reactionTimer = setTimeout(() => {
      reaction = null;
      render();
    }, REACTION_MS);
    render();

    const form = resolvePetForm(view.pet);
    if (expression !== "happy" || form === "egg" || isStarving() || !host.isConnected) return;

    if (evolve) {
      petButton.classList.remove("is-happy", "is-evolving");
      void petButton.offsetWidth;
      petButton.classList.add("is-evolving");
      petButton.addEventListener("animationend", () => petButton.classList.remove("is-evolving"), { once: true });
      setTimeout(() => petButton.classList.remove("is-evolving"), REACTION_MS); // 애니메이션 꺼진 환경 대비
      return;
    }

    petButton.classList.remove("is-happy");
    void petButton.offsetWidth; // 연속 클릭 시 점프 애니메이션을 다시 시작
    petButton.classList.add("is-happy");

    petBox.insertAdjacentHTML("beforeend", HEART_SVG);
    const heart = petBox.lastElementChild;
    heart.addEventListener("animationend", () => heart.remove(), { once: true });
    setTimeout(() => heart.remove(), 1500); // 애니메이션 꺼진 환경 대비
  }

  // ---------- 말풍선 ----------

  function hideBubble() {
    clearTimeout(bubbleTimer);
    bubble.hidden = true;
    bubbleLink.hidden = true;
    delete bubbleLink.dataset.url;
  }

  function parseLink(link) {
    if (link === undefined || link === null || link === "") return null;
    try {
      const url = new URL(link);
      return url.protocol === "https:" || url.protocol === "http:" ? url : null;
    } catch {
      return null;
    }
  }

  /**
   * 펫 옆에 말풍선을 띄운다. 새 말풍선은 기존 것을 덮어쓰고, 5초 뒤 또는 클릭 시 닫힌다.
   * 펫이 보이지 않는 상태(숨김·전체화면 등)면 띄우지 않고 false를 돌려준다(버림).
   */
  function showBubble(text, { link } = {}) {
    if (typeof text !== "string" || text.trim() === "") {
      throw new TypeError("말풍선 문구가 비어 있습니다.");
    }
    if (!host.isConnected || document.fullscreenElement) return false;

    const url = parseLink(link);
    if (link && !url) {
      console.warn("[Web-agotchi] 말풍선 링크가 http(s) 주소가 아니어서 생략합니다.", link);
    }

    bubbleText.textContent = text.trim().slice(0, BUBBLE_MAX_LENGTH);
    if (url) {
      bubbleLink.textContent = `↗ ${url.hostname} 열기`;
      bubbleLink.dataset.url = url.href;
      bubbleLink.hidden = false;
    } else {
      bubbleLink.hidden = true;
      delete bubbleLink.dataset.url;
    }

    // 다시 보여 줄 때 등장 애니메이션 재시작
    bubble.hidden = true;
    void bubble.offsetWidth;
    bubble.hidden = false;

    clearTimeout(bubbleTimer);
    bubbleTimer = setTimeout(hideBubble, BUBBLE_MS);
    return true;
  }

  async function openLink(url) {
    try {
      const response = await chrome.runtime.sendMessage({ type: "OPEN_TAB", url });
      if (!response?.ok) throw new Error(response?.error || "새 탭을 열지 못했습니다.");
      hideBubble();
    } catch (error) {
      console.error("[Web-agotchi] 링크를 열지 못했습니다.", error);
      const reloaded = /context invalidated/i.test(String(error?.message));
      showBubble(reloaded ? "새로고침해 줘!! 크앙!!" : "새 탭을 못 열었어!! 크앙!!");
    }
  }

  function categoryForCurrentSite(categories) {
    const hostname = location.hostname.toLowerCase().replace(/^www\./, "");
    const labels = hostname.split(".");
    for (let index = 0; index < labels.length; index += 1) {
      const candidate = labels.slice(index).join(".");
      for (const category of SITE_CATEGORIES) {
        if (categories[category].includes(candidate)) return category;
      }
    }
    return "etc";
  }

  function chooseClickGreeting(greetings, category, form, hour) {
    const candidates = [...greetings.general];
    let timeGroup = "";
    if ((hour >= 7 && hour <= 9) || (hour >= 11 && hour <= 14) || (hour >= 17 && hour <= 20)) {
      timeGroup = "meal";
    } else if (hour >= 22 && hour <= 23) {
      timeGroup = "night";
    } else if (hour >= 0 && hour <= 5) {
      timeGroup = "dawn";
    }
    if (timeGroup) candidates.push(...greetings[timeGroup]);
    if (["watch", "study", "trend"].includes(category)) candidates.push(...greetings[category]);
    if (form === "egg") candidates.push(...greetings.egg);

    const withoutRepeat = candidates.filter((line) => line !== lastGreeting);
    const pool = withoutRepeat.length > 0 ? withoutRepeat : candidates;
    const greeting = pool[Math.floor(Math.random() * pool.length)];
    if (typeof greeting !== "string") throw new Error("클릭 대사를 고르지 못했습니다.");
    lastGreeting = greeting;
    return greeting;
  }

  function chooseFallbackGreeting() {
    const candidates = FALLBACK_GREETINGS.filter((line) => line !== lastGreeting);
    const pool = candidates.length > 0 ? candidates : FALLBACK_GREETINGS;
    const greeting = pool[Math.floor(Math.random() * pool.length)];
    lastGreeting = greeting;
    return greeting;
  }

  // ---------- 이벤트 ----------

  // Pet clicks are local UI interactions, not background alerts.
  petButton.addEventListener("click", async () => {
    react("happy");
    const data = await greetingDataPromise;
    const greeting = data
      ? chooseClickGreeting(
        data.greetings,
        categoryForCurrentSite(data.categories),
        resolvePetForm(view.pet),
        new Date().getHours()
      )
      : chooseFallbackGreeting();
    showBubble(greeting);
  });

  bubble.addEventListener("click", hideBubble);
  bubbleLink.addEventListener("click", (event) => {
    event.stopPropagation();
    const url = bubbleLink.dataset.url;
    if (url) openLink(url);
  });

  document.addEventListener("fullscreenchange", render);

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type !== "SHOW_BUBBLE") return false;
    try {
      const shown = showBubble(message.text, { link: message.link });
      sendResponse({ ok: true, shown });
    } catch (error) {
      sendResponse({ ok: false, error: error.message });
    }
    return false;
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local") return;
    let changed = false;
    for (const key of ["pet", "weather", "settings"]) {
      if (Object.hasOwn(changes, key)) {
        view[key] = changes[key].newValue ?? null;
        changed = true;
      }
    }

    // 간식주기 등 background가 남긴 pet.reaction이 새로 바뀌면 모든 탭이 함께 반응한다.
    const next = changes.pet?.newValue?.reaction;
    const prev = changes.pet?.oldValue?.reaction;
    const isNewReaction = next && ["happy", "recommend"].includes(next.expression) && Number.isFinite(next.at)
      && next.at !== prev?.at && Date.now() - next.at < REACTION_MS;
    if (isNewReaction) {
      react(next.expression, { evolve: next.effect === "evolve" });
    } else if (changed) {
      render();
    }
  });

  chrome.storage.local.get(["pet", "weather", "settings"])
    .then((stored) => {
      view.pet = stored.pet ?? null;
      view.weather = stored.weather ?? null;
      view.settings = stored.settings ?? null;
      render();
      // 펫을 그린 뒤 알린다: 날짜가 바뀐 뒤 첫 페이지면 background가 어제 요약 말풍선을 보낸다(PRD FR-22)
      chrome.runtime.sendMessage({ type: "PAGE_READY" })
        .catch((error) => console.warn("[Web-agotchi] PAGE_READY를 보내지 못했습니다.", error));
    })
    .catch((error) => {
      console.error("[Web-agotchi] 저장된 펫 상태를 읽지 못했습니다.", error);
    });
})();
