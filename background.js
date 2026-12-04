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
    city: "Seoul",
    main: "",
    temp: null,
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
  ensureDefaultState().catch((error) => {
    console.error("기본 상태를 초기화하지 못했습니다.", error);
  });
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
