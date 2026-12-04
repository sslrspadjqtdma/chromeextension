// 진화·포만감·알림 자동 테스트. 실행: node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import { createEnv, localDateKey, MINUTE, SECOND } from "./helpers/fake-chrome.mjs";

const START = new Date(2026, 11, 4, 10, 0, 0).getTime();
const DAY = 24 * 60 * MINUTE;
const BASE_SETTINGS = {
  petVisible: true,
  petCorner: "bottom-right",
  hiddenDomains: [],
  bubbleIntervalMin: 10,
  quietMode: false,
  fastMode: false,
  weatherOverride: "auto"
};
const TEXT = {
  developer: "공부를 열심히 해서 개발자가 됐어!! 크앙!!!",
  streamer: "영상을 많이 봐서 스트리머가 됐어!! 크앙!!!",
  explorer: "여기저기 구경해서 탐험가가 됐어!! 크앙!!!",
  hunger: "배고파!! 간식 줘, 크앙!!",
  starving: "배고파서 힘이 없어... 크앙!!"
};

function pet(overrides = {}) {
  return {
    form: "baby",
    level: 1,
    exp: 0,
    fullness: 100,
    hatchVisits: ["github.com", "youtube.com", "naver.com"],
    lastFullnessCalcAt: START,
    hungerNotified: false,
    starvingNotified: false,
    lastJudgedLevel: 0,
    reaction: { expression: "", at: 0 },
    ...overrides
  };
}

// 카테고리별 체류 분(minutes)으로 daily를 만든다. daysAgo로 날짜를 옮길 수 있다.
function dailyWith(minutesByCategory, { daysAgo = 0 } = {}) {
  const domains = { study: "github.com", watch: "youtube.com", trend: "coupang.com", community: "dcinside.com" };
  const sites = {};
  for (const [category, minutes] of Object.entries(minutesByCategory)) {
    sites[domains[category]] = { count: 1, dwellMs: minutes * MINUTE, category, lastVisitAt: 0 };
  }
  return { [localDateKey(START - daysAgo * DAY)]: { sites, searches: {}, titleKeywords: {}, chatCount: 0 } };
}

async function boot({ fastMode = false, quietMode = false, petState = pet(), daily = {}, bubble } = {}) {
  const env = createEnv({
    start: START,
    store: { settings: { ...BASE_SETTINGS, fastMode, quietMode }, pet: petState, daily, ...(bubble ? { bubble } : {}) }
  });
  await env.loadServiceWorker();
  await env.install();
  await env.userInput();
  return env;
}

const notificationsOf = (env, id) => env.notifications.filter((n) => n.id === id);
const bubblesWith = (env, text) => env.sentMessages.filter((m) => m.type === "SHOW_BUBBLE" && m.text === text);

// ---------- 진화 ----------

test("E1. Lv.9 → Lv.11로 한 번에 넘어가도 진화 판정은 1회", async () => {
  const env = await boot({ fastMode: true, petState: pet({ level: 9, exp: 89 }), daily: dailyWith({ study: 60, watch: 10 }) });
  await env.navigate("https://velog.io/@a"); // 신규 방문 +20 → exp 109, Lv.11
  await env.stay(0);
  await new Promise((resolve) => setTimeout(resolve, 80));

  assert.equal(env.store.pet.level, 11);
  assert.equal(env.store.pet.form, "developer");
  assert.equal(env.store.pet.lastJudgedLevel, 10);
  assert.equal(notificationsOf(env, "web-agotchi-evolve").length, 1, "진화 알림 1회");
  assert.equal(bubblesWith(env, TEXT.developer).length, 1, "진화 말풍선 1회");
  assert.equal(env.store.pet.reaction.effect, "evolve", "모든 탭 진화 연출용 reaction");
  assert.equal(notificationsOf(env, "web-agotchi-evolve")[0].iconUrl, "chrome-extension://test-extension/images/icon128.png");

  // 같은 10레벨 구간(Lv.11~19)에서는 더 판정하지 않는다
  await env.navigate("https://react.dev/learn");
  await env.navigate("https://nodejs.org/en");
  assert.ok(env.store.pet.level < 20);
  assert.equal(notificationsOf(env, "web-agotchi-evolve").length, 1);
});

test("E1-1. 진화 말풍선은 최근 자동 말풍선 간격을 우회한다", async () => {
  const env = await boot({
    fastMode: true,
    petState: pet({ level: 9, exp: 89 }),
    daily: dailyWith({ study: 60, watch: 10 }),
    bubble: { lastShownAt: START, lastSummaryDate: "" }
  });
  env.clock += MINUTE;

  await env.navigate("https://velog.io/@a");
  await new Promise((resolve) => setTimeout(resolve, 80));

  assert.equal(bubblesWith(env, TEXT.developer).length, 1);
  assert.equal(env.store.bubble.lastShownAt, env.clock);
});

test("E2. 재판정 결과가 같으면 말풍선·알림 없이 조용히 유지", async () => {
  const env = await boot({
    fastMode: true,
    petState: pet({ form: "developer", level: 19, exp: 189, lastJudgedLevel: 10 }),
    daily: dailyWith({ study: 60, watch: 10 })
  });
  await env.navigate("https://velog.io/@a"); // Lv.21 → 재판정(developer 그대로)
  await new Promise((resolve) => setTimeout(resolve, 80));

  assert.equal(env.store.pet.level, 21);
  assert.equal(env.store.pet.lastJudgedLevel, 20, "판정은 했음");
  assert.equal(env.store.pet.form, "developer");
  assert.equal(notificationsOf(env, "web-agotchi-evolve").length, 0);
  assert.equal(env.sentMessages.filter((m) => Object.values(TEXT).includes(m.text)).length, 0);
  assert.notEqual(env.store.pet.reaction?.effect, "evolve");
});

const FORM_CASES = [
  { name: "지능 >= 흥미 → developer", daily: { study: 50, watch: 30, trend: 20 }, form: "developer" },
  { name: "기록 없음(50/50) → developer", daily: {}, form: "developer" },
  { name: "흥미 우세, watch >= trend → streamer", daily: { study: 10, watch: 40, trend: 20 }, form: "streamer" },
  { name: "흥미 우세, watch = trend → streamer", daily: { study: 10, watch: 30, trend: 30 }, form: "streamer" },
  { name: "흥미 우세, trend > watch → explorer", daily: { study: 10, watch: 20, trend: 40 }, form: "explorer" }
];
for (const testCase of FORM_CASES) {
  test(`E3. 형태 판정: ${testCase.name}`, async () => {
    const env = await boot({ fastMode: true, petState: pet({ level: 9, exp: 89 }), daily: dailyWith(testCase.daily) });
    await env.navigate("https://example-new.velog.io/"); // velog.io 하위 도메인: study, 체류 0
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.equal(env.store.pet.form, testCase.form);
    assert.equal(bubblesWith(env, TEXT[testCase.form]).length, 1);
  });
}

test("E3-1. 7일보다 오래된 기록은 판정에 쓰지 않는다", async () => {
  const daily = { ...dailyWith({ watch: 600 }, { daysAgo: 8 }), ...dailyWith({ study: 30, watch: 10 }) };
  const env = await boot({ fastMode: true, petState: pet({ level: 9, exp: 89 }), daily });
  await env.navigate("https://velog.io/@a");
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(env.store.pet.form, "developer");
});

// ---------- 포만감 ----------

test("F1. 포만감이 경과 시간대로 줄어든다 (일반 15분 / Fast 1분 30초마다 -5%)", async () => {
  const normal = await boot();
  await normal.stay(45 * MINUTE, { active: true });
  assert.equal(normal.store.pet.fullness, 85, "일반 45분 → -15%");
  await normal.stay(10 * MINUTE, { active: true });
  assert.equal(normal.store.pet.fullness, 85, "다음 15분이 차기 전에는 그대로");

  const fast = await boot({ fastMode: true });
  await fast.stay(4 * MINUTE + 30 * SECOND, { active: true });
  assert.equal(fast.store.pet.fullness, 85, "Fast 4분 30초 → -15%");

  // 팝업 열기(SETTLE_NOW)도 재계산한다
  fast.clock += 90 * SECOND;
  await fast.sendMessage({ type: "SETTLE_NOW" });
  assert.equal(fast.store.pet.fullness, 80);
});

test("F2. 브라우저가 꺼져 있던 시간은 빼고 계산한다 (onStartup)", async () => {
  const env = await boot();
  await env.stay(15 * MINUTE, { active: true });
  assert.equal(env.store.pet.fullness, 95);

  env.clock += 3 * 60 * MINUTE; // 3시간 꺼짐
  await env.fireStartup();
  assert.equal(env.store.pet.fullness, 95, "꺼져 있던 3시간은 줄지 않음");
  assert.equal(env.store.pet.lastFullnessCalcAt, env.clock);

  await env.userInput();
  await env.stay(15 * MINUTE + 30 * SECOND, { active: true }); // 15분이 지난 뒤 첫 tick에서 반영
  assert.equal(env.store.pet.fullness, 90, "다시 켜진 뒤부터 감소");
});

test("F2-1. 시작 직후 onStartup보다 다른 이벤트가 먼저 와도 크게 줄지 않는다", async () => {
  const env = await boot({ fastMode: true });
  env.clock += 3 * 60 * MINUTE; // 3시간 꺼짐(Fast면 120단계 = 0%가 될 시간)
  await env.switchTab({ id: 2, url: "https://github.com/" }); // onStartup보다 먼저 처리된 이벤트
  await env.fireStartup();
  assert.ok(env.store.pet.fullness >= 95, `최대 tick 3회분(1단계)만 반영: ${env.store.pet.fullness}`);
});

test("F3. 50% 이하·0% 알림과 말풍선은 각각 1회", async () => {
  const env = await boot({ fastMode: true, petState: pet({ fullness: 60 }) });
  await env.navigate("https://github.com/");
  await env.stay(3 * MINUTE, { active: true }); // 60 → 50
  assert.equal(env.store.pet.fullness, 50);
  assert.equal(notificationsOf(env, "web-agotchi-hunger").length, 1);
  assert.equal(bubblesWith(env, TEXT.hunger).length, 1);

  await env.stay(15 * MINUTE, { active: true }); // 50 → 0
  assert.equal(env.store.pet.fullness, 0);
  assert.equal(notificationsOf(env, "web-agotchi-starving").length, 1);
  assert.equal(bubblesWith(env, TEXT.starving).length, 1);

  await env.stay(5 * MINUTE, { active: true });
  assert.equal(notificationsOf(env, "web-agotchi-hunger").length, 1, "배고픔 알림은 더 오지 않음");
  assert.equal(notificationsOf(env, "web-agotchi-starving").length, 1, "굶주림 알림은 더 오지 않음");
  assert.equal(notificationsOf(env, "web-agotchi-starving")[0].message, TEXT.starving);
});

test("F3-1. 조용히 모드면 알림만 보내고 말풍선은 생략", async () => {
  const env = await boot({ fastMode: true, quietMode: true, petState: pet({ fullness: 55 }) });
  await env.navigate("https://github.com/");
  await env.stay(2 * MINUTE, { active: true });
  assert.equal(notificationsOf(env, "web-agotchi-hunger").length, 1);
  assert.equal(bubblesWith(env, TEXT.hunger).length, 0);
});

test("F3-2. 자동 배고픔 말풍선은 간격 내 버리지만 굶주림 예외는 즉시 표시한다", async () => {
  const hungry = await boot({
    fastMode: true,
    petState: pet({ fullness: 55 }),
    bubble: { lastShownAt: START, lastSummaryDate: "" }
  });
  await hungry.stay(2 * MINUTE, { active: true });
  assert.equal(notificationsOf(hungry, "web-agotchi-hunger").length, 1);
  assert.equal(bubblesWith(hungry, TEXT.hunger).length, 0);

  const starving = await boot({
    fastMode: true,
    petState: pet({ fullness: 5 }),
    bubble: { lastShownAt: START, lastSummaryDate: "" }
  });
  await starving.stay(2 * MINUTE, { active: true });
  assert.equal(notificationsOf(starving, "web-agotchi-starving").length, 1);
  assert.equal(bubblesWith(starving, TEXT.starving).length, 1);
  assert.ok(starving.store.bubble.lastShownAt > START);
  assert.ok(starving.store.bubble.lastShownAt <= starving.clock);
});

test("F4. 포만감 0%면 EXP가 멈춘다 (방문·연속 체류 모두)", async () => {
  const env = await boot({ fastMode: true, petState: pet({ fullness: 0, level: 3, exp: 25, starvingNotified: true, hungerNotified: true }) });
  await env.navigate("https://velog.io/@a");
  await env.stay(3 * MINUTE, { active: true });
  assert.equal(env.store.pet.exp, 25);
  assert.equal(env.store.pet.level, 3);
  assert.ok(env.site("velog.io").dwellMs > 0, "방문 기록과 체류 시간은 계속 쌓임");
});

test("F6. 알 상태에서는 포만감 유지, 부화 후부터 감소", async () => {
  const egg = pet({ form: "egg", level: 0, exp: 0, hatchVisits: [], fullness: 55 });
  const env = await boot({ fastMode: true, petState: egg });

  await env.navigate("https://example.com/"); // etc: 부화에 안 셈
  await env.stay(10 * MINUTE, { active: true }); // Fast면 6단계(-30%)가 줄었을 시간
  assert.equal(env.store.pet.fullness, 55, "알은 포만감이 줄지 않음");
  assert.equal(env.notifications.length, 0, "알은 배고픔 알림 없음");
  assert.equal(bubblesWith(env, TEXT.hunger).length + bubblesWith(env, TEXT.starving).length, 0, "알은 배고픔·굶주림 말풍선 없음");

  await env.navigate("https://github.com/");
  await env.navigate("https://www.youtube.com/");
  await env.navigate("https://www.naver.com/");
  await new Promise((resolve) => setTimeout(resolve, 80));
  const hatchedAt = env.clock;
  assert.equal(env.store.pet.level, 1, "부화");
  assert.equal(env.store.pet.fullness, 100, "부화 순간 100%");
  assert.equal(env.store.pet.lastFullnessCalcAt, hatchedAt, "기준 시각 = 부화 시각");

  await env.stay(3 * MINUTE, { active: true }); // 부화 후 3분 = 2단계
  assert.equal(env.store.pet.fullness, 90, "부화 후부터 감소");
  // (Fast Mode라 부화 후 3분 체류로 진화 알림이 올 수 있음) 배고픔·굶주림 알림은 없어야 한다
  assert.equal(notificationsOf(env, "web-agotchi-hunger").length + notificationsOf(env, "web-agotchi-starving").length, 0);
  assert.equal(bubblesWith(env, TEXT.hunger).length + bubblesWith(env, TEXT.starving).length, 0);
  assert.equal(notificationsOf(env, "web-agotchi-hatch").length, 1);
});

test("F5. 간식: +15%(최대 100%), happy, 50% 위로 올라가면 알림 플래그 초기화", async () => {
  const env = await boot({ petState: pet({ fullness: 40, hungerNotified: true }) });
  const result = await env.sendMessage({ type: "FEED" });
  assert.equal(result.ok, true);
  assert.equal(env.store.pet.fullness, 55);
  assert.equal(env.store.pet.hungerNotified, false);
  assert.equal(env.store.pet.starvingNotified, false);
  assert.equal(env.store.pet.reaction.expression, "happy");

  const starving = await boot({ petState: pet({ fullness: 0, hungerNotified: true, starvingNotified: true }) });
  await starving.sendMessage({ type: "FEED" });
  assert.equal(starving.store.pet.fullness, 15);
  assert.equal(starving.store.pet.starvingNotified, true, "50% 이하면 플래그 유지");
  assert.equal(starving.store.pet.hungerNotified, true);

  const full = await boot({ petState: pet({ fullness: 95 }) });
  await full.sendMessage({ type: "FEED" });
  assert.equal(full.store.pet.fullness, 100);
});
