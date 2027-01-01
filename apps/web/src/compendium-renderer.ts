import type { CompendiumEntryView, CompendiumSectionView, SessionView } from "@zerostory/engine";
import { createEl } from "./dom.ts";

export interface CompendiumRenderContext {
  ui: (key: string, fallback?: string) => string;
  newEndings: ReadonlySet<string>;
  newArchetypes: ReadonlySet<string>;
  newMilestones: ReadonlySet<string>;
  onClose: () => void;
  onOpenPastRuns: () => void;
}

function renderCompendiumEntryCard(
  entry: CompendiumEntryView,
  isNew: boolean,
  newBadgeText: string,
): HTMLElement {
  const cls = entry.unlocked
    ? isNew
      ? "compendium-card is-new-discovery"
      : "compendium-card"
    : entry.masked
      ? "compendium-card is-locked is-secret"
      : "compendium-card is-locked";
  const card = createEl("div", cls);
  if (entry.masked) {
    // Strictly never emit secret IDs in visible text, aria-label, or data-* attributes
    card.setAttribute("aria-label", entry.title);
    card.dataset.secretMasked = "true";
  } else if (entry.displayId) {
    card.dataset.entryId = entry.displayId;
    card.setAttribute("aria-label", entry.title);
  }
  card.dataset.unlocked = String(entry.unlocked);
  const titleRow = createEl("div", "compendium-card-head");
  titleRow.appendChild(createEl("div", "compendium-card-title", entry.title));
  if (entry.unlocked && isNew) {
    const badge = createEl("span", "new-discovery-badge", newBadgeText);
    badge.dataset.newDiscovery = "compendium";
    titleRow.appendChild(badge);
  }
  card.appendChild(titleRow);
  if (!entry.unlocked && !entry.masked && entry.hint) {
    card.appendChild(createEl("p", "compendium-hint", entry.hint));
  }
  return card;
}

function renderCompendiumSection(
  heading: string,
  sectionKey: string,
  section: CompendiumSectionView,
  newIds: ReadonlySet<string>,
  newBadgeText: string,
): HTMLElement {
  const box = createEl("div", "compendium-section");
  box.dataset.compendiumSection = sectionKey;
  const titleRow = createEl("div", "dossier-section-title");
  titleRow.appendChild(createEl("span", undefined, heading));
  const count = createEl(
    "span",
    "dossier-section-meta",
    `${section.unlockedCount} / ${section.totalCount}`,
  );
  count.dataset.compendiumCount = `${section.unlockedCount}/${section.totalCount}`;
  titleRow.appendChild(count);
  box.appendChild(titleRow);

  if (section.totalCount > 0) {
    const track = createEl("div", "compendium-progress-track");
    const fill = createEl("div", "compendium-progress-fill");
    const pct = Math.max(0, Math.min(100, (section.unlockedCount / section.totalCount) * 100));
    fill.style.width = `${pct}%`;
    track.appendChild(fill);
    box.appendChild(track);
  }

  const list = createEl("div", "compendium-list");
  for (const entry of section.entries) {
    const isNew = Boolean(entry.displayId && newIds.has(entry.displayId));
    list.appendChild(renderCompendiumEntryCard(entry, isNew, newBadgeText));
  }
  box.appendChild(list);
  return box;
}

export function renderCompendiumView(view: SessionView, ctx: CompendiumRenderContext): HTMLElement {
  const wrap = createEl("section", "compendium-view");
  wrap.dataset.compendiumView = "true";
  wrap.setAttribute("aria-label", ctx.ui("ui.compendium.title", "Compendium"));

  const newBadgeText = ctx.ui("ui.compendium.newBadge", view.locale === "th" ? "ใหม่!" : "NEW!");

  const head = createEl("div", "compendium-header");
  head.appendChild(createEl("h1", "compendium-title", ctx.ui("ui.compendium.title", "Compendium")));
  const closeBtn = createEl("button", "mini-btn", ctx.ui("ui.close", "Close"));
  closeBtn.type = "button";
  closeBtn.dataset.action = "close-compendium";
  closeBtn.addEventListener("click", ctx.onClose);
  head.appendChild(closeBtn);
  wrap.appendChild(head);

  wrap.appendChild(
    renderCompendiumSection(
      ctx.ui("ui.compendium.endings", "Endings"),
      "endings",
      view.compendium.endings,
      ctx.newEndings,
      newBadgeText,
    ),
  );
  if (view.compendium.archetypes.totalCount > 0) {
    wrap.appendChild(
      renderCompendiumSection(
        ctx.ui("ui.compendium.archetypes", "Archetypes"),
        "archetypes",
        view.compendium.archetypes,
        ctx.newArchetypes,
        newBadgeText,
      ),
    );
  }
  if (view.compendium.milestones.totalCount > 0) {
    wrap.appendChild(
      renderCompendiumSection(
        ctx.ui("ui.compendium.milestones", "Milestones"),
        "milestones",
        view.compendium.milestones,
        ctx.newMilestones,
        newBadgeText,
      ),
    );
  }

  const memBox = createEl("div", "compendium-section");
  memBox.dataset.compendiumSection = "memorial";
  const memHead = createEl("div", "dossier-section-title");
  memHead.appendChild(createEl("span", undefined, ctx.ui("ui.compendium.memorial", "Past Lives")));
  memHead.appendChild(
    createEl("span", "dossier-section-meta", String(view.compendium.memorialLog.length)),
  );
  const openPastRunsBtn = createEl(
    "button",
    "mini-btn",
    ctx.ui("ui.pastRuns.open", "Browse Past Runs"),
  );
  openPastRunsBtn.type = "button";
  openPastRunsBtn.dataset.action = "open-past-runs";
  openPastRunsBtn.addEventListener("click", ctx.onOpenPastRuns);
  memHead.appendChild(openPastRunsBtn);
  memBox.appendChild(memHead);

  if (view.compendium.memorialLog.length === 0) {
    memBox.appendChild(
      createEl("p", "empty-note", ctx.ui("ui.empty_notes", "No completed runs yet.")),
    );
  } else {
    const memList = createEl("div", "compendium-list");
    const seedPrefix = ctx.ui("ui.card.seedPrefix", "#");
    for (const entry of view.compendium.memorialLog) {
      const card = createEl("div", "compendium-card memorial-card");
      card.dataset.memorialSeed = String(entry.seed);
      card.appendChild(createEl("div", "compendium-card-title", entry.endingTitle));
      const metaParts: string[] = [];
      if (entry.persona) metaParts.push(entry.persona.displayName);
      if (entry.finalAge !== undefined) {
        metaParts.push(
          view.locale.toLowerCase().startsWith("th")
            ? `วัย ${entry.finalAge} ปี`
            : `Age ${entry.finalAge}`,
        );
      }
      if (entry.archetypeTitle) metaParts.push(entry.archetypeTitle);
      metaParts.push(`${seedPrefix}${entry.seed}`);
      card.appendChild(createEl("p", "memorial-meta", metaParts.join(" · ")));
      if (entry.topMilestones.length > 0) {
        card.appendChild(createEl("p", "compendium-hint", entry.topMilestones.join(" • ")));
      }
      memList.appendChild(card);
    }
    memBox.appendChild(memList);
  }
  wrap.appendChild(memBox);

  return wrap;
}
