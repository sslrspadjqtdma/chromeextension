// 도트 스프라이트 데이터와 SVG 렌더러.
// content script는 ES 모듈을 쓸 수 없으므로 전역(self.SPRITES, self.renderPet)으로 내보낸다.
// 문자 하나가 픽셀 하나: "." = 아래 레이어 유지(투명), "0" = 지우기(액세서리 전용), 나머지 = 팔레트 색.
(function (global) {
  "use strict";

  const SIZE = 16;
  const RAIN_SIZE = 20;
  // 비 오는 날 20x20 캔버스에서 펫(16x16)을 왼쪽 아래에 두기 위한 오프셋
  const RAIN_OFFSET = Object.freeze({ x: 0, y: RAIN_SIZE - SIZE });

  const palette = Object.freeze({
    1: "#5a3a2a", // 외곽선
    2: "#82c878", // 공룡 몸
    3: "#e1f5c3", // 배
    4: "#f5965a", // 머리 가시
    5: "#f59696", // 볼
    6: "#3b2a25", // 눈
    7: "#ffffff", // 하이라이트
    9: "#ffd65a", // 별눈, 별 머리띠
    c: "#faf0dc", // 알 껍질
    g: "#82c878", // 알 점무늬
    // 액세서리
    a: "#8d969e", // 노트북
    b: "#c9d2da", // 노트북 밝은 면
    h: "#3e4459", // 헤드셋
    e: "#e8645a", // 이어컵, 마이크
    k: "#4f8b3f", // 탐험가 모자
    w: "#e8cf8f", // 모자 띠
    p: "#a96d3d", // 배낭
    q: "#6e4426", // 배낭 끈
    r: "#ff7cc4", // 야광봉(분홍)
    s: "#7de8ff", // 야광봉(하늘)
    u: "#ffd23f", // 우산
    v: "#e9a91c"  // 우산 그림자
  });

  // 팝업용 LCD 팔레트(PRD 4.12). 원래 색을 밝기(Rec.601 luma, 0~255)로 5단계에 나눠 바꾼다.
  // 경계값은 몸(170)과 볼(178)처럼 가까운 색이 같은 칸에 들어가 얼굴이 사라지지 않도록 정했다.
  const LCD_TONES = Object.freeze([
    { below: 90, color: "#24331b" },   // ink: 외곽선, 눈, 헤드셋, 배낭 끈
    { below: 135, color: "#4b6233" },  // dark: 탐험가 모자, 배낭
    { below: 175, color: "#7d9a5a" },  // mid: 몸, 가시, 노트북, 이어컵
    { below: 225, color: "#b9ca90" },  // light: 볼, 별, 우산, 모자 띠
    { below: Infinity, color: "#e3ebc4" } // highlight: 배, 알 껍질, 눈 하이라이트
  ]);

  function luma(hex) {
    const value = Number.parseInt(hex.slice(1), 16);
    return 0.299 * (value >> 16) + 0.587 * ((value >> 8) & 0xff) + 0.114 * (value & 0xff);
  }

  const lcdPalette = Object.freeze(Object.fromEntries(
    Object.entries(palette).map(([key, hex]) => [key, LCD_TONES.find(({ below }) => luma(hex) < below).color])
  ));
  const PALETTES = Object.freeze({ color: palette, lcd: lcdPalette });

  const TRANSPARENT = ".";
  const ERASE = "0";

  function layer(width, rows, { allowErase = false } = {}) {
    if (rows.length !== width) {
      throw new Error(`스프라이트 레이어는 ${width}행이어야 합니다.`);
    }
    for (const row of rows) {
      if (row.length !== width) {
        throw new Error(`스프라이트 행 길이가 ${width}가 아닙니다: "${row}"`);
      }
      for (const ch of row) {
        const ok = ch === TRANSPARENT || (allowErase && ch === ERASE) || Object.hasOwn(palette, ch);
        if (!ok) throw new Error(`알 수 없는 팔레트 문자 "${ch}": "${row}"`);
      }
    }
    return Object.freeze([...rows]);
  }

  // 아기 공룡 기본 표정(normal) 원본. 몸통 레이어는 여기서 4~6행 눈을 뺀 것이다.
  const BABY_NORMAL = [
    ".....1.11.1.....",
    "....14144141....",
    "...1111111111...",
    "..122222222221..",
    ".12222222222221.",
    ".12276222276221.",
    ".12266222266221.",
    ".15522222222551.",
    ".12222211222221.",
    "..122222222221..",
    ".12123333332121.",
    "..112333333211..",
    "...1233333321...",
    "...1223333221...",
    "...1221111221...",
    "...1111..1111..."
  ];
  const PLAIN_FACE_ROW = ".12222222222221.";
  const EYE_ROWS = [4, 5, 6];

  const bodies = Object.freeze({
    egg: layer(SIZE, [
      "................",
      "......1111......",
      ".....1cccc1.....",
      "....1ccggcc1....",
      "...1cccccccc1...",
      "...1cccccccg1...",
      "..1gccccccccg1..",
      "..1ggcccccccc1..",
      "..1cccccggccc1..",
      "..1cccccggccc1..",
      "..1cccccccccc1..",
      "..1cgcccccccc1..",
      "...1ggcccccc1...",
      "....1cccccc1....",
      ".....111111.....",
      "................"
    ]),
    baby: layer(SIZE, BABY_NORMAL.map((row, y) => (EYE_ROWS.includes(y) ? PLAIN_FACE_ROW : row)))
  });

  // 눈 레이어: 4~6행만 교체한다. 지정하지 않은 행은 민얼굴 행을 쓴다.
  function eyeLayer(rowsByIndex) {
    const rows = Array.from({ length: SIZE }, () => TRANSPARENT.repeat(SIZE));
    for (const y of EYE_ROWS) {
      rows[y] = rowsByIndex[y] ?? PLAIN_FACE_ROW;
    }
    return layer(SIZE, rows);
  }

  const expressions = Object.freeze({
    normal: eyeLayer({ 4: BABY_NORMAL[4], 5: BABY_NORMAL[5], 6: BABY_NORMAL[6] }),
    happy: eyeLayer({ 5: ".12211222211221.", 6: ".12122122122121." }),
    recommend: eyeLayer({ 4: ".12227222272221.", 5: ".12299222299221.", 6: ".12299222299221." }),
    sad: eyeLayer({ 5: ".12222222222221.", 6: ".12211222211221." })
  });

  // 액세서리는 같은 공룡 몸통 위에 얹는다. 4~8행 얼굴(눈·볼·입)은 가리지 않는다(안경테만 예외).
  const accessories = Object.freeze({
    developer: layer(SIZE, [
      "................",
      "................",
      "................",
      "................",
      "....11....11....", // 안경테 위
      "..11..1111..11..", // 다리 + 테 + 브리지
      "...1..1..1..1...",
      "....11....11....", // 안경테 아래 (볼은 비켜 감)
      "................",
      "................",
      "................",
      "................",
      "....aaaaaaaa....", // 노트북 덮개(뒷면)
      "....aaaaaaaa....",
      "....aaabbaaa....", // 로고
      "..1bbbbbbbbbb1.."  // 키보드 받침
    ]),
    streamer: layer(SIZE, [
      "................",
      "................",
      "...hhhhhhhhhh...", // 머리 위 밴드
      "..h..........h..",
      "hh............hh",
      "ee............ee", // 이어컵
      "ee............ee",
      "hh............hh",
      "h...............", // 마이크 붐
      ".he.............", // 마이크
      "................",
      "................",
      "................",
      "................",
      "................",
      "................"
    ]),
    explorer: layer(SIZE, [
      "....1kkkkkk1....", // 모자 윗부분 (가시를 덮음)
      "...1wwwwwwww1...", // 모자 띠
      "1kkkkkkkkkkkkkk1", // 챙
      "................",
      "................",
      "................",
      "................",
      "................",
      "................",
      "................",
      "....q...........", // 배낭 끈
      "11..q...........",
      "1pp.q...........", // 몸 옆 배낭
      "1pq.q...........",
      "1pp.............",
      "111............."
    ]),
    cheerleader: layer(SIZE, [
      ".....0.99.0.....", // 가시 지우고 노란 별
      "....09999990....",
      "...rrr9rr9rrr...", // 머리띠 + 별 다리
      "................",
      "................",
      "................",
      "r..............s", // 야광봉
      "r..............s",
      "r..............s",
      "1..............1",
      "1..............1",
      "................",
      "................",
      "................",
      "................",
      "................"
    ], { allowErase: true })
  });

  // 20x20 캔버스 기준. 오른쪽 위에 펼친 우산, 손잡이는 공룡 오른팔(10행 → 캔버스 14행) 옆으로 내려온다.
  const umbrella = layer(RAIN_SIZE, [
    "..............1111..",
    ".............1uuuu1.",
    "............1uuuuuu1",
    "............1uvuuvu1",
    "............1v1vv1v1",
    "................1...",
    "................1...",
    "................1...",
    "................1...",
    "................1...",
    "................1...",
    "................1...",
    "................1...",
    "................1...",
    "................1...",
    "..............111...",
    "....................",
    "....................",
    "....................",
    "...................."
  ]);

  const FORMS = Object.freeze(["egg", "baby", "developer", "streamer", "explorer", "cheerleader"]);
  const EVOLVED_FORMS = Object.freeze(["developer", "streamer", "explorer", "cheerleader"]);
  const EXPRESSIONS = Object.freeze(["normal", "happy", "recommend", "sad"]);
  const RAIN_MAINS = Object.freeze(["Rain", "Drizzle", "Thunderstorm"]);

  const formLabels = Object.freeze({
    egg: "신비한 알",
    baby: "아기 공룡",
    developer: "방구석 개발자 펫",
    streamer: "방구석 스트리머 펫",
    explorer: "호기심 탐험가 펫",
    cheerleader: "열혈 응원단장 펫"
  });
  const expressionLabels = Object.freeze({
    normal: "기본",
    happy: "행복",
    recommend: "추천",
    sad: "시무룩"
  });

  function blank(width) {
    return Array.from({ length: width }, () => Array(width).fill(TRANSPARENT));
  }

  function paint(target, source, offsetX = 0, offsetY = 0) {
    source.forEach((row, y) => {
      for (let x = 0; x < row.length; x += 1) {
        const ch = row[x];
        if (ch === TRANSPARENT) continue;
        target[y + offsetY][x + offsetX] = ch === ERASE ? TRANSPARENT : ch;
      }
    });
  }

  function validateOptions(options) {
    if (!options || typeof options !== "object" || Array.isArray(options)) {
      throw new TypeError("renderPet에는 옵션 객체가 필요합니다.");
    }
    const { form = "egg", expression = "normal", rain = false, size = 64, palette: paletteName = "color" } = options;
    if (!FORMS.includes(form)) throw new RangeError(`알 수 없는 펫 형태: ${form}`);
    if (!Object.hasOwn(PALETTES, paletteName)) throw new RangeError(`알 수 없는 팔레트: ${paletteName}`);
    if (!EXPRESSIONS.includes(expression)) throw new RangeError(`알 수 없는 표정: ${expression}`);
    if (typeof rain !== "boolean") throw new TypeError("rain은 boolean이어야 합니다.");
    if (typeof size !== "number" || !Number.isFinite(size) || size <= 0 || size > 1024) {
      throw new RangeError("size는 0보다 크고 1024 이하인 숫자여야 합니다.");
    }
    return { form, expression, rain, size, paletteName };
  }

  // 레이어를 합성해 픽셀 격자를 돌려준다. pet(몸통+눈+액세서리)과 umbrella를 따로 돌려주는 것은
  // 알의 흔들림 애니메이션을 펫 부분에만 걸기 위해서다.
  function composePet(options = {}) {
    const { form, expression, rain } = validateOptions(options);
    const width = rain ? RAIN_SIZE : SIZE;
    const offset = rain ? RAIN_OFFSET : { x: 0, y: 0 };

    const pet = blank(width);
    if (form === "egg") {
      paint(pet, bodies.egg, offset.x, offset.y);
    } else {
      paint(pet, bodies.baby, offset.x, offset.y);
      paint(pet, expressions[expression], offset.x, offset.y);
      if (accessories[form]) paint(pet, accessories[form], offset.x, offset.y);
    }

    let umbrellaGrid = null;
    if (rain) {
      umbrellaGrid = blank(width);
      paint(umbrellaGrid, umbrella);
    }
    return { width, pet, umbrella: umbrellaGrid };
  }

  // 같은 색이 가로로 이어지는 픽셀은 rect 하나로 합친다.
  function gridToRects(grid, colors = palette) {
    const rects = [];
    grid.forEach((row, y) => {
      let x = 0;
      while (x < row.length) {
        const ch = row[x];
        if (ch === TRANSPARENT) {
          x += 1;
          continue;
        }
        let end = x + 1;
        while (end < row.length && row[end] === ch) end += 1;
        rects.push(`<rect x="${x}" y="${y}" width="${end - x}" height="1" fill="${colors[ch]}"/>`);
        x = end;
      }
    });
    return rects.join("");
  }

  const EGG_WOBBLE_STYLE =
    "<style>" +
    "@keyframes wa-egg-wobble{0%,100%{transform:rotate(0deg)}25%{transform:rotate(-7deg)}75%{transform:rotate(7deg)}}" +
    ".wa-egg-wobble{transform-box:fill-box;transform-origin:50% 100%;animation:wa-egg-wobble .7s ease-in-out infinite}" +
    "@media (prefers-reduced-motion: reduce){.wa-egg-wobble{animation:none}}" +
    "</style>";

  /**
   * 펫을 SVG 문자열로 그린다.
   * size는 16x16 펫 한 장의 픽셀 크기다. rain이면 캔버스가 20x20으로 넓어지므로
   * SVG 전체 크기는 size × 20/16이 된다(펫 자체 크기는 그대로).
   * palette: "color"(기본, 페이지 펫) | "lcd"(팝업). 형태·표정·액세서리·우산 모두 같은 팔레트로 그린다.
   */
  function renderPet(options = {}) {
    const { form, expression, rain, size, paletteName } = validateOptions(options);
    const { width, pet, umbrella: umbrellaGrid } = composePet({ form, expression, rain });
    const colors = PALETTES[paletteName];
    const pixelSize = (size / SIZE) * width;
    const wobble = form === "egg" && expression === "happy";

    const label = `${formLabels[form]}${form === "egg" ? "" : `, ${expressionLabels[expression]}`}${rain ? ", 우산" : ""}`;
    const petGroup = `<g${wobble ? ' class="wa-egg-wobble"' : ""}>${gridToRects(pet, colors)}</g>`;
    const umbrellaGroup = umbrellaGrid ? `<g>${gridToRects(umbrellaGrid, colors)}</g>` : "";

    return (
      `<svg xmlns="http://www.w3.org/2000/svg" width="${pixelSize}" height="${pixelSize}" ` +
      `viewBox="0 0 ${width} ${width}" shape-rendering="crispEdges" role="img" aria-label="${label}" focusable="false">` +
      (wobble ? EGG_WOBBLE_STYLE : "") +
      petGroup +
      umbrellaGroup +
      "</svg>"
    );
  }

  // 레벨로 보이는 형태를 정한다. Lv.0 알, Lv.1~9 아기 공룡, Lv.10 이상은 저장된 진화 형태.
  function resolvePetForm(pet) {
    const level = Number.isFinite(pet?.level) ? Math.max(0, Math.floor(pet.level)) : 0;
    if (level === 0) return "egg";
    if (level < 10) return "baby";
    return EVOLVED_FORMS.includes(pet?.form) ? pet.form : "baby";
  }

  // 실제로 받아 온 날씨가 있는지. fetchedAt이 없으면(아직 API 호출 전, 예시·임시 값 등) 날씨 없음으로 본다.
  function hasWeatherData(weather) {
    return typeof weather?.main === "string" && weather.main !== ""
      && Number.isFinite(weather.fetchedAt) && weather.fetchedAt > 0;
  }

  // 비 여부. Fast Mode의 날씨 강제 전환(PRD FR-16)은 날씨 데이터 없이도 시연용으로 동작한다.
  function isRainyWeather(weather, settings) {
    if (settings?.fastMode && settings.weatherOverride === "rain") return true;
    if (settings?.fastMode && settings.weatherOverride === "clear") return false;
    return hasWeatherData(weather) && RAIN_MAINS.includes(weather.main);
  }

  global.SPRITES = Object.freeze({
    size: SIZE,
    rainSize: RAIN_SIZE,
    palette,
    lcdPalette,
    bodies,
    expressions,
    accessories,
    umbrella,
    forms: FORMS,
    expressionNames: EXPRESSIONS,
    formLabels,
    expressionLabels,
    composePet,
    resolvePetForm,
    isRainyWeather
  });
  global.renderPet = renderPet;
})(self);
