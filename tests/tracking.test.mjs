// 방문 추적 자동 테스트. 실행: node --test tests/
// background.js를 그대로 불러오고, chrome.* API와 시계는 tests/helpers/fake-chrome.mjs가 흉내 낸다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createEnv, MINUTE, SECOND } from "./helpers/fake-chrome.mjs";

const BASE_SETTINGS = {
  petVisible: true,
  petCorner: "bottom-right",
  hiddenDomains: [],
  bubbleIntervalMin: 10,
  quietMode: false,
  fastMode: false,
  weatherOverride: "auto"
};
const HATCHED_PET = {
  form: "baby",
  level: 1,
  exp: 0,
  fullness: 100,
  hatchVisits: ["github.com", "youtube.com", "naver.com"],
  lastFullnessCalcAt: 0,
  hungerNotified: false,
  starvingNotified: false,
  lastJudgedLevel: 0,
  reaction: { expression: "", at: 0 }
};

async function boot({ fastMode = false, pet } = {}) {
  const env = createEnv({ store: { settings: { ...BASE_SETTINGS, fastMode }, ...(pet ? { pet } : {}) } });
  await env.loadServiceWorker();
  await env.install();
  return env;
}

test("1. 무음 탭에서 idle이 되면 그 시점부터 체류 시간이 멈춘다", async () => {
  const env = await boot();
  await env.userInput();
  await env.navigate("https://github.com/anthropics");
  await env.stay(2 * MINUTE + 30 * SECOND, { active: true });
  assert.equal(env.store.session.counting, true);

  await env.setIdleState("idle"); // 2분 30초 시점에 idle
  assert.equal(env.dwell("github.com"), 150 * SECOND, "idle 직전까지의 시간은 정산되어야 함");
  assert.equal(env.store.session.counting, false);
  assert.equal(env.store.session.streakStartAt, 0, "세기가 멈추면 연속 체류 타이머 초기화");

  await env.stay(3 * MINUTE);
  assert.equal(env.dwell("github.com"), 150 * SECOND, "idle 이후에는 더 쌓이면 안 됨");
});

test("2. 소리 나는 탭(audible)은 idle이어도 계속 쌓인다", async () => {
  const env = await boot();
  await env.userInput();
  await env.navigate("https://www.youtube.com/watch?v=video1");
  await env.setAudible(true);
  await env.stay(1 * MINUTE, { active: true });
  const before = env.dwell("youtube.com");

  await env.setIdleState("idle");
  assert.equal(env.store.session.counting, true);
  assert.equal(env.store.session.audible, true);

  await env.stay(3 * MINUTE);
  assert.equal(env.dwell("youtube.com"), before + 3 * MINUTE);
});

test("3. locked가 되면 audible이어도 멈춘다", async () => {
  const env = await boot();
  await env.userInput();
  await env.navigate("https://www.youtube.com/watch?v=video1");
  await env.setAudible(true);
  await env.setIdleState("idle");
  await env.stay(1 * MINUTE);
  const before = env.dwell("youtube.com");
  assert.ok(before > 0, "잠금 전에는 쌓이고 있어야 함");

  await env.setIdleState("locked");
  assert.equal(env.store.session.counting, false);
  await env.stay(3 * MINUTE);
  assert.equal(env.dwell("youtube.com"), before);

  await env.setIdleState("active"); // 잠금 해제 후 다시 셈
  await env.stay(1 * MINUTE, { active: true });
  assert.equal(env.dwell("youtube.com"), before + 1 * MINUTE);
});

test("4. 서비스 워커가 재시작돼도(메모리 초기화, storage 유지) 체류 시간이 이어진다", async () => {
  const env = await boot();
  await env.userInput();
  await env.navigate("https://github.com/anthropics");
  await env.stay(90 * SECOND, { active: true }); // tick(60초)에서 60초만 정산, 30초는 미정산
  assert.equal(env.dwell("github.com"), 60 * SECOND);

  await env.restartServiceWorker(); // 새 모듈 인스턴스: 작업 큐·캐시 등 메모리 변수 초기화
  await env.stay(30 * SECOND, { active: true }); // 120초 시점 tick
  assert.equal(env.dwell("github.com"), 120 * SECOND, "재시작 전 미정산 30초 + 이후 30초가 모두 남아야 함");
  assert.equal(env.site("github.com").count, 1, "재시작만으로 방문 수가 늘면 안 됨");

  // 확장 프로그램 새로고침(onInstalled update)도 미정산 시간을 버리지 않는다
  await env.stay(20 * SECOND, { active: true });
  await env.restartServiceWorker();
  env.listeners.installed.forEach((listener) => listener({ reason: "update" }));
  await env.stay(0);
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(env.dwell("github.com"), 140 * SECOND);
});

test("5. 민감 도메인·로그인 URL·chrome:// ·숨긴 사이트는 기록되지 않는다", async () => {
  const env = await boot();
  await env.userInput();
  await env.navigate("https://github.com/anthropics");
  await env.stay(1 * MINUTE, { active: true });
  const githubDwell = env.dwell("github.com");

  const excluded = [
    "https://obank.kbstar.com/quics?page=C025255",
    "https://www.kbstar.com/",
    "https://accounts.google.com/v3/signin/identifier?continue=x",
    "chrome://settings/"
  ];
  for (const url of excluded) {
    await env.navigate(url);
    assert.equal(env.store.session.domain, "", `${url}: session에 도메인이 남으면 안 됨`);
    assert.equal(env.store.session.counting, false, `${url}: 세면 안 됨`);
    await env.stay(1 * MINUTE, { active: true });
  }

  await env.setSettings({ hiddenDomains: ["naver.com"] });
  await env.navigate("https://news.naver.com/main");
  assert.equal(env.store.session.domain, "", "숨긴 사이트(상위 도메인 일치)는 세면 안 됨");
  await env.stay(1 * MINUTE, { active: true });

  const domains = env.allDomains();
  for (const blocked of ["obank.kbstar.com", "kbstar.com", "accounts.google.com", "settings", "news.naver.com", "naver.com"]) {
    assert.ok(!domains.includes(blocked), `${blocked}가 daily에 기록됨`);
  }
  assert.equal(env.dwell("github.com"), githubDwell, "제외 페이지에 머문 시간이 이전 사이트로 넘어가면 안 됨");
  const saved = JSON.stringify(env.store);
  for (const fragment of ["kbstar", "signin", "quics", "chrome://"]) {
    assert.ok(!saved.includes(fragment), `storage에 "${fragment}"가 남음`);
  }
});

test("6. 같은 도메인을 30분 안에 다시 방문하면 EXP를 중복 지급하지 않는다", async () => {
  const env = await boot({ pet: HATCHED_PET });
  await env.userInput();

  await env.navigate("https://github.com/a");
  assert.equal(env.store.pet.exp, 2, "첫 방문 +2");

  await env.navigate("https://example.com/"); // etc: EXP·연속 체류 보너스 없음
  await env.stay(29 * MINUTE, { active: true });
  await env.navigate("https://github.com/b");
  assert.equal(env.store.pet.exp, 2, "29분 뒤 재방문: 지급 안 함");
  assert.equal(env.site("github.com").count, 2, "방문 횟수는 늘어야 함");

  await env.navigate("https://example.com/");
  await env.stay(31 * MINUTE, { active: true }); // 마지막 방문(29분 시점)으로부터 31분
  await env.navigate("https://github.com/c");
  assert.equal(env.store.pet.exp, 4, "30분이 지난 재방문: +2");
});

test("6-1. Fast Mode에서도 30분 규칙이 같고 신규 방문은 +20이다", async () => {
  const env = await boot({ fastMode: true, pet: HATCHED_PET });
  await env.userInput();
  await env.navigate("https://velog.io/@a");
  assert.equal(env.store.pet.exp, 20);
  await env.navigate("https://example.com/");
  await env.stay(10 * MINUTE, { active: true });
  await env.navigate("https://velog.io/@b");
  assert.equal(env.store.pet.exp, 20);
});

test("7. idle 기준: 일반 5분(300초), Fast Mode 60초, 전환 시 바로 다시 설정", async () => {
  const env = await boot();
  assert.equal(env.idleSeconds, 300, "일반 모드 시작 시 300초");

  await env.setSettings({ fastMode: true });
  assert.equal(env.idleSeconds, 60, "Fast Mode 켜면 60초");
  await env.setSettings({ fastMode: false });
  assert.equal(env.idleSeconds, 300, "Fast Mode 끄면 300초");
});

test("7-1. 일반 모드: 입력 없이 4분은 계속 세고, 5분이 되면 멈춘다", async () => {
  const env = await boot();
  await env.userInput();
  await env.navigate("https://github.com/anthropics");

  await env.stay(4 * MINUTE); // 입력 없음
  assert.equal(env.store.session.counting, true, "5분 전에는 글을 읽는 중으로 보고 계속 셈");
  assert.equal(env.dwell("github.com"), 4 * MINUTE);

  await env.stay(1 * MINUTE); // 5분 시점에 idle
  assert.equal(env.store.session.idleState, "idle");
  assert.equal(env.store.session.counting, false);
  assert.equal(env.dwell("github.com"), 5 * MINUTE);

  await env.stay(2 * MINUTE);
  assert.equal(env.dwell("github.com"), 5 * MINUTE);
});

test("7-2. Fast Mode: 입력 없이 60초가 되면 멈춘다", async () => {
  const env = await boot({ fastMode: true });
  assert.equal(env.idleSeconds, 60);
  await env.userInput();
  await env.navigate("https://github.com/anthropics");

  await env.stay(50 * SECOND);
  assert.equal(env.store.session.counting, true);

  await env.stay(10 * SECOND); // 60초 시점에 idle
  assert.equal(env.store.session.counting, false);
  assert.equal(env.dwell("github.com"), 60 * SECOND);

  await env.stay(1 * MINUTE);
  assert.equal(env.dwell("github.com"), 60 * SECOND);
});

test("테스트 중 외부 네트워크 요청이 없다", async () => {
  const env = await boot();
  await env.navigate("https://github.com/anthropics");
  await env.stay(1 * MINUTE, { active: true });
  assert.deepEqual(env.networkCalls, []);
});
