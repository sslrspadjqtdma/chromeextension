import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildInterestProfile,
  extractTitleKeywords,
  generateRecommendations,
  matchLevelForScore,
  weightedJaccard
} from "../recommender.js";
import { createEnv, localDateKey, MINUTE } from "./helpers/fake-chrome.mjs";

const START = new Date(2026, 11, 4, 10, 0, 0).getTime();
const DAY = 24 * 60 * MINUTE;
const TODAY = localDateKey(START);
const STOPWORDS = ["youtube", "네이버", "the"];

function day(sites = {}, searches = {}, titleKeywords = {}) {
  return { sites, searches, titleKeywords, chatCount: 0 };
}

function site(category, count, dwellMs = 0) {
  return { count, dwellMs, category, lastVisitAt: 0 };
}

test("제목 키워드는 소문자화하고 짧은 토큰과 사이트명 불용어를 제외한다", () => {
  assert.deepEqual(
    extractTitleKeywords("YouTube 네이버 A x React! JavaScript 한글", STOPWORDS),
    ["react", "javascript", "한글"]
  );
});

test("제목 변경은 허용된 페이지에서만 키워드를 저장하고 하루 최대 50개를 유지한다", async () => {
  const env = createEnv({
    start: START,
    store: { settings: { hiddenDomains: ["hidden.example"] } }
  });
  await env.loadServiceWorker();
  await env.install();
  await env.navigate("https://github.com/");
  await env.updateTitle("GitHub: YouTube React JavaScript 한글 A");
  assert.deepEqual(env.store.daily[TODAY].titleKeywords, { javascript: 1, 한글: 1 });

  await env.navigate("https://hidden.example/");
  await env.updateTitle("Should Not Be Stored");
  await env.navigate("https://kbstar.com/");
  await env.updateTitle("Sensitive Banking Title");
  assert.deepEqual(env.store.daily[TODAY].titleKeywords, { javascript: 1, 한글: 1 });

  await env.navigate("https://github.com/");
  for (let index = 0; index < 55; index += 1) {
    await env.updateTitle(`keyword${index}`);
  }
  assert.equal(Object.keys(env.store.daily[TODAY].titleKeywords).length, 50);
});

test("검색어는 제목 키워드보다 두 배로 반영되고 과거 하루마다 0.8배 감쇠된다", () => {
  const yesterday = localDateKey(START - DAY);
  const profile = buildInterestProfile({
    [TODAY]: day({}, { react: 2 }, { react: 1 }),
    [yesterday]: day({}, { react: 5 }, { react: 5 })
  }, { now: START, todayKey: TODAY });

  assert.equal(profile.keywords.react, 17);
  assert.equal(profile.topKeywords[0].weight, 17);
});

test("방문 사이트는 추천에서 제외하고 카테고리·태그 가중 Jaccard를 계산한다", () => {
  const curatedSites = [
    { url: "https://visited.example/", title: "Visited", category: "study", tags: ["react"], reason: "visited" },
    { url: "https://match.example/", title: "Match", category: "study", tags: ["react"], reason: "match" },
    { url: "https://other.example/", title: "Other", category: "watch", tags: ["movies"], reason: "other" },
    { url: "https://third.example/", title: "Third", category: "trend", tags: ["shopping"], reason: "third" }
  ];
  const result = generateRecommendations({
    daily: {
      [TODAY]: day({ "visited.example": site("study", 5, 100) }, { react: 2 }, { react: 1 })
    },
    curatedSites,
    names: { "visited.example": "Visited" },
    now: START,
    todayKey: TODAY
  });

  assert.equal(result.items.length, 3);
  assert.ok(result.items.every((item) => item.title !== "Visited"));
  assert.equal(result.items[0].title, "Match");
  assert.equal(result.items[0].similarity, 33);
  assert.equal(result.items[0].matchScore, 100);
  assert.deepEqual(result.items[0].matchedKeywords, ["react"]);
  assert.equal(result.items[0].matchedCategory, true);
  assert.equal(result.basis, "Visited 5회 방문 & 'react' 2회 검색");
  assert.equal(weightedJaccard({ a: 2, b: 1 }, { a: 1, c: 1 }), 0.25);
});

test("프로필 최적 점수로 정규화하되 기존 가중 Jaccard 순위를 유지한다", () => {
  const curatedSites = [
    { url: "https://best.example/", title: "Best", category: "study", tags: ["javascript", "react"], reason: "best" },
    { url: "https://good.example/", title: "Good", category: "study", tags: ["react"], reason: "good" },
    { url: "https://new.example/", title: "New", category: "watch", tags: ["testing"], reason: "new" }
  ];
  const result = generateRecommendations({
    daily: {
      [TODAY]: day({ "visited.example": site("study", 5, 60 * MINUTE) }, {
        javascript: 4,
        react: 2,
        testing: 1
      })
    },
    curatedSites,
    now: START,
    todayKey: TODAY
  });

  assert.deepEqual(result.items.map((item) => item.title), ["Best", "Good", "New"]);
  assert.deepEqual(result.items.map((item) => item.matchScore), [75, 50, 23]);
  assert.deepEqual(result.items.map((item) => item.matchLabel), ["잘 맞아!!", "어울려!!", "새로운 도전!!"]);
  assert.deepEqual(result.items[0].matchedKeywords, ["javascript", "react"]);
  assert.equal(result.items[0].matchedCategory, true);
  assert.equal(result.items[2].matchedCategory, false);
  assert.equal(matchLevelForScore(70), "잘 맞아!!");
  assert.equal(matchLevelForScore(40), "어울려!!");
  assert.equal(matchLevelForScore(39), "새로운 도전!!");
});

test("최근 7일 방문 합계가 5회 미만이면 추천 결과를 비운다", () => {
  const result = generateRecommendations({
    daily: { [TODAY]: day({ "study.example": site("study", 4, 100) }) },
    curatedSites: [{ url: "https://match.example/", title: "Match", category: "study", tags: [], reason: "match" }],
    now: START,
    todayKey: TODAY
  });
  assert.equal(result.items.length, 0);
});

test("RECOMMEND는 결과를 저장해 GET_STATE에서 캐시를 다시 읽을 수 있다", async () => {
  const env = createEnv({
    start: START,
    store: {
      daily: {
        [TODAY]: day({
          "github.com": site("study", 5, 60 * MINUTE)
        }, { javascript: 2 }, { tutorial: 1 })
      }
    }
  });
  await env.loadServiceWorker();
  await env.install();

  const response = await env.sendMessage({ type: "RECOMMEND" });
  assert.equal(response.ok, true);
  assert.equal(env.store.recommendation.generatedAt, START);
  assert.equal(env.store.recommendation.basis, "GitHub 5회 방문 & 'javascript' 2회 검색");
  assert.ok(env.store.recommendation.items.length > 0);
  assert.ok(env.store.recommendation.items.every((item) => (
    Number.isInteger(item.matchScore) && item.matchScore >= 0 && item.matchScore <= 100
  )));
  assert.equal(env.store.pet.reaction.expression, "recommend");
  assert.equal(env.store.pet.reaction.at, START);

  const cached = await env.sendMessage({ type: "GET_STATE" });
  assert.deepEqual(cached.state.recommendation, env.store.recommendation);
});
