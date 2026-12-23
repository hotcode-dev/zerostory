<script lang="ts">
import Icon from "$lib/components/Icon.svelte";
import {
  type AnyCharacterPackManifest,
  type CharacterLayerRule,
  type CmpOp,
  type Predicate,
  PredicateSchema,
  type WorldSourceConfig,
} from "@zerostory/schema";

const CMP_OPS: CmpOp[] = ["lt", "lte", "eq", "gte", "gt"];

const {
  rules,
  onChange,
  stats,
  axes,
  items,
  characterPack,
  titleLabel = "character.rules[]",
}: {
  rules: CharacterLayerRule[];
  onChange: (next: CharacterLayerRule[]) => void;
  stats: WorldSourceConfig["stats"];
  axes: WorldSourceConfig["axes"];
  items: NonNullable<WorldSourceConfig["items"]>;
  characterPack?: AnyCharacterPackManifest;
  titleLabel?: string;
} = $props();

let compoundDrafts = $state<Record<number, string>>({});
let compoundErrors = $state<Record<number, string>>({});

const v2Pack = $derived(characterPack?.schemaVersion === 2 ? characterPack : null);
const slotOptions = $derived(v2Pack ? v2Pack.slots.map((s) => s.id) : []);

function partsForSlot(slotId: string): string[] {
  if (!v2Pack) return [];
  return (v2Pack.parts[slotId] ?? []).map((p) => p.id);
}

function variantsForRule(slotId: string, partId?: string): string[] {
  if (!v2Pack) return [];
  const slotParts = v2Pack.parts[slotId] ?? [];
  const set = new Set<string>();
  for (const p of slotParts) {
    if (partId && p.id !== partId) continue;
    for (const v of Object.keys(p.variants ?? {})) set.add(v);
  }
  return [...set];
}

function isCompound(pred: Predicate): boolean {
  return pred.op === "and" || pred.op === "or" || pred.op === "not";
}

function conditionKind(pred: Predicate): string {
  return isCompound(pred) ? "compound" : pred.op;
}

function addRule(): void {
  const defaultSlot = slotOptions[0] ?? "status_fx";
  const defaultStat = stats[0]?.id ?? "health";
  const next: CharacterLayerRule = {
    slot: defaultSlot,
    priority: 10,
    condition: { op: "cmp", target: "stat", id: defaultStat, cmp: "lte", value: 50 },
  };
  onChange([...rules, next]);
}

function removeRule(index: number): void {
  onChange(rules.filter((_, i) => i !== index));
  const nextDrafts: Record<number, string> = {};
  const nextErrors: Record<number, string> = {};
  for (const [k, v] of Object.entries(compoundDrafts)) {
    const idx = Number(k);
    if (idx < index) nextDrafts[idx] = v;
    else if (idx > index) nextDrafts[idx - 1] = v;
  }
  for (const [k, v] of Object.entries(compoundErrors)) {
    const idx = Number(k);
    if (idx < index) nextErrors[idx] = v;
    else if (idx > index) nextErrors[idx - 1] = v;
  }
  compoundDrafts = nextDrafts;
  compoundErrors = nextErrors;
}

function setRulePart(index: number, value: string): void {
  const rule = rules[index];
  if (!rule) return;
  const trimmed = value.trim();
  if (trimmed) rule.part = trimmed;
  else rule.part = undefined;
}

function setRuleVariant(index: number, value: string): void {
  const rule = rules[index];
  if (!rule) return;
  const trimmed = value.trim();
  if (trimmed) rule.variant = trimmed;
  else rule.variant = undefined;
}

function setRuleHide(index: number, checked: boolean): void {
  const rule = rules[index];
  if (!rule) return;
  rule.hide = checked ? true : undefined;
}

function switchConditionOp(index: number, nextKind: string): void {
  const rule = rules[index];
  if (!rule) return;
  const nextDrafts = { ...compoundDrafts };
  const nextErrors = { ...compoundErrors };
  delete nextDrafts[index];
  delete nextErrors[index];
  compoundDrafts = nextDrafts;
  compoundErrors = nextErrors;

  if (nextKind === "cmp") {
    rule.condition = {
      op: "cmp",
      target: "stat",
      id: stats[0]?.id ?? "health",
      cmp: "lte",
      value: 50,
    };
  } else if (nextKind === "cmp_phase") {
    rule.condition = { op: "cmp_phase", cmp: "gte", value: 2 };
  } else if (nextKind === "has_flag") {
    rule.condition = { op: "has_flag", flag: "flag_name" };
  } else if (nextKind === "has_item") {
    rule.condition = { op: "has_item", item: items[0]?.id ?? "item_id" };
  } else if (nextKind === "tick_between") {
    rule.condition = { op: "tick_between", min: 0, max: 2 };
  } else if (nextKind === "npc_affinity") {
    rule.condition = { op: "npc_affinity", target: "$self", cmp: "gte", value: 70 };
  } else if (nextKind === "npc_status") {
    rule.condition = { op: "npc_status", target: "$self", status: "deceased" };
  } else if (nextKind === "compound") {
    const wrapped: Predicate = isCompound(rule.condition)
      ? rule.condition
      : { op: "and", predicates: [rule.condition] };
    rule.condition = wrapped;
    compoundDrafts = { ...compoundDrafts, [index]: JSON.stringify(wrapped, null, 2) };
  }
}

function handleCompoundInput(index: number, raw: string): void {
  compoundDrafts = { ...compoundDrafts, [index]: raw };
  const rule = rules[index];
  if (!rule) return;
  try {
    const parsedJson = JSON.parse(raw);
    const parsed = PredicateSchema.safeParse(parsedJson);
    if (!parsed.success) {
      compoundErrors = {
        ...compoundErrors,
        [index]: parsed.error.issues[0]?.message ?? "Invalid predicate",
      };
      return;
    }
    rule.condition = parsed.data;
    const nextErrors = { ...compoundErrors };
    delete nextErrors[index];
    compoundErrors = nextErrors;
  } catch (err) {
    compoundErrors = {
      ...compoundErrors,
      [index]: err instanceof Error ? err.message : "Invalid JSON",
    };
  }
}

function targetOptions(target: "stat" | "axis"): Array<{ id: string; label: string }> {
  return target === "stat" ? stats : axes;
}
</script>

<div class="rules-section">
  <div class="rules-header">
    <div class="rules-title">
      <span class="field-label">Rig Layer Rules (<code class="mono">{titleLabel}</code>)</span>
      <span class="badge tabular">{rules.length}</span>
    </div>
    <button type="button" class="btn btn-sm" onclick={addRule}>
      <Icon name="plus" size={13} /> Add Rule
    </button>
  </div>

  {#if slotOptions.length > 0}
    <datalist id="rig-slot-options">
      {#each slotOptions as slotId}
        <option value={slotId}></option>
      {/each}
    </datalist>
  {/if}
  {#if items.length > 0}
    <datalist id="rig-item-options">
      {#each items as item}
        <option value={item.id}>{item.label}</option>
      {/each}
    </datalist>
  {/if}

  {#if rules.length === 0}
    <p class="empty-note">No v2 rig layer rules configured. Add a rule to drive parts, variants, or stacked overlays from game state.</p>
  {:else}
    <div class="rules-list">
      {#each rules as rule, i (i)}
        {@const partList = partsForSlot(rule.slot)}
        {@const variantList = variantsForRule(rule.slot, rule.part)}
        <div class="rule-card">
          <div class="rule-top">
            <label class="rule-field">
              <span class="mini-label">Slot</span>
              <input
                class="input input-sm mono"
                type="text"
                list={slotOptions.length > 0 ? "rig-slot-options" : undefined}
                aria-label="Rule {i + 1} slot"
                bind:value={rule.slot}
              />
            </label>

            <label class="rule-field rule-priority">
              <span class="mini-label" title="Higher priority wins">Priority</span>
              <input
                class="input input-sm tabular"
                type="number"
                step="1"
                aria-label="Rule {i + 1} priority"
                bind:value={rule.priority}
              />
            </label>

            <label class="hide-toggle">
              <input
                type="checkbox"
                checked={Boolean(rule.hide)}
                onchange={(e) => setRuleHide(i, (e.currentTarget as HTMLInputElement).checked)}
              />
              <span>Hide slot</span>
            </label>

            <button
              type="button"
              class="btn btn-ghost btn-sm rule-delete"
              aria-label="Remove rig rule {i + 1}"
              onclick={() => removeRule(i)}
            >
              <Icon name="trash" size={14} />
            </button>
          </div>

          {#if !rule.hide}
            <div class="rule-targets">
              <label class="rule-field">
                <span class="mini-label">Part (optional)</span>
                <input
                  class="input input-sm mono"
                  type="text"
                  placeholder="keep base part"
                  list={partList.length > 0 ? `rig-parts-${i}` : undefined}
                  aria-label="Rule {i + 1} part"
                  value={rule.part ?? ""}
                  oninput={(e) => setRulePart(i, (e.currentTarget as HTMLInputElement).value)}
                />
                {#if partList.length > 0}
                  <datalist id="rig-parts-{i}">
                    {#each partList as p}
                      <option value={p}></option>
                    {/each}
                  </datalist>
                {/if}
              </label>

              <label class="rule-field">
                <span class="mini-label">Variant (optional)</span>
                <input
                  class="input input-sm mono"
                  type="text"
                  placeholder="default asset"
                  list={variantList.length > 0 ? `rig-variants-${i}` : undefined}
                  aria-label="Rule {i + 1} variant"
                  value={rule.variant ?? ""}
                  oninput={(e) => setRuleVariant(i, (e.currentTarget as HTMLInputElement).value)}
                />
                {#if variantList.length > 0}
                  <datalist id="rig-variants-{i}">
                    {#each variantList as v}
                      <option value={v}></option>
                    {/each}
                  </datalist>
                {/if}
              </label>
            </div>
          {/if}

          <div class="rule-condition">
            <div class="cond-row">
              <select
                class="select select-sm mono cond-op"
                aria-label="Rule {i + 1} condition type"
                value={conditionKind(rule.condition)}
                onchange={(e) => switchConditionOp(i, (e.currentTarget as HTMLSelectElement).value)}
              >
                <option value="cmp">stat / axis</option>
                <option value="cmp_phase">phase</option>
                <option value="has_flag">has_flag</option>
                <option value="has_item">has_item</option>
                <option value="tick_between">tick_between</option>
                <option value="npc_affinity">npc_affinity</option>
                <option value="npc_status">npc_status</option>
                <option value="compound">compound (JSON)</option>
              </select>

              {#if rule.condition.op === "cmp"}
                {@const cmpCond = rule.condition}
                <select
                  class="select select-sm mono"
                  aria-label="Rule {i + 1} target"
                  bind:value={cmpCond.target}
                  onchange={() => {
                    const opts = targetOptions(cmpCond.target);
                    if (opts.length > 0 && !opts.some((o) => o.id === cmpCond.id)) {
                      cmpCond.id = opts[0]?.id ?? cmpCond.id;
                    }
                  }}
                >
                  <option value="stat">stat</option>
                  <option value="axis">axis</option>
                </select>
                {#if targetOptions(cmpCond.target).length > 0}
                  <select
                    class="select select-sm mono"
                    aria-label="Rule {i + 1} stat or axis id"
                    bind:value={cmpCond.id}
                  >
                    {#each targetOptions(cmpCond.target) as opt}
                      <option value={opt.id}>{opt.id}</option>
                    {/each}
                    {#if !targetOptions(cmpCond.target).some((o) => o.id === cmpCond.id)}
                      <option value={cmpCond.id}>{cmpCond.id}</option>
                    {/if}
                  </select>
                {:else}
                  <input
                    class="input input-sm mono"
                    type="text"
                    aria-label="Rule {i + 1} stat or axis id"
                    bind:value={cmpCond.id}
                  />
                {/if}
                <select
                  class="select select-sm mono cond-cmp"
                  aria-label="Rule {i + 1} comparator"
                  bind:value={cmpCond.cmp}
                >
                  {#each CMP_OPS as op}
                    <option value={op}>{op}</option>
                  {/each}
                </select>
                <input
                  class="input input-sm tabular cond-num"
                  type="number"
                  aria-label="Rule {i + 1} value"
                  bind:value={cmpCond.value}
                />
              {:else if rule.condition.op === "cmp_phase"}
                <select
                  class="select select-sm mono cond-cmp"
                  aria-label="Rule {i + 1} phase comparator"
                  bind:value={rule.condition.cmp}
                >
                  {#each CMP_OPS as op}
                    <option value={op}>{op}</option>
                  {/each}
                </select>
                <input
                  class="input input-sm tabular cond-num"
                  type="number"
                  min="1"
                  step="1"
                  aria-label="Rule {i + 1} phase value"
                  bind:value={rule.condition.value}
                />
              {:else if rule.condition.op === "has_flag"}
                <input
                  class="input input-sm mono cond-grow"
                  type="text"
                  placeholder="flag_id"
                  aria-label="Rule {i + 1} flag"
                  bind:value={rule.condition.flag}
                />
              {:else if rule.condition.op === "has_item"}
                <input
                  class="input input-sm mono cond-grow"
                  type="text"
                  placeholder="item_id"
                  list={items.length > 0 ? "rig-item-options" : undefined}
                  aria-label="Rule {i + 1} item"
                  bind:value={rule.condition.item}
                />
              {:else if rule.condition.op === "tick_between"}
                <input
                  class="input input-sm tabular cond-num"
                  type="number"
                  min="0"
                  step="1"
                  aria-label="Rule {i + 1} min tick"
                  bind:value={rule.condition.min}
                />
                <span class="mini-label">to</span>
                <input
                  class="input input-sm tabular cond-num"
                  type="number"
                  min="0"
                  step="1"
                  aria-label="Rule {i + 1} max tick"
                  bind:value={rule.condition.max}
                />
              {:else if rule.condition.op === "npc_affinity"}
                <input
                  class="input input-sm mono"
                  type="text"
                  placeholder="$self"
                  aria-label="Rule {i + 1} NPC target"
                  bind:value={rule.condition.target}
                />
                <select
                  class="select select-sm mono cond-cmp"
                  aria-label="Rule {i + 1} affinity comparator"
                  bind:value={rule.condition.cmp}
                >
                  {#each CMP_OPS as op}
                    <option value={op}>{op}</option>
                  {/each}
                </select>
                <input
                  class="input input-sm tabular cond-num"
                  type="number"
                  min="0"
                  max="100"
                  step="1"
                  aria-label="Rule {i + 1} affinity value"
                  bind:value={rule.condition.value}
                />
              {:else if rule.condition.op === "npc_status"}
                <input
                  class="input input-sm mono"
                  type="text"
                  placeholder="$self"
                  aria-label="Rule {i + 1} NPC target"
                  bind:value={rule.condition.target}
                />
                <select
                  class="select select-sm mono"
                  aria-label="Rule {i + 1} NPC status"
                  bind:value={rule.condition.status}
                >
                  <option value="alive">alive</option>
                  <option value="departed">departed</option>
                  <option value="deceased">deceased</option>
                </select>
              {:else}
                <span class="badge mono">{rule.condition.op.toUpperCase()}</span>
              {/if}
            </div>

            {#if isCompound(rule.condition)}
              <textarea
                class="textarea mono compound-json"
                rows="4"
                spellcheck="false"
                aria-label="Rule {i + 1} compound predicate JSON"
                value={compoundDrafts[i] ?? JSON.stringify(rule.condition, null, 2)}
                oninput={(e) => handleCompoundInput(i, (e.currentTarget as HTMLTextAreaElement).value)}
              ></textarea>
              {#if compoundErrors[i]}
                <span class="compound-err">{compoundErrors[i]}</span>
              {/if}
            {/if}
          </div>
        </div>
      {/each}
    </div>
  {/if}
</div>

<style>
  .rules-section {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding-top: 10px;
    border-top: 1px solid var(--border-subtle);
  }
  .rules-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }
  .rules-title {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }
  .rules-list {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .rule-card {
    padding: 10px 12px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-subtle);
    background: var(--bg-recessed);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .rule-top {
    display: flex;
    align-items: flex-end;
    gap: 8px;
    flex-wrap: wrap;
  }
  .rule-field {
    display: flex;
    flex-direction: column;
    gap: 3px;
    flex: 1;
    min-width: 110px;
  }
  .rule-priority {
    flex: 0 0 76px;
    min-width: 76px;
  }
  .mini-label {
    font-size: 11px;
    font-weight: 600;
    color: var(--ink-muted);
  }
  .input-sm,
  .select-sm {
    padding: 4px 8px;
    font-size: 12px;
  }
  .hide-toggle {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 12px;
    color: var(--ink-secondary);
    cursor: pointer;
    padding-bottom: 5px;
  }
  .rule-delete {
    margin-left: auto;
  }
  .rule-targets {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }
  .rule-condition {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding-top: 6px;
    border-top: 1px dashed var(--border-default);
  }
  .cond-row {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .cond-op {
    width: auto;
    min-width: 112px;
  }
  .cond-cmp {
    width: 68px;
  }
  .cond-num {
    width: 76px;
  }
  .cond-grow {
    flex: 1;
    min-width: 140px;
  }
  .cond-row > .select:not(.cond-op):not(.cond-cmp) {
    width: auto;
    min-width: 84px;
  }
  .compound-json {
    font-size: 11.5px;
    line-height: 1.4;
    padding: 8px;
  }
  .compound-err {
    font-size: 11.5px;
    color: var(--danger);
  }
  .empty-note {
    margin: 0;
    font-size: 12.5px;
    color: var(--ink-muted);
  }
  @media (max-width: 640px) {
    .rule-targets {
      grid-template-columns: 1fr;
    }
  }
</style>
