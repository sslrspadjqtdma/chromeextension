// 리포트 집계와 일일 요약 문장(PRD 4.9 FR-21·FR-22).
// background(모듈, import "./report.js")와 popup(일반 스크립트)이 같이 쓰도록 전역 self.WebagotchiReport로 내보낸다.
(function (global) {
  "use strict";

  const DAY_MS = 24 * 60 * 60 * 1000;
  const SUMMARY_MAX_LENGTH = 60; // 일일 요약만 30자 대신 60자·두 문장까지 허용(PRD 4.10)
  const CATEGORY_ORDER = ["study", "watch", "trend", "community", "etc"];
  const ELLIPSIS = "…";

  function localDateKey(ms) {
    const date = new Date(ms);
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${date.getFullYear()}-${month}-${day}`;
  }

  // "2시간 5분", "2시간", "12분", 1분 미만은 "1분 미만"
  function formatDuration(milliseconds) {
    const minutes = Math.floor(Math.max(0, Number(milliseconds) || 0) / 60000);
    if (minutes < 1) return "1분 미만";
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    if (hours === 0) return `${rest}분`;
    return rest === 0 ? `${hours}시간` : `${hours}시간 ${rest}분`;
  }

  // 두 단계 최상위 도메인(co.kr 등). 이 목록이면 등록 도메인을 세 부분으로 본다.
  const MULTI_PART_SUFFIXES = new Set([
    "co.kr", "or.kr", "go.kr", "ac.kr", "ne.kr", "re.kr", "pe.kr", "ms.kr", "hs.kr", "es.kr", "sc.kr", "kg.kr",
    "co.jp", "ne.jp", "or.jp", "ac.jp", "co.uk", "org.uk", "ac.uk", "com.au", "net.au", "com.cn", "com.tw", "com.br", "co.in"
  ]);

  // 등록 도메인: search.yahoo.com → yahoo.com, news.example.co.kr → example.co.kr (IP 주소는 그대로)
  function registrableDomain(host) {
    if (typeof host !== "string" || host === "" || /^[\d.]+$/.test(host) || host.includes(":")) return host;
    const parts = host.split(".");
    if (parts.length <= 2) return host;
    const take = MULTI_PART_SUFFIXES.has(parts.slice(-2).join(".")) ? 3 : 2;
    return parts.slice(-take).join(".");
  }

  /**
   * 방문 기록 키(사이트 단위). 도메인 사전에 있으면 가장 구체적으로 맞는 항목(분류와 같은 기준),
   * 없으면 등록 도메인으로 합친다. 예: m.youtube.com → youtube.com, chzzk.naver.com → chzzk.naver.com,
   * search.yahoo.com → yahoo.com. isKnown(domain)은 사전에 있는지 알려 주는 함수.
   */
  function siteKey(host, isKnown) {
    const normalized = String(host ?? "").toLowerCase().replace(/^www\./, "");
    const parts = normalized.split(".");
    for (let index = 0; index < parts.length - 1; index += 1) {
      const candidate = parts.slice(index).join(".");
      if (isKnown(candidate)) return candidate;
    }
    return registrableDomain(normalized);
  }

  // categories.json의 names에서 표시 이름을 찾는다. 호스트 → 상위 도메인 순, 없으면 도메인 그대로.
  function displayName(domain, names) {
    if (typeof domain !== "string") return "";
    const parts = domain.split(".");
    for (let index = 0; index < parts.length - 1; index += 1) {
      const candidate = parts.slice(index).join(".");
      if (names && Object.hasOwn(names, candidate)) return names[candidate];
    }
    return domain;
  }

  /**
   * 하루치 기록을 화면·요약에 쓰기 좋게 정리한다.
   * knownDomains(도메인 사전)를 주면 예전 방식으로 따로 저장된 서브도메인 기록(m.youtube.com, search.yahoo.com 등)을
   * siteKey 기준으로 합친다. 카테고리는 체류 시간이 더 긴 기록을 따른다.
   */
  function aggregateDay(record, { knownDomains } = {}) {
    const siteEntries = record?.sites && typeof record.sites === "object" ? Object.entries(record.sites) : [];
    const merged = new Map();
    for (const [domain, site] of siteEntries) {
      const key = knownDomains ? siteKey(domain, (candidate) => knownDomains.has(candidate)) : domain;
      const entry = {
        count: Number(site?.count) || 0,
        dwellMs: Number(site?.dwellMs) || 0,
        category: CATEGORY_ORDER.includes(site?.category) ? site.category : "etc"
      };
      const existing = merged.get(key);
      if (!existing) {
        merged.set(key, { domain: key, ...entry, categoryDwellMs: entry.dwellMs });
      } else {
        existing.count += entry.count;
        existing.dwellMs += entry.dwellMs;
        if (entry.dwellMs > existing.categoryDwellMs) {
          existing.category = entry.category;
          existing.categoryDwellMs = entry.dwellMs;
        }
      }
    }
    const sites = [...merged.values()]
      .map(({ categoryDwellMs, ...site }) => site)
      .filter((site) => site.count > 0 || site.dwellMs > 0)
      .sort((a, b) => b.dwellMs - a.dwellMs || b.count - a.count || a.domain.localeCompare(b.domain));

    const searchEntries = record?.searches && typeof record.searches === "object" ? Object.entries(record.searches) : [];
    const searches = searchEntries
      .map(([term, count]) => ({ term, count: Number(count) || 0 }))
      .filter((search) => search.term && search.count > 0)
      .sort((a, b) => b.count - a.count || a.term.localeCompare(b.term));

    const categoryMs = Object.fromEntries(CATEGORY_ORDER.map((category) => [category, 0]));
    for (const site of sites) categoryMs[site.category] += site.dwellMs;
    const totalDwellMs = sites.reduce((sum, site) => sum + site.dwellMs, 0);
    return { sites, searches, categoryMs, totalDwellMs };
  }

  // 목적격 조사: 한글 받침이 있으면 "을", 없거나 한글이 아니면 "를"
  function objectParticle(word) {
    const code = word.charCodeAt(word.length - 1) - 0xac00;
    if (code >= 0 && code <= 11171) return code % 28 === 0 ? "를" : "을";
    return "를";
  }

  function fill(template, values) {
    return template.replace(/\{(\w+)\}/g, (_, key) => String(values[key] ?? ""));
  }

  function dayLabel(dateKey, todayKey, labels) {
    if (dateKey === todayKey) return labels.today;
    const [year, month, date] = todayKey.split("-").map(Number);
    if (dateKey === localDateKey(new Date(year, month - 1, date).getTime() - DAY_MS)) return labels.yesterday;
    const [, m, d] = dateKey.split("-").map(Number);
    return fill(labels.other, { month: m, date: d });
  }

  // 너무 길면 지정한 값을 줄여서 맞춘다. 줄일 수 없으면 null
  function fitLength(build, value, minKeep = 2) {
    let text = build(value);
    if (text.length <= SUMMARY_MAX_LENGTH) return text;
    const overflow = text.length - SUMMARY_MAX_LENGTH;
    const keep = value.length - overflow - ELLIPSIS.length;
    if (keep < minKeep) return null;
    text = build(value.slice(0, keep) + ELLIPSIS);
    return text.length <= SUMMARY_MAX_LENGTH ? text : null;
  }

  /**
   * 요약 문장을 만든다(순수 함수). 기록이 없으면 null.
   * 가장 오래 머문 사이트 + 가장 많이 검색한 키워드(없으면 그 사이트 카테고리의 뒷반응).
   * 60자를 넘으면 검색어를 "…"로 줄이고, 검색어가 없으면 뒷반응 문장을 먼저 뺀 뒤 사이트 이름을 줄인다.
   */
  function buildSummary(dateKey, { daily, messages, names, todayKey, knownDomains }) {
    const { sites, searches } = aggregateDay(daily?.[dateKey], { knownDomains });
    if (sites.length === 0) return null;

    const templates = messages.summary;
    const top = sites[0];
    const base = {
      day: dayLabel(dateKey, todayKey, templates.dayLabels),
      site: displayName(top.domain, names),
      duration: formatDuration(top.dwellMs),
      // 가장 오래 머문 사이트의 카테고리에 맞는 동사(messages.json summary.verbs)
      verb: templates.verbs?.[top.category] ?? templates.verbs?.etc ?? ""
    };

    const keyword = searches[0];
    if (keyword) {
      const template = keyword.count === 1 ? templates.withSearchOnce : templates.withSearch;
      const text = fitLength(
        (term) => fill(template, { ...base, keyword: term, particle: objectParticle(term), count: keyword.count }),
        keyword.term
      );
      if (text) return text;
    }

    // 뒷반응도 동사와 같이 가장 오래 머문 사이트의 카테고리를 따른다(PRD v1.14 FR-22)
    const fullSummary = fill(templates.withoutSearch, {
      ...base,
      comment: templates.comments?.[top.category] ?? templates.comments?.etc ?? ""
    });
    if (fullSummary.length <= SUMMARY_MAX_LENGTH) return fullSummary;

    const firstSentence = fitLength(
      (site) => fill(templates.withoutSearchFirst, { ...base, site }),
      base.site
    );
    if (!firstSentence) {
      throw new RangeError("일일 요약의 첫 문장을 60자 이내로 만들 수 없습니다.");
    }
    return firstSentence;
  }

  // 대사 템플릿과 표시 이름은 확장 프로그램에 포함된 고정 파일이라 한 번만 읽는다. 실패하면 다음에 다시 시도한다.
  let reportDataPromise;
  function resourceUrl(path) {
    return global.chrome?.runtime?.getURL ? global.chrome.runtime.getURL(path) : path;
  }
  function loadReportData() {
    reportDataPromise ??= (async () => {
      const [messagesResponse, categoriesResponse] = await Promise.all([
        fetch(resourceUrl("data/messages.json")),
        fetch(resourceUrl("data/categories.json"))
      ]);
      if (!messagesResponse.ok || !categoriesResponse.ok) throw new Error("리포트 데이터 파일을 읽지 못했습니다.");
      const messages = await messagesResponse.json();
      const categories = await categoriesResponse.json();
      if (!messages?.summary?.withSearch || !messages.summary.withoutSearch || !messages.summary.withoutSearchFirst) {
        throw new Error("messages.json 형식이 올바르지 않습니다.");
      }
      const knownDomains = new Set(
        CATEGORY_ORDER.filter((category) => Array.isArray(categories?.[category])).flatMap((category) => categories[category])
      );
      return { messages, names: categories?.names && typeof categories.names === "object" ? categories.names : {}, knownDomains };
    })().catch((error) => {
      reportDataPromise = undefined;
      throw error;
    });
    return reportDataPromise;
  }

  /**
   * dateKey("YYYY-MM-DD")의 요약 문장. 버튼(오늘)과 자동 요약(어제)이 같이 쓴다. 기록이 없으면 null.
   */
  async function summarize(dateKey) {
    const [{ daily }, { messages, names, knownDomains }] = await Promise.all([
      global.chrome.storage.local.get("daily"),
      loadReportData()
    ]);
    return buildSummary(dateKey, { daily, messages, names, knownDomains, todayKey: localDateKey(Date.now()) });
  }

  global.WebagotchiReport = Object.freeze({
    SUMMARY_MAX_LENGTH,
    CATEGORY_ORDER,
    localDateKey,
    formatDuration,
    registrableDomain,
    siteKey,
    displayName,
    aggregateDay,
    buildSummary,
    loadReportData,
    summarize
  });
})(self);
