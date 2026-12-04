// sprites.js는 전역(self.SPRITES)에 비 판정 함수를 둔다. 팝업·페이지 펫과 같은 판정을 쓰기 위해 부수 효과로 불러온다.
import "./sprites.js";

const { isRainyWeather } = self.SPRITES;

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
    audible: false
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
  if (after.settings?.quietMode) return; // 조용히 모드: 자동 말풍선 보내지 않음

  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab?.id || tab.incognito) return;
  try {
    await chrome.tabs.sendMessage(tab.id, { type: "SHOW_BUBBLE", text: RAIN_BUBBLE_TEXT });
  } catch {
    // content script가 없는 페이지(chrome://, 웹 스토어 등)는 말풍선을 버린다(PRD 7장).
  }
}

function onWeatherError(context) {
  return (error) => console.error(`${context} 중 오류가 발생했습니다.`, error);
}

async function handleMessage(message) {
  if (!message || typeof message.type !== "string") {
    throw new Error("잘못된 요청입니다.");
  }

  if (message.type === "GET_STATE") {
    return { ok: true, state: await getState() };
  }

  if (message.type === "FEED") {
    const state = await getState();
    const fullness = state.pet.fullness;
    if (typeof fullness !== "number" || !Number.isFinite(fullness)) {
      throw new Error("저장된 포만감 정보가 올바르지 않습니다.");
    }

    const pet = {
      ...state.pet,
      fullness: Math.min(100, fullness + 15),
      hungerNotified: false,
      starvingNotified: false,
      reaction: { expression: "happy", at: Date.now() }
    };
    await chrome.storage.local.set({ pet });
    return { ok: true, pet };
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
    await chrome.storage.local.clear();
    await chrome.storage.local.set(structuredClone(DEFAULT_STATE));
    return { ok: true };
  }

  if (message.type === "RECOMMEND") {
    throw new Error("추천 기능은 아직 연결되지 않았습니다.");
  }

  throw new Error(`지원하지 않는 요청입니다: ${message.type}`);
}

chrome.runtime.onInstalled.addListener(() => {
  ensureDefaultState()
    .catch((error) => {
      console.error("기본 상태를 초기화하지 못했습니다.", error);
    })
    .then(() => Promise.all([ensureWeatherAlarm(), refreshWeather("install")]))
    .catch(onWeatherError("설치 후 날씨 준비"));
});

chrome.runtime.onStartup.addListener(() => {
  Promise.all([ensureWeatherAlarm(), refreshWeather("startup")]).catch(onWeatherError("시작 시 날씨 갱신"));
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === WEATHER_ALARM) {
    refreshWeather("alarm").catch(onWeatherError("정기 날씨 갱신"));
  }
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
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  handleMessage(message)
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
