// 검색어 수집·리포트·일일 요약·7일 보관 자동 테스트. 실행: node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import { createEnv, flush, localDateKey, MINUTE, SECOND } from "./helpers/fake-chrome.mjs";

const START = new Date(2026, 11, 4, 10, 0, 0).getTime();
const DAY = 24 * 60 * MINUTE;
const HOUR = 60 * MINUTE;
const TODAY = localDateKey(START);
const YESTERDAY = localDateKey(START - DAY);
const BASE_SETTINGS = {
  petVisible: true,
  petCorner: "bottom-right",
  hiddenDomains: [],
  bubbleIntervalMin: 10,
  quietMode: false,
  fastMode: false,
  weatherOverride: "auto"
};

function dayRecord(sites = {}, searches = {}) {
  return { sites, searches, titleKeywords: {}, chatCount: 0 };
}
function site(category, dwellMs, count = 1) {
  return { count, dwellMs, category, lastVisitAt: 0 };
}

async function boot({ settings = {}, daily = {}, bubble } = {}) {
  const env = createEnv({
    start: START,
    store: { settings: { ...BASE_SETTINGS, ...settings }, daily, ...(bubble ? { bubble } : {}) }
  });
  await env.loadServiceWorker();
  await env.install();
  await env.userInput();
  return env;
}

const searches = (env, dateKey = TODAY) => env.store.daily?.[dateKey]?.searches ?? {};
const bubbles = (env) => env.sentMessages.filter((m) => m.type === "SHOW_BUBBLE");
const pageReady = (env, tab = env.tab) => env.sendMessage({ type: "PAGE_READY" }, { tab: { ...tab } });
async function setWeather(env, main) {
  await env.chrome.storage.local.set({
    weather: { city: "Seoul", main, description: "", temp: 10, fetchedAt: env.clock, status: "ok" }
  });
  await flush(50);
}

// ---------- 검색어 수집 ----------

test("S1. 검색어 추출: 구글(.com/.co.kr)·네이버·다음·유튜브, 검색 페이지가 아니면 무시", async () => {
  const env = await boot();
  await env.navigate("https://www.google.com/search?q=React+Hooks&oq=react");
  await env.navigate("https://www.google.co.kr/search?q=%EC%9E%90%EB%B0%94");
  await env.navigate("https://search.naver.com/search.naver?where=nexearch&query=%20JavaScript%20%EA%B0%95%EC%9D%98%20");
  await env.navigate("https://search.daum.net/search?w=tot&q=%EB%82%A0%EC%94%A8");
  await env.navigate("https://www.youtube.com/results?search_query=Lofi+Beats");
  await env.navigate("https://www.google.com/maps?q=seoul"); // /search가 아님
  await env.navigate("https://www.youtube.com/watch?v=abc"); // 검색 결과가 아님

  assert.deepEqual(searches(env), { "react hooks": 1, "자바": 1, "javascript 강의": 1, "날씨": 1, "lofi beats": 1 });
  const saved = JSON.stringify(env.store);
  for (const fragment of ["oq=", "search_query", "where=nexearch", "watch?v="]) {
    assert.ok(!saved.includes(fragment), `전체 URL 조각 "${fragment}"가 저장됨`);
  }
});

test("S2. 유튜브 SPA: 새로고침 없이 다시 검색해도 각각 기록", async () => {
  const env = await boot();
  await env.navigate("https://www.youtube.com/results?search_query=css+grid");
  await env.navigate("https://www.youtube.com/results?search_query=flexbox"); // URL만 바뀜
  await env.navigate("https://m.youtube.com/results?search_query=react");
  assert.deepEqual(searches(env), { "css grid": 1, flexbox: 1, react: 1 });
});

test("S3. 같은 검색어를 5분 안에 다시 검색하면 1회", async () => {
  const env = await boot();
  await env.navigate("https://www.google.com/search?q=react");
  await env.stay(4 * MINUTE, { active: true });
  await env.navigate("https://www.google.com/search?q=React&start=10"); // 대소문자만 다름, 4분 뒤
  await env.navigate("https://www.google.com/search?q=vue");
  await env.stay(30 * SECOND, { active: true });
  await env.navigate("https://www.google.com/search?q=react"); // 4분 30초 뒤(첫 집계 기준)
  assert.equal(searches(env).react, 1, "5분 안 재검색은 1회");

  await env.stay(1 * MINUTE + 30 * SECOND, { active: true });
  await env.navigate("https://www.google.com/search?q=react"); // 6분 뒤
  assert.equal(searches(env).react, 2, "5분이 지나면 다시 셈");
  assert.equal(searches(env).vue, 1);
});

test("S4. 시크릿·숨긴 사이트의 검색은 기록하지 않는다", async () => {
  const env = await boot({ settings: { hiddenDomains: ["naver.com"] } });
  env.tab = { ...env.tab, incognito: true };
  await env.navigate("https://www.google.com/search?q=secret");
  env.tab = { ...env.tab, incognito: false };
  await env.navigate("https://search.naver.com/search.naver?query=hidden");
  await env.navigate("https://www.google.com/search?q=visible");
  assert.deepEqual(searches(env), { visible: 1 });
});

// ---------- 일일 요약 문장 ----------

test("S5. summarize 문장: 검색어 있음·없음·기록 없음, 오늘/어제, 조사, 60자 제한", async () => {
  const daily = {
    [YESTERDAY]: dayRecord(
      { "github.com": site("study", 2 * HOUR, 12), "www.youtube.com": site("watch", 30 * MINUTE, 3) },
      { react: 5, css: 1 }
    ),
    [TODAY]: dayRecord({ "m.youtube.com": site("watch", 3 * HOUR + 5 * MINUTE), "github.com": site("study", 1 * HOUR) })
  };
  const env = await boot({ daily });
  const { summarize, buildSummary, loadReportData } = globalThis.WebagotchiReport;

  assert.equal(await summarize(YESTERDAY), "어제는 GitHub에서 2시간 공부했어!! 'react'를 5번이나 검색했어, 크앙!!");
  assert.equal(await summarize(TODAY), "오늘은 유튜브에서 3시간 5분 봤어!! 재밌었겠다, 크앙!!", "검색어 없음: 1위 사이트 카테고리 뒷반응");
  assert.equal(await summarize(localDateKey(START - 3 * DAY)), null, "기록 없음");

  const { messages, names } = await loadReportData();
  const make = (record) => buildSummary(YESTERDAY, { daily: { [YESTERDAY]: record }, messages, names, todayKey: TODAY });
  assert.equal(
    make(dayRecord({ "github.com": site("study", 2 * HOUR) })),
    "어제는 GitHub에서 2시간 공부했어!! 대단한걸, 크앙!!"
  );
  assert.equal(
    make(dayRecord({ "velog.io": site("study", 12 * MINUTE) }, { "공룡": 1 })),
    "어제는 velog에서 12분 공부했어!! '공룡'을 검색했네, 크앙!!",
    "1회면 '검색했네', 받침 있으면 '을'"
  );
  const long = make(dayRecord({ "github.com": site("study", 2 * HOUR) }, { "아주아주아주긴검색어를계속계속계속입력해보는중이에요정말로": 3 }));
  assert.ok(long.length <= 60, `60자 이내: ${long.length}자 "${long}"`);
  assert.ok(long.includes("…"), "긴 검색어는 줄임");
  assert.equal(await env.store.daily[YESTERDAY].searches.react, 5);

  const longDomain = `${"x".repeat(75)}.com`;
  const longWithoutSearch = make(dayRecord({ [longDomain]: site("study", 2 * HOUR) }));
  assert.ok(longWithoutSearch.length <= 60, `60자 이내: ${longWithoutSearch.length}자 "${longWithoutSearch}"`);
  assert.ok(longWithoutSearch.endsWith(", 크앙!!"), "반응 문장을 뺀 뒤 첫 문장은 말투 규칙을 유지");
  assert.ok(!longWithoutSearch.includes("대단한걸"), "60자를 넘으면 뒷반응 문장을 생략");
  assert.ok(longWithoutSearch.includes("…"), "첫 문장 안에서 긴 사이트 이름을 줄임");
});

test("S5-1. 요약 동사와 뒷반응은 가장 오래 머문 사이트 카테고리를 따른다", async () => {
  await boot();
  const { buildSummary, loadReportData } = globalThis.WebagotchiReport;
  const { messages, names } = await loadReportData();
  const summary = (domain, category, dwellMs) =>
    buildSummary(YESTERDAY, { daily: { [YESTERDAY]: dayRecord({ [domain]: site(category, dwellMs) }) }, messages, names, todayKey: TODAY });
  assert.equal(summary("claude.ai", "study", 9 * MINUTE), "어제는 Claude에서 9분 공부했어!! 대단한걸, 크앙!!");
  assert.equal(summary("youtube.com", "watch", HOUR), "어제는 유튜브에서 1시간 봤어!! 재밌었겠다, 크앙!!");
  assert.equal(summary("coupang.com", "trend", 20 * MINUTE), "어제는 쿠팡에서 20분 구경했어!! 좋은 거 찾았어?? 크앙!!");
  assert.equal(summary("fmkorea.com", "community", 30 * MINUTE), "어제는 에펨코리아에서 30분 수다 떨었어!! 재밌는 얘기 많았어?? 크앙!!");
  assert.equal(summary("google.com", "etc", 10 * MINUTE), "어제는 구글에서 10분 돌아다녔어!! 바빴구나, 크앙!!");

  // 카테고리 합계는 watch가 더 많아도 뒷반응은 1위 사이트(study)를 따른다
  const mixed = buildSummary(YESTERDAY, {
    daily: {
      [YESTERDAY]: dayRecord({
        "github.com": site("study", 2 * HOUR),
        "youtube.com": site("watch", 90 * MINUTE),
        "chzzk.naver.com": site("watch", 90 * MINUTE)
      })
    },
    messages,
    names,
    todayKey: TODAY
  });
  assert.equal(mixed, "어제는 GitHub에서 2시간 공부했어!! 대단한걸, 크앙!!");
});

test("S5-2. 검색어 없는 요약이 60자를 넘으면 뒷반응 문장만 빼고, 첫 문장이 맞으면 사이트 이름은 그대로", async () => {
  await boot();
  const { buildSummary, loadReportData } = globalThis.WebagotchiReport;
  const { messages, names } = await loadReportData();
  const domain = `${"y".repeat(30)}.com`; // 뒷반응 포함 71자, 첫 문장만 57자
  const text = buildSummary(YESTERDAY, {
    daily: { [YESTERDAY]: dayRecord({ [domain]: site("community", 30 * MINUTE) }) },
    messages,
    names,
    todayKey: TODAY
  });
  assert.equal(text, `어제는 ${domain}에서 30분 수다 떨었어, 크앙!!`);
  assert.ok(text.length <= 60, `60자 이내: ${text.length}자`);
  assert.ok(!text.includes("…"), "사이트 이름은 줄이지 않음");
  assert.ok(!text.includes("재밌는 얘기"), "뒷반응 문장 생략");
});

// ---------- 자동 일일 요약 ----------

test("S6. 자동 요약: 날짜가 바뀐 첫 페이지에서 어제 요약 1회, 표시되면 lastSummaryDate = 오늘", async () => {
  const env = await boot({
    daily: { [YESTERDAY]: dayRecord({ "github.com": site("study", 2 * HOUR) }, { react: 5 }) },
    bubble: { lastShownAt: 0, lastSummaryDate: YESTERDAY }
  });
  const result = await pageReady(env);
  assert.equal(result.shown, true);
  assert.equal(bubbles(env).length, 1);
  assert.equal(bubbles(env)[0].text, "어제는 GitHub에서 2시간 공부했어!! 'react'를 5번이나 검색했어, 크앙!!");
  assert.equal(env.store.bubble.lastSummaryDate, TODAY);

  await pageReady(env);
  await pageReady(env);
  assert.equal(bubbles(env).length, 1, "하루 1회");
});

test("S6-1. 표시 실패(전체화면 등)면 날짜를 바꾸지 않고 다음 페이지에서 다시 시도", async () => {
  const env = await boot({ daily: { [YESTERDAY]: dayRecord({ "github.com": site("study", HOUR) }) } });
  env.bubbleShown = false;
  await pageReady(env);
  assert.notEqual(env.store.bubble.lastSummaryDate, TODAY, "못 띄웠으면 그대로");

  env.bubbleShown = "missing"; // content script 없는 페이지
  await pageReady(env);
  assert.notEqual(env.store.bubble.lastSummaryDate, TODAY);

  env.bubbleShown = true;
  await pageReady(env);
  assert.equal(env.store.bubble.lastSummaryDate, TODAY, "다음 페이지에서 표시되면 갱신");
  assert.equal(bubbles(env).length, 3);
});

test("S6-2. 어제 기록이 없으면 요약 없이 날짜만 갱신, 조용히 모드면 알림, 백그라운드 탭은 무시", async () => {
  const empty = await boot();
  await pageReady(empty);
  assert.equal(bubbles(empty).length, 0);
  assert.equal(empty.store.bubble.lastSummaryDate, TODAY);

  const quiet = await boot({ settings: { quietMode: true }, daily: { [YESTERDAY]: dayRecord({ "github.com": site("study", HOUR) }) } });
  await pageReady(quiet);
  assert.equal(bubbles(quiet).length, 0);
  assert.equal(quiet.notifications.filter((n) => n.id === "web-agotchi-summary").length, 1);
  assert.equal(quiet.store.bubble.lastSummaryDate, TODAY);

  const background = await boot({ daily: { [YESTERDAY]: dayRecord({ "github.com": site("study", HOUR) }) } });
  await pageReady(background, { ...background.tab, active: false });
  assert.equal(bubbles(background).length, 0);
  assert.notEqual(background.store.bubble?.lastSummaryDate, TODAY);
});

test("S6-3. 자동 요약은 간격 안이면 버리고 간격이 지난 뒤에도 다시 띄우지 않는다", async () => {
  const env = await boot({
    settings: { bubbleIntervalMin: 5 },
    daily: { [YESTERDAY]: dayRecord({ "github.com": site("study", HOUR) }) },
    bubble: { lastShownAt: START - 4 * MINUTE, lastSummaryDate: YESTERDAY }
  });

  await pageReady(env);
  assert.equal(bubbles(env).length, 0);
  assert.equal(env.store.bubble.lastSummaryDate, TODAY, "간격으로 버린 요약은 재시도하지 않음");
  assert.equal(env.store.bubble.lastShownAt, START - 4 * MINUTE);

  env.clock += 5 * MINUTE;
  await pageReady(env);
  assert.equal(bubbles(env).length, 0, "대기열에 넣지 않음");
});

test("S6-4. 자동 말풍선은 공통 간격을 따르고 만료된 뒤 새 트리거에만 반응한다", async () => {
  const env = await boot({
    daily: { [YESTERDAY]: dayRecord({ "github.com": site("study", HOUR) }) },
    bubble: { lastShownAt: START - 11 * MINUTE, lastSummaryDate: YESTERDAY }
  });
  await pageReady(env);
  assert.equal(bubbles(env).length, 1, "요약 표시");
  assert.equal(env.store.bubble.lastShownAt, START);

  await setWeather(env, "Clear");
  await setWeather(env, "Rain");
  assert.equal(bubbles(env).length, 1, "간격 내 비 시작 말풍선은 버림");

  env.clock += 10 * MINUTE;
  await flush(50);
  assert.equal(bubbles(env).length, 1, "버린 비 알림은 나중에 재생되지 않음");

  await setWeather(env, "Clear");
  await setWeather(env, "Rain");
  assert.equal(bubbles(env).length, 2, "간격 만료 후 새 트리거는 표시");
  assert.equal(env.store.bubble.lastShownAt, env.clock);
});

test("S6-5. 조용히 모드의 비 시작은 말풍선 대신 Chrome 알림", async () => {
  const env = await boot({ settings: { quietMode: true } });
  await setWeather(env, "Clear");
  await setWeather(env, "Rain");

  assert.equal(bubbles(env).length, 0);
  assert.equal(env.notifications.filter((item) => item.id === "web-agotchi-rain").length, 1);
});

test("S6-6. Fast Mode에서 날씨 강제 전환을 비로 바꾸면 시작 말풍선은 한 번만 표시", async () => {
  const env = await boot();
  await env.navigate("https://github.com/");
  await env.setSettings({ fastMode: true, weatherOverride: "rain" });
  await env.setSettings({ quietMode: false });

  const rainBubbles = bubbles(env).filter((message) => message.text === "비 온다!! 우산 챙겨, 크앙!!!");
  assert.equal(rainBubbles.length, 1);
});

test("S7. [오늘 요약 듣기]: 활성 탭 말풍선, 펫이 없으면 팝업용 문장 반환, 기록 없으면 빈 상태 문장", async () => {
  const env = await boot({ daily: { [TODAY]: dayRecord({ "github.com": site("study", 12 * MINUTE) }) } });
  const shown = await env.sendMessage({ type: "PLAY_SUMMARY" });
  assert.deepEqual(shown, { ok: true, text: "오늘은 GitHub에서 12분 공부했어!! 대단한걸, 크앙!!", shown: true });

  env.bubbleShown = "missing";
  const fallback = await env.sendMessage({ type: "PLAY_SUMMARY" });
  assert.equal(fallback.shown, false);
  assert.equal(fallback.text, "오늘은 GitHub에서 12분 공부했어!! 대단한걸, 크앙!!");

  const none = await boot();
  const empty = await none.sendMessage({ type: "PLAY_SUMMARY" });
  assert.equal(empty.text, "아직 오늘의 기록이 없어. 크앙!!");
});

test("S7-1. 버튼 요약은 최근 자동 말풍선이 있어도 즉시 표시하고 간격 기준을 갱신한다", async () => {
  const env = await boot({
    daily: { [TODAY]: dayRecord({ "github.com": site("study", 12 * MINUTE) }) },
    bubble: { lastShownAt: START, lastSummaryDate: TODAY }
  });
  env.clock += MINUTE;

  const result = await env.sendMessage({ type: "PLAY_SUMMARY" });

  assert.equal(result.shown, true);
  assert.equal(bubbles(env).length, 1);
  assert.equal(env.store.bubble.lastShownAt, env.clock);
});

// ---------- 7일 보관 ----------

test("S8. cleanup: 7일이 지난 daily 삭제(오늘 포함 7일 보관), 펫은 유지, 브라우저 시작 때도 실행", async () => {
  const daily = Object.fromEntries([0, 6, 7, 8, 30].map((ago) => [localDateKey(START - ago * DAY), dayRecord({ "github.com": site("study", HOUR) })]));
  const env = await boot({ daily });
  assert.equal(env.alarms.get("cleanup")?.periodInMinutes, 24 * 60, "24시간 알람");
  assert.deepEqual(Object.keys(env.store.daily).sort(), [localDateKey(START - 6 * DAY), TODAY].sort(), "설치 때 정리됨");

  env.store.daily[localDateKey(START - 8 * DAY)] = dayRecord({ "x.com": site("community", HOUR) });
  env.store.pet = { ...env.store.pet, level: 5, exp: 40, form: "baby" };
  env.listeners.alarm.forEach((listener) => listener({ name: "cleanup" }));
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.ok(!(localDateKey(START - 8 * DAY) in env.store.daily), "알람으로 8일 전 삭제");
  assert.equal(env.store.pet.level, 5);
  assert.equal(env.store.pet.exp, 40);

  env.store.daily[localDateKey(START - 9 * DAY)] = dayRecord({ "x.com": site("community", HOUR) });
  await env.fireStartup();
  assert.ok(!(localDateKey(START - 9 * DAY) in env.store.daily), "브라우저 시작 때도 정리");
});

// ---------- 서브도메인 합치기·검색엔진 추가·AI 도구 ----------

test("S10. 서브도메인은 사이트 단위로 합쳐 기록 (사전 항목 우선, 없으면 등록 도메인)", async () => {
  const env = await boot();
  await env.navigate("https://search.yahoo.com/search?p=weather");
  await env.navigate("https://www.yahoo.com/");
  await env.navigate("https://m.youtube.com/watch?v=a");
  await env.navigate("https://www.youtube.com/watch?v=b");
  await env.navigate("https://chzzk.naver.com/live/x"); // 사전에 따로 있는 서브도메인은 그대로
  await env.navigate("https://www.naver.com/");
  await env.navigate("https://news.example.co.kr/article/1"); // co.kr은 세 부분
  await env.navigate("https://blog.unknown-site.com/post");

  const sites = env.store.daily[TODAY].sites;
  assert.deepEqual(Object.keys(sites).sort(), ["chzzk.naver.com", "example.co.kr", "naver.com", "unknown-site.com", "yahoo.com", "youtube.com"]);
  assert.equal(sites["yahoo.com"].count, 2, "search.yahoo.com + yahoo.com");
  assert.equal(sites["youtube.com"].count, 2, "m.youtube.com + youtube.com");
  assert.equal(sites["chzzk.naver.com"].category, "watch");
  assert.equal(sites["naver.com"].category, "study");
});

test("S10-1. 예전 방식으로 따로 저장된 기록도 리포트·요약에서 합쳐 보인다", async () => {
  const record = dayRecord({
    "search.yahoo.com": site("etc", 10 * MINUTE, 1),
    "yahoo.com": site("etc", 5 * MINUTE, 2),
    "m.youtube.com": site("watch", 20 * MINUTE, 3),
    "youtube.com": site("watch", 30 * MINUTE, 1),
    "chzzk.naver.com": site("watch", 15 * MINUTE),
    "naver.com": site("study", 40 * MINUTE)
  });
  const env = await boot({ daily: { [YESTERDAY]: record } });
  const { aggregateDay, loadReportData, summarize } = globalThis.WebagotchiReport;
  const { knownDomains } = await loadReportData();
  const { sites } = aggregateDay(record, { knownDomains });
  assert.deepEqual(
    sites.map(({ domain, count, dwellMs }) => [domain, count, dwellMs / MINUTE]),
    [["youtube.com", 4, 50], ["naver.com", 1, 40], ["yahoo.com", 3, 15], ["chzzk.naver.com", 1, 15]] // 체류 같으면 방문 횟수 순
  );
  assert.equal(await summarize(YESTERDAY), "어제는 유튜브에서 50분 봤어!! 재밌었겠다, 크앙!!", "요약도 합친 기준");
  assert.equal(env.store.daily[YESTERDAY].sites["m.youtube.com"].count, 3, "저장된 기록은 그대로(보여 줄 때만 합침)");
});

test("S11. 검색어 수집: 야후(search.yahoo.com → p)·Bing(bing.com/search → q)", async () => {
  const env = await boot();
  await env.navigate("https://search.yahoo.com/search?p=Claude+AI&fr=yfp");
  await env.navigate("https://www.bing.com/search?q=MDN+fetch&form=QBLH");
  await env.navigate("https://www.bing.com/images/search?q=cat"); // /search가 아님
  await env.navigate("https://www.bing.com/?q=ignored"); // 검색 결과 페이지가 아님
  assert.deepEqual(searches(env), { "claude ai": 1, "mdn fetch": 1 });
  assert.equal(env.site("bing.com").count, 3, "방문은 bing.com 하나로 합쳐 기록");
});

test("S12. AI 도구는 공부(study)로 분류하고 표시 이름을 쓴다", async () => {
  const env = await boot();
  await env.navigate("https://claude.ai/new");
  await env.navigate("https://chatgpt.com/");
  await env.navigate("https://gemini.google.com/app"); // google.com이 아니라 Gemini
  await env.navigate("https://www.perplexity.ai/");
  for (const domain of ["claude.ai", "chatgpt.com", "gemini.google.com", "perplexity.ai"]) {
    assert.equal(env.site(domain)?.category, "study", domain);
  }
  const { displayName, loadReportData } = globalThis.WebagotchiReport;
  const { names } = await loadReportData();
  assert.deepEqual(
    ["claude.ai", "chatgpt.com", "gemini.google.com", "perplexity.ai", "yahoo.com"].map((d) => displayName(d, names)),
    ["Claude", "ChatGPT", "Gemini", "Perplexity", "야후"]
  );
});

// ---------- 시간 표시 ----------

test("S9. 시간 표시 형식: 1분 미만 / 12분 / 2시간 / 2시간 5분", async () => {
  await boot();
  const { formatDuration } = globalThis.WebagotchiReport;
  assert.equal(formatDuration(0), "1분 미만");
  assert.equal(formatDuration(59 * SECOND), "1분 미만");
  assert.equal(formatDuration(60 * SECOND), "1분");
  assert.equal(formatDuration(12 * MINUTE + 40 * SECOND), "12분");
  assert.equal(formatDuration(2 * HOUR), "2시간");
  assert.equal(formatDuration(2 * HOUR + 5 * MINUTE), "2시간 5분");
  assert.equal(formatDuration(3 * HOUR + 12 * MINUTE), "3시간 12분");
});
