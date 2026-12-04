import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { test } from "node:test";
import assert from "node:assert/strict";

const contentScript = readFileSync(new URL("../content.js", import.meta.url), "utf8");
const messages = JSON.parse(readFileSync(new URL("../data/messages.json", import.meta.url), "utf8"));
const categories = JSON.parse(readFileSync(new URL("../data/categories.json", import.meta.url), "utf8"));
const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
const greetings = messages.click;

function createElement() {
  const listeners = new Map();
  const classes = new Set();
  return {
    classList: {
      add: (...names) => names.forEach((name) => classes.add(name)),
      remove: (...names) => names.forEach((name) => classes.delete(name)),
      toggle: (name, force) => {
        if (force ?? !classes.has(name)) classes.add(name);
        else classes.delete(name);
      },
      contains: (name) => classes.has(name)
    },
    dataset: {},
    hidden: false,
    innerHTML: "",
    offsetWidth: 0,
    style: {},
    textContent: "",
    addEventListener(type, listener) {
      listeners.set(type, listener);
    },
    dispatch(type, event = {}) {
      return listeners.get(type)?.(event);
    },
    setAttribute() {}
  };
}

function assertGreetingSpeechRules(line) {
  assert.ok(line.length <= 30, `greeting exceeds 30 characters: ${line}`);
  assert.match(line, /크앙[!?]*$/u, `greeting should end with 크앙: ${line}`);
  assert.doesNotMatch(line, /\p{Extended_Pictographic}/u, `greeting should not contain emoji: ${line}`);
  const punctuation = line.match(/[!?]+/gu) ?? [];
  assert.ok(
    punctuation.every((run) => run.length === 2 || run.length === 3),
    `greeting punctuation must use pairs or triplets: ${line}`
  );
}

async function loadContentScript({
  form = "baby",
  hour = 12,
  random = 0,
  hostname = "github.com",
  iframe = false,
  existingHost = false,
  deferGreetingData = false,
  failGreetingData = false,
  quietMode = false
} = {}) {
  const elements = new Map([
    [".wrap", createElement()],
    [".pet-box", createElement()],
    [".pet", createElement()],
    [".bubble", createElement()],
    [".bubble-text", createElement()],
    [".bubble-link", createElement()]
  ]);
  const host = createElement();
  const petBox = elements.get(".pet-box");
  petBox.insertAdjacentHTML = () => { petBox.lastElementChild = createElement(); };
  let appendCount = 0;
  let hostCreateCount = 0;
  let existingHostLookups = 0;
  let releaseGreetingData;
  const greetingDataGate = deferGreetingData
    ? new Promise((resolve) => { releaseGreetingData = resolve; })
    : Promise.resolve();
  const fetchedUrls = [];
  const notifications = [];
  const sentMessages = [];
  host.attachShadow = () => ({
    innerHTML: "",
    querySelector: (selector) => elements.get(selector)
  });
  host.remove = () => { host.isConnected = false; };
  host.isConnected = false;

  const document = {
    fullscreenElement: null,
    body: {
      append: (element) => {
        appendCount += 1;
        element.isConnected = true;
      }
    },
    createElement: () => {
      hostCreateCount += 1;
      return host;
    },
    getElementById: () => {
      existingHostLookups += 1;
      return existingHost ? host : null;
    },
    addEventListener() {}
  };
  const math = Object.create(Math);
  let randomValue = random;
  math.random = () => randomValue;
  const FixedDate = class extends Date {
    constructor(...args) {
      super(...(args.length > 0 ? args : [2026, 0, 1, hour]));
    }
    static now() {
      return 1000;
    }
  };
  const sandbox = {
    chrome: {
      runtime: {
        onMessage: { addListener: (listener) => { sandbox.onMessage = listener; } },
        getURL: (path) => `chrome-extension://test/${path}`,
        sendMessage: async (message) => {
          sentMessages.push(message);
          return { ok: true };
        }
      },
      notifications: {
        create: (...args) => {
          notifications.push(args);
          return Promise.resolve();
        }
      },
      storage: {
        local: {
          get: async () => ({
            pet: { form, fullness: 100 },
            weather: { fetchedAt: 0, main: "" },
            settings: { petVisible: true, hiddenDomains: [], quietMode }
          })
        },
        onChanged: { addListener() {} }
      }
    },
    console: { error() {}, warn() {} },
    document,
    location: { hostname },
    setTimeout: () => 1,
    clearTimeout() {},
    Date: FixedDate,
    Math: math,
    fetch: (url) => {
      fetchedUrls.push(url);
      if (failGreetingData) return Promise.reject(new Error("resource unavailable"));
      const data = url.endsWith("messages.json") ? messages : categories;
      return greetingDataGate.then(() => ({ ok: true, json: async () => data }));
    },
    SPRITES: { resolvePetForm: (pet) => pet?.form ?? "baby", isRainyWeather: () => false },
    renderPet: () => "<svg></svg>"
  };
  sandbox.self = sandbox;
  sandbox.window = sandbox;
  sandbox.top = iframe ? {} : sandbox;

  const run = () => runInNewContext(contentScript, sandbox);
  run();
  await new Promise((resolve) => setImmediate(resolve));
  return {
    document,
    onMessage: sandbox.onMessage,
    petButton: elements.get(".pet"),
    bubbleText: elements.get(".bubble-text"),
    releaseGreetingData,
    fetchedUrls,
    notifications,
    sentMessages,
    runAgain: run,
    setRandom(value) { randomValue = value; },
    get appendCount() { return appendCount; },
    get hostCreateCount() { return hostCreateCount; },
    get existingHostLookups() { return existingHostLookups; }
  };
}

test("SHOW_BUBBLE refuses fullscreen pages and accepts the same message after exit", async () => {
  const { document, onMessage } = await loadContentScript();
  document.fullscreenElement = {};

  const send = () => new Promise((resolve) => {
    onMessage({ type: "SHOW_BUBBLE", text: "오늘도 화이팅!! 크앙!!" }, {}, resolve);
  });
  const blocked = await send();
  assert.equal(blocked.ok, true);
  assert.equal(blocked.shown, false);

  document.fullscreenElement = null;
  const shown = await send();
  assert.equal(shown.ok, true);
  assert.equal(shown.shown, true);
});

test("all page-pet click greetings follow the speech rules", () => {
  assert.ok(Object.keys(greetings).length > 0);
  assert.equal(Object.values(greetings).flat().includes("반가워!! 크앙!!"), false);
  for (const [group, lines] of Object.entries(greetings)) {
    assert.ok(Array.isArray(lines) && lines.length > 0, `${group} should have greeting lines`);
    for (const line of lines) assertGreetingSpeechRules(line);
  }
});

test("content script loads greeting and category data from web-accessible resources", async () => {
  const resources = manifest.web_accessible_resources.find((entry) => (
    entry.resources.includes("data/messages.json") && entry.resources.includes("data/categories.json")
  ));
  assert.ok(resources);
  assert.deepEqual(resources.matches, ["<all_urls>"]);

  const page = await loadContentScript({
    hostname: "chzzk.naver.com",
    hour: 15,
    random: (greetings.general.length + 0.1) / (greetings.general.length + greetings.watch.length)
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(
    page.fetchedUrls.sort(),
    [
      "chrome-extension://test/data/categories.json",
      "chrome-extension://test/data/messages.json"
    ]
  );
  await page.petButton.dispatch("click");
  assert.equal(page.bubbleText.textContent, greetings.watch[0]);
});

test("page-pet click greetings use the specified local-hour ranges", async () => {
  for (let hour = 0; hour < 24; hour += 1) {
    let group = "";
    if ((hour >= 7 && hour <= 9) || (hour >= 11 && hour <= 14) || (hour >= 17 && hour <= 20)) {
      group = "meal";
    } else if (hour >= 22) {
      group = "night";
    } else if (hour <= 5) {
      group = "dawn";
    }

    const poolLength = greetings.general.length + (group ? greetings[group].length : 0);
    const random = group ? (greetings.general.length + 0.1) / poolLength : 0;
    const context = await loadContentScript({ hostname: "example.com", hour, random });
    await context.petButton.dispatch("click");
    assert.equal(
      context.bubbleText.textContent,
      group ? greetings[group][0] : greetings.general[0],
      `unexpected greeting group at hour ${hour}`
    );
  }
});

test("pet click combines time and site greetings, includes egg greetings, and avoids repeats", async () => {
  const lunchContext = await loadContentScript({
    hour: 8,
    random: (greetings.general.length + 0.1) / (greetings.general.length + greetings.meal.length + greetings.study.length)
  });
  await lunchContext.petButton.dispatch("click");
  assert.equal(lunchContext.bubbleText.textContent, greetings.meal[0]);
  assert.equal(lunchContext.petButton.classList.contains("is-happy"), true);

  for (const [category, hostname] of [
    ["watch", "chzzk.naver.com"],
    ["study", "github.com"],
    ["trend", "coupang.com"]
  ]) {
    const categoryContext = await loadContentScript({
      hostname,
      hour: 15,
      random: (greetings.general.length + 0.1) / (greetings.general.length + greetings[category].length)
    });
    await categoryContext.petButton.dispatch("click");
    assert.equal(categoryContext.bubbleText.textContent, greetings[category][0]);
  }

  const eggIndex = greetings.general.length + greetings.study.length;
  const eggContext = await loadContentScript({
    form: "egg",
    hostname: "github.com",
    hour: 15,
    random: (eggIndex + 0.1) / (eggIndex + greetings.egg.length)
  });
  await eggContext.petButton.dispatch("click");
  assert.equal(eggContext.bubbleText.textContent, greetings.egg[0]);

  const repeats = await loadContentScript();
  await repeats.petButton.dispatch("click");
  const first = repeats.bubbleText.textContent;
  await repeats.petButton.dispatch("click");
  assert.notEqual(repeats.bubbleText.textContent, first);
});

test("pet click chooses different loaded greetings instead of one hardcoded line", async () => {
  const page = await loadContentScript({ hostname: "github.com", hour: 15 });
  const displayed = [];
  for (const random of [0, 0.5, 0.9]) {
    page.setRandom(random);
    await page.petButton.dispatch("click");
    displayed.push(page.bubbleText.textContent);
  }
  assert.equal(new Set(displayed).size, displayed.length);
  assert.ok(displayed.some((line) => greetings.study.includes(line)));
});

test("pet click shows varied context greetings in-page without notifications, even in quiet mode", async () => {
  const page = await loadContentScript({
    hostname: "chzzk.naver.com",
    hour: 15,
    random: 0.5,
    quietMode: true
  });
  await page.petButton.dispatch("click");
  const firstGreeting = page.bubbleText.textContent;
  assert.equal(firstGreeting, greetings.watch[0]);
  assert.equal(page.petButton.classList.contains("is-happy"), true);

  page.setRandom(0);
  await page.petButton.dispatch("click");
  assert.notEqual(page.bubbleText.textContent, firstGreeting);
  assert.equal(page.notifications.length, 0);
  assert.equal(page.sentMessages.some((message) => message.type === "PET_CLICKED"), false);
});

test("click waits for greeting data and uses varied fallback only if loading fails", async () => {
  const loadingPage = await loadContentScript({
    hostname: "github.com",
    hour: 15,
    random: (greetings.general.length + 0.1) / (greetings.general.length + greetings.study.length),
    deferGreetingData: true
  });
  const pendingClick = loadingPage.petButton.dispatch("click");
  assert.equal(loadingPage.bubbleText.textContent, "");
  loadingPage.releaseGreetingData();
  await pendingClick;
  assert.equal(loadingPage.bubbleText.textContent, greetings.study[0]);

  const fallbackLines = [];
  for (const random of [0, 0.4, 0.8]) {
    const page = await loadContentScript({ random, failGreetingData: true });
    await page.petButton.dispatch("click");
    fallbackLines.push(page.bubbleText.textContent);
  }
  assert.equal(new Set(fallbackLines).size, 3);
  for (const line of fallbackLines) assertGreetingSpeechRules(line);

  const existingPage = await loadContentScript({ existingHost: true });
  assert.equal(existingPage.appendCount, 0);
  assert.equal(existingPage.hostCreateCount, 0);

  const page = await loadContentScript();
  assert.equal(page.appendCount, 1);
  page.runAgain();
  assert.equal(page.appendCount, 1);

  const iframe = await loadContentScript({ iframe: true });
  assert.equal(iframe.appendCount, 0);
  assert.equal(iframe.hostCreateCount, 0);
  assert.equal(iframe.existingHostLookups, 0);
});
