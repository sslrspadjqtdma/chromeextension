// 페이지 플로팅 펫. sprites.js가 먼저 로드되어 self.SPRITES, self.renderPet을 제공한다.
// 스타일은 Shadow Root 내부 <style>로만 넣는다(manifest 전역 css 사용 안 함).
(function () {
  "use strict";

  if (window.top !== window || document.getElementById("web-agotchi-pet-host")) return;
  if (!self.SPRITES || typeof self.renderPet !== "function") {
    console.error("[Web-agotchi] sprites.js가 로드되지 않아 펫을 그릴 수 없습니다.");
    return;
  }

  const { resolvePetForm, isRainyWeather } = self.SPRITES;
  const PET_SIZE = 64; // 16x16 도트 × 4배
  const MARGIN = 16;
  const EXPRESSION_HOLD_MS = 3000;
  const CORNERS = {
    "bottom-right": { bottom: MARGIN, right: MARGIN },
    "bottom-left": { bottom: MARGIN, left: MARGIN },
    "top-right": { top: MARGIN, right: MARGIN },
    "top-left": { top: MARGIN, left: MARGIN }
  };

  const view = { pet: null, weather: null, settings: null };
  let transientExpression = null;
  let expressionTimer;

  const host = document.createElement("div");
  host.id = "web-agotchi-pet-host";
  const shadow = host.attachShadow({ mode: "closed" });
  shadow.innerHTML = `
    <style>
      :host { all: initial; }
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
      .pet.is-happy { animation: wa-jump .45s ease-out 3; }
      .pet.is-sad { animation: wa-float 4.8s ease-in-out infinite; }
      @keyframes wa-float { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-3px); } }
      @keyframes wa-jump { 0%, 100% { transform: translateY(0); } 40% { transform: translateY(-10px); } }
      @media (prefers-reduced-motion: reduce) { .pet, .pet.is-happy, .pet.is-sad { animation: none; } }
    </style>
    <button class="pet" type="button" aria-label="Web-agotchi 펫"></button>
  `;
  const button = shadow.querySelector(".pet");

  function isHiddenDomain(hiddenDomains) {
    if (!Array.isArray(hiddenDomains)) return false;
    const hostname = location.hostname.toLowerCase();
    return hiddenDomains.some((domain) => (
      typeof domain === "string" && (hostname === domain || hostname.endsWith(`.${domain}`))
    ));
  }

  function applyPosition(corner) {
    const position = CORNERS[corner] || CORNERS["bottom-right"];
    const parts = [
      "all: initial !important",
      "position: fixed !important",
      "z-index: 2147483647 !important",
      "display: block !important"
    ];
    for (const side of ["top", "right", "bottom", "left"]) {
      parts.push(`${side}: ${Object.hasOwn(position, side) ? `${position[side]}px` : "auto"} !important`);
    }
    host.style.cssText = parts.join("; ");
  }

  function render() {
    const { pet, weather, settings } = view;
    const visible = Boolean(pet) && settings?.petVisible !== false
      && !isHiddenDomain(settings?.hiddenDomains) && !document.fullscreenElement;

    if (!visible) {
      host.remove();
      return;
    }

    const form = resolvePetForm(pet);
    const fullness = Number.isFinite(pet.fullness) ? pet.fullness : 100;
    const expression = transientExpression || (fullness <= 0 ? "sad" : "normal");
    const rain = isRainyWeather(weather, settings);

    try {
      button.innerHTML = self.renderPet({ form, expression, rain, size: PET_SIZE });
    } catch (error) {
      console.error("[Web-agotchi] 펫을 그리지 못했습니다.", error);
      host.remove();
      return;
    }
    button.classList.toggle("is-happy", expression === "happy" && form !== "egg"); // 알은 SVG 자체가 흔들린다
    button.classList.toggle("is-sad", expression === "sad");
    applyPosition(settings?.petCorner);
    if (!host.isConnected) document.documentElement.append(host);
  }

  function showExpression(expression) {
    transientExpression = expression;
    clearTimeout(expressionTimer);
    expressionTimer = setTimeout(() => {
      transientExpression = null;
      render();
    }, EXPRESSION_HOLD_MS);
    render();
  }

  button.addEventListener("click", () => showExpression("happy"));
  document.addEventListener("fullscreenchange", render);

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local") return;
    let changed = false;
    for (const key of ["pet", "weather", "settings"]) {
      if (Object.hasOwn(changes, key)) {
        view[key] = changes[key].newValue ?? null;
        changed = true;
      }
    }
    // 간식주기로 포만감이 오르면 팝업과 함께 happy 반응
    const oldFullness = changes.pet?.oldValue?.fullness;
    const newFullness = changes.pet?.newValue?.fullness;
    if (Number.isFinite(oldFullness) && Number.isFinite(newFullness) && newFullness > oldFullness) {
      showExpression("happy");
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
    })
    .catch((error) => {
      console.error("[Web-agotchi] 저장된 펫 상태를 읽지 못했습니다.", error);
    });
})();
