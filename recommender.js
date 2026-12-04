const CATEGORY_NAMES = ["study", "watch", "trend", "community"];
const MAX_PROFILE_KEYWORDS = 10;
const MIN_VISITS = 5;
const DAY_MS = 24 * 60 * 60 * 1000;

function localDateKey(date) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function dateOffset(dateKey, todayKey) {
  const date = new Date(`${dateKey}T00:00:00`);
  const today = new Date(`${todayKey}T00:00:00`);
  if (!Number.isFinite(date.getTime()) || !Number.isFinite(today.getTime())) return null;
  return Math.floor((Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())
    - Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())) / DAY_MS);
}

function normalizeToken(token) {
  return String(token ?? "").toLowerCase().trim();
}

function positiveNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, number) : 0;
}

function extractSearchKeywords(searchTerm) {
  const tokens = String(searchTerm ?? "").match(/[\p{L}\p{N}]+/gu) ?? [];
  return tokens.map(normalizeToken).filter((token) => Array.from(token).length >= 2);
}

function extractTitleKeywords(title, stopwords = []) {
  const excluded = new Set(Array.from(stopwords, normalizeToken));
  const tokens = String(title ?? "").match(/[\p{L}\p{N}]+/gu) ?? [];
  return tokens
    .map(normalizeToken)
    .filter((token) => Array.from(token).length >= 2 && !excluded.has(token));
}

function buildInterestProfile(daily, { now = Date.now(), todayKey = localDateKey(new Date(now)), stopwords = [] } = {}) {
  const domains = {};
  const categories = Object.fromEntries(CATEGORY_NAMES.map((category) => [category, 0]));
  const keywords = {};
  const excluded = new Set(Array.from(stopwords, normalizeToken));
  let totalVisits = 0;

  for (const [dateKey, day] of Object.entries(daily ?? {})) {
    const offset = dateOffset(dateKey, todayKey);
    if (offset === null || offset < 0 || offset >= 7) continue;

    for (const [domain, site] of Object.entries(day?.sites ?? {})) {
      const count = positiveNumber(site?.count);
      const dwellMs = positiveNumber(site?.dwellMs);
      const category = CATEGORY_NAMES.includes(site?.category) ? site.category : "etc";
      totalVisits += count;
      if (!domains[domain]) domains[domain] = { count: 0, dwellMs: 0, category };
      domains[domain].count += count;
      domains[domain].dwellMs += dwellMs;
      if (category !== "etc") categories[category] += dwellMs;
    }

    const decay = 0.8 ** offset;
    for (const [keyword, count] of Object.entries(day?.titleKeywords ?? {})) {
      const token = normalizeToken(keyword);
      const weight = positiveNumber(count) * decay;
      if (Array.from(token).length >= 2 && !excluded.has(token) && weight > 0) {
        keywords[token] = (keywords[token] ?? 0) + weight;
      }
    }
    for (const [keyword, count] of Object.entries(day?.searches ?? {})) {
      const weight = positiveNumber(count) * 2 * decay;
      if (weight === 0) continue;
      for (const token of extractSearchKeywords(keyword)) {
        keywords[token] = (keywords[token] ?? 0) + weight;
      }
    }
  }

  const categoryDwellMs = Object.values(categories).reduce((sum, dwellMs) => sum + dwellMs, 0);
  const categoryRatios = Object.fromEntries(CATEGORY_NAMES.map((category) => [
    category,
    categoryDwellMs > 0 ? categories[category] / categoryDwellMs : 0
  ]));
  const topKeywords = Object.entries(keywords)
    .sort(([left], [right]) => (keywords[right] - keywords[left]) || left.localeCompare(right))
    .slice(0, MAX_PROFILE_KEYWORDS)
    .map(([keyword, weight]) => ({ keyword, weight }));

  return { domains, totalVisits, categoryDwellMs: categories, categoryRatios, keywords, topKeywords };
}

function weightedJaccard(profileWeights, siteWeights) {
  const dimensions = new Set([...Object.keys(profileWeights ?? {}), ...Object.keys(siteWeights ?? {})]);
  let intersection = 0;
  let union = 0;
  for (const dimension of dimensions) {
    const profileWeight = positiveNumber(profileWeights?.[dimension]);
    const siteWeight = positiveNumber(siteWeights?.[dimension]);
    intersection += Math.min(profileWeight, siteWeight);
    union += Math.max(profileWeight, siteWeight);
  }
  return union > 0 ? intersection / union : 0;
}

function buildProfileWeights(profile) {
  const weights = {};
  for (const category of CATEGORY_NAMES) {
    const weight = positiveNumber(profile.categoryRatios?.[category]);
    if (weight > 0) weights[`category:${category}`] = weight;
  }
  for (const { keyword, weight } of profile.topKeywords ?? []) {
    weights[`keyword:${keyword}`] = positiveNumber(weight);
  }
  return weights;
}

function siteWeights(site) {
  const weights = { [`category:${site.category}`]: 1 };
  for (const tag of site.tags ?? []) {
    const tokens = String(tag).match(/[\p{L}\p{N}]+/gu) ?? [];
    for (const token of tokens) {
      const normalized = normalizeToken(token);
      if (Array.from(normalized).length >= 2) weights[`keyword:${normalized}`] = 1;
    }
  }
  return weights;
}

function bestPossibleSiteWeights(profile) {
  const preferredCategory = CATEGORY_NAMES.reduce((best, category) => (
    positiveNumber(profile.categoryRatios?.[category]) > positiveNumber(profile.categoryRatios?.[best])
      ? category
      : best
  ), CATEGORY_NAMES[0]);
  const weights = { [`category:${preferredCategory}`]: 1 };
  for (const { keyword } of profile.topKeywords ?? []) {
    weights[`keyword:${keyword}`] = 1;
  }
  return weights;
}

function matchLevelForScore(score) {
  if (score >= 70) return "잘 맞아!!";
  if (score >= 40) return "어울려!!";
  return "새로운 도전!!";
}

function matchedKeywords(profile, site) {
  const siteFeatures = siteWeights(site);
  return (profile.topKeywords ?? [])
    .filter(({ keyword }) => siteFeatures[`keyword:${keyword}`] > 0)
    .slice(0, 2)
    .map(({ keyword }) => keyword);
}

function wasVisited(siteUrl, visitedDomains) {
  const hostname = new URL(siteUrl).hostname.toLowerCase().replace(/^www\./, "");
  return visitedDomains.some((visited) => {
    const domain = String(visited).toLowerCase().replace(/^www\./, "");
    return hostname === domain || hostname.endsWith(`.${domain}`) || domain.endsWith(`.${hostname}`);
  });
}

function generateRecommendations({ daily, curatedSites, names = {}, stopwords = [], now = Date.now(), todayKey } = {}) {
  const currentDateKey = todayKey ?? localDateKey(new Date(now));
  const profile = buildInterestProfile(daily, { now, todayKey: currentDateKey, stopwords });
  const basis = formatBasis(profile, daily, names, currentDateKey);
  if (profile.totalVisits < MIN_VISITS) {
    return { basis, items: [], profile };
  }

  const visitedDomains = Object.keys(profile.domains);
  const profileFeatures = buildProfileWeights(profile);
  const bestPossibleScore = weightedJaccard(profileFeatures, bestPossibleSiteWeights(profile));
  const items = (Array.isArray(curatedSites) ? curatedSites : [])
    .filter((site) => site && typeof site.url === "string" && typeof site.title === "string"
      && CATEGORY_NAMES.includes(site.category) && Array.isArray(site.tags))
    .filter((site) => !wasVisited(site.url, visitedDomains))
    .map((site) => {
      const score = weightedJaccard(profileFeatures, siteWeights(site));
      const similarity = Math.round(score * 100);
      const matchScore = bestPossibleScore > 0
        ? Math.max(0, Math.min(100, Math.round((score / bestPossibleScore) * 100)))
        : 0;
      return {
        ...site,
        similarity,
        matchScore,
        matchLabel: matchLevelForScore(matchScore),
        matchedKeywords: matchedKeywords(profile, site),
        matchedCategory: positiveNumber(profile.categoryRatios?.[site.category]) > 0
      };
    })
    .sort((left, right) => right.similarity - left.similarity || left.title.localeCompare(right.title))
    .slice(0, 3);

  return { basis, items, profile };
}

function formatBasis(profile, daily, names, todayKey) {
  const topDomain = Object.entries(profile.domains)
    .sort(([left], [right]) => (profile.domains[right].count - profile.domains[left].count) || left.localeCompare(right))[0];
  if (!topDomain) return "";
  const [domain, site] = topDomain;
  const domainName = names[domain] || domain;
  const searchCounts = {};
  for (const [dateKey, day] of Object.entries(daily ?? {})) {
    const offset = dateOffset(dateKey, todayKey);
    if (offset === null || offset < 0 || offset >= 7) continue;
    for (const [term, count] of Object.entries(day?.searches ?? {})) {
      const normalized = String(term).trim().replace(/\s+/g, " ").toLowerCase();
      if (normalized) searchCounts[normalized] = (searchCounts[normalized] ?? 0) + positiveNumber(count);
    }
  }
  const topSearch = Object.entries(searchCounts)
    .sort(([left], [right]) => (searchCounts[right] - searchCounts[left]) || left.localeCompare(right))[0];
  const visitBasis = `${domainName} ${site.count}회 방문`;
  return topSearch ? `${visitBasis} & '${topSearch[0]}' ${topSearch[1]}회 검색` : visitBasis;
}

export {
  buildInterestProfile,
  extractTitleKeywords,
  generateRecommendations,
  matchLevelForScore,
  weightedJaccard
};
