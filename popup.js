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
  weather: { city: "", main: "", description: "", temp: null, fetchedAt: 0, status: "" },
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
// 리포트 집계·시간 표시·사이트 이름·요약 문장은 report.js(self.WebagotchiReport)를 background와 함께 쓴다.
const Report = self.WebagotchiReport;
const CATEGORY_LABELS = { study: "공부", watch: "시청", trend: "트렌드", community: "커뮤니티", etc: "기타" };
let siteNames = {}; // data/categories.json의 names
let knownDomains = null; // 도메인 사전(서브도메인 기록 합치기용). 읽기 전에는 합치지 않는다
const stageLabels = { egg: "부화 전", baby: "성장 중" };
const EXPRESSION_HOLD_MS = 3000;
const HATCH_VISITS_NEEDED = 3; // background.js와 같은 값(PRD FR-9)

// 도시: 화면에는 한국어, API에는 영문 (background.js의 SUPPORTED_CITIES와 같은 목록)
const CITIES = [
  { ko: "서울", en: "Seoul" },
  { ko: "부산", en: "Busan" },
  { ko: "인천", en: "Incheon" },
  { ko: "대구", en: "Daegu" },
  { ko: "대전", en: "Daejeon" },
  { ko: "광주", en: "Gwangju" },
  { ko: "울산", en: "Ulsan" },
  { ko: "수원", en: "Suwon" },
  { ko: "제주", en: "Jeju" }
];
const CITY_LABELS = Object.fromEntries(CITIES.map(({ ko, en }) => [en, ko]));

// LCD 화면용 8x8 도트 아이콘(PRD 4.12). "#" = 칠한 칸. 색은 currentColor라 반전 박스에서도 그대로 쓴다.
const PIXEL_ICONS = {
  heart: [".##..##.", "########", "########", "########", ".######.", "..####..", "...##...", "........"],
  heartEmpty: [".##..##.", "#..##..#", "#......#", "#......#", ".#....#.", "..#..#..", "...##...", "........"],
  star: ["...##...", "...##...", "########", ".######.", "..####..", ".##..##.", ".#....#.", "........"],
  chart: ["......##", "......##", "...##.##", "...##.##", "##.##.##", "##.##.##", "##.##.##", "########"],
  gear: ["...##...", ".##..##.", ".#....#.", "#..##..#", "#..##..#", ".#....#.", ".##..##.", "...##..."],
  food: ["...##...", "..#..#..", ".#....#.", ".#....#.", "#.####.#", "#.####.#", "#.####.#", "########"],
  search: [".####...", "#....#..", "#....#..", "#....#..", "#....#..", ".####...", ".....##.", "......##"],
  reset: ["..#####.", ".#...###", "#....###", "#.......", "#......#", "#......#", ".#....#.", "..####.."],
  back: ["...#....", "..##....", ".#######", "########", ".#######", "..##....", "...#....", "........"],
  sun: ["...##...", ".#....#.", "..####..", "#.####.#", "#.####.#", "..####..", ".#....#.", "...##..."],
  cloud: ["........", "...###..", "..#####.", ".######.", "########", "########", ".######.", "........"],
  rain: ["..###...", ".#####..", "########", "########", "........", ".#..#..#", "#..#..#.", "........"],
  question: ["..####..", ".##..##.", ".....##.", "....##..", "...##...", "...##...", "........", "...##..."]
};

function pixelIcon(name) {
  const rows = PIXEL_ICONS[name];
  if (!rows) throw new RangeError(`알 수 없는 아이콘: ${name}`);
  const rects = [];
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x += 1) {
      if (row[x] !== "#") continue;
      let end = x + 1;
      while (row[end] === "#") end += 1;
      rects.push(`<rect x="${x}" y="${y}" width="${end - x}" height="1"/>`);
      x = end - 1;
    }
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8" focusable="false">${rects.join("")}</svg>`;
}

function fillIcons(root = document) {
  for (const element of root.querySelectorAll("[data-icon]")) {
    element.innerHTML = pixelIcon(element.dataset.icon);
  }
}

// 칸 나뉜 막대: 앞의 filled칸은 is-on(ink 칸), 나머지는 빈칸
function renderSegments(container, total, filled) {
  const segments = [];
  for (let index = 0; index < total; index += 1) {
    const segment = document.createElement("i");
    segment.className = index < filled ? "seg is-on" : "seg";
    segments.push(segment);
  }
  container.replaceChildren(...segments);
}

// 날씨 배지 아이콘(화면 요소이므로 펫 말투 규칙과 무관). 키 없음·오류 등은 물음표
const WEATHER_ICONS = { Clear: "sun", Clouds: "cloud", Rain: "rain", Drizzle: "rain", Thunderstorm: "rain", Snow: "cloud" };
const WEATHER_STATUS_LABELS = {
  no_key: "키 없음",
  config_error: "설정 파일 오류",
  invalid_key: "키 확인 필요",
  offline: "오프라인"
};

let state = structuredClone(DEFAULT_STATE);
let stateLoaded = false; // 저장된 상태를 읽기 전에는 도시 선택 화면을 띄우지 않는다
let usingExtensionApi = Boolean(globalThis.chrome?.runtime?.sendMessage && globalThis.chrome?.storage?.local);
let messageTimer;
let transientExpression = null;
let expressionTimer;

const byId = (id) => document.getElementById(id);

function showMessage(message, isError = false) {
  const element = byId("app-message");
  element.textContent = message;
  element.classList.toggle("is-error", isError);
  window.clearTimeout(messageTimer);
  if (message) {
    messageTimer = window.setTimeout(() => {
      element.textContent = "";
      element.classList.remove("is-error");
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

// daily 버킷 키는 background와 같은 로컬 날짜 "YYYY-MM-DD"
function localDateKey(date) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function getTodayData() {
  const dateKey = localDateKey(new Date());
  const data = state.daily?.[dateKey];
  return data && typeof data === "object" ? data : { sites: {}, searches: {} };
}

function render() {
  renderCitySetup();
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
    art.innerHTML = self.renderPet({ form, expression, rain, size: 80, palette: "lcd" });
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
  byId("pet-level").textContent = String(level).padStart(2, "0"); // LCD 표기: LV.02
  byId("pet-name").textContent = formLabels[form];
  byId("pet-stage").textContent = stageLabels[form] || "진화";
  if (level === 0) {
    // 부화 전에는 EXP 대신 서로 다른 사이트 방문 수(3곳이면 부화)를 보여 준다
    const hatchCount = Math.min(HATCH_VISITS_NEEDED, Array.isArray(pet.hatchVisits) ? pet.hatchVisits.length : 0);
    byId("exp-title").textContent = "부화까지";
    byId("exp-label").textContent = `${hatchCount} / ${HATCH_VISITS_NEEDED}`;
    renderSegments(byId("exp-meter"), HATCH_VISITS_NEEDED, hatchCount);
    byId("exp-meter").setAttribute("aria-label", `부화까지 ${hatchCount} / ${HATCH_VISITS_NEEDED}`);
  } else {
    byId("exp-title").textContent = "EXP";
    byId("exp-label").textContent = `${levelExp} / 10`;
    renderSegments(byId("exp-meter"), 10, levelExp);
    byId("exp-meter").setAttribute("aria-label", `EXP ${levelExp} / 10`);
  }
  byId("fullness-label").textContent = String(fullness);
  renderHearts(fullness);
  byId("fullness-message").textContent = fullness === 0
    ? "배고파서 힘이 없어... 크앙!!"
    : fullness <= 50 ? "간식이 필요해!! 크앙!!" : "배가 든든해!! 크앙!!";
  byId("trait-label").textContent = traitLabel(form, traitPercent);
  byId("intelligence-label").textContent = `${intelligence}%`;
  byId("interest-label").textContent = `${interest}%`;
}

// 포만감 하트 5개(하트 하나 = 20%). 다 찬 하트는 ink, 덜 찬 하트 하나는 mid로 채우고, 나머지는 빈 하트
function renderHearts(fullness) {
  const full = Math.floor(fullness / 20);
  const partial = fullness % 20 > 0 ? 1 : 0;
  const hearts = byId("fullness-meter");
  hearts.innerHTML = Array.from({ length: 5 }, (_, index) => {
    if (index < full) return `<span class="px-icon">${pixelIcon("heart")}</span>`;
    if (index < full + partial) return `<span class="px-icon is-partial">${pixelIcon("heart")}</span>`;
    return `<span class="px-icon">${pixelIcon("heartEmpty")}</span>`;
  }).join("");
  hearts.setAttribute("aria-label", `포만감 ${fullness}%`);
}

// 성향 이름(PRD FR-8). 진화 뒤에는 진화 형태 이름, 진화 전에는 최근 7일 지능 비율로 정한다.
const TRAIT_LEAN_PERCENT = 60;
function traitLabel(form, intelligencePercent) {
  if (form !== "egg" && form !== "baby") return formLabels[form];
  if (intelligencePercent === null) return "아직 몰라요";
  if (intelligencePercent >= TRAIT_LEAN_PERCENT) return "공부 쪽이야";
  if (100 - intelligencePercent >= TRAIT_LEAN_PERCENT) return "놀이 쪽이야";
  return "반반이야";
}

function getTraitPercent() {
  const daily = state.daily && typeof state.daily === "object" ? state.daily : {};
  const since = new Date();
  since.setDate(since.getDate() - 6); // 오늘 포함 최근 7일
  const startKey = localDateKey(since);
  const endKey = localDateKey(new Date());
  let studyMs = 0;
  let otherMs = 0;

  for (const [dateKey, record] of Object.entries(daily)) {
    if (dateKey < startKey || dateKey > endKey || !record?.sites) continue;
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

function hasWeatherData(weather) {
  return Boolean(weather?.main) && Number.isFinite(weather.temp) && Number.isFinite(weather.fetchedAt) && weather.fetchedAt > 0;
}

// 배지: 아이콘 + 기온 + 도시 / 키 없음 / 오프라인 / 키 확인 필요. 강제 전환 중이면 "(시연)"
function renderWeather() {
  const weather = state.weather || {};
  const settings = state.settings || {};
  const override = settings.weatherOverride;
  const city = CITY_LABELS[weather.city] || "";
  let icon = "question";
  let label;

  if (settings.fastMode && (override === "rain" || override === "clear")) {
    const rain = override === "rain";
    icon = rain ? "rain" : "sun";
    label = `${city ? `${city} · ` : ""}${rain ? "비" : "맑음"} (시연)`;
  } else if (!city) {
    label = "도시 선택";
  } else if (WEATHER_STATUS_LABELS[weather.status]) {
    label = WEATHER_STATUS_LABELS[weather.status];
  } else if (hasWeatherData(weather)) {
    icon = isRainyWeather(weather, settings) ? "rain" : (WEATHER_ICONS[weather.main] || "cloud");
    label = `${Math.round(weather.temp)}° ${city}`;
  } else if (weather.status === "rate_limited") {
    label = "잠시 후 다시";
  } else if (weather.status === "error") {
    label = "정보 없음";
  } else {
    label = "불러오는 중";
  }

  const badge = byId("weather-badge");
  byId("weather-label").textContent = label;
  byId("weather-icon").innerHTML = pixelIcon(icon);
  badge.title = hasWeatherData(weather) && weather.description ? `${city} · ${weather.description}` : label;
}

// 도시가 저장되지 않았으면(첫 실행·초기화 직후) 도시 선택 화면을 먼저 보여 준다.
function renderCitySetup() {
  const needsCity = stateLoaded && !CITY_LABELS[state.weather?.city];
  const setup = byId("city-setup");
  const wasShown = !setup.hidden;
  setup.hidden = !needsCity;
  byId("open-settings").disabled = needsCity;
  if (needsCity) {
    byId("main-view").hidden = true;
    byId("settings-view").hidden = true;
  } else if (wasShown) {
    byId("main-view").hidden = false;
  }
}

function buildCityControls() {
  const select = byId("setting-city");
  const options = byId("city-options");
  for (const { ko, en } of CITIES) {
    select.append(new Option(ko, en));
    const button = document.createElement("button");
    button.type = "button";
    button.className = "city-option";
    button.textContent = ko;
    button.addEventListener("click", async () => {
      try {
        await saveSettings({ city: en });
        showMessage(`${ko} 날씨를 가져올게요.`);
      } catch (error) {
        showMessage(error.message || "도시를 저장하지 못했습니다.", true);
      }
    });
    options.append(button);
  }
}

function renderSettings() {
  const settings = state.settings || DEFAULT_STATE.settings;
  byId("setting-pet-visible").checked = settings.petVisible !== false;
  byId("setting-corner").value = settings.petCorner || "bottom-right";
  byId("setting-bubble-interval").value = String(settings.bubbleIntervalMin || 10);
  byId("setting-quiet-mode").checked = Boolean(settings.quietMode);
  byId("setting-city").value = CITY_LABELS[state.weather?.city] ? state.weather.city : "";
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
  const legacyMaxSimilarity = items.reduce((maximum, item) => (
    Number.isFinite(item?.similarity) ? Math.max(maximum, item.similarity) : maximum
  ), 0);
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

    const card = document.createElement("button");
    card.type = "button";
    card.className = "recommendation-card";
    card.addEventListener("click", async () => {
      try {
        await chrome.tabs.create({ url: url.href });
      } catch (error) {
        showMessage(error.message || "추천 사이트를 열지 못했습니다.", true);
      }
    });
    const badges = document.createElement("span");
    badges.className = "recommendation-badges";
    const source = document.createElement("span");
    source.className = "recommendation-badge";
    source.textContent = "큐레이션";
    const rawSimilarity = Number.isFinite(item.similarity) ? Math.max(0, Math.min(100, item.similarity)) : 0;
    const percent = Number.isFinite(item.matchScore)
      ? Math.max(0, Math.min(100, Math.round(item.matchScore)))
      : legacyMaxSimilarity > 0 ? Math.round(rawSimilarity / legacyMaxSimilarity * 100) : 0;
    const similarityBar = document.createElement("span");
    similarityBar.className = "seg-bar similarity-bar";
    similarityBar.setAttribute("aria-hidden", "true");
    renderSegments(similarityBar, 10, Math.round(percent / 10));
    const similarity = document.createElement("span");
    similarity.className = "similarity-text";
    similarity.textContent = item.matchLabel || (
      percent >= 70 ? "잘 맞아!!" : percent >= 40 ? "어울려!!" : "새로운 도전!!"
    );
    badges.append(source, similarityBar, similarity);
    const title = document.createElement("span");
    title.className = "recommendation-title";
    title.textContent = item.title;
    const matchedFeatures = Array.isArray(item.matchedKeywords)
      ? item.matchedKeywords.filter((keyword) => typeof keyword === "string").slice(0, 2)
      : [];
    if (item.matchedCategory === true || (!Array.isArray(item.matchedKeywords) && CATEGORY_LABELS[item.category])) {
      matchedFeatures.push(CATEGORY_LABELS[item.category]);
    }
    const matchReason = document.createElement("span");
    matchReason.className = "match-reason";
    matchReason.textContent = matchedFeatures.join(" · ") || "새로운 분야";
    const reason = document.createElement("span");
    reason.className = "recommendation-reason";
    reason.textContent = `↳ 추천 사유: ${typeof item.reason === "string" ? item.reason : ""}`;
    card.append(badges, title, matchReason, reason);
    list.append(card);
  }
}

// 리포트 탭(PRD FR-21): 오늘의 한 줄, 카테고리 비율, 사이트 Top 5(체류 시간 순), 검색어 Top 5
function renderReport() {
  const { sites, searches, categoryMs, totalDwellMs } = Report.aggregateDay(getTodayData(), { knownDomains });
  const hasRecord = sites.length > 0 || searches.length > 0;
  byId("report-empty").hidden = hasRecord;
  byId("report-details").hidden = !hasRecord;

  // 일일 요약과 같은 기준: 체류 시간 1위(sites는 체류 시간 순)
  const longest = sites[0];
  byId("report-headline").textContent = hasRecord
    ? `오늘 웹서핑 ${Report.formatDuration(totalDwellMs)}${longest ? ` · 가장 오래 머문 곳 ${Report.displayName(longest.domain, siteNames)}` : ""}`
    : "아직 오늘의 기록이 없어. 크앙!!";

  renderSiteList(sites.slice(0, 5));
  renderList(byId("top-searches"), searches.slice(0, 5).map(({ term, count }) => `${term} · ${count}회`), "검색이 없어요");
  renderCategoryMeter(categoryMs);
}

function renderSiteList(sites) {
  const list = byId("top-sites");
  list.replaceChildren();
  if (sites.length === 0) {
    const item = document.createElement("li");
    item.className = "list-empty";
    item.textContent = "기록이 없어요";
    list.append(item);
    return;
  }
  for (const site of sites) {
    const item = document.createElement("li");
    item.className = "site-row";
    const name = document.createElement("span");
    name.className = "site-name";
    name.textContent = Report.displayName(site.domain, siteNames);
    name.title = site.domain;
    const meta = document.createElement("span");
    meta.className = "site-meta";
    meta.textContent = `${site.count}회 · ${Report.formatDuration(site.dwellMs)}`;
    const badge = document.createElement("span");
    badge.className = "category-badge";
    const swatch = document.createElement("i");
    swatch.className = `swatch pattern-${site.category}`;
    swatch.setAttribute("aria-hidden", "true");
    badge.append(swatch, CATEGORY_LABELS[site.category]);
    item.append(name, meta, badge);
    list.append(item);
  }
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

function renderCategoryMeter(categoryMs) {
  const minVisibleWidth = 2;
  const amounts = Report.CATEGORY_ORDER.map((category) => {
    const value = Number(categoryMs[category]);
    return Number.isFinite(value) ? Math.max(0, value) : 0;
  });
  const total = amounts.reduce((sum, amount) => sum + amount, 0);
  const meter = byId("category-meter");
  const legend = meter.nextElementSibling;
  const visibleIndexes = amounts
    .map((amount, index) => amount > 0 ? index : -1)
    .filter((index) => index >= 0);
  const widths = new Array(amounts.length).fill(0);
  let remainingWidth = 100;
  let remainingAmount = total;
  let remainingIndexes = [...visibleIndexes];

  while (remainingIndexes.length > 0) {
    const belowMinimum = remainingIndexes.filter((index) => (
      (amounts[index] / remainingAmount) * remainingWidth < minVisibleWidth
    ));
    if (belowMinimum.length === 0) {
      for (const index of remainingIndexes) {
        widths[index] = (amounts[index] / remainingAmount) * remainingWidth;
      }
      break;
    }
    for (const index of belowMinimum) {
      widths[index] = minVisibleWidth;
      remainingWidth -= minVisibleWidth;
      remainingAmount -= amounts[index];
    }
    remainingIndexes = remainingIndexes.filter((index) => !belowMinimum.includes(index));
  }

  Report.CATEGORY_ORDER.forEach((category, index) => {
    const amount = amounts[index];
    const percent = total > 0 ? (amount / total) * 100 : 0;
    const segment = meter.children[index];
    segment.style.width = `${widths[index]}%`;
    segment.style.flex = `0 0 ${widths[index]}%`;
    segment.hidden = amount === 0;
    segment.title = `${CATEGORY_LABELS[category]} ${Math.round(percent)}% · ${Report.formatDuration(amount)}`;

    const legendItem = legend.children[index];
    legendItem.hidden = amount === 0;
    const swatch = legendItem.querySelector(".swatch");
    const displayedPercent = amount > 0 ? Math.max(1, Math.round(percent)) : 0;
    legendItem.replaceChildren(
      swatch,
      document.createTextNode(`${CATEGORY_LABELS[category]} ${displayedPercent}%`)
    );
  });
}

// 리포트 탭을 열 때: 현재 탭의 미정산 시간을 먼저 반영한 뒤 그린다(storage.onChanged로 다시 그려짐)
async function openReportTab() {
  if (usingExtensionApi) {
    try {
      await requestBackground("SETTLE_NOW");
    } catch (error) {
      showMessage(error.message || "체류 시간을 정산하지 못했습니다.", true);
    }
  }
  renderReport();
}

// [오늘 요약 듣기]: 활성 탭 펫 말풍선으로. 펫이 없는 페이지면 팝업 안에 표시
async function playSummary() {
  const output = byId("summary-output");
  output.hidden = true;
  try {
    const result = await requestBackground("PLAY_SUMMARY");
    if (result.shown) {
      showMessage("펫이 말풍선으로 알려 줬어요.");
    } else {
      output.textContent = result.text;
      output.hidden = false;
    }
  } catch (error) {
    showMessage(error.message || "요약을 만들지 못했습니다.", true);
  }
}

async function loadSiteNames() {
  try {
    ({ names: siteNames, knownDomains } = await Report.loadReportData());
    renderReport();
  } catch (error) {
    showMessage(error.message || "사이트 이름을 읽지 못했습니다.", true); // 이름 없이 도메인으로 표시
  }
}

async function saveSettings(patch) {
  const settings = { ...state.settings, ...patch };
  const update = { settings };
  if (Object.hasOwn(patch, "city")) {
    if (!CITY_LABELS[patch.city]) throw new Error("목록에 있는 도시를 골라 주세요.");
    // 옛 도시의 날씨는 지우고, background가 storage 변경을 보고 새 도시 날씨를 바로 가져온다.
    update.weather = { ...state.weather, city: patch.city, main: "", description: "", temp: null, fetchedAt: 0 };
    delete settings.city;
  }
  // FR-16: Fast Mode를 끄면 날씨 강제 전환은 자동으로 되돌린다.
  if (patch.fastMode === false) settings.weatherOverride = "auto";

  if (usingExtensionApi) {
    await chrome.storage.local.set(update);
  }
  state = {
    ...state,
    ...update,
    settings,
    weather: update.weather || state.weather
  };
  renderCitySetup();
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
    showMessage("냠냠 맛있어!! 포만감 +15%, 크앙!!!");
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
    showExpression("recommend");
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
  fillIcons();
  byId("reset-art").innerHTML = self.renderPet({ form: "egg", size: 48, palette: "lcd" });
  buildCityControls();
  render();
  loadSiteNames();
  if (usingExtensionApi) {
    // 팝업을 열 때 현재 탭의 미정산 체류 시간을 먼저 반영한다(PRD FR-1)
    try {
      await requestBackground("SETTLE_NOW");
    } catch (error) {
      showMessage(error.message || "체류 시간을 정산하지 못했습니다.", true);
    }
  }
  try {
    const response = await requestBackground("GET_STATE");
    stateLoaded = true;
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
  button.addEventListener("click", () => {
    setActiveTab(button.dataset.tab);
    if (button.dataset.tab === "report") openReportTab();
  });
});

byId("open-settings").addEventListener("click", openSettings);
byId("close-settings").addEventListener("click", closeSettings);
byId("feed-button").addEventListener("click", handleFeed);
byId("explore-button").addEventListener("click", exploreSites);
byId("refresh-recommendations").addEventListener("click", exploreSites);
byId("open-reset").addEventListener("click", () => byId("reset-dialog").showModal());
byId("cancel-reset").addEventListener("click", () => byId("reset-dialog").close());
byId("confirm-reset").addEventListener("click", resetPet);
byId("play-summary").addEventListener("click", playSummary);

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
