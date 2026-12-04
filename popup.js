const DEFAULT_STATE = {
  pet: {
    form: "egg",
    level: 0,
    exp: 0,
    fullness: 100,
    hatchVisits: [],
    hungerNotified: false,
    starvingNotified: false
  },
  daily: {},
  weather: { city: "Seoul", main: "", temp: null, fetchedAt: 0 },
  settings: {
    petVisible: true,
    petCorner: "bottom-right",
    hiddenDomains: [],
    bubbleIntervalMin: 10,
    quietMode: false,
    fastMode: false,
    weatherOverride: "auto"
  },
  recommendation: { generatedAt: 0, basis: "", items: [] }
};

// 펫 그림·이름·형태 판정은 sprites.js(self.SPRITES, self.renderPet)를 페이지 펫과 함께 쓴다.
const { formLabels, resolvePetForm, isRainyWeather } = self.SPRITES;
const stageLabels = { egg: "부화 전", baby: "성장 중" };
const EXPRESSION_HOLD_MS = 3000;

let state = structuredClone(DEFAULT_STATE);
let usingExtensionApi = Boolean(globalThis.chrome?.runtime?.sendMessage && globalThis.chrome?.storage?.local);
let messageTimer;
let transientExpression = null;
let expressionTimer;

const byId = (id) => document.getElementById(id);

function showMessage(message, isError = false) {
  const element = byId("app-message");
  element.textContent = message;
  element.style.color = isError ? "#ffd0bb" : "";
  window.clearTimeout(messageTimer);
  if (message) {
    messageTimer = window.setTimeout(() => {
      element.textContent = "";
      element.style.color = "";
    }, 3500);
  }
}

async function requestBackground(type) {
  if (!usingExtensionApi) {
    if (type === "GET_STATE") {
      return { ok: true, state };
    }
    if (type === "FEED") {
      state.pet.fullness = Math.min(100, state.pet.fullness + 15);
      return { ok: true, pet: state.pet };
    }
    if (type === "RESET") {
      state = structuredClone(DEFAULT_STATE);
      return { ok: true };
    }
    return { ok: false, error: "확장 프로그램에서만 사용할 수 있습니다." };
  }

  const response = await chrome.runtime.sendMessage({ type });
  if (!response || typeof response.ok !== "boolean") {
    throw new Error("서비스 워커에서 응답을 받지 못했습니다.");
  }
  if (!response.ok) {
    throw new Error(response.error || "요청을 처리하지 못했습니다.");
  }
  return response;
}

function mergeState(nextState) {
  if (!nextState || typeof nextState !== "object") return;
  state = {
    ...state,
    ...nextState,
    pet: { ...state.pet, ...(nextState.pet || {}) },
    weather: { ...state.weather, ...(nextState.weather || {}) },
    settings: { ...state.settings, ...(nextState.settings || {}) },
    daily: nextState.daily && typeof nextState.daily === "object" ? nextState.daily : state.daily,
    recommendation: { ...state.recommendation, ...(nextState.recommendation || {}) }
  };
  render();
}

function getTodayData() {
  const dateKey = new Date().toISOString().slice(0, 10);
  const data = state.daily?.[dateKey];
  return data && typeof data === "object" ? data : { sites: {}, searches: {} };
}

function render() {
  renderStatus();
  renderWeather();
  renderSettings();
  renderRecommendations();
  renderReport();
}

function showExpression(expression) {
  transientExpression = expression;
  window.clearTimeout(expressionTimer);
  expressionTimer = window.setTimeout(() => {
    transientExpression = null;
    renderStatus();
  }, EXPRESSION_HOLD_MS);
  renderStatus();
}

function renderPetArt(form, fullness) {
  const expression = transientExpression || (fullness === 0 ? "sad" : "normal");
  const rain = isRainyWeather(state.weather, state.settings);
  const art = byId("pet-art");
  try {
    art.innerHTML = self.renderPet({ form, expression, rain, size: 64 });
  } catch (error) {
    art.textContent = "";
    showMessage(`펫을 그리지 못했습니다: ${error.message}`, true);
  }
}

function renderStatus() {
  const pet = state.pet;
  const level = Number.isFinite(pet.level) ? Math.max(0, Math.floor(pet.level)) : 0;
  const exp = Number.isFinite(pet.exp) ? Math.max(0, pet.exp) : 0;
  const fullness = Number.isFinite(pet.fullness) ? Math.max(0, Math.min(100, pet.fullness)) : 100;
  const levelExp = exp % 10;
  const traitPercent = getTraitPercent();
  const intelligence = traitPercent ?? 50;
  const interest = 100 - intelligence;
  const form = resolvePetForm(pet);

  renderPetArt(form, fullness);
  byId("pet-level").textContent = String(level);
  byId("pet-name").textContent = formLabels[form];
  byId("pet-stage").textContent = stageLabels[form] || "진화";
  byId("exp-label").textContent = `${levelExp} / 10`;
  byId("exp-meter").style.width = `${levelExp * 10}%`;
  byId("fullness-label").textContent = String(fullness);
  byId("fullness-meter").style.width = `${fullness}%`;
  byId("fullness-message").textContent = fullness === 0 ? "배가 고프다냥..." : fullness <= 50 ? "간식이 필요하다냥!" : "배가 든든하다냥!";
  byId("trait-label").textContent = traitPercent === null
    ? "아직 몰라요"
    : intelligence === 50 ? "균형 탐험가" : intelligence > 50 ? "공부하는 탐험가" : "호기심 탐험가";
  byId("intelligence-label").textContent = `${intelligence}%`;
  byId("interest-label").textContent = `${interest}%`;
  byId("intelligence-meter").style.width = `${intelligence}%`;
  byId("interest-meter").style.width = `${interest}%`;
}

function getTraitPercent() {
  const daily = state.daily && typeof state.daily === "object" ? state.daily : {};
  const since = new Date();
  since.setDate(since.getDate() - 6);
  const startKey = since.toISOString().slice(0, 10);
  let studyMs = 0;
  let otherMs = 0;

  for (const [dateKey, record] of Object.entries(daily)) {
    if (dateKey < startKey || !record?.sites) continue;
    for (const site of Object.values(record.sites)) {
      const dwellMs = Number(site?.dwellMs) || 0;
      if (site?.category === "study") studyMs += dwellMs;
      else if (["watch", "trend", "community"].includes(site?.category)) otherMs += dwellMs;
    }
  }

  const total = studyMs + otherMs;
  // 기록이 없으면 null: 게이지는 50/50, 성향 이름은 "아직 몰라요"
  return total > 0 ? Math.round((studyMs / total) * 100) : null;
}

function renderWeather() {
  const weather = state.weather || {};
  const settings = state.settings || {};
  const override = settings.weatherOverride;
  let label = "정보 없음";
  let icon = "☁";

  if (settings.fastMode && override === "rain") {
    label = `${weather.city || "Seoul"} · 비`;
    icon = "☂";
  } else if (settings.fastMode && override === "clear") {
    label = `${weather.city || "Seoul"} · 맑음`;
    icon = "☀";
  } else if (weather.main && Number.isFinite(weather.temp)) {
    label = `${weather.city || "Seoul"} · ${Math.round(weather.temp)}°`;
    icon = isRainyWeather(weather, settings) ? "☂" : "☀";
  }

  byId("weather-label").textContent = label;
  byId("weather-badge").querySelector("span").textContent = icon;
}

function renderSettings() {
  const settings = state.settings || DEFAULT_STATE.settings;
  byId("setting-pet-visible").checked = settings.petVisible !== false;
  byId("setting-corner").value = settings.petCorner || "bottom-right";
  byId("setting-bubble-interval").value = String(settings.bubbleIntervalMin || 10);
  byId("setting-quiet-mode").checked = Boolean(settings.quietMode);
  byId("setting-city").value = state.weather?.city || "Seoul";
  byId("setting-fast-mode").checked = Boolean(settings.fastMode);
  byId("setting-weather-override").value = settings.weatherOverride || "auto";
  byId("weather-override-row").hidden = !settings.fastMode;
  renderHiddenDomains();
}

function renderHiddenDomains() {
  const list = byId("hidden-domain-list");
  list.replaceChildren();
  const domains = Array.isArray(state.settings?.hiddenDomains) ? state.settings.hiddenDomains : [];
  for (const domain of domains) {
    const item = document.createElement("li");
    item.className = "domain-chip";
    const label = document.createElement("span");
    label.textContent = domain;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "×";
    remove.setAttribute("aria-label", `${domain} 숨김 해제`);
    remove.addEventListener("click", () => updateHiddenDomains(domains.filter((entry) => entry !== domain)));
    item.append(label, remove);
    list.append(item);
  }
}

function renderRecommendations() {
  const items = Array.isArray(state.recommendation?.items) ? state.recommendation.items : [];
  const list = byId("recommendation-list");
  list.replaceChildren();
  byId("recommendation-empty").hidden = items.length > 0;
  byId("recommendation-basis").textContent = state.recommendation?.basis || "사이트를 둘러보면 취향에 맞는 추천을 준비할게요.";

  for (const item of items) {
    if (!item || typeof item.title !== "string" || typeof item.url !== "string") continue;
    let url;
    try {
      url = new URL(item.url);
    } catch {
      continue;
    }
    if (url.protocol !== "https:") continue;

    const card = document.createElement("article");
    card.className = "recommendation-card";
    const link = document.createElement("a");
    link.href = url.href;
    link.target = "_blank";
    link.rel = "noreferrer";
    link.textContent = item.title;
    const reason = document.createElement("p");
    reason.textContent = typeof item.reason === "string" ? item.reason : "";
    card.append(link, reason);
    list.append(card);
  }
}

function renderReport() {
  const today = getTodayData();
  const sites = today.sites && typeof today.sites === "object" ? Object.entries(today.sites) : [];
  const searches = today.searches && typeof today.searches === "object" ? Object.entries(today.searches) : [];
  const sortedSites = sites.sort((a, b) => (Number(b[1]?.dwellMs) || 0) - (Number(a[1]?.dwellMs) || 0));
  const sortedSearches = searches.sort((a, b) => (Number(b[1]) || 0) - (Number(a[1]) || 0));
  const totalDwell = sites.reduce((sum, [, site]) => sum + (Number(site?.dwellMs) || 0), 0);

  byId("total-dwell").textContent = formatDuration(totalDwell);
  byId("top-site").textContent = sortedSites.length ? `가장 오래 머문 곳 ${sortedSites[0][0]}` : "아직 오늘의 기록이 없어요";
  renderList(byId("top-sites"), sortedSites.slice(0, 5).map(([domain, site]) => `${domain} · ${Number(site?.count) || 0}회`), "기록이 없어요");
  renderList(byId("top-searches"), sortedSearches.slice(0, 5).map(([term, count]) => `${term} · ${Number(count) || 0}회`), "검색이 없어요");
  renderCategoryMeter(sites);
}

function renderList(list, entries, emptyLabel) {
  list.replaceChildren();
  if (entries.length === 0) {
    const item = document.createElement("li");
    item.className = "list-empty";
    item.textContent = emptyLabel;
    list.append(item);
    return;
  }

  for (const entry of entries) {
    const item = document.createElement("li");
    item.textContent = entry;
    list.append(item);
  }
}

function renderCategoryMeter(sites) {
  const categories = ["study", "watch", "trend", "community", "etc"];
  const totals = Object.fromEntries(categories.map((category) => [category, 0]));
  for (const [, site] of sites) {
    const category = categories.includes(site?.category) ? site.category : "etc";
    totals[category] += Number(site?.dwellMs) || 0;
  }
  const total = Object.values(totals).reduce((sum, value) => sum + value, 0);
  const meter = byId("category-meter");
  categories.forEach((category, index) => {
    meter.children[index].style.width = total > 0 ? `${(totals[category] / total) * 100}%` : "0%";
  });
}

function formatDuration(milliseconds) {
  const minutes = Math.floor(milliseconds / 60000);
  if (minutes < 60) return `${minutes}분`;
  return `${Math.floor(minutes / 60)}시간 ${minutes % 60}분`;
}

async function saveSettings(patch) {
  const settings = { ...state.settings, ...patch };
  const update = { settings };
  if (Object.hasOwn(patch, "city")) {
    update.weather = { ...state.weather, city: patch.city };
    delete settings.city;
  }

  if (usingExtensionApi) {
    await chrome.storage.local.set(update);
  }
  state = {
    ...state,
    ...update,
    settings,
    weather: update.weather || state.weather
  };
  renderSettings();
  renderWeather();
  renderStatus(); // 날씨 강제 전환 등으로 우산 여부가 바뀔 수 있다
}

async function updateHiddenDomains(domains) {
  try {
    await saveSettings({ hiddenDomains: domains });
    showMessage("숨길 사이트를 저장했어요.");
  } catch (error) {
    showMessage(error.message || "사이트 설정을 저장하지 못했습니다.", true);
  }
}

function normalizeDomain(value) {
  const candidate = value.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  if (!candidate || candidate.includes(":") || !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(candidate)) {
    throw new Error("도메인 형식으로 입력해 주세요. 예: example.com");
  }
  return candidate;
}

function setActiveTab(tabName) {
  for (const button of document.querySelectorAll(".tab-button")) {
    const active = button.dataset.tab === tabName;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-selected", String(active));
    button.tabIndex = active ? 0 : -1;
  }
  for (const panel of document.querySelectorAll("[data-panel]")) {
    panel.hidden = panel.dataset.panel !== tabName;
  }
}

function openSettings() {
  byId("main-view").hidden = true;
  byId("settings-view").hidden = false;
  byId("open-settings").setAttribute("aria-expanded", "true");
  byId("close-settings").focus();
}

function closeSettings() {
  byId("settings-view").hidden = true;
  byId("main-view").hidden = false;
  byId("open-settings").setAttribute("aria-expanded", "false");
  byId("open-settings").focus();
}

async function handleFeed() {
  try {
    const result = await requestBackground("FEED");
    if (result.pet) state.pet = { ...state.pet, ...result.pet };
    showExpression("happy");
    showMessage("간식을 맛있게 먹었다냥! +15%");
  } catch (error) {
    showMessage(error.message || "간식을 주지 못했습니다.", true);
  }
}

async function exploreSites() {
  setActiveTab("recommend");
  byId("recommendation-message").textContent = "";
  try {
    const result = await requestBackground("RECOMMEND");
    if (result.state) mergeState(result.state);
  } catch (error) {
    byId("recommendation-message").textContent = error.message || "추천을 불러오지 못했습니다.";
  }
}

async function resetPet() {
  try {
    await requestBackground("RESET");
    state = structuredClone(DEFAULT_STATE);
    render();
    byId("reset-dialog").close();
    setActiveTab("status");
    showMessage("알부터 다시 시작해요.");
  } catch (error) {
    showMessage(error.message || "초기화하지 못했습니다.", true);
  }
}

async function initialize() {
  render();
  try {
    const response = await requestBackground("GET_STATE");
    mergeState(response.state);
  } catch (error) {
    showMessage(error.message || "저장된 상태를 불러오지 못했습니다.", true);
  }

  if (usingExtensionApi) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== "local") return;
      const nextState = {};
      for (const [key, change] of Object.entries(changes)) {
        nextState[key] = change.newValue;
      }
      mergeState(nextState);
    });
  }
}

document.querySelectorAll(".tab-button").forEach((button) => {
  button.addEventListener("click", () => setActiveTab(button.dataset.tab));
});

byId("open-settings").addEventListener("click", openSettings);
byId("close-settings").addEventListener("click", closeSettings);
byId("feed-button").addEventListener("click", handleFeed);
byId("explore-button").addEventListener("click", exploreSites);
byId("refresh-recommendations").addEventListener("click", exploreSites);
byId("open-reset").addEventListener("click", () => byId("reset-dialog").showModal());
byId("cancel-reset").addEventListener("click", () => byId("reset-dialog").close());
byId("confirm-reset").addEventListener("click", resetPet);
byId("play-summary").addEventListener("click", () => {
  showMessage("요약 기능은 아직 연결되지 않았습니다.", true);
});

document.querySelectorAll("[data-setting]").forEach((control) => {
  control.addEventListener("change", async () => {
    const key = control.dataset.setting;
    const value = control.type === "checkbox"
      ? control.checked
      : key === "bubbleIntervalMin"
        ? Number(control.value)
        : control.value;
    try {
      if (key === "city") await saveSettings({ city: value });
      else await saveSettings({ [key]: value });
      showMessage("설정을 저장했어요.");
    } catch (error) {
      renderSettings();
      showMessage(error.message || "설정을 저장하지 못했습니다.", true);
    }
  });
});

byId("add-domain").addEventListener("click", async () => {
  const input = byId("hidden-domain-input");
  try {
    const domain = normalizeDomain(input.value);
    const current = Array.isArray(state.settings.hiddenDomains) ? state.settings.hiddenDomains : [];
    if (current.includes(domain)) {
      throw new Error("이미 목록에 있는 사이트입니다.");
    }
    await updateHiddenDomains([...current, domain]);
    input.value = "";
  } catch (error) {
    showMessage(error.message, true);
  }
});

byId("hidden-domain-input").addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    byId("add-domain").click();
  }
});

initialize();
