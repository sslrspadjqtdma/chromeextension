// sprites.js는 전역(self.SPRITES)에 비 판정 함수를 둔다. 팝업·페이지 펫과 같은 판정을 쓰기 위해 부수 효과로 불러온다.
import "./sprites.js";
// report.js는 전역(self.WebagotchiReport)에 summarize(dateKey)를 둔다. 팝업 리포트와 같은 문장을 쓰기 위해 공유한다.
import "./report.js";
import {
  extractTitleKeywords,
  generateRecommendations
} from "./recommender.js";

const { isRainyWeather } = self.SPRITES;
const { summarize, loadReportData, siteKey } = self.WebagotchiReport;

const WEATHER_ALARM = "weather";
const WEATHER_PERIOD_MIN = 30;
const WEATHER_ENDPOINT = "https://api.openweathermap.org/data/2.5/weather";
// 팝업의 도시 목록(한국어 → 영문 상수)과 같은 영문 이름만 API로 보낸다.
const SUPPORTED_CITIES = new Set(["Seoul", "Busan", "Incheon", "Daegu", "Daejeon", "Gwangju", "Ulsan", "Suwon", "Jeju"]);
const RAIN_BUBBLE_TEXT = "비 온다!! 우산 챙겨, 크앙!!!";

const DEFAULT_STATE = {
  pet: {
    form: "egg",
    level: 0,
    exp: 0,
    fullness: 100,
    hatchVisits: [],
    lastFullnessCalcAt: 0,
    hungerNotified: false,
    starvingNotified: false,
    lastJudgedLevel: 0,
    reaction: { expression: "", at: 0 } // 모든 탭의 펫이 함께 보여 줄 일시 반응
  },
  daily: {},
  weather: {
    city: "",            // 첫 실행 시 팝업에서 선택(영문 도시명)
    main: "",
    description: "",
    temp: null,
    fetchedAt: 0,
    status: ""           // "" | ok | no_key | config_error | invalid_key | offline | rate_limited | error
  },
  settings: {
    petVisible: true,
    petCorner: "bottom-right",
    hiddenDomains: [],
    bubbleIntervalMin: 10,
    quietMode: false,
    fastMode: false,
    weatherOverride: "auto"
  },
  categoryOverrides: {},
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
    audible: false,
    recentSearches: {} // 검색어 → 마지막으로 집계한 시각. 5분 안 같은 검색어는 1회로 친다(지난 항목은 정리)
  }
};

async function ensureDefaultState() {
  const stored = await chrome.storage.local.get(null);
  const missing = {};

  for (const [key, value] of Object.entries(DEFAULT_STATE)) {
    if (!Object.hasOwn(stored, key)) {
      missing[key] = structuredClone(value);
    }
  }

  if (Object.keys(missing).length > 0) {
    await chrome.storage.local.set(missing);
  }
}

async function getState() {
  await ensureDefaultState();
  return chrome.storage.local.get(Object.keys(DEFAULT_STATE));
}

// ---------- 날씨 ----------

// config.json은 선택 파일이므로 import하지 않고 실행 중에 읽는다(PRD 6.7).
// 키 값은 어디에도 출력하지 않는다. JSON 오류 메시지에는 파일 내용 일부가 섞일 수 있어 그대로 남기지 않는다.
async function loadConfig() {
  let response;
  try {
    response = await fetch(chrome.runtime.getURL("config.json"));
  } catch {
    return { weatherApiKey: "", configStatus: "missing" }; // 파일 없음(예상된 경우)
  }
  if (!response.ok) return { weatherApiKey: "", configStatus: "missing" };

  try {
    const config = await response.json();
    const key = typeof config?.weatherApiKey === "string" ? config.weatherApiKey.trim() : "";
    return { weatherApiKey: key, configStatus: key ? "ok" : "empty" };
  } catch {
    console.error("config.json 형식이 올바르지 않습니다. config.example.json과 같은 JSON 형식인지 확인해 주세요.");
    return { weatherApiKey: "", configStatus: "invalid" };
  }
}

async function readWeather() {
  const { weather } = await chrome.storage.local.get("weather");
  return weather && typeof weather === "object" ? { ...DEFAULT_STATE.weather, ...weather } : structuredClone(DEFAULT_STATE.weather);
}

// 응답 중 city가 바뀌었으면(사용자가 도시를 다시 고름) 옛 도시 결과는 버린다.
async function saveWeather(requestedCity, patch) {
  const latest = await readWeather();
  if (latest.city !== requestedCity) return;
  await chrome.storage.local.set({ weather: { ...latest, ...patch } });
}

/**
 * 현재 도시의 날씨를 가져와 storage.weather에 저장한다.
 * reason: "install" | "startup" | "alarm" | "city"
 * 실패해도 마지막 날씨(main·temp·fetchedAt)는 유지하고 status만 바꾼다.
 */
async function refreshWeather(reason) {
  const weather = await readWeather();
  const city = weather.city;
  if (!SUPPORTED_CITIES.has(city)) return; // 도시를 아직 고르지 않음

  // 429 이후에는 다음 weather 알람까지 기다린다.
  if (weather.status === "rate_limited" && reason !== "alarm") return;

  const { weatherApiKey, configStatus } = await loadConfig();
  if (!weatherApiKey) {
    await saveWeather(city, { status: configStatus === "invalid" ? "config_error" : "no_key" });
    return;
  }

  const url = new URL(WEATHER_ENDPOINT);
  url.searchParams.set("q", city);
  url.searchParams.set("units", "metric");
  url.searchParams.set("lang", "kr");
  url.searchParams.set("appid", weatherApiKey);

  let response;
  try {
    response = await fetch(url);
  } catch (error) {
    console.warn(`날씨를 가져오지 못했습니다(네트워크 오류: ${error?.name ?? "unknown"}). 마지막 날씨를 유지합니다.`);
    await saveWeather(city, { status: "offline" });
    return;
  }

  if (response.status === 401) {
    console.warn("날씨 API가 키를 거부했습니다(401). config.json의 키를 확인해 주세요.");
    await saveWeather(city, { status: "invalid_key" });
    return;
  }
  if (response.status === 429) {
    console.warn("날씨 API 호출 한도를 넘었습니다(429). 다음 알람까지 기다립니다.");
    await saveWeather(city, { status: "rate_limited" });
    return;
  }
  if (!response.ok) {
    console.warn(`날씨 API 오류(HTTP ${response.status}). 마지막 날씨를 유지합니다.`);
    await saveWeather(city, { status: "error" });
    return;
  }

  let body;
  try {
    body = await response.json();
  } catch {
    console.warn("날씨 API 응답을 읽지 못했습니다. 마지막 날씨를 유지합니다.");
    await saveWeather(city, { status: "error" });
    return;
  }

  const main = body?.weather?.[0]?.main;
  const temp = body?.main?.temp;
  if (typeof main !== "string" || main === "" || typeof temp !== "number" || !Number.isFinite(temp)) {
    console.warn("날씨 API 응답 형식이 예상과 다릅니다. 마지막 날씨를 유지합니다.");
    await saveWeather(city, { status: "error" });
    return;
  }

  const description = typeof body.weather[0].description === "string" ? body.weather[0].description : "";
  await saveWeather(city, { main, description, temp, fetchedAt: Date.now(), status: "ok" });
}

async function ensureWeatherAlarm() {
  const existing = await chrome.alarms.get(WEATHER_ALARM);
  if (!existing) {
    await chrome.alarms.create(WEATHER_ALARM, { periodInMinutes: WEATHER_PERIOD_MIN });
  }
}

// 비가 아니었다가 비가 되는 순간에만 현재 활성 탭에 말풍선을 보낸다(강제 전환 포함).
// 전후 상태는 이 변경 이벤트의 oldValue/newValue로만 판단한다. 지금 저장된 값을 "이후"로 쓰면
// 늦게 처리된 이전 이벤트가 그 사이 바뀐 날씨를 보고 말풍선을 한 번 더 보낼 수 있다.
async function notifyRainStart(changes) {
  const hasWeather = Object.hasOwn(changes, "weather");
  const hasSettings = Object.hasOwn(changes, "settings");
  const stored = await chrome.storage.local.get([
    ...(hasWeather ? [] : ["weather"]),
    ...(hasSettings ? [] : ["settings"])
  ]);
  const before = {
    weather: hasWeather ? changes.weather.oldValue : stored.weather,
    settings: hasSettings ? changes.settings.oldValue : stored.settings
  };
  const after = {
    weather: hasWeather ? changes.weather.newValue : stored.weather,
    settings: hasSettings ? changes.settings.newValue : stored.settings
  };
  const wasRaining = isRainyWeather(before.weather, before.settings);
  const isRaining = isRainyWeather(after.weather, after.settings);
  if (wasRaining || !isRaining) return;
  await enqueue(async () => {
    const stored = await chrome.storage.local.get(["bubble", "settings"]);
    const settings = { ...DEFAULT_STATE.settings, ...(stored.settings || {}) };
    if (settings.quietMode) {
      await chrome.notifications.create("web-agotchi-rain", {
        type: "basic",
        iconUrl: chrome.runtime.getURL("images/icon128.png"),
        title: "Web-agotchi",
        message: RAIN_BUBBLE_TEXT
      });
      return;
    }

    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (!tab?.id || tab.incognito) return;
    const bubble = { ...DEFAULT_STATE.bubble, ...(stored.bubble || {}) };
    if (isBubbleIntervalActive(bubble, settings, Date.now())) return;

    let shown = false;
    try {
      const response = await chrome.tabs.sendMessage(tab.id, { type: "SHOW_BUBBLE", text: RAIN_BUBBLE_TEXT });
      shown = response?.shown === true;
    } catch {
      // content script가 없는 페이지(chrome://, 웹 스토어 등)는 말풍선을 버린다(PRD 7장).
    }
    if (shown) {
      await chrome.storage.local.set({
        bubble: { ...bubble, lastShownAt: Date.now() }
      });
    }
  }, "비 시작 알림");
}

function onWeatherError(context) {
  return (error) => console.error(`${context} 중 오류가 발생했습니다.`, error);
}

// ---------- 방문 추적·체류 정산·EXP·부화 ----------
// 모든 상태는 storage(session, daily, pet)에 두고, 이벤트마다 읽고 정산한 뒤 저장한다(서비스 워커 재시작 대비).

const TRACKED_CATEGORIES = ["study", "watch", "trend", "community"];
const SENSITIVE_URL_KEYWORDS = ["login", "signin", "checkout", "payment"];
const TICK_ALARM = "tick";
const HATCH_VISITS_NEEDED = 3;
const HATCH_TEXT = "알에서 나왔어!! 반가워, 크앙!!!";
const HUNGER_TEXT = "배고파!! 간식 줘, 크앙!!";
const STARVING_TEXT = "배고파서 힘이 없어... 크앙!!";
const EVOLVE_TEXTS = {
  developer: "공부를 열심히 해서 개발자가 됐어!! 크앙!!!",
  streamer: "영상을 많이 봐서 스트리머가 됐어!! 크앙!!!",
  explorer: "여기저기 구경해서 탐험가가 됐어!! 크앙!!!"
};
const VISIT_EXP_COOLDOWN_MS = 30 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const FULLNESS_STEP = 5;
const HUNGER_THRESHOLD = 50;
// 포만감은 lastFullnessCalcAt 기준 경과 시간으로 줄인다. 한 번에 반영하는 경과 시간은 tick 주기의 3배까지로 제한해,
// 브라우저 시작 직후 onStartup보다 다른 이벤트가 먼저 처리되거나 절전으로 알람이 멈춘 경우 크게 줄지 않게 한다.
const FULLNESS_MAX_GAP_TICKS = 3;
const SEARCH_DEDUPE_MS = 5 * 60 * 1000;
const SEARCH_TERM_MAX_LENGTH = 100;
const CLEANUP_ALARM = "cleanup";
const KEEP_DAYS = 7; // 오늘 포함 최근 7일만 보관(PRD 5.3)

// 검색 결과 페이지(PRD FR-3): 호스트(www. 제거) → 검색어 파라미터. path가 있으면 그 경로일 때만
const SEARCH_SITES = [
  { hosts: ["google.com", "google.co.kr"], path: "/search", param: "q" },
  { hosts: ["search.naver.com", "m.search.naver.com"], param: "query" },
  { hosts: ["search.daum.net", "m.search.daum.net"], param: "q" },
  { hosts: ["youtube.com", "m.youtube.com"], path: "/results", param: "search_query" },
  { hosts: ["search.yahoo.com"], path: "/search", param: "p" },
  { hosts: ["bing.com"], path: "/search", param: "q" }
];

// URL에서 검색어만 뽑는다(앞뒤 공백 제거, 영문 소문자). 검색 페이지가 아니면 "". 전체 URL은 저장하지 않는다.
function extractSearchTerm(urlString) {
  let url;
  try {
    url = new URL(urlString);
  } catch {
    return "";
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const site = SEARCH_SITES.find((entry) => entry.hosts.includes(host) && (!entry.path || url.pathname === entry.path));
  if (!site) return "";
  const term = (url.searchParams.get(site.param) ?? "").trim().replace(/\s+/g, " ").toLowerCase();
  return term.slice(0, SEARCH_TERM_MAX_LENGTH);
}

// 같은 검색어를 5분 안에 다시 검색하면(새로고침·필터 변경 포함) 1회로 친다.
function recordSearch(daily, session, term, now) {
  const recent = {};
  for (const [key, at] of Object.entries(session.recentSearches ?? {})) {
    if (Number.isFinite(at) && now - at < SEARCH_DEDUPE_MS) recent[key] = at;
  }
  if (!Object.hasOwn(recent, term)) {
    const searches = dayRecord(daily, localDateKey(now)).searches;
    searches[term] = (Number(searches[term]) || 0) + 1;
    recent[term] = now;
  }
  session.recentSearches = recent;
}
// 이벤트 사이 정산 한 번에 더할 수 있는 최대 시간. tick(1분)이 보조 정산하므로 정상이라면 넘지 않는다.
// 절전·알람 지연 등으로 이벤트가 끊겼을 때 시간이 과하게 쌓이는 것을 막는다.
const MAX_SETTLE_MS = 15 * 60 * 1000;
const RULES = {
  // idleSec: 일반은 5분(글을 읽는 동안 입력이 없어도 공부 시간이 잘리지 않게), Fast Mode는 시연용 60초
  // hungerStepMs: 이 시간마다 포만감 -5% (일반 15분, Fast Mode 1분 30초)
  normal: { visitExp: 2, streakMs: 10 * 60 * 1000, streakExp: 3, tickMin: 1, idleSec: 300, hungerStepMs: 15 * 60 * 1000 },
  fast: { visitExp: 20, streakMs: 60 * 1000, streakExp: 30, tickMin: 0.5, idleSec: 60, hungerStepMs: 90 * 1000 }
};

// 진화 판정 규칙(PRD FR-9). 위에서부터 처음 맞는 형태가 된다.
// P1-4 응원단장은 developer와 streamer 사이에 { form: "cheerleader", when: (t) => t.chatCount >= CHAT_THRESHOLD }로 끼워 넣는다.
const EVOLUTION_RULES = [
  { form: "developer", when: (traits) => traits.intelligence >= traits.interest },
  { form: "streamer", when: (traits) => traits.watchMs >= traits.trendMs },
  { form: "explorer", when: () => true }
];

// storage를 읽고-고치고-쓰는 작업이 겹치지 않도록 한 줄로 세운다(메모리 큐일 뿐, 상태는 storage에 있다).
let workQueue = Promise.resolve();
function enqueue(task, context) {
  const run = workQueue.then(task);
  workQueue = run.catch((error) => console.error(`${context} 중 오류가 발생했습니다.`, error));
  return run;
}

let domainDataPromise;
let stopwordsPromise;
let recommendationDataPromise;
async function loadJson(path) {
  const response = await fetch(chrome.runtime.getURL(path));
  if (!response.ok) throw new Error(`${path}를 읽지 못했습니다(HTTP ${response.status}).`);
  return response.json();
}

function loadTitleStopwords() {
  stopwordsPromise ??= loadJson("data/stopwords.json").then((data) => {
    if (!Array.isArray(data?.stopwords) || data.stopwords.some((word) => typeof word !== "string")) {
      throw new Error("stopwords.json의 stopwords 목록이 올바르지 않습니다.");
    }
    return data.stopwords;
  }).catch((error) => {
    stopwordsPromise = undefined;
    throw error;
  });
  return stopwordsPromise;
}

function loadRecommendationData() {
  recommendationDataPromise ??= Promise.all([
    loadJson("data/curated_sites.json"),
    loadJson("data/categories.json"),
    loadTitleStopwords()
  ]).then(([curatedSites, categories, stopwords]) => {
    if (!Array.isArray(curatedSites)) throw new Error("curated_sites.json은 배열이어야 합니다.");
    const invalidSite = curatedSites.find((site) => {
      if (!site || typeof site.title !== "string" || !site.title.trim()
        || !["study", "watch", "trend", "community"].includes(site.category)
        || !Array.isArray(site.tags) || site.tags.some((tag) => typeof tag !== "string")
        || typeof site.reason !== "string") return true;
      try {
        return new URL(site.url).protocol !== "https:";
      } catch {
        return true;
      }
    });
    if (invalidSite) throw new Error("curated_sites.json 항목의 형식이 올바르지 않습니다.");
    return { curatedSites, names: categories?.names ?? {}, stopwords };
  }).catch((error) => {
    recommendationDataPromise = undefined;
    throw error;
  });
  return recommendationDataPromise;
}
// 확장 프로그램에 포함된 고정 데이터라 실행 중에 한 번만 읽는다. 실패하면 다음 이벤트에서 다시 시도한다.
function loadDomainData() {
  domainDataPromise ??= (async () => {
    const [categoryFile, sensitiveFile] = await Promise.all([
      loadJson("data/categories.json"),
      loadJson("data/sensitive_domains.json")
    ]);
    const categories = new Map();
    for (const category of TRACKED_CATEGORIES) {
      if (!Array.isArray(categoryFile[category])) throw new Error(`categories.json에 ${category} 목록이 없습니다.`);
      for (const domain of categoryFile[category]) categories.set(domain, category);
    }
    if (!Array.isArray(sensitiveFile.domains)) throw new Error("sensitive_domains.json에 domains 목록이 없습니다.");
    return { categories, sensitive: new Set(sensitiveFile.domains) };
  })().catch((error) => {
    domainDataPromise = undefined;
    throw error;
  });
  return domainDataPromise;
}

// 호스트 자신부터 상위 도메인까지 차례로 돌려준다. m.youtube.com → [m.youtube.com, youtube.com, com]
function domainCandidates(host) {
  const parts = host.split(".");
  return parts.map((_, index) => parts.slice(index).join("."));
}

function matchDomain(host, predicate) {
  return domainCandidates(host).find(predicate);
}

function localDateKey(ms) {
  const date = new Date(ms);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

/**
 * 탭을 수집 대상으로 판정한다. 제외 대상이면 domain을 비워 둔다(민감 도메인 이름도 저장하지 않기 위해).
 * 전체 URL은 판정에만 쓰고 저장하지 않는다.
 */
function classifyTab(tab, domainData, settings) {
  const excluded = { domain: "", category: "" };
  if (!tab || tab.incognito || typeof tab.url !== "string") return excluded;

  let url;
  try {
    url = new URL(tab.url);
  } catch {
    return excluded;
  }
  // chrome://, chrome-extension://, edge://, file:// 등은 모두 제외
  if (url.protocol !== "http:" && url.protocol !== "https:") return excluded;

  const lowerUrl = url.href.toLowerCase();
  if (SENSITIVE_URL_KEYWORDS.some((keyword) => lowerUrl.includes(keyword))) return excluded;

  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (!host) return excluded;
  if (matchDomain(host, (candidate) => domainData.sensitive.has(candidate))) return excluded;

  const hidden = Array.isArray(settings?.hiddenDomains) ? settings.hiddenDomains : [];
  if (matchDomain(host, (candidate) => hidden.includes(candidate))) return excluded;

  // 기록 키는 사이트 단위로 합친다: 사전 항목과 맞으면 그 항목(m.youtube.com → youtube.com), 없으면 등록 도메인(search.yahoo.com → yahoo.com)
  const domain = siteKey(host, (candidate) => domainData.categories.has(candidate));
  return { domain, category: domainData.categories.get(domain) ?? "etc" };
}

function normalizeSession(session) {
  const merged = { ...DEFAULT_STATE.session, ...(session && typeof session === "object" ? session : {}) };
  if (!merged.recentSearches || typeof merged.recentSearches !== "object" || Array.isArray(merged.recentSearches)) {
    merged.recentSearches = {};
  }
  return merged;
}

function normalizePet(pet) {
  const merged = { ...DEFAULT_STATE.pet, ...(pet && typeof pet === "object" ? pet : {}) };
  if (!Number.isFinite(merged.level) || merged.level < 0) merged.level = 0;
  if (!Number.isFinite(merged.exp) || merged.exp < 0) merged.exp = 0;
  if (!Array.isArray(merged.hatchVisits)) merged.hatchVisits = [];
  return merged;
}

function dayRecord(daily, dateKey) {
  const record = daily[dateKey];
  if (record && typeof record === "object" && record.sites && typeof record.sites === "object") {
    if (!record.titleKeywords || typeof record.titleKeywords !== "object" || Array.isArray(record.titleKeywords)) {
      record.titleKeywords = {};
    }
    return record;
  }
  const base = record && typeof record === "object" ? record : {};
  daily[dateKey] = { searches: {}, titleKeywords: {}, chatCount: 0, ...base, sites: {} };
  return daily[dateKey];
}

function recordTitleKeywords(daily, dateKey, title, stopwords) {
  const keywords = extractTitleKeywords(title, stopwords);
  if (keywords.length === 0) return false;
  const counts = dayRecord(daily, dateKey).titleKeywords;
  for (const keyword of keywords) counts[keyword] = (Number(counts[keyword]) || 0) + 1;
  const ranked = Object.entries(counts)
    .sort(([left, leftCount], [right, rightCount]) => (Number(rightCount) - Number(leftCount)) || left.localeCompare(right));
  for (const [keyword] of ranked.slice(50)) delete counts[keyword];
  return true;
}

async function collectTitleKeywords(tab, title) {
  if (!tab?.active || typeof title !== "string" || title.length === 0) return;
  const [domainData, stopwords, stored] = await Promise.all([
    loadDomainData(),
    loadTitleStopwords(),
    chrome.storage.local.get(["daily", "settings"])
  ]);
  const settings = { ...DEFAULT_STATE.settings, ...(stored.settings || {}) };
  if (!classifyTab(tab, domainData, settings).domain) return;
  const daily = stored.daily && typeof stored.daily === "object" ? stored.daily : {};
  if (recordTitleKeywords(daily, localDateKey(Date.now()), title, stopwords)) {
    await chrome.storage.local.set({ daily });
  }
}

function siteRecord(daily, dateKey, domain, category) {
  const sites = dayRecord(daily, dateKey).sites;
  sites[domain] ??= { count: 0, dwellMs: 0, category, lastVisitAt: 0 };
  return sites[domain];
}

function isHatched(pet) {
  return pet.level >= 1;
}

// 부화 후 누적 EXP. 10 EXP마다 레벨업(상한 없음). 포만감 0이면 지급하지 않는다.
function grantExp(pet, amount) {
  if (!isHatched(pet) || amount <= 0) return false;
  if (Number.isFinite(pet.fullness) && pet.fullness <= 0) return false;
  pet.exp += amount;
  pet.level = 1 + Math.floor(pet.exp / 10);
  return true;
}

// ---------- 포만감 ----------

/**
 * lastFullnessCalcAt 이후 경과 시간만큼 포만감을 줄이고, 처음 넘은 경계(50% 이하, 0%)를 돌려준다.
 * resetClock: 브라우저 시작 때 꺼져 있던 시간을 빼기 위해 기준 시각만 지금으로 맞춘다.
 * lastSyncAt: 직전 정산 시각(session.lastActiveAt). 그 뒤로 tick 주기의 3배 넘게 아무 이벤트가 없었다면
 *             넘친 시간은 브라우저가 꺼져 있었거나 절전 중이었던 것으로 보고 빼 준다.
 */
function applyFullnessDecay(pet, now, rules, { resetClock = false, lastSyncAt = 0 } = {}) {
  if (!Number.isFinite(pet.fullness)) pet.fullness = DEFAULT_STATE.pet.fullness;
  // 알(Lv.0)은 포만감이 줄지 않고 배고픔·굶주림 알림과 말풍선도 없다. 부화 순간 100%로 다시 시작한다(PRD FR-12).
  if (resetClock || !isHatched(pet) || !(pet.lastFullnessCalcAt > 0) || pet.lastFullnessCalcAt > now) {
    pet.lastFullnessCalcAt = now;
    return null;
  }

  const maxGap = rules.tickMin * 60 * 1000 * FULLNESS_MAX_GAP_TICKS;
  if (lastSyncAt > 0 && now - lastSyncAt > maxGap) {
    pet.lastFullnessCalcAt = Math.min(now, pet.lastFullnessCalcAt + (now - lastSyncAt - maxGap));
  }
  const steps = Math.floor((now - pet.lastFullnessCalcAt) / rules.hungerStepMs);
  pet.lastFullnessCalcAt += steps * rules.hungerStepMs; // 다음 감소까지 남은 시간은 유지
  if (steps === 0 || pet.fullness <= 0) return null;

  pet.fullness = Math.max(0, pet.fullness - steps * FULLNESS_STEP);
  if (pet.fullness <= 0 && !pet.starvingNotified) {
    pet.starvingNotified = true;
    pet.hungerNotified = true; // 한 번에 0이 됐으면 배고픔 알림은 건너뛴다
    return "starving";
  }
  if (pet.fullness <= HUNGER_THRESHOLD && !pet.hungerNotified) {
    pet.hungerNotified = true;
    return "hunger";
  }
  return null;
}

// ---------- 진화 ----------

// 최근 7일(오늘 포함, 로컬 날짜) 카테고리별 체류 시간과 지능·흥미 비율(PRD FR-8)
function recentTraits(daily, now) {
  const totals = { study: 0, watch: 0, trend: 0, community: 0 };
  for (let offset = 0; offset < 7; offset += 1) {
    const sites = daily[localDateKey(now - offset * DAY_MS)]?.sites ?? {};
    for (const site of Object.values(sites)) {
      if (Object.hasOwn(totals, site?.category)) totals[site.category] += Number(site.dwellMs) || 0;
    }
  }
  const tracked = totals.study + totals.watch + totals.trend + totals.community;
  const intelligence = tracked > 0 ? totals.study / tracked : 0.5;
  return { intelligence, interest: 1 - intelligence, watchMs: totals.watch, trendMs: totals.trend };
}

function judgeEvolution(traits) {
  return EVOLUTION_RULES.find((rule) => rule.when(traits)).form;
}

/**
 * 레벨이 10의 배수(10, 20, …)를 처음 넘을 때 한 번 판정한다. 한 번에 여러 레벨이 올라도 판정은 한 번이다.
 * 형태가 바뀌었을 때만 새 형태를 돌려주고, 같으면 조용히 유지한다(null).
 */
function maybeEvolve(pet, daily, now) {
  const milestone = Math.floor(pet.level / 10) * 10;
  if (!isHatched(pet) || milestone < 10 || milestone <= (Number(pet.lastJudgedLevel) || 0)) return null;
  pet.lastJudgedLevel = milestone;
  const form = judgeEvolution(recentTraits(daily, now));
  if (form === pet.form) return null;
  pet.form = form;
  return form;
}

function countingFor(session, focused) {
  if (!focused || !session.domain || session.idleState === "locked") return false;
  return session.idleState === "active" || (session.idleState === "idle" && session.audible === true);
}

/**
 * 정산 → 상태 갱신 → 저장을 한 번에 한다.
 * reason: activated | navigated | focus | idle | audible | tick | popup | settings | startup | installed
 * - navigated: navigatedTabId 탭의 URL이 바뀜(SPA 포함)
 * - startup: 브라우저 시작·초기화. 꺼져 있던 시간은 정산하지 않는다
 * - installed: 설치·업데이트·확장 프로그램 새로고침. 미정산 시간을 정상 정산한다
 */
async function syncSession({ reason, idleState, navigatedTabId }) {
  const now = Date.now();
  const domainData = await loadDomainData();
  const stored = await chrome.storage.local.get(["session", "daily", "pet", "settings"]);
  const settings = { ...DEFAULT_STATE.settings, ...(stored.settings || {}) };
  const rules = settings.fastMode ? RULES.fast : RULES.normal;
  const prev = normalizeSession(stored.session);
  const daily = stored.daily && typeof stored.daily === "object" ? stored.daily : {};
  const pet = normalizePet(stored.pet);
  const petBefore = JSON.stringify(pet);
  let hatchedNow = false;

  // 0. 포만감: 경과 시간만큼 감소(EXP 지급 전에 계산해야 0%일 때 EXP가 멈춘다). 브라우저 시작이면 기준 시각만 맞춤
  const hungerEvent = applyFullnessDecay(pet, now, rules, { resetClock: reason === "startup", lastSyncAt: prev.lastActiveAt });

  // 1. 이전 상태로 경과 시간 정산
  if (reason !== "startup" && prev.counting && prev.domain && prev.lastActiveAt > 0) {
    const elapsed = Math.min(Math.max(0, now - prev.lastActiveAt), MAX_SETTLE_MS);
    if (elapsed > 0) {
      siteRecord(daily, localDateKey(now), prev.domain, prev.category).dwellMs += elapsed;
    }
  }

  // 2. 연속 체류 보너스: 이전 상태 기준으로 다 채운 구간만큼 지급하고 시작 시각을 그만큼 옮긴다(반복 지급)
  if (prev.counting && prev.streakStartAt > 0 && TRACKED_CATEGORIES.includes(prev.category)) {
    const completed = Math.floor((now - prev.streakStartAt) / rules.streakMs);
    if (completed > 0) {
      grantExp(pet, completed * rules.streakExp);
      prev.streakStartAt += completed * rules.streakMs;
    }
  }

  // 3. 지금 보고 있는 탭과 포커스·idle 상태
  let focused = false;
  let tab;
  try {
    const focusedWindow = await chrome.windows.getLastFocused();
    focused = Boolean(focusedWindow?.focused);
    [tab] = await chrome.tabs.query({ active: true, windowId: focusedWindow.id });
  } catch {
    // 열린 창이 없음
  }
  const { domain, category } = classifyTab(tab, domainData, settings);
  const session = {
    ...prev,
    activeTabId: tab?.id ?? 0,
    domain,
    category,
    idleState: idleState ?? (["startup", "installed"].includes(reason) ? await chrome.idle.queryState(rules.idleSec) : prev.idleState),
    audible: tab?.audible === true,
    lastActiveAt: now
  };
  session.counting = countingFor(session, focused);

  // 4. 연속 체류 타이머: 세기 중단·탭 전환·카테고리 변경 시 초기화
  if (!session.counting || !TRACKED_CATEGORIES.includes(session.category)) {
    session.streakStartAt = 0;
  } else if (reason === "activated" || session.category !== prev.category || !prev.counting || prev.streakStartAt === 0) {
    session.streakStartAt = now;
  }

  // 5. 방문: 활성 탭의 URL 변경(SPA 포함) 또는 다른 도메인 탭으로 전환·복귀
  const isVisit = Boolean(domain) && (
    (reason === "navigated" && navigatedTabId === tab?.id) ||
    (["activated", "focus", "startup", "installed"].includes(reason) && domain !== prev.domain)
  );
  if (isVisit) {
    const dateKey = localDateKey(now);
    const site = siteRecord(daily, dateKey, domain, category);
    const yesterdayVisit = daily[localDateKey(now - 24 * 60 * 60 * 1000)]?.sites?.[domain]?.lastVisitAt ?? 0;
    const lastVisitAt = Math.max(site.lastVisitAt || 0, yesterdayVisit);
    site.count += 1;
    site.category = category;
    site.lastVisitAt = now;

    if (category !== "etc") {
      if (!isHatched(pet)) {
        // 부화 전: EXP 없이 서로 다른 도메인만 모은다
        if (!pet.hatchVisits.includes(domain)) pet.hatchVisits.push(domain);
        if (pet.hatchVisits.length >= HATCH_VISITS_NEEDED) {
          pet.form = "baby";
          pet.level = 1;
          pet.exp = 0;
          // 포만감은 부화 시각부터 100%로 시작해 줄어든다
          pet.fullness = 100;
          pet.lastFullnessCalcAt = now;
          pet.hungerNotified = false;
          pet.starvingNotified = false;
          hatchedNow = true;
        }
      } else if (now - lastVisitAt >= VISIT_EXP_COOLDOWN_MS) {
        grantExp(pet, rules.visitExp);
      }
    }
  }

  // 5-1. 검색어: 활성 탭의 URL 변경에서만 추출(유튜브 SPA 재검색 포함). 제외 대상이면 domain이 비어 기록하지 않는다
  if (reason === "navigated" && navigatedTabId === tab?.id && domain) {
    const term = extractSearchTerm(tab.url);
    if (term) recordSearch(daily, session, term, now);
  }

  // 6. 진화: 레벨 10의 배수를 처음 넘었으면 최근 7일 성향으로 한 번 판정
  const evolvedTo = maybeEvolve(pet, daily, now);

  const update = { session, daily };
  if (JSON.stringify(pet) !== petBefore) update.pet = pet;
  await chrome.storage.local.set(update);

  const tabId = session.activeTabId;
  const fail = (what) => (error) => console.error(`${what}을 보내지 못했습니다.`, error);
  if (hatchedNow) {
    announce({ notificationId: "web-agotchi-hatch", text: HATCH_TEXT, tabId, settings, reaction: { expression: "happy" } })
      .catch(fail("부화 축하"));
  }
  if (evolvedTo) {
    announce({ notificationId: "web-agotchi-evolve", text: EVOLVE_TEXTS[evolvedTo], tabId, settings, reaction: { expression: "happy", effect: "evolve" } })
      .catch(fail("진화 알림"));
  }
  if (hungerEvent === "hunger") {
    announce({ notificationId: "web-agotchi-hunger", text: HUNGER_TEXT, tabId, settings }).catch(fail("배고픔 알림"));
  } else if (hungerEvent === "starving") {
    announce({ notificationId: "web-agotchi-starving", text: STARVING_TEXT, tabId, settings }).catch(fail("굶주림 알림"));
  }
  return session;
}

function enqueueSync(options) {
  return enqueue(() => syncSession(options), `체류 정산(${options.reason})`);
}

// content script가 아직 로드 중일 수 있어(새 페이지로 이동하며 부화한 경우) 탭 로드가 끝날 때까지 잠깐 기다린다.
async function waitForTabReady(tabId, timeoutMs = 15000) {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab || tab.status === "complete") return Boolean(tab);
  return new Promise((resolve) => {
    const timer = setTimeout(() => finish(false), timeoutMs);
    function finish(ok) {
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(listener);
      resolve(ok);
    }
    function listener(updatedId, changeInfo) {
      if (updatedId === tabId && changeInfo.status === "complete") finish(true);
    }
    chrome.tabs.onUpdated.addListener(listener);
  });
}

async function sendBubbleWithRetry(tabId, text) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const response = await chrome.tabs.sendMessage(tabId, { type: "SHOW_BUBBLE", text });
      return response?.shown === true;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 500)); // content script 준비 대기
    }
  }
  return false; // content script가 없는 페이지 등: 말풍선은 버린다
}

function isBubbleIntervalActive(bubble, settings, now) {
  const configuredMinutes = Number(settings?.bubbleIntervalMin);
  const intervalMinutes = [5, 10, 30, 60].includes(configuredMinutes)
    ? configuredMinutes
    : DEFAULT_STATE.settings.bubbleIntervalMin;
  const lastShownAt = Number.isFinite(bubble?.lastShownAt) ? bubble.lastShownAt : 0;
  return now - lastShownAt < intervalMinutes * 60 * 1000;
}

async function sendBubbleAndRecord(tabId, text, { automatic, bypassInterval = false, context }) {
  return enqueue(async () => {
    const stored = await chrome.storage.local.get(["bubble", "settings"]);
    const settings = { ...DEFAULT_STATE.settings, ...(stored.settings || {}) };
    if (automatic && settings.quietMode) return false;

    const bubble = { ...DEFAULT_STATE.bubble, ...(stored.bubble || {}) };
    if (automatic && !bypassInterval && isBubbleIntervalActive(bubble, settings, Date.now())) return false;

    const shown = await sendBubbleWithRetry(tabId, text);
    if (shown) {
      await chrome.storage.local.set({ bubble: { ...bubble, lastShownAt: Date.now() } });
    }
    return shown;
  }, context);
}

/**
 * 부화·진화·배고픔·굶주림 공통: 알림 1회 + (활성 탭 준비 후) 모든 탭 반응 + 활성 탭 말풍선.
 * 조용히 모드면 말풍선만 생략한다(PRD FR-24). 진화·굶주림은 말풍선 간격과 관계없이 바로 띄운다.
 * reaction: pet.reaction에 기록할 반응(예: { expression: "happy", effect: "evolve" }). 없으면 반응 없음
 */
async function announce({ notificationId, text, tabId, settings, reaction }) {
  chrome.notifications.create(notificationId, {
    type: "basic",
    iconUrl: chrome.runtime.getURL("images/icon128.png"),
    title: "Web-agotchi",
    message: text
  }).catch((error) => console.error("알림을 보내지 못했습니다.", error));

  if (tabId) await waitForTabReady(tabId);
  if (reaction) {
    await enqueue(async () => {
      const { pet } = await chrome.storage.local.get("pet");
      await chrome.storage.local.set({ pet: { ...normalizePet(pet), reaction: { ...reaction, at: Date.now() } } });
    }, "펫 반응 저장");
  }
  if (tabId && !settings.quietMode) {
    const bypassInterval = notificationId === "web-agotchi-evolve" || notificationId === "web-agotchi-starving";
    await sendBubbleAndRecord(tabId, text, {
      automatic: true,
      bypassInterval,
      context: "자동 말풍선"
    });
  }
}

async function ensureTickAlarm(fastMode) {
  const periodInMinutes = fastMode ? RULES.fast.tickMin : RULES.normal.tickMin;
  const existing = await chrome.alarms.get(TICK_ALARM);
  if (!existing || existing.periodInMinutes !== periodInMinutes) {
    await chrome.alarms.create(TICK_ALARM, { periodInMinutes });
  }
}

function idleSecFor(fastMode) {
  return fastMode ? RULES.fast.idleSec : RULES.normal.idleSec;
}

// fastMode를 모르면 저장된 설정에서 읽는다. resync면 새 기준의 현재 idle 상태로 세션을 다시 정산한다.
async function applyIdleDetection(fastMode, { resync = false } = {}) {
  if (fastMode === undefined) {
    const { settings } = await chrome.storage.local.get("settings");
    fastMode = Boolean(settings?.fastMode);
  }
  const seconds = idleSecFor(fastMode);
  chrome.idle.setDetectionInterval(seconds);
  if (resync) {
    const idleState = await chrome.idle.queryState(seconds);
    await enqueueSync({ reason: "idle", idleState });
  }
}

async function ensureTickAlarmFromSettings() {
  const { settings } = await chrome.storage.local.get("settings");
  await ensureTickAlarm(Boolean(settings?.fastMode));
}

async function feedPet() {
  const state = await getState();
  if (typeof state.pet?.fullness !== "number" || !Number.isFinite(state.pet.fullness)) {
    throw new Error("저장된 포만감 정보가 올바르지 않습니다.");
  }

  // 먹기 전에 그동안 줄어든 만큼 먼저 반영한다
  const now = Date.now();
  const pet = normalizePet(state.pet);
  const rules = state.settings?.fastMode ? RULES.fast : RULES.normal;
  // 간식을 주는 순간에 경계를 지났다면 배고픔·굶주림 알림은 보내지 않는다(사용자가 이미 간식을 주고 있음).
  applyFullnessDecay(pet, now, rules, { lastSyncAt: state.session?.lastActiveAt ?? 0 });
  pet.fullness = Math.min(100, pet.fullness + 15);
  // 50% 위로 회복됐을 때만 알림 플래그를 초기화한다(PRD FR-12)
  if (pet.fullness > HUNGER_THRESHOLD) {
    pet.hungerNotified = false;
    pet.starvingNotified = false;
  }
  pet.reaction = { expression: "happy", at: now };
  await chrome.storage.local.set({ pet });
  return { ok: true, pet };
}

// ---------- 일일 요약·리포트 ----------

async function sendSummaryBubble(tabId, text) {
  try {
    const response = await chrome.tabs.sendMessage(tabId, { type: "SHOW_BUBBLE", text });
    return response?.shown === true;
  } catch {
    return false; // content script가 없는 페이지
  }
}

/**
 * 자동 일일 요약(PRD FR-22): 날짜가 바뀐 뒤 첫 페이지(PAGE_READY)에서 어제를 요약한다.
 * - 활성 탭에서 보낸 PAGE_READY만 처리한다(말풍선은 현재 활성 탭에만).
 * - 말풍선이 실제로 표시됐을 때만 lastSummaryDate를 오늘로 바꾼다(전체화면 등으로 못 띄우면 다음 페이지에서 다시).
 * - 어제 기록이 없으면 요약 없이 lastSummaryDate만 바꾼다. 조용히 모드면 말풍선 대신 알림으로 보낸다.
 */
function deliverDailySummary(tab) {
  if (!tab?.id || !tab.active || tab.incognito) return Promise.resolve({ ok: true, shown: false });
  return enqueue(async () => {
    const now = Date.now();
    const todayKey = localDateKey(now);
    const stored = await chrome.storage.local.get(["bubble", "settings"]);
    const bubble = { ...DEFAULT_STATE.bubble, ...(stored.bubble || {}) };
    if (bubble.lastSummaryDate === todayKey) return { ok: true, shown: false };

    const markDone = (extra = {}) => chrome.storage.local.set({ bubble: { ...bubble, lastSummaryDate: todayKey, ...extra } });
    const text = await summarize(localDateKey(now - DAY_MS));
    if (!text) {
      await markDone();
      return { ok: true, shown: false };
    }
    if (stored.settings?.quietMode) {
      await chrome.notifications.create("web-agotchi-summary", {
        type: "basic",
        iconUrl: chrome.runtime.getURL("images/icon128.png"),
        title: "Web-agotchi",
        message: text
      });
      await markDone();
      return { ok: true, shown: false, notified: true };
    }
    if (isBubbleIntervalActive(bubble, stored.settings || DEFAULT_STATE.settings, now)) {
      await markDone();
      return { ok: true, shown: false, dropped: true };
    }
    const shown = await sendSummaryBubble(tab.id, text);
    if (shown) await markDone({ lastShownAt: Date.now() });
    return { ok: true, shown };
  }, "일일 요약");
}

// [오늘 요약 듣기]: 현재 탭을 정산한 뒤 오늘 요약을 활성 탭 펫 말풍선으로. 펫이 없는 페이지면 shown: false(팝업이 직접 표시)
async function playTodaySummary() {
  await enqueueSync({ reason: "popup" });
  const text = (await summarize(localDateKey(Date.now()))) ?? (await loadReportData()).messages.summary.empty;
  const shown = await enqueue(async () => {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (!tab?.id || tab.incognito) return false;
    const didShow = await sendSummaryBubble(tab.id, text);
    if (didShow) {
      const { bubble: storedBubble } = await chrome.storage.local.get("bubble");
      const bubble = { ...DEFAULT_STATE.bubble, ...(storedBubble || {}) };
      await chrome.storage.local.set({ bubble: { ...bubble, lastShownAt: Date.now() } });
    }
    return didShow;
  }, "버튼 요약 말풍선");
  return { ok: true, text, shown };
}

// 7일이 지난 daily 버킷을 지운다(오늘 포함 최근 7일 보관). 펫 레벨·EXP·진화 상태는 건드리지 않는다.
function cleanupDaily() {
  return enqueue(async () => {
    const cutoff = localDateKey(Date.now() - (KEEP_DAYS - 1) * DAY_MS);
    const { daily } = await chrome.storage.local.get("daily");
    if (!daily || typeof daily !== "object") return 0;
    const kept = {};
    let removed = 0;
    for (const [dateKey, record] of Object.entries(daily)) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(dateKey) && dateKey < cutoff) removed += 1;
      else kept[dateKey] = record;
    }
    if (removed > 0) await chrome.storage.local.set({ daily: kept });
    return removed;
  }, "오래된 기록 정리");
}

async function ensureCleanupAlarm() {
  if (!(await chrome.alarms.get(CLEANUP_ALARM))) {
    await chrome.alarms.create(CLEANUP_ALARM, { periodInMinutes: 24 * 60 });
  }
}

async function handleMessage(message, sender) {
  if (!message || typeof message.type !== "string") {
    throw new Error("잘못된 요청입니다.");
  }

  if (message.type === "PAGE_READY") {
    return deliverDailySummary(sender?.tab);
  }

  if (message.type === "PLAY_SUMMARY") {
    return playTodaySummary();
  }

  if (message.type === "GET_STATE") {
    return { ok: true, state: await getState() };
  }

  if (message.type === "SETTLE_NOW") {
    // 팝업을 열 때 현재 탭의 미정산 시간을 반영한다
    await enqueueSync({ reason: "popup" });
    return { ok: true };
  }

  if (message.type === "FEED") {
    // 추적 정산과 같은 pet 값을 고치므로 같은 줄에 세운다
    return enqueue(() => feedPet(), "간식주기");
  }

  if (message.type === "OPEN_TAB") {
    let url;
    try {
      url = new URL(message.url);
    } catch {
      throw new Error("열 수 없는 주소입니다.");
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      throw new Error("http(s) 주소만 열 수 있습니다.");
    }
    await chrome.tabs.create({ url: url.href });
    return { ok: true };
  }

  if (message.type === "RESET") {
    await enqueue(async () => {
      await chrome.storage.local.clear();
      await chrome.storage.local.set(structuredClone(DEFAULT_STATE));
    }, "초기화");
    enqueueSync({ reason: "startup" }); // 지금 보고 있는 탭부터 다시 세기 시작
    return { ok: true };
  }

  if (message.type === "RECOMMEND") {
    return enqueue(async () => {
      const state = await getState();
      const data = await loadRecommendationData();
      const now = Date.now();
      const result = generateRecommendations({
        daily: state.daily,
        curatedSites: data.curatedSites,
        names: data.names,
        stopwords: data.stopwords,
        now
      });
      const recommendation = {
        generatedAt: now,
        basis: result.basis,
        items: result.items
      };
      const pet = {
        ...normalizePet(state.pet),
        reaction: { expression: "recommend", at: now }
      };
      await chrome.storage.local.set({ recommendation, pet });
      return { ok: true, state: { recommendation, pet } };
    }, "추천 생성");
  }

  throw new Error(`지원하지 않는 요청입니다: ${message.type}`);
}

// 서비스 워커가 시작될 때마다 모드에 맞는 idle 기준을 설정한다(일반 5분, Fast Mode 60초).
applyIdleDetection().catch((error) => console.error("idle 기준을 설정하지 못했습니다.", error));

chrome.runtime.onInstalled.addListener(() => {
  const ready = ensureDefaultState().catch((error) => {
    console.error("기본 상태를 초기화하지 못했습니다.", error);
  });
  ready
    .then(() => Promise.all([ensureWeatherAlarm(), refreshWeather("install")]))
    .catch(onWeatherError("설치 후 날씨 준비"));
  ready
    .then(() => ensureTickAlarmFromSettings())
    // 설치·업데이트·확장 프로그램 새로고침: 브라우저는 켜져 있었으므로 미정산 시간을 정상 정산한다
    .then(() => enqueueSync({ reason: "installed" }))
    .catch((error) => console.error("설치 후 추적 준비 중 오류가 발생했습니다.", error));
  ready
    .then(() => Promise.all([ensureCleanupAlarm(), cleanupDaily()]))
    .catch((error) => console.error("오래된 기록 정리를 준비하지 못했습니다.", error));
});

chrome.runtime.onStartup.addListener(() => {
  Promise.all([ensureWeatherAlarm(), refreshWeather("startup")]).catch(onWeatherError("시작 시 날씨 갱신"));
  // 브라우저가 꺼져 있던 시간은 체류로 정산하지 않는다(startup은 lastActiveAt만 지금으로 맞춤)
  ensureTickAlarmFromSettings()
    .then(() => enqueueSync({ reason: "startup" }))
    .catch((error) => console.error("시작 시 추적 준비 중 오류가 발생했습니다.", error));
  // 브라우저 시작 시에도 7일 지난 기록을 한 번 정리한다
  Promise.all([ensureCleanupAlarm(), cleanupDaily()])
    .catch((error) => console.error("시작 시 기록 정리 중 오류가 발생했습니다.", error));
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === WEATHER_ALARM) {
    refreshWeather("alarm").catch(onWeatherError("정기 날씨 갱신"));
  }
  if (alarm.name === TICK_ALARM) {
    // 보조 정산 + 연속 체류 보너스 판정
    enqueueSync({ reason: "tick" });
  }
  if (alarm.name === CLEANUP_ALARM) {
    cleanupDaily();
  }
});

chrome.tabs.onActivated.addListener(() => {
  enqueueSync({ reason: "activated" });
});

// status === "complete"를 기다리지 않는다. SPA(유튜브 등)는 URL만 바뀌므로 changeInfo.url로 이동을 처리한다.
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (!tab.active) return;
  if (changeInfo.url) {
    enqueueSync({ reason: "navigated", navigatedTabId: tabId });
  }
  if (Object.hasOwn(changeInfo, "title")) {
    enqueue(() => collectTitleKeywords(tab, changeInfo.title), "페이지 제목 키워드 수집");
  }
  if (!changeInfo.url && !Object.hasOwn(changeInfo, "title") && Object.hasOwn(changeInfo, "audible")) {
    enqueueSync({ reason: "audible" });
  }
});

// WINDOW_ID_NONE이면 브라우저 밖으로 포커스가 나간 것: syncSession이 창 포커스를 다시 확인해 세기를 멈춘다.
chrome.windows.onFocusChanged.addListener(() => {
  enqueueSync({ reason: "focus" });
});

chrome.idle.onStateChanged.addListener((idleState) => {
  enqueueSync({ reason: "idle", idleState });
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local") return;

  // 팝업에서 도시를 고르거나 바꾸면 즉시 다시 가져온다.
  const oldCity = changes.weather?.oldValue?.city;
  const newCity = changes.weather?.newValue?.city;
  if (Object.hasOwn(changes, "weather") && newCity && newCity !== oldCity) {
    refreshWeather("city").catch(onWeatherError("도시 변경 후 날씨 갱신"));
  }

  if (Object.hasOwn(changes, "weather") || Object.hasOwn(changes, "settings")) {
    notifyRainStart(changes).catch(onWeatherError("비 시작 말풍선 전송"));
  }

  if (Object.hasOwn(changes, "settings")) {
    const before = changes.settings.oldValue ?? {};
    const after = changes.settings.newValue ?? {};
    if (Boolean(before.fastMode) !== Boolean(after.fastMode)) {
      // Fast Mode: tick 30초, 연속 체류 1분 기준
      ensureTickAlarm(Boolean(after.fastMode)).catch((error) => console.error("tick 알람을 바꾸지 못했습니다.", error));
      // idle 기준도 바로 바꾸고, 새 기준으로 본 현재 상태를 반영한다
      applyIdleDetection(Boolean(after.fastMode), { resync: true })
        .catch((error) => console.error("idle 기준을 바꾸지 못했습니다.", error));
    }
    if (JSON.stringify(before.hiddenDomains ?? []) !== JSON.stringify(after.hiddenDomains ?? [])) {
      enqueueSync({ reason: "settings" }); // 지금 탭이 숨김 사이트가 됐으면 바로 세기 중단
    }
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message, sender)
    .then(sendResponse)
    .catch((error) => {
      console.error("요청을 처리하지 못했습니다.", error);
      sendResponse({
        ok: false,
        error: error instanceof Error ? error.message : "요청을 처리하지 못했습니다."
      });
    });

  return true;
});
