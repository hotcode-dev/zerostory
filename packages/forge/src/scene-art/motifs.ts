import type { SceneMotif } from "@zerostory/schema";

export interface MotifColors {
  primary: string;
  secondary: string;
  accent: string;
  highlight: string;
}

/**
 * 16 CC0 vector focal motifs for a 1280x640 (2:1) scene canvas.
 * Primary focal geometry stays inside x: 213..1067 (clear of edges and Milestone 2's x >= 830 horizon avatar slot).
 */
export function renderVectorMotif(motif: SceneMotif, colors: MotifColors): string {
  const { primary, secondary, accent, highlight } = colors;
  switch (motif) {
    case "lighthouse":
      return [
        `<polygon points="560,210 1050,150 1050,270" fill="${highlight}" opacity="0.22" />`,
        `<path d="M515,495 L535,235 L575,235 L595,495 Z" fill="${primary}" />`,
        `<rect x="526" y="210" width="58" height="28" fill="${secondary}" />`,
        `<rect x="536" y="182" width="38" height="28" fill="${accent}" opacity="0.95" />`,
        `<polygon points="530,182 555,152 580,182" fill="${primary}" />`,
        `<rect x="530" y="310" width="50" height="22" fill="${highlight}" opacity="0.45" />`,
        `<rect x="524" y="395" width="62" height="24" fill="${highlight}" opacity="0.45" />`,
      ].join("");

    case "wrecked_boat":
      return [
        `<path d="M400,455 Q520,510 680,470 L660,425 Q540,450 420,420 Z" fill="${primary}" />`,
        `<line x1="510" y1="440" x2="555" y2="255" stroke="${primary}" stroke-width="10" stroke-linecap="round" />`,
        `<path d="M548,275 Q615,310 595,380 L525,375 Z" fill="${secondary}" opacity="0.85" />`,
        `<path d="M475,452 L495,405 L530,445" fill="none" stroke="${accent}" stroke-width="6" stroke-linecap="round" />`,
      ].join("");

    case "campfire":
      return [
        `<circle cx="620" cy="450" r="88" fill="${accent}" opacity="0.18" />`,
        `<line x1="560" y1="490" x2="680" y2="465" stroke="${primary}" stroke-width="14" stroke-linecap="round" />`,
        `<line x1="570" y1="465" x2="675" y2="495" stroke="${primary}" stroke-width="14" stroke-linecap="round" />`,
        `<path d="M620,365 Q665,415 648,472 Q620,485 592,472 Q575,415 620,365 Z" fill="${accent}" />`,
        `<path d="M620,400 Q644,432 634,468 Q620,476 606,468 Q596,432 620,400 Z" fill="${highlight}" />`,
      ].join("");

    case "cabin":
      return [
        `<rect x="465" y="370" width="210" height="125" fill="${primary}" />`,
        `<polygon points="440,375 570,285 700,375" fill="${secondary}" />`,
        `<rect x="615" y="290" width="24" height="58" fill="${primary}" />`,
        `<rect x="505" y="405" width="44" height="44" fill="${accent}" opacity="0.92" />`,
        `<rect x="590" y="420" width="42" height="75" fill="${secondary}" />`,
      ].join("");

    case "shrine":
      return [
        `<rect x="450" y="275" width="260" height="22" fill="${accent}" />`,
        `<rect x="475" y="315" width="210" height="14" fill="${accent}" />`,
        `<rect x="495" y="295" width="24" height="205" fill="${primary}" />`,
        `<rect x="641" y="295" width="24" height="205" fill="${primary}" />`,
        `<rect x="568" y="295" width="24" height="34" fill="${accent}" />`,
        `<circle cx="580" cy="435" r="14" fill="${highlight}" opacity="0.85" />`,
      ].join("");

    case "tower":
      return [
        `<path d="M520,500 L540,210 L620,210 L640,500 Z" fill="${primary}" />`,
        `<rect x="515" y="190" width="28" height="24" fill="${primary}" />`,
        `<rect x="566" y="190" width="28" height="24" fill="${primary}" />`,
        `<rect x="617" y="190" width="28" height="24" fill="${primary}" />`,
        `<rect x="568" y="265" width="24" height="48" fill="${accent}" opacity="0.9" />`,
        `<rect x="568" y="355" width="24" height="42" fill="${highlight}" opacity="0.55" />`,
      ].join("");

    case "pine_grove":
      return [
        `<polygon points="440,490 485,310 530,490" fill="${primary}" />`,
        `<polygon points="515,500 575,260 635,500" fill="${secondary}" />`,
        `<polygon points="610,495 660,305 710,495" fill="${primary}" />`,
        `<polygon points="685,500 730,340 775,500" fill="${secondary}" />`,
      ].join("");

    case "palm_grove":
      return [
        `<path d="M475,505 Q495,380 535,280" stroke="${primary}" stroke-width="18" fill="none" stroke-linecap="round" />`,
        `<path d="M535,280 Q450,245 395,295" stroke="${secondary}" stroke-width="14" fill="none" stroke-linecap="round" />`,
        `<path d="M535,280 Q610,235 675,285" stroke="${secondary}" stroke-width="14" fill="none" stroke-linecap="round" />`,
        `<path d="M535,280 Q560,215 625,210" stroke="${secondary}" stroke-width="12" fill="none" stroke-linecap="round" />`,
        `<path d="M675,510 Q665,410 635,335" stroke="${primary}" stroke-width="14" fill="none" stroke-linecap="round" />`,
        `<path d="M635,335 Q580,310 545,350" stroke="${secondary}" stroke-width="11" fill="none" stroke-linecap="round" />`,
        `<path d="M635,335 Q695,305 745,345" stroke="${secondary}" stroke-width="11" fill="none" stroke-linecap="round" />`,
      ].join("");

    case "waves":
      return [
        `<path d="M260,440 Q360,390 460,440 T660,440 T860,440" fill="none" stroke="${highlight}" stroke-width="8" opacity="0.65" stroke-linecap="round" />`,
        `<path d="M310,475 Q410,430 510,475 T710,475 T910,475" fill="none" stroke="${secondary}" stroke-width="10" opacity="0.8" stroke-linecap="round" />`,
        `<path d="M380,415 Q440,365 505,405 Q470,400 445,425 Z" fill="${highlight}" opacity="0.7" />`,
      ].join("");

    case "dock":
      return [
        `<rect x="340" y="425" width="440" height="22" fill="${primary}" />`,
        `<rect x="375" y="445" width="18" height="85" fill="${primary}" />`,
        `<rect x="495" y="445" width="18" height="90" fill="${primary}" />`,
        `<rect x="615" y="445" width="18" height="90" fill="${primary}" />`,
        `<rect x="735" y="445" width="18" height="85" fill="${primary}" />`,
        `<rect x="730" y="380" width="24" height="48" fill="${secondary}" />`,
        `<circle cx="742" cy="368" r="10" fill="${accent}" />`,
      ].join("");

    case "cliff_arch":
      return [
        `<path d="M350,520 L385,295 Q540,210 725,295 L770,520 L670,520 L645,390 Q555,320 470,390 L445,520 Z" fill="${primary}" />`,
        `<path d="M405,310 Q545,235 705,310" fill="none" stroke="${secondary}" stroke-width="10" opacity="0.55" />`,
      ].join("");

    case "lantern":
      return [
        `<circle cx="590" cy="355" r="95" fill="${accent}" opacity="0.2" />`,
        `<line x1="590" y1="160" x2="590" y2="295" stroke="${primary}" stroke-width="8" />`,
        `<rect x="558" y="295" width="64" height="16" fill="${primary}" />`,
        `<rect x="564" y="311" width="52" height="84" fill="${accent}" opacity="0.92" />`,
        `<rect x="576" y="325" width="28" height="56" fill="${highlight}" opacity="0.85" />`,
        `<rect x="556" y="395" width="68" height="16" fill="${primary}" />`,
      ].join("");

    case "ruin_pillar":
      return [
        `<rect x="455" y="270" width="44" height="230" fill="${primary}" />`,
        `<rect x="445" y="252" width="64" height="20" fill="${secondary}" />`,
        `<path d="M555,500 L555,320 L580,295 L599,315 L599,500 Z" fill="${primary}" />`,
        `<rect x="655" y="355" width="44" height="145" fill="${primary}" />`,
        `<line x1="440" y1="252" x2="610" y2="252" stroke="${secondary}" stroke-width="12" opacity="0.7" />`,
      ].join("");

    case "skyline":
      return [
        `<rect x="350" y="340" width="70" height="160" fill="${primary}" />`,
        `<rect x="430" y="265" width="85" height="235" fill="${secondary}" />`,
        `<rect x="525" y="215" width="95" height="285" fill="${primary}" />`,
        `<rect x="630" y="290" width="75" height="210" fill="${secondary}" />`,
        `<rect x="715" y="350" width="68" height="150" fill="${primary}" />`,
        `<rect x="550" y="250" width="16" height="16" fill="${accent}" />`,
        `<rect x="580" y="250" width="16" height="16" fill="${highlight}" />`,
        `<rect x="455" y="305" width="16" height="16" fill="${accent}" />`,
      ].join("");

    case "moon_gate":
      return [
        `<path d="M410,505 L410,270 L750,270 L750,505 L665,505 A110,110 0 1,0 495,505 Z" fill="${primary}" />`,
        `<circle cx="580" cy="405" r="110" fill="none" stroke="${accent}" stroke-width="10" opacity="0.75" />`,
      ].join("");

    case "none":
      return "";
  }
}
