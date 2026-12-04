import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { test } from "node:test";
import assert from "node:assert/strict";

const contentScript = readFileSync(new URL("../content.js", import.meta.url), "utf8");

function createElement() {
  return {
    classList: { add() {}, remove() {}, toggle() {} },
    dataset: {},
    hidden: false,
    innerHTML: "",
    offsetWidth: 0,
    style: {},
    addEventListener() {},
    setAttribute() {}
  };
}

async function loadContentScript() {
  const elements = new Map([
    [".wrap", createElement()],
    [".pet-box", createElement()],
    [".pet", createElement()],
    [".bubble", createElement()],
    [".bubble-text", createElement()],
    [".bubble-link", createElement()]
  ]);
  const host = createElement();
  host.attachShadow = () => ({
    innerHTML: "",
    querySelector: (selector) => elements.get(selector)
  });
  host.remove = () => { host.isConnected = false; };
  host.isConnected = false;

  const document = {
    fullscreenElement: null,
    body: { append: (element) => { element.isConnected = true; } },
    createElement: () => host,
    getElementById: () => null,
    addEventListener() {}
  };
  const sandbox = {
    chrome: {
      runtime: {
        onMessage: { addListener: (listener) => { sandbox.onMessage = listener; } },
        sendMessage: async () => ({ ok: true })
      },
      storage: {
        local: {
          get: async () => ({
            pet: { form: "baby", fullness: 100 },
            weather: { fetchedAt: 0, main: "" },
            settings: { petVisible: true, hiddenDomains: [] }
          })
        },
        onChanged: { addListener() {} }
      }
    },
    console: { error() {}, warn() {} },
    document,
    location: { hostname: "example.com" },
    setTimeout: () => 1,
    clearTimeout() {},
    SPRITES: { resolvePetForm: () => "baby", isRainyWeather: () => false },
    renderPet: () => "<svg></svg>"
  };
  sandbox.self = sandbox;
  sandbox.window = sandbox;
  sandbox.top = sandbox;

  runInNewContext(contentScript, sandbox);
  await new Promise((resolve) => setImmediate(resolve));
  return { document, onMessage: sandbox.onMessage };
}

test("SHOW_BUBBLE refuses fullscreen pages and accepts the same message after exit", async () => {
  const { document, onMessage } = await loadContentScript();
  document.fullscreenElement = {};

  const send = () => new Promise((resolve) => {
    onMessage({ type: "SHOW_BUBBLE", text: "반가워!! 크앙!!" }, {}, resolve);
  });
  const blocked = await send();
  assert.equal(blocked.ok, true);
  assert.equal(blocked.shown, false);

  document.fullscreenElement = null;
  const shown = await send();
  assert.equal(shown.ok, true);
  assert.equal(shown.shown, true);
});
