import {
  AUTOPILOT_PERSONALITIES,
  type AutopilotPersonality,
  type CohortPercentileSummary,
  type LifeChronicleEntry,
  type SessionView,
} from "@zerostory/engine";
import { createEl } from "./dom.ts";

export type LifeSimTextHelper = (locale: string, key: string, en: string, th: string) => string;

export function renderBirthRevealCard(
  view: SessionView,
  logText: LifeSimTextHelper,
  callbacks: {
    onBegin: () => void;
    onReroll: () => void;
    onStartDaily: () => void;
    busy: boolean;
  },
): HTMLElement {
  const card = createEl("section", "birth-reveal-card");
  card.dataset.birthReveal = "true";

  const loc = view.locale;
  const header = createEl("div", "birth-reveal-head");
  header.appendChild(
    createEl(
      "span",
      "birth-eyebrow",
      logText(loc, "ui.birth.eyebrow", "ORIGIN LOTTERY", "สุ่มชาติกำเนิด"),
    ),
  );
  header.appendChild(createEl("span", "birth-seed-pill", `#${view.state.seed}`));
  card.appendChild(header);

  const persona = view.persona;
  card.appendChild(
    createEl(
      "h2",
      "birth-name",
      persona?.displayName || logText(loc, "ui.birth.traveler", "Traveler", "ผู้เดินทาง"),
    ),
  );

  const metaRow = createEl("div", "birth-meta-grid");
  if (persona?.job) {
    const jobBox = createEl("div", "birth-meta-box");
    jobBox.appendChild(
      createEl("span", "birth-meta-label", logText(loc, "ui.birth.job", "Occupation", "อาชีพ")),
    );
    jobBox.appendChild(createEl("strong", "birth-meta-val", persona.job));
    if (persona.jobChancePct !== undefined) {
      const odds =
        loc === "th"
          ? `โอกาส ${persona.jobChancePct}%${persona.rarityLabel ? ` · ${persona.rarityLabel}` : ""}`
          : `${persona.jobChancePct}% odds${persona.rarityLabel ? ` · ${persona.rarityLabel}` : ""}`;
      jobBox.appendChild(createEl("span", "birth-meta-odds", odds));
    }
    metaRow.appendChild(jobBox);
  }

  if (persona?.city || persona?.country) {
    const locBox = createEl("div", "birth-meta-box");
    locBox.appendChild(
      createEl(
        "span",
        "birth-meta-label",
        logText(loc, "ui.birth.origin", "Birthplace", "ถิ่นกำเนิด"),
      ),
    );
    locBox.appendChild(createEl("strong", "birth-meta-val", persona.subtitle || persona.city));
    if (persona.cityChancePct !== undefined) {
      const odds =
        loc === "th" ? `โอกาส ${persona.cityChancePct}%` : `${persona.cityChancePct}% odds`;
      locBox.appendChild(createEl("span", "birth-meta-odds", odds));
    }
    metaRow.appendChild(locBox);
  }

  if (view.age !== undefined) {
    const ageBox = createEl("div", "birth-meta-box");
    ageBox.appendChild(
      createEl(
        "span",
        "birth-meta-label",
        logText(loc, "ui.birth.startAge", "Starting Age", "อายุเริ่มต้น"),
      ),
    );
    ageBox.appendChild(
      createEl("strong", "birth-meta-val", loc === "th" ? `${view.age} ปี` : `${view.age} yrs`),
    );
    metaRow.appendChild(ageBox);
  }
  card.appendChild(metaRow);

  const statsRow = createEl("div", "birth-stats-row");
  for (const stat of view.stats) {
    if (stat.displayMode === "hidden") continue;
    const chip = createEl(
      "span",
      "birth-stat-chip",
      stat.displayMode === "badge" ? stat.label : `${stat.label}: ${stat.value}`,
    );
    statsRow.appendChild(chip);
  }
  card.appendChild(statsRow);

  const actions = createEl("div", "birth-actions");
  const beginBtn = createEl(
    "button",
    "action-btn primary",
    logText(loc, "ui.birth.begin", "Begin This Life", "เริ่มชีวิตนี้"),
  );
  beginBtn.type = "button";
  beginBtn.dataset.action = "birth-begin";
  beginBtn.disabled = callbacks.busy;
  beginBtn.addEventListener("click", callbacks.onBegin);
  actions.appendChild(beginBtn);

  const row2 = createEl("div", "birth-actions-row");
  const rerollBtn = createEl(
    "button",
    "action-btn secondary",
    logText(loc, "ui.birth.reroll", "Reroll Life", "ขอเกิดใหม่"),
  );
  rerollBtn.type = "button";
  rerollBtn.dataset.action = "birth-reroll";
  rerollBtn.disabled = callbacks.busy;
  rerollBtn.addEventListener("click", callbacks.onReroll);
  row2.appendChild(rerollBtn);

  if (!view.dailyDate) {
    const dailyBtn = createEl(
      "button",
      "action-btn secondary",
      logText(loc, "ui.daily.play", "Daily Seed", "ดวงประจำวัน"),
    );
    dailyBtn.type = "button";
    dailyBtn.dataset.action = "birth-daily";
    dailyBtn.disabled = callbacks.busy;
    dailyBtn.addEventListener("click", callbacks.onStartDaily);
    row2.appendChild(dailyBtn);
  }
  actions.appendChild(row2);
  card.appendChild(actions);

  return card;
}

const PERSONALITY_LABELS: Record<AutopilotPersonality, { en: string; th: string }> = {
  balanced: { en: "Balanced", th: "สมดุล" },
  cautious: { en: "Cautious", th: "รอบคอบ" },
  reckless: { en: "Reckless", th: "สายลุย" },
  greedy: { en: "Greedy", th: "สายโกย" },
};

export function renderAutopilotBar(
  locale: string,
  enabled: boolean,
  personality: AutopilotPersonality,
  logText: LifeSimTextHelper,
  callbacks: {
    onToggle: () => void;
    onChangePersonality: (p: AutopilotPersonality) => void;
  },
): HTMLElement {
  const bar = createEl("div", enabled ? "autopilot-bar is-active" : "autopilot-bar");
  bar.dataset.autopilotBar = "true";

  const toggleBtn = createEl(
    "button",
    enabled ? "autopilot-toggle active" : "autopilot-toggle",
    enabled
      ? logText(locale, "ui.autopilot.on", "Auto-Decide: ON", "อัตโนมัติ: เปิด")
      : logText(locale, "ui.autopilot.off", "Auto-Decide", "โหมดอัตโนมัติ"),
  );
  toggleBtn.type = "button";
  toggleBtn.dataset.action = "toggle-autopilot";
  toggleBtn.setAttribute("aria-pressed", String(enabled));
  toggleBtn.addEventListener("click", callbacks.onToggle);
  bar.appendChild(toggleBtn);

  const select = createEl("select", "autopilot-select");
  select.dataset.autopilotPersonality = "true";
  select.setAttribute(
    "aria-label",
    logText(locale, "ui.autopilot.style", "Autopilot Style", "สไตล์อัตโนมัติ"),
  );
  for (const p of AUTOPILOT_PERSONALITIES) {
    const opt = createEl(
      "option",
      undefined,
      locale === "th" ? PERSONALITY_LABELS[p].th : PERSONALITY_LABELS[p].en,
    );
    opt.value = p;
    if (p === personality) opt.selected = true;
    select.appendChild(opt);
  }
  select.addEventListener("change", () => {
    callbacks.onChangePersonality(select.value as AutopilotPersonality);
  });
  bar.appendChild(select);
  return bar;
}

const KIND_LABELS: Record<LifeChronicleEntry["kind"], { en: string; th: string }> = {
  birth: { en: "Origin", th: "กำเนิด" },
  era: { en: "Era Shift", th: "ข้ามยุค" },
  career: { en: "Career", th: "อาชีพ" },
  milestone: { en: "Milestone", th: "หมุดหมาย" },
  choice: { en: "Turn", th: "เหตุการณ์" },
  ending: { en: "Ending", th: "บทสรุป" },
};

export function renderLifeChronicleAccordion(
  view: SessionView,
  logText: LifeSimTextHelper,
): HTMLElement | null {
  if (!view.chronicle || view.chronicle.length === 0) return null;
  const loc = view.locale;
  const section = createEl("section", "chronicle-section");
  section.dataset.chronicle = "true";

  const heading = createEl(
    "h3",
    "chronicle-heading",
    logText(loc, "ui.chronicle.heading", "Folding Life Chronicle", "สมุดไทยบันทึกชีวิต"),
  );
  section.appendChild(heading);

  const list = createEl("div", "chronicle-folds");
  for (let i = 0; i < view.chronicle.length; i++) {
    const entry = view.chronicle[i];
    if (!entry) continue;
    const fold = createEl("details", `chronicle-fold kind-${entry.kind}`);
    if (
      i === 0 ||
      i === view.chronicle.length - 1 ||
      entry.kind === "era" ||
      entry.kind === "milestone"
    ) {
      fold.open = true;
    }

    const summary = createEl("summary", "chronicle-fold-summary");
    const left = createEl("span", "chronicle-fold-meta");
    if (entry.age !== undefined) {
      left.appendChild(
        createEl("span", "chronicle-age", loc === "th" ? `วัย ${entry.age}` : `Age ${entry.age}`),
      );
    }
    left.appendChild(
      createEl(
        "span",
        `chronicle-kind kind-${entry.kind}`,
        loc === "th" ? KIND_LABELS[entry.kind].th : KIND_LABELS[entry.kind].en,
      ),
    );
    if (entry.badge) {
      left.appendChild(createEl("span", "chronicle-badge", entry.badge));
    }
    summary.appendChild(left);
    summary.appendChild(createEl("span", "chronicle-title", entry.title));
    fold.appendChild(summary);

    const body = createEl("div", "chronicle-fold-body");
    if (entry.summary) {
      body.appendChild(createEl("p", "chronicle-text", entry.summary));
    }
    fold.appendChild(body);
    list.appendChild(fold);
  }
  section.appendChild(list);
  return section;
}

export function renderCohortAndParallelLives(
  view: SessionView,
  cohort: CohortPercentileSummary | null,
  loading: boolean,
  logText: LifeSimTextHelper,
  callbacks: {
    onPlaySeed: (seed: number) => void;
  },
): HTMLElement {
  const loc = view.locale;
  const wrap = createEl("section", "cohort-section");
  wrap.dataset.cohortSection = "true";

  wrap.appendChild(
    createEl(
      "h3",
      "cohort-heading",
      logText(
        loc,
        "ui.cohort.heading",
        "Cohort Percentiles & 4 Parallel Lives",
        "เทียบสถิติรุ่นเดียวกัน & 4 ชีวิตเกิดพร้อมกัน",
      ),
    ),
  );

  if (loading || !cohort) {
    wrap.appendChild(
      createEl(
        "p",
        "cohort-loading",
        logText(loc, "ui.cohort.loading", "Simulating sibling lives...", "กำลังจำลองชีวิตคู่ขนาน..."),
      ),
    );
    return wrap;
  }

  const pctRow = createEl("div", "cohort-pct-row");
  if (cohort.lifespanPercentile !== undefined && view.age !== undefined) {
    pctRow.appendChild(
      createEl(
        "span",
        "cohort-pct-chip",
        loc === "th"
          ? `อายุ ${view.age} ปี · ยืนยาวกว่า ${cohort.lifespanPercentile}%`
          : `Age ${view.age} · Outlived ${cohort.lifespanPercentile}%`,
      ),
    );
  }
  pctRow.appendChild(
    createEl(
      "span",
      "cohort-pct-chip",
      loc === "th"
        ? `อัตรารอดของรุ่น ${cohort.survivalRatePct}%`
        : `Cohort survival ${cohort.survivalRatePct}%`,
    ),
  );
  for (const stat of view.stats) {
    const p = cohort.statPercentiles[stat.id];
    if (p === undefined) continue;
    const top = Math.max(1, 100 - p);
    if (stat.displayMode === "value" || stat.id === "influence") {
      pctRow.appendChild(
        createEl(
          "span",
          "cohort-pct-chip",
          loc === "th" ? `${stat.label} Top ${top}%` : `${stat.label} Top ${top}%`,
        ),
      );
    }
  }
  wrap.appendChild(pctRow);

  const grid = createEl("div", "parallel-lives-grid");
  for (const sib of cohort.siblingLives) {
    const card = createEl("article", `parallel-life-card cat-${sib.endingCategory}`);
    card.dataset.siblingSeed = String(sib.seed);
    const head = createEl("div", "parallel-life-head");
    head.appendChild(
      createEl("strong", "parallel-life-name", sib.persona?.displayName || `#${sib.seed}`),
    );
    head.appendChild(
      createEl(
        "span",
        "parallel-life-age",
        sib.age !== undefined
          ? loc === "th"
            ? `วัย ${sib.age}`
            : `Age ${sib.age}`
          : `T${sib.turn}`,
      ),
    );
    card.appendChild(head);

    if (sib.persona?.job) {
      card.appendChild(createEl("div", "parallel-life-job", sib.persona.job));
    }
    card.appendChild(createEl("div", "parallel-life-ending", sib.endingTitle));
    card.appendChild(createEl("div", "parallel-life-arch", sib.archetypeTitle));

    const playBtn = createEl(
      "button",
      "parallel-life-btn",
      loc === "th" ? `ลองเล่น #${sib.seed}` : `Play #${sib.seed}`,
    );
    playBtn.type = "button";
    playBtn.dataset.action = "play-sibling-seed";
    playBtn.addEventListener("click", () => callbacks.onPlaySeed(sib.seed));
    card.appendChild(playBtn);
    grid.appendChild(card);
  }
  wrap.appendChild(grid);
  return wrap;
}
