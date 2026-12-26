import type { SessionView, TurnDelta } from "@zerostory/engine";

export type GameLogKind =
  | "session"
  | "storylet"
  | "choice"
  | "focus"
  | "action"
  | "ending"
  | "system";

export type GameLogFilter = "all" | "story" | "focus" | "action" | "system";

export interface GameLogDeltaChip {
  label: string;
  tone: "pos" | "neg" | "neutral" | "accent";
}

export interface GameLogEntry {
  id: number;
  kind: GameLogKind;
  phase: number;
  tick: number;
  turn: number;
  title: string;
  subtitle?: string;
  detail?: string;
  tags: string[];
  deltas: GameLogDeltaChip[];
}

export const MAX_LOG_ENTRIES = 200;

export class GameEventLog {
  private entries: GameLogEntry[] = [];
  private nextId = 1;

  push(entry: Omit<GameLogEntry, "id">): GameLogEntry {
    const item: GameLogEntry = {
      ...entry,
      id: this.nextId++,
    };
    this.entries.push(item);
    if (this.entries.length > MAX_LOG_ENTRIES) {
      this.entries.splice(0, this.entries.length - MAX_LOG_ENTRIES);
    }
    return item;
  }

  getAll(): readonly GameLogEntry[] {
    return this.entries;
  }

  clear(): void {
    this.entries = [];
  }

  hasKind(kind: GameLogKind): boolean {
    return this.entries.some((e) => e.kind === kind);
  }

  filter(mode: GameLogFilter): GameLogEntry[] {
    if (mode === "all") return [...this.entries];
    if (mode === "story") {
      return this.entries.filter((e) => e.kind === "storylet" || e.kind === "choice");
    }
    if (mode === "focus") {
      return this.entries.filter((e) => e.kind === "focus");
    }
    if (mode === "action") {
      return this.entries.filter((e) => e.kind === "action");
    }
    return this.entries.filter(
      (e) => e.kind === "session" || e.kind === "ending" || e.kind === "system",
    );
  }
}

export function extractTurnDeltaChips(
  delta: TurnDelta | null,
  view: SessionView,
  prevView?: SessionView | null,
): GameLogDeltaChip[] {
  const chips: GameLogDeltaChip[] = [];

  if (delta) {
    for (const [statId, amount] of Object.entries(delta.stats)) {
      if (amount === 0) continue;
      const label = view.stats.find((s) => s.id === statId)?.label ?? statId;
      chips.push({
        label: `${label} ${amount > 0 ? `+${amount}` : String(amount)}`,
        tone: amount > 0 ? "pos" : "neg",
      });
    }

    for (const [axisId, amount] of Object.entries(delta.axes)) {
      if (amount === 0) continue;
      const label = view.axes.find((a) => a.id === axisId)?.label ?? axisId;
      chips.push({
        label: `${label} ${amount > 0 ? `+${amount}` : String(amount)}`,
        tone: amount > 0 ? "pos" : "neg",
      });
    }

    for (const [itemId, qtyDelta] of Object.entries(delta.inventoryDeltas)) {
      if (qtyDelta === 0) continue;
      const itemLabel =
        view.inventoryItems.find((i) => i.id === itemId)?.label ??
        view.shopItems.find((i) => i.id === itemId)?.label ??
        prevView?.inventoryItems.find((i) => i.id === itemId)?.label ??
        itemId;
      chips.push({
        label: `${qtyDelta > 0 ? `+${qtyDelta}` : String(qtyDelta)} ${itemLabel}`,
        tone: qtyDelta > 0 ? "pos" : "neg",
      });
    }

    for (const [npcId, affDelta] of Object.entries(delta.castDeltas)) {
      if (affDelta === 0) continue;
      const npcName =
        view.cast?.find((n) => n.id === npcId)?.name ??
        prevView?.cast?.find((n) => n.id === npcId)?.name ??
        npcId;
      chips.push({
        label: `${npcName} ${affDelta > 0 ? `+${affDelta}` : String(affDelta)}`,
        tone: affDelta > 0 ? "pos" : "neg",
      });
    }

    for (const flag of delta.addedFlags) {
      chips.push({ label: `+flag:${flag}`, tone: "accent" });
    }

    for (const flag of delta.removedFlags) {
      chips.push({ label: `-flag:${flag}`, tone: "neg" });
    }

    for (const milestoneId of delta.addedMilestones) {
      chips.push({ label: `★ ${milestoneId}`, tone: "accent" });
    }

    if (delta.ageDelta !== undefined && delta.ageDelta !== 0) {
      chips.push({
        label: `Age ${delta.ageDelta > 0 ? `+${delta.ageDelta}` : String(delta.ageDelta)}`,
        tone: delta.ageDelta > 0 ? "neg" : "pos",
      });
    }

    if (delta.phaseAdvanced) {
      chips.push({ label: `Phase → ${view.phase}`, tone: "neutral" });
    }
  }

  // Capture NPC spawns and status transitions not represented in TurnDelta
  if (prevView?.state.cast || view.state.cast) {
    const prevCast = prevView?.state.cast ?? {};
    const nextCast = view.state.cast ?? {};
    for (const [npcId, npc] of Object.entries(nextCast)) {
      const prevNpc = prevCast[npcId];
      const npcName = view.cast?.find((n) => n.id === npcId)?.name ?? npcId;
      if (!prevNpc) {
        chips.push({ label: `+npc:${npcName}`, tone: "accent" });
      } else if (prevNpc.status !== npc.status) {
        chips.push({ label: `${npcName} → ${npc.status}`, tone: "neutral" });
      }
    }
  }

  return chips;
}

export function formatLogsPlainText(
  entries: readonly GameLogEntry[],
  worldTitle: string,
  seed: number,
): string {
  const header = `${worldTitle} (seed #${seed}) — ${entries.length} events`;
  const lines = entries.map((entry) => {
    const pos = `P${entry.phase}·T${entry.tick} #${entry.turn}`;
    const tagText = entry.tags.length > 0 ? ` [${entry.tags.join(", ")}]` : "";
    const deltaText =
      entry.deltas.length > 0 ? ` | ${entry.deltas.map((d) => d.label).join(", ")}` : "";
    const subText = entry.subtitle ? ` (${entry.subtitle})` : "";
    const detailText = entry.detail ? `\n  ${entry.detail}` : "";
    return `[${pos}] ${entry.kind.toUpperCase()} ${entry.title}${subText}${tagText}${deltaText}${detailText}`;
  });
  return [header, ...lines].join("\n");
}
