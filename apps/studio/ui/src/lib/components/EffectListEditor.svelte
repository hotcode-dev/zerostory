<script lang="ts">
import Icon from "$lib/components/Icon.svelte";
import type { Effect, NpcStatus } from "@zerostory/schema";

const {
  effects,
  stats = [],
  axes = [],
  items = [],
  milestones = [],
  npcTemplates = [],
  knownFlags = [],
  datalistIdPrefix = "eff",
  onChange,
}: {
  effects: Effect[];
  stats?: Array<{ id: string; label: string }>;
  axes?: Array<{ id: string; label: string }>;
  items?: Array<{ id: string; label: string }>;
  milestones?: Array<{ id: string; label: string }>;
  npcTemplates?: Array<{ id: string; category: string; role: string }>;
  knownFlags?: string[];
  datalistIdPrefix?: string;
  onChange: (next: Effect[]) => void;
} = $props();

const NPC_STATUSES: NpcStatus[] = ["alive", "departed", "deceased"];

const OP_OPTIONS: ReadonlyArray<{ op: Effect["op"]; label: string }> = [
  { op: "stat_delta", label: "Stat delta (+/-)" },
  { op: "stat_delta_random", label: "Stat delta random (min..max)" },
  { op: "stat_set", label: "Stat set (=)" },
  { op: "axis_delta", label: "Axis delta (+/-)" },
  { op: "set_flag", label: "Set flag" },
  { op: "clear_flag", label: "Clear flag" },
  { op: "add_item", label: "Add item" },
  { op: "remove_item", label: "Remove item" },
  { op: "add_milestone", label: "Add milestone" },
  { op: "advance_phase", label: "Advance phase" },
  { op: "age_delta", label: "Age delta" },
  { op: "npc_delta", label: "NPC affinity delta" },
  { op: "npc_spawn", label: "Spawn NPC" },
  { op: "npc_status", label: "Set NPC status" },
];

function defaultEffectForOp(op: Effect["op"]): Effect {
  switch (op) {
    case "stat_delta":
      return { op: "stat_delta", stat: stats[0]?.id ?? "health", delta: 5 };
    case "stat_delta_random":
      return { op: "stat_delta_random", stat: stats[0]?.id ?? "health", min: -10, max: 10 };
    case "stat_set":
      return { op: "stat_set", stat: stats[0]?.id ?? "health", value: 0 };
    case "axis_delta":
      return { op: "axis_delta", axis: axes[0]?.id ?? "resolve", delta: 1 };
    case "set_flag":
      return { op: "set_flag", flag: knownFlags[0] ?? "flag_new" };
    case "clear_flag":
      return { op: "clear_flag", flag: knownFlags[0] ?? "flag_new" };
    case "add_item":
      return { op: "add_item", item: items[0]?.id ?? "item_id", qty: 1 };
    case "remove_item":
      return { op: "remove_item", item: items[0]?.id ?? "item_id", qty: 1 };
    case "add_milestone":
      return { op: "add_milestone", milestoneId: milestones[0]?.id ?? "milestone_id" };
    case "advance_phase":
      return { op: "advance_phase", delta: 1 };
    case "age_delta":
      return { op: "age_delta", delta: 1 };
    case "npc_delta":
      return { op: "npc_delta", target: "$target", affinityDelta: 10 };
    case "npc_spawn":
      return { op: "npc_spawn", templateId: npcTemplates[0]?.id ?? "npc_template" };
    case "npc_status":
      return { op: "npc_status", target: "$target", status: "departed" };
  }
}

function addEffect(): void {
  onChange([...effects, defaultEffectForOp("stat_delta")]);
}

function updateAt(index: number, nextItem: Effect): void {
  const copy = effects.slice();
  copy[index] = nextItem;
  onChange(copy);
}

function removeAt(index: number): void {
  onChange(effects.filter((_, i) => i !== index));
}

function changeOp(index: number, op: Effect["op"]): void {
  updateAt(index, defaultEffectForOp(op));
}

function parseFinite(raw: string, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

function parseIntClamped(raw: string, min: number, fallback: number): number {
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, n);
}

const flagsListId = $derived(`${datalistIdPrefix}-flags`);
</script>

<datalist id={flagsListId}>
  {#each knownFlags as f}
    <option value={f}></option>
  {/each}
</datalist>

<div class="eff-editor">
  {#if effects.length === 0}
    <div class="eff-empty">No effects on this choice.</div>
  {:else}
    <div class="eff-rows">
      {#each effects as eff, idx}
        <div class="eff-row">
          <select
            class="select eff-op"
            aria-label="Effect type"
            value={eff.op}
            onchange={(e) => changeOp(idx, (e.currentTarget as HTMLSelectElement).value as Effect["op"])}
          >
            {#each OP_OPTIONS as opt}
              <option value={opt.op}>{opt.label}</option>
            {/each}
          </select>

          <div class="eff-args">
            {#if eff.op === "stat_delta"}
              {#if stats.length > 0}
                <select
                  class="select eff-target"
                  aria-label="Stat"
                  value={eff.stat}
                  onchange={(e) =>
                    updateAt(idx, { ...eff, stat: (e.currentTarget as HTMLSelectElement).value })}
                >
                  {#if !stats.some((s) => s.id === eff.stat)}
                    <option value={eff.stat}>{eff.stat} (unknown)</option>
                  {/if}
                  {#each stats as s}
                    <option value={s.id}>{s.label} ({s.id})</option>
                  {/each}
                </select>
              {:else}
                <input
                  type="text"
                  class="input eff-target mono"
                  aria-label="Stat ID"
                  value={eff.stat}
                  oninput={(e) =>
                    updateAt(idx, { ...eff, stat: (e.currentTarget as HTMLInputElement).value })}
                />
              {/if}
              <input
                type="number"
                step="any"
                class="input eff-num mono tabular"
                aria-label="Stat delta"
                value={eff.delta}
                oninput={(e) =>
                  updateAt(idx, {
                    ...eff,
                    delta: parseFinite((e.currentTarget as HTMLInputElement).value, 0),
                  })}
              />
            {:else if eff.op === "stat_delta_random"}
              {#if stats.length > 0}
                <select
                  class="select eff-target"
                  aria-label="Stat"
                  value={eff.stat}
                  onchange={(e) =>
                    updateAt(idx, { ...eff, stat: (e.currentTarget as HTMLSelectElement).value })}
                >
                  {#if !stats.some((s) => s.id === eff.stat)}
                    <option value={eff.stat}>{eff.stat} (unknown)</option>
                  {/if}
                  {#each stats as s}
                    <option value={s.id}>{s.label} ({s.id})</option>
                  {/each}
                </select>
              {:else}
                <input
                  type="text"
                  class="input eff-target mono"
                  aria-label="Stat ID"
                  value={eff.stat}
                  oninput={(e) =>
                    updateAt(idx, { ...eff, stat: (e.currentTarget as HTMLInputElement).value })}
                />
              {/if}
              <input
                type="number"
                step="any"
                class="input eff-num mono tabular"
                aria-label="Min delta"
                value={eff.min}
                oninput={(e) =>
                  updateAt(idx, {
                    ...eff,
                    min: parseFinite((e.currentTarget as HTMLInputElement).value, 0),
                  })}
              />
              <input
                type="number"
                step="any"
                class="input eff-num mono tabular"
                aria-label="Max delta"
                value={eff.max}
                oninput={(e) =>
                  updateAt(idx, {
                    ...eff,
                    max: parseFinite((e.currentTarget as HTMLInputElement).value, 0),
                  })}
              />
            {:else if eff.op === "stat_set"}
              {#if stats.length > 0}
                <select
                  class="select eff-target"
                  aria-label="Stat"
                  value={eff.stat}
                  onchange={(e) =>
                    updateAt(idx, { ...eff, stat: (e.currentTarget as HTMLSelectElement).value })}
                >
                  {#if !stats.some((s) => s.id === eff.stat)}
                    <option value={eff.stat}>{eff.stat} (unknown)</option>
                  {/if}
                  {#each stats as s}
                    <option value={s.id}>{s.label} ({s.id})</option>
                  {/each}
                </select>
              {:else}
                <input
                  type="text"
                  class="input eff-target mono"
                  aria-label="Stat ID"
                  value={eff.stat}
                  oninput={(e) =>
                    updateAt(idx, { ...eff, stat: (e.currentTarget as HTMLInputElement).value })}
                />
              {/if}
              <input
                type="number"
                step="any"
                class="input eff-num mono tabular"
                aria-label="Stat value"
                value={eff.value}
                oninput={(e) =>
                  updateAt(idx, {
                    ...eff,
                    value: parseFinite((e.currentTarget as HTMLInputElement).value, 0),
                  })}
              />
            {:else if eff.op === "axis_delta"}
              {#if axes.length > 0}
                <select
                  class="select eff-target"
                  aria-label="Axis"
                  value={eff.axis}
                  onchange={(e) =>
                    updateAt(idx, { ...eff, axis: (e.currentTarget as HTMLSelectElement).value })}
                >
                  {#if !axes.some((a) => a.id === eff.axis)}
                    <option value={eff.axis}>{eff.axis} (unknown)</option>
                  {/if}
                  {#each axes as a}
                    <option value={a.id}>{a.label} ({a.id})</option>
                  {/each}
                </select>
              {:else}
                <input
                  type="text"
                  class="input eff-target mono"
                  aria-label="Axis ID"
                  value={eff.axis}
                  oninput={(e) =>
                    updateAt(idx, { ...eff, axis: (e.currentTarget as HTMLInputElement).value })}
                />
              {/if}
              <input
                type="number"
                step="any"
                class="input eff-num mono tabular"
                aria-label="Axis delta"
                value={eff.delta}
                oninput={(e) =>
                  updateAt(idx, {
                    ...eff,
                    delta: parseFinite((e.currentTarget as HTMLInputElement).value, 0),
                  })}
              />
            {:else if eff.op === "set_flag" || eff.op === "clear_flag"}
              <input
                type="text"
                class="input eff-target mono"
                list={flagsListId}
                placeholder="flag_name"
                aria-label="Flag ID"
                value={eff.flag}
                oninput={(e) =>
                  updateAt(idx, { ...eff, flag: (e.currentTarget as HTMLInputElement).value })}
              />
            {:else if eff.op === "add_item" || eff.op === "remove_item"}
              {#if items.length > 0}
                <select
                  class="select eff-target"
                  aria-label="Item"
                  value={eff.item}
                  onchange={(e) =>
                    updateAt(idx, { ...eff, item: (e.currentTarget as HTMLSelectElement).value })}
                >
                  {#if !items.some((it) => it.id === eff.item)}
                    <option value={eff.item}>{eff.item} (unknown)</option>
                  {/if}
                  {#each items as it}
                    <option value={it.id}>{it.label} ({it.id})</option>
                  {/each}
                </select>
              {:else}
                <input
                  type="text"
                  class="input eff-target mono"
                  aria-label="Item ID"
                  value={eff.item}
                  oninput={(e) =>
                    updateAt(idx, { ...eff, item: (e.currentTarget as HTMLInputElement).value })}
                />
              {/if}
              <input
                type="number"
                min="1"
                step="1"
                class="input eff-num mono tabular"
                aria-label="Quantity"
                value={eff.qty ?? 1}
                oninput={(e) =>
                  updateAt(idx, {
                    ...eff,
                    qty: parseIntClamped((e.currentTarget as HTMLInputElement).value, 1, 1),
                  })}
              />
            {:else if eff.op === "add_milestone"}
              {#if milestones.length > 0}
                <select
                  class="select eff-target"
                  aria-label="Milestone"
                  value={eff.milestoneId}
                  onchange={(e) =>
                    updateAt(idx, {
                      ...eff,
                      milestoneId: (e.currentTarget as HTMLSelectElement).value,
                    })}
                >
                  {#if !milestones.some((m) => m.id === eff.milestoneId)}
                    <option value={eff.milestoneId}>{eff.milestoneId} (unknown)</option>
                  {/if}
                  {#each milestones as m}
                    <option value={m.id}>{m.label} ({m.id})</option>
                  {/each}
                </select>
              {:else}
                <input
                  type="text"
                  class="input eff-target mono"
                  aria-label="Milestone ID"
                  value={eff.milestoneId}
                  oninput={(e) =>
                    updateAt(idx, {
                      ...eff,
                      milestoneId: (e.currentTarget as HTMLInputElement).value,
                    })}
                />
              {/if}
            {:else if eff.op === "advance_phase"}
              <input
                type="number"
                min="1"
                step="1"
                class="input eff-num mono tabular"
                aria-label="Phase delta"
                value={eff.delta}
                oninput={(e) =>
                  updateAt(idx, {
                    ...eff,
                    delta: parseIntClamped((e.currentTarget as HTMLInputElement).value, 1, 1),
                  })}
              />
            {:else if eff.op === "age_delta"}
              <input
                type="number"
                step="1"
                class="input eff-num mono tabular"
                aria-label="Age delta"
                value={eff.delta}
                oninput={(e) =>
                  updateAt(idx, {
                    ...eff,
                    delta: parseIntClamped(
                      (e.currentTarget as HTMLInputElement).value,
                      -1000,
                      0,
                    ),
                  })}
              />
            {:else if eff.op === "npc_delta"}
              <input
                type="text"
                class="input eff-target mono"
                placeholder="$target or npc_id"
                aria-label="NPC target"
                value={eff.target}
                oninput={(e) =>
                  updateAt(idx, { ...eff, target: (e.currentTarget as HTMLInputElement).value })}
              />
              <input
                type="number"
                step="any"
                class="input eff-num mono tabular"
                aria-label="Affinity delta"
                value={eff.affinityDelta}
                oninput={(e) =>
                  updateAt(idx, {
                    ...eff,
                    affinityDelta: parseFinite((e.currentTarget as HTMLInputElement).value, 0),
                  })}
              />
            {:else if eff.op === "npc_spawn"}
              {#if npcTemplates.length > 0}
                <select
                  class="select eff-target"
                  aria-label="NPC template"
                  value={eff.templateId}
                  onchange={(e) =>
                    updateAt(idx, {
                      ...eff,
                      templateId: (e.currentTarget as HTMLSelectElement).value,
                    })}
                >
                  {#if !npcTemplates.some((t) => t.id === eff.templateId)}
                    <option value={eff.templateId}>{eff.templateId}</option>
                  {/if}
                  {#each npcTemplates as t}
                    <option value={t.id}>{t.role} ({t.id})</option>
                  {/each}
                </select>
              {:else}
                <input
                  type="text"
                  class="input eff-target mono"
                  aria-label="NPC template ID"
                  value={eff.templateId}
                  oninput={(e) =>
                    updateAt(idx, {
                      ...eff,
                      templateId: (e.currentTarget as HTMLInputElement).value,
                    })}
                />
              {/if}
              <input
                type="number"
                min="0"
                max="100"
                placeholder="affinity"
                class="input eff-num mono tabular"
                aria-label="Initial affinity (optional)"
                value={eff.initialAffinity ?? ""}
                oninput={(e) => {
                  const raw = (e.currentTarget as HTMLInputElement).value.trim();
                  if (!raw) {
                    const { initialAffinity: _drop, ...rest } = eff;
                    updateAt(idx, rest);
                  } else {
                    updateAt(idx, { ...eff, initialAffinity: parseFinite(raw, 50) });
                  }
                }}
              />
            {:else if eff.op === "npc_status"}
              <input
                type="text"
                class="input eff-target mono"
                placeholder="$target or npc_id"
                aria-label="NPC target"
                value={eff.target}
                oninput={(e) =>
                  updateAt(idx, { ...eff, target: (e.currentTarget as HTMLInputElement).value })}
              />
              <select
                class="select eff-status"
                aria-label="NPC status"
                value={eff.status}
                onchange={(e) =>
                  updateAt(idx, {
                    ...eff,
                    status: (e.currentTarget as HTMLSelectElement).value as NpcStatus,
                  })}
              >
                {#each NPC_STATUSES as st}
                  <option value={st}>{st}</option>
                {/each}
              </select>
            {/if}
          </div>

          <button
            type="button"
            class="btn btn-sm btn-ghost eff-remove"
            aria-label="Remove effect"
            onclick={() => removeAt(idx)}
          >
            <Icon name="trash" size={13} />
          </button>
        </div>
      {/each}
    </div>
  {/if}

  <div class="eff-footer">
    <button type="button" class="btn btn-sm" onclick={addEffect}>
      <Icon name="plus" size={13} />
      <span>Add effect</span>
    </button>
  </div>
</div>

<style>
  .eff-editor {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .eff-empty {
    font-size: 12.5px;
    color: var(--ink-muted);
  }
  .eff-rows {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .eff-row {
    display: grid;
    grid-template-columns: 164px minmax(0, 1fr) auto;
    gap: 6px;
    align-items: center;
  }
  .eff-op {
    padding: 5px 8px;
    font-size: 12.5px;
  }
  .eff-args {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .eff-target {
    flex: 1 1 140px;
    min-width: 0;
    padding: 5px 9px;
    font-size: 12.5px;
  }
  .eff-num {
    width: 92px;
    flex-shrink: 0;
    padding: 5px 8px;
    font-size: 12.5px;
  }
  .eff-status {
    width: 118px;
    flex-shrink: 0;
    padding: 5px 8px;
    font-size: 12.5px;
  }
  .eff-remove {
    padding: 4px 6px;
    color: var(--ink-muted);
  }
  .eff-remove:hover {
    color: var(--danger);
  }
  .eff-footer {
    display: flex;
  }
  @media (max-width: 680px) {
    .eff-row {
      grid-template-columns: minmax(0, 1fr) auto;
    }
    .eff-args {
      grid-column: 1 / -1;
      flex-wrap: wrap;
    }
  }
</style>
