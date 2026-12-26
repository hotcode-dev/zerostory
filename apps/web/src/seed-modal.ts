import type { ChunkLoader } from "@zerostory/engine";
import { createEl } from "./dom.ts";

export function promptSeedOverwrite(
  root: HTMLElement,
  loader: ChunkLoader,
  existingSeed: number,
  incomingSeed: number,
): Promise<boolean> {
  return new Promise((resolve) => {
    const title = loader.tryTranslate("ui.seed.promptTitle") ?? "Start shared seed?";
    const bodyTemplate =
      loader.tryTranslate("ui.seed.promptBody") ??
      `You have an active run (#${existingSeed}). Start new run with seed #${incomingSeed}?`;
    const bodyText = bodyTemplate
      .replace(/\{\{\s*existingSeed\s*\}\}/g, String(existingSeed))
      .replace(/\{\{\s*seed\s*\}\}/g, String(incomingSeed));
    const confirmLabel = loader.tryTranslate("ui.seed.confirm") ?? "Start new run";
    const cancelLabel = loader.tryTranslate("ui.seed.cancel") ?? "Keep current run";

    const backdrop = createEl("div", "npc-detail-backdrop seed-modal-backdrop");
    backdrop.dataset.seedModal = "true";
    const modal = createEl("div", "npc-detail-modal seed-modal");
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-label", title);
    modal.appendChild(createEl("h2", "npc-detail-name", title));
    modal.appendChild(createEl("p", "story-body", bodyText));

    const actions = createEl("div", "actions-list");
    const confirmBtn = createEl("button", "action-btn primary", confirmLabel);
    confirmBtn.type = "button";
    confirmBtn.dataset.action = "seed-confirm";
    confirmBtn.addEventListener("click", () => {
      backdrop.remove();
      resolve(true);
    });
    const cancelBtn = createEl("button", "action-btn secondary", cancelLabel);
    cancelBtn.type = "button";
    cancelBtn.dataset.action = "seed-cancel";
    cancelBtn.addEventListener("click", () => {
      backdrop.remove();
      resolve(false);
    });
    actions.appendChild(confirmBtn);
    actions.appendChild(cancelBtn);
    modal.appendChild(actions);
    backdrop.appendChild(modal);
    root.replaceChildren(backdrop);
  });
}
