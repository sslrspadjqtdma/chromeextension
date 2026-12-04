// 테스트 전용: background.js가 쓰는 chrome.* API와 시계를 흉내 낸다.
// 확장 프로그램은 이 파일을 불러오지 않는다(manifest에서 참조하지 않음).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PROJECT_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const EXTENSION_ORIGIN = "chrome-extension://test-extension/";

export const SECOND = 1000;
export const MINUTE = 60 * SECOND;

let activeEnv = null;
const realDateNow = Date.now;
Date.now = () => (activeEnv ? activeEnv.clock : realDateNow());

let instanceCounter = 0;
const clone = (value) => (value === undefined ? undefined : structuredClone(value));
// background.js의 비동기 처리(storage, fetch, 작업 큐)가 끝나도록 잠깐 기다린다(실제 시간).
export const flush = (ms = 25) => new Promise((resolve) => setTimeout(resolve, ms));

export function localDateKey(ms) {
  const date = new Date(ms);
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * 가짜 Chrome 환경을 만든다. storage는 env.store에 남아 서비스 워커를 다시 불러와도 유지된다.
 * idle은 Chrome처럼 setDetectionInterval로 정한 초 동안 입력이 없을 때만 "idle"이 된다.
 */
export function createEnv({ start = new Date(2026, 11, 4, 10, 0, 0).getTime(), store = {} } = {}) {
  const env = {
    clock: start,
    store: clone(store),
    listeners: null,
    alarms: new Map(),
    sentMessages: [],
    notifications: [],
    networkCalls: [],
    idleIntervals: [],
    idleSeconds: 60, // Chrome 기본값
    idleState: "active",
    lastInputAt: start,
    focused: true,
    tab: { id: 1, windowId: 1, url: "chrome://newtab/", audible: false, incognito: false, status: "complete", active: true }
  };

  const resetListeners = () => {
    env.listeners = { changed: [], installed: [], startup: [], alarm: [], message: [], activated: [], updated: [], focus: [], idle: [] };
  };
  resetListeners();
  env.resetListeners = resetListeners;

  const fireStorageChange = (changes) => {
    setTimeout(() => env.listeners.changed.forEach((listener) => listener(changes, "local")), 0);
  };

  env.chrome = {
    storage: {
      local: {
        async get(keys) {
          if (keys === null || keys === undefined) return clone(env.store);
          const list = typeof keys === "string" ? [keys] : keys;
          return Object.fromEntries(list.filter((key) => key in env.store).map((key) => [key, clone(env.store[key])]));
        },
        async set(items) {
          const changes = {};
          for (const [key, value] of Object.entries(items)) {
            changes[key] = { oldValue: clone(env.store[key]), newValue: clone(value) };
            env.store[key] = clone(value);
          }
          fireStorageChange(changes);
        },
        async clear() {
          const changes = {};
          for (const key of Object.keys(env.store)) {
            changes[key] = { oldValue: env.store[key] };
            delete env.store[key];
          }
          fireStorageChange(changes);
        }
      },
      onChanged: { addListener: (listener) => env.listeners.changed.push(listener) }
    },
    runtime: {
      getURL: (path) => EXTENSION_ORIGIN + path,
      onInstalled: { addListener: (listener) => env.listeners.installed.push(listener) },
      onStartup: { addListener: (listener) => env.listeners.startup.push(listener) },
      onMessage: { addListener: (listener) => env.listeners.message.push(listener) }
    },
    alarms: {
      async get(name) { return clone(env.alarms.get(name)); },
      async create(name, info) { env.alarms.set(name, { name, ...info }); },
      onAlarm: { addListener: (listener) => env.listeners.alarm.push(listener) }
    },
    tabs: {
      async query() { return [clone(env.tab)]; },
      async get() { return clone(env.tab); },
      // env.bubbleShown=false면 content script가 말풍선을 못 띄운 것(전체화면 등), "missing"이면 content script 없음
      async sendMessage(tabId, message) {
        env.sentMessages.push({ tabId, ...message });
        if (env.bubbleShown === "missing") throw new Error("Could not establish connection. Receiving end does not exist.");
        return { ok: true, shown: env.bubbleShown !== false };
      },
      async create() {},
      onActivated: { addListener: (listener) => env.listeners.activated.push(listener) },
      onUpdated: {
        addListener: (listener) => env.listeners.updated.push(listener),
        removeListener: (listener) => {
          const index = env.listeners.updated.indexOf(listener);
          if (index >= 0) env.listeners.updated.splice(index, 1);
        }
      }
    },
    windows: {
      WINDOW_ID_NONE: -1,
      async getLastFocused() { return { id: env.tab.windowId, focused: env.focused }; },
      onFocusChanged: { addListener: (listener) => env.listeners.focus.push(listener) }
    },
    idle: {
      setDetectionInterval(seconds) {
        env.idleSeconds = seconds;
        env.idleIntervals.push(seconds);
      },
      async queryState(seconds) {
        if (env.idleState === "locked") return "locked";
        return env.clock - env.lastInputAt >= seconds * SECOND ? "idle" : "active";
      },
      onStateChanged: { addListener: (listener) => env.listeners.idle.push(listener) }
    },
    notifications: {
      async create(id, options) { env.notifications.push({ id, ...options }); return id; }
    }
  };

  // 확장 프로그램 안의 파일(data/*.json, config.json)은 디스크에서 읽고, 그 밖의 네트워크 요청은 막는다.
  env.fetch = async (input) => {
    const url = String(input);
    if (url.startsWith(EXTENSION_ORIGIN)) {
      const relative = url.slice(EXTENSION_ORIGIN.length);
      if (relative === "config.json") throw new TypeError("Failed to fetch"); // 테스트에서는 키 없음
      const file = path.join(PROJECT_ROOT, relative);
      if (!fs.existsSync(file)) throw new TypeError("Failed to fetch");
      return new Response(fs.readFileSync(file));
    }
    env.networkCalls.push(url.split("?")[0]);
    throw new TypeError("network disabled in tests");
  };

  // ---------- 서비스 워커 ----------

  // background.js를 새 모듈 인스턴스로 불러온다(메모리 변수는 새로, storage는 env.store 그대로).
  env.loadServiceWorker = async () => {
    activeEnv = env;
    globalThis.self = globalThis;
    globalThis.chrome = env.chrome;
    globalThis.fetch = env.fetch;
    resetListeners();
    instanceCounter += 1;
    await import(`../../background.js?instance=${instanceCounter}`);
    await flush();
  };

  env.install = async () => {
    env.listeners.installed.forEach((listener) => listener({ reason: "install" }));
    await flush(60);
  };

  env.restartServiceWorker = async () => {
    await env.loadServiceWorker();
  };

  // ---------- 사용자 행동 ----------

  env.navigate = async (url, extra = {}) => {
    env.tab = { ...env.tab, url, ...extra };
    env.listeners.updated.forEach((listener) => listener(env.tab.id, { url }, clone(env.tab)));
    await flush();
  };

  env.updateTitle = async (title) => {
    env.tab = { ...env.tab, title };
    env.listeners.updated.forEach((listener) => listener(env.tab.id, { title }, clone(env.tab)));
    await flush();
  };

  env.switchTab = async (tab) => {
    env.tab = { ...env.tab, ...tab };
    env.listeners.activated.forEach((listener) => listener({ tabId: env.tab.id, windowId: env.tab.windowId }));
    await flush();
  };

  env.setAudible = async (audible) => {
    env.tab = { ...env.tab, audible };
    env.listeners.updated.forEach((listener) => listener(env.tab.id, { audible }, clone(env.tab)));
    await flush();
  };

  env.setFocus = async (focused) => {
    env.focused = focused;
    env.listeners.focus.forEach((listener) => listener(focused ? env.tab.windowId : -1));
    await flush();
  };

  env.setIdleState = async (state) => {
    env.idleState = state;
    env.listeners.idle.forEach((listener) => listener(state));
    await flush();
  };

  env.userInput = async () => {
    env.lastInputAt = env.clock;
    if (env.idleState === "idle") await env.setIdleState("active");
  };

  env.setSettings = async (patch) => {
    await env.chrome.storage.local.set({ settings: { ...env.store.settings, ...patch } });
    await flush(40);
  };

  // 팝업처럼 background에 메시지를 보내고 응답을 받는다(FEED, SETTLE_NOW 등).
  // content script가 보내는 메시지(PAGE_READY)는 sender에 { tab }을 넣는다.
  env.sendMessage = async (message, sender = {}) => {
    const response = await new Promise((resolve) => {
      env.listeners.message.forEach((listener) => listener(message, sender, resolve));
    });
    await flush();
    return response;
  };

  env.fireStartup = async () => {
    env.listeners.startup.forEach((listener) => listener());
    await flush(60);
  };

  env.fireTick = async () => {
    env.listeners.alarm.forEach((listener) => listener({ name: "tick" }));
    await flush();
  };

  /**
   * 가짜 시계를 ms만큼 진행한다. 10초 단위로 움직이며
   * - tick 알람 주기(periodInMinutes)가 지날 때마다 tick을 보내고
   * - 입력 없이 idle 기준 시간이 지나면 Chrome처럼 "idle" 이벤트를 보낸다.
   * active: true면 사용자가 계속 입력 중인 것으로 본다(idle이 되지 않음).
   */
  env.stay = async (ms, { step = 10 * SECOND, active = false } = {}) => {
    const end = env.clock + ms;
    let nextTickAt = env.nextTickAt ?? env.clock + tickPeriodMs();
    while (env.clock < end) {
      env.clock = Math.min(env.clock + step, end);
      if (active) env.lastInputAt = env.clock;
      if (env.idleState === "active" && env.clock - env.lastInputAt >= env.idleSeconds * SECOND) {
        await env.setIdleState("idle");
      }
      if (env.clock >= nextTickAt) {
        await env.fireTick();
        nextTickAt = env.clock + tickPeriodMs();
      }
    }
    env.nextTickAt = nextTickAt;
  };

  function tickPeriodMs() {
    const period = env.alarms.get("tick")?.periodInMinutes ?? 1;
    return period * MINUTE;
  }

  // ---------- 조회 ----------

  env.today = () => localDateKey(env.clock);
  env.site = (domain, dateKey = env.today()) => env.store.daily?.[dateKey]?.sites?.[domain];
  env.dwell = (domain) => env.site(domain)?.dwellMs ?? 0;
  env.allDomains = () => Object.values(env.store.daily ?? {}).flatMap((day) => Object.keys(day.sites ?? {}));

  return env;
}
