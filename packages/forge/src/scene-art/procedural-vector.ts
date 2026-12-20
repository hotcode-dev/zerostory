import { SeededRNG } from "@zerostory/engine";
import type { SceneBiome, SceneSpec, SceneTimeOfDay, SceneWeather } from "@zerostory/schema";
import { renderVectorMotif } from "./motifs.ts";
import type { CompiledSceneAsset } from "./types.ts";

const SCENE_WIDTH = 1280;
const SCENE_HEIGHT = 640;

function hashSeed(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0 || 1;
}

export function resolveAccentHex(palette: readonly string[], accentHex?: string): string {
  if (accentHex) {
    const normalized = accentHex.toLowerCase();
    const matched = palette.find((c) => c.toLowerCase() === normalized);
    if (matched) return matched;
  }
  return palette[2] ?? "#F4A261";
}

function resolveSkyPalette(
  timeOfDay: SceneTimeOfDay,
  palette: readonly string[],
  accentHex?: string,
): {
  top: string;
  mid: string;
  horizon: string;
  celestial: string;
  primary: string;
  secondary: string;
} {
  const p0 = palette[0] ?? "#0B132B";
  const p1 = palette[1] ?? "#3A506B";
  const p2 = resolveAccentHex(palette, accentHex);
  const p3 = palette[3] ?? "#E9C46A";

  switch (timeOfDay) {
    case "dawn":
      return { top: p0, mid: p1, horizon: p2, celestial: p3, primary: p0, secondary: p1 };
    case "day":
      return { top: p1, mid: "#5BC0BE", horizon: p3, celestial: p2, primary: p0, secondary: p1 };
    case "dusk":
      return { top: p0, mid: p2, horizon: p3, celestial: p2, primary: p0, secondary: p1 };
    case "night":
      return {
        top: "#070B1A",
        mid: p0,
        horizon: p1,
        celestial: p3,
        primary: "#050914",
        secondary: p0,
      };
    case "eclipse":
      return {
        top: "#05070F",
        mid: "#1A1423",
        horizon: p2,
        celestial: p2,
        primary: "#05070F",
        secondary: p1,
      };
  }
}

function renderHorizonLayers(
  biome: SceneBiome,
  rng: SeededRNG,
  primary: string,
  secondary: string,
): string {
  const offset = Math.round((rng.nextFloat() - 0.5) * 40);
  switch (biome) {
    case "ocean":
    case "storm_sea":
      return [
        `<rect x="0" y="340" width="1280" height="300" fill="${secondary}" opacity="0.88" />`,
        `<path d="M0,410 Q320,${385 + offset} 640,415 T1280,400 L1280,640 L0,640 Z" fill="${primary}" opacity="0.72" />`,
        `<path d="M0,505 Q360,${480 - offset} 720,510 T1280,495 L1280,640 L0,640 Z" fill="${primary}" />`,
      ].join("");

    case "mountain":
      return [
        `<polygon points="0,460 220,${230 + offset} 470,460 710,${210 - offset} 980,460 1160,260 1280,460 1280,640 0,640" fill="${secondary}" opacity="0.75" />`,
        `<polygon points="0,500 310,320 620,500 890,295 1280,500 1280,640 0,640" fill="${primary}" opacity="0.92" />`,
        `<rect x="0" y="495" width="1280" height="145" fill="${primary}" />`,
      ].join("");

    case "desert":
      return [
        `<path d="M0,390 Q340,${330 + offset} 680,395 T1280,370 L1280,640 L0,640 Z" fill="${secondary}" opacity="0.8" />`,
        `<path d="M0,470 Q420,${420 - offset} 840,475 T1280,455 L1280,640 L0,640 Z" fill="${primary}" />`,
      ].join("");

    case "city":
    case "village":
    case "ruins":
      return [
        `<path d="M0,420 L180,390 L380,425 L620,380 L890,420 L1120,385 L1280,415 L1280,640 L0,640 Z" fill="${secondary}" opacity="0.78" />`,
        `<rect x="0" y="485" width="1280" height="155" fill="${primary}" />`,
      ].join("");

    case "interior":
      return [
        `<rect x="0" y="0" width="140" height="640" fill="${primary}" opacity="0.9" />`,
        `<rect x="1140" y="0" width="140" height="640" fill="${primary}" opacity="0.9" />`,
        `<rect x="0" y="480" width="1280" height="160" fill="${primary}" />`,
        `<line x1="140" y1="480" x2="1140" y2="480" stroke="${secondary}" stroke-width="8" />`,
      ].join("");

    case "jungle":
    case "forest":
      return [
        `<path d="M0,410 Q160,${330 + offset} 320,395 T640,380 T960,400 T1280,375 L1280,640 L0,640 Z" fill="${secondary}" opacity="0.82" />`,
        `<path d="M0,475 Q240,${430 - offset} 480,475 T960,470 T1280,460 L1280,640 L0,640 Z" fill="${primary}" />`,
      ].join("");

    case "coast":
    case "lighthouse":
      return [
        `<rect x="0" y="345" width="1280" height="175" fill="${secondary}" opacity="0.85" />`,
        `<path d="M0,465 Q380,${425 + offset} 760,475 T1280,455 L1280,640 L0,640 Z" fill="${primary}" />`,
      ].join("");
  }
}

function renderWeather(weather: SceneWeather, rng: SeededRNG, highlight: string): string {
  switch (weather) {
    case "clear":
      return "";
    case "cloudy":
      return [
        `<ellipse cx="320" cy="140" rx="140" ry="34" fill="${highlight}" opacity="0.22" />`,
        `<ellipse cx="860" cy="120" rx="165" ry="38" fill="${highlight}" opacity="0.18" />`,
      ].join("");
    case "fog":
      return [
        `<rect x="0" y="310" width="1280" height="90" fill="${highlight}" opacity="0.18" />`,
        `<rect x="0" y="410" width="1280" height="70" fill="${highlight}" opacity="0.14" />`,
      ].join("");
    case "rain":
    case "storm": {
      const count = weather === "storm" ? 18 : 12;
      const lines: string[] = [];
      for (let i = 0; i < count; i++) {
        const x = Math.round(60 + rng.nextFloat() * 1160);
        const y = Math.round(40 + rng.nextFloat() * 440);
        lines.push(
          `<line x1="${x}" y1="${y}" x2="${x - 24}" y2="${y + 72}" stroke="${highlight}" stroke-width="2" opacity="0.38" />`,
        );
      }
      if (weather === "storm") {
        lines.push(
          `<polyline points="820,40 785,155 830,155 790,280" fill="none" stroke="${highlight}" stroke-width="5" opacity="0.8" />`,
        );
      }
      return lines.join("");
    }
    case "snow":
    case "ash": {
      const dots: string[] = [];
      for (let i = 0; i < 18; i++) {
        const cx = Math.round(50 + rng.nextFloat() * 1180);
        const cy = Math.round(40 + rng.nextFloat() * 520);
        const r = Math.round(2 + rng.nextFloat() * 3);
        dots.push(`<circle cx="${cx}" cy="${cy}" r="${r}" fill="${highlight}" opacity="0.55" />`);
      }
      return dots.join("");
    }
  }
}

export function renderProceduralVectorScene(
  spec: SceneSpec,
  palette: readonly string[],
  seed: string,
): CompiledSceneAsset {
  const rng = new SeededRNG(hashSeed(seed));
  const sky = resolveSkyPalette(spec.timeOfDay, palette, spec.accentHex);
  const accent = resolveAccentHex(palette, spec.accentHex);
  const highlight = palette[3] ?? "#F8FAFC";

  const celestialX = Math.round(260 + rng.nextFloat() * 520);
  const celestialY = Math.round(115 + rng.nextFloat() * 75);
  const celestialRadius = spec.timeOfDay === "night" ? 42 : 64;

  const stars: string[] = [];
  if (spec.timeOfDay === "night" || spec.timeOfDay === "eclipse") {
    for (let i = 0; i < 16; i++) {
      const sx = Math.round(40 + rng.nextFloat() * 1200);
      const sy = Math.round(25 + rng.nextFloat() * 240);
      const sr = (1.5 + rng.nextFloat() * 2).toFixed(1);
      stars.push(`<circle cx="${sx}" cy="${sy}" r="${sr}" fill="${highlight}" opacity="0.72" />`);
    }
  }

  const celestialMarkup =
    spec.timeOfDay === "eclipse"
      ? `<circle cx="${celestialX}" cy="${celestialY}" r="${celestialRadius + 10}" fill="${sky.celestial}" opacity="0.85" /><circle cx="${celestialX}" cy="${celestialY}" r="${celestialRadius}" fill="#05070F" />`
      : `<circle cx="${celestialX}" cy="${celestialY}" r="${celestialRadius}" fill="${sky.celestial}" opacity="0.9" />`;

  const horizonMarkup = renderHorizonLayers(spec.biome, rng, sky.primary, sky.secondary);
  const motifMarkup = renderVectorMotif(spec.motif, {
    primary: sky.primary,
    secondary: sky.secondary,
    accent,
    highlight,
  });
  const weatherMarkup = renderWeather(spec.weather, rng, highlight);

  const lightingTintOpacity =
    spec.lighting === "eerie" || spec.lighting === "harsh" ? "0.14" : "0.08";

  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${SCENE_WIDTH}" height="${SCENE_HEIGHT}" viewBox="0 0 ${SCENE_WIDTH} ${SCENE_HEIGHT}">`,
    "<defs>",
    `<linearGradient id="sky_grad" x1="0" y1="0" x2="0" y2="1">`,
    `<stop offset="0%" stop-color="${sky.top}" />`,
    `<stop offset="58%" stop-color="${sky.mid}" />`,
    `<stop offset="100%" stop-color="${sky.horizon}" />`,
    "</linearGradient>",
    `<radialGradient id="haze_grad" cx="50%" cy="62%" r="60%">`,
    `<stop offset="0%" stop-color="${accent}" stop-opacity="0.28" />`,
    `<stop offset="100%" stop-color="${sky.top}" stop-opacity="0" />`,
    "</radialGradient>",
    "</defs>",
    `<rect x="0" y="0" width="${SCENE_WIDTH}" height="${SCENE_HEIGHT}" fill="url(#sky_grad)" />`,
    ...stars,
    celestialMarkup,
    `<rect x="0" y="0" width="${SCENE_WIDTH}" height="${SCENE_HEIGHT}" fill="url(#haze_grad)" opacity="${lightingTintOpacity}" />`,
    horizonMarkup,
    motifMarkup,
    weatherMarkup,
    "</svg>",
  ].join("");

  return {
    buffer: svg,
    format: "svg",
    width: SCENE_WIDTH,
    height: SCENE_HEIGHT,
  };
}
