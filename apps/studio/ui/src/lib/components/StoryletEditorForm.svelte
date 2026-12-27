<script lang="ts">
import type { StoryletsResponse } from "$lib/api";
import EffectListEditor from "$lib/components/EffectListEditor.svelte";
import Icon from "$lib/components/Icon.svelte";
import PredicateEditor from "$lib/components/PredicateEditor.svelte";
import type {
  Effect,
  NpcCategory,
  NpcStatus,
  Predicate,
  StoryletActionSource,
  StoryletSource,
  StoryletTargetNpc,
  StoryletTargetNpcPick,
} from "@zerostory/schema";

const {
  draft,
  data,
  sceneThumb,
  knownFlags,
  statLabels,
  axisLabels,
  itemLabels,
  onChange,
}: {
  draft: StoryletSource;
  data: StoryletsResponse;
  sceneThumb: { src: string; pixelated: boolean } | null;
  knownFlags: string[];
  statLabels: Record<string, string>;
  axisLabels: Record<string, string>;
  itemLabels: Record<string, string>;
  onChange: (next: StoryletSource) => void;
} = $props();

const NPC_CATEGORIES: NpcCategory[] = ["family", "friend", "partner", "pet"];
const NPC_STATUSES: NpcStatus[] = ["alive", "departed", "deceased"];
const NPC_PICKS: StoryletTargetNpcPick[] = ["random", "highest_affinity", "lowest_affinity"];

const firstStatId = $derived(data.stats[0]?.id ?? "health");
const firstItemId = $derived(data.items[0]?.id ?? "item_id");
const firstFlagId = $derived(knownFlags[0] ?? "flag_name");

function patch(partial: Partial<StoryletSource>): void {
  onChange({ ...draft, ...partial });
}

function setOptionalTag(field: "audioTag" | "sfxTag", raw: string): void {
  const trimmed = raw.trim();
  const next = { ...draft };
  next[field] = trimmed || undefined;
  onChange(next);
}

function setCondition(nextCond: Predicate | undefined): void {
  const next = { ...draft };
  next.condition = nextCond;
  onChange(next);
}

function toggleTargetNpc(enabled: boolean): void {
  const next = { ...draft };
  next.targetNpc = enabled ? { status: "alive", pick: "random" } : undefined;
  onChange(next);
}

function patchTargetNpc(partial: Partial<StoryletTargetNpc>): void {
  const base: StoryletTargetNpc = draft.targetNpc ?? { status: "alive", pick: "random" };
  const merged: StoryletTargetNpc = { ...base, ...partial };
  if (!merged.category) merged.category = undefined;
  if (!merged.templateId) merged.templateId = undefined;
  if (merged.minAffinity === undefined || Number.isNaN(merged.minAffinity)) {
    merged.minAffinity = undefined;
  }
  if (merged.maxAffinity === undefined || Number.isNaN(merged.maxAffinity)) {
    merged.maxAffinity = undefined;
  }
  onChange({ ...draft, targetNpc: merged });
}

function updateAction(index: number, nextAction: StoryletActionSource): void {
  const actions = draft.actions.slice();
  actions[index] = nextAction;
  onChange({ ...draft, actions });
}

function patchAction(index: number, partial: Partial<StoryletActionSource>): void {
  const cur = draft.actions[index];
  if (!cur) return;
  updateAction(index, { ...cur, ...partial });
}

function setActionSfx(index: number, raw: string): void {
  const cur = draft.actions[index];
  if (!cur) return;
  const trimmed = raw.trim();
  updateAction(index, { ...cur, sfxTag: trimmed || undefined });
}

function setActionCondition(index: number, nextCond: Predicate | undefined): void {
  const cur = draft.actions[index];
  if (!cur) return;
  updateAction(index, { ...cur, condition: nextCond });
}

function setActionEffects(index: number, nextEffects: Effect[]): void {
  patchAction(index, { effects: nextEffects });
}

function addAction(): void {
  let n = draft.actions.length + 1;
  let candidateId = `choice_${n}`;
  while (draft.actions.some((a) => a.id === candidateId)) {
    n++;
    candidateId = `choice_${n}`;
  }
  const newAction: StoryletActionSource = {
    id: candidateId,
    label: `Choice ${n}`,
    outcomeText: "Describe what happens after choosing this option.",
    timeCost: 1,
    effects: [],
  };
  onChange({ ...draft, actions: [...draft.actions, newAction] });
}

function removeAction(index: number): void {
  if (draft.actions.length <= 1) return;
  onChange({ ...draft, actions: draft.actions.filter((_, i) => i !== index) });
}

function moveAction(index: number, dir: -1 | 1): void {
  const target = index + dir;
  if (target < 0 || target >= draft.actions.length) return;
  const actions = draft.actions.slice();
  const [item] = actions.splice(index, 1);
  if (!item) return;
  actions.splice(target, 0, item);
  onChange({ ...draft, actions });
}

function parseIntOr(raw: string, fallback: number, min?: number): number {
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n)) return fallback;
  return min !== undefined ? Math.max(min, n) : n;
}

function parsePositiveFloat(raw: string, fallback: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return n;
}
</script>

<datalist id="storylet-bg-tags">
  {#each data.knownBgTags as tag}
    <option value={tag}></option>
  {/each}
</datalist>
<datalist id="storylet-audio-tags">
  {#each data.knownAudioTags as tag}
    <option value={tag}></option>
  {/each}
</datalist>
<datalist id="storylet-sfx-tags">
  {#each data.knownSfxTags as tag}
    <option value={tag}></option>
  {/each}
</datalist>

<div class="editor-stack">
  <!-- NARRATIVE PROSE -->
  <section class="edit-section">
    <div class="section-head-row">
      <h3 class="section-heading">Narrative Prose ({data.defaultLocale.toUpperCase()})</h3>
      <span class="field-hint tabular">{draft.body.length} chars</span>
    </div>
    <div class="edit-surface">
      <label class="field">
        <span class="field-label">Title</span>
        <input
          type="text"
          class="input"
          value={draft.title}
          oninput={(e) => patch({ title: (e.currentTarget as HTMLInputElement).value })}
        />
      </label>

      <label class="field">
        <span class="field-label">Body</span>
        <textarea
          class="textarea body-textarea"
          rows="4"
          value={draft.body}
          oninput={(e) => patch({ body: (e.currentTarget as HTMLTextAreaElement).value })}
        ></textarea>
        <span class="field-hint">
          Supports interpolation tokens like <code class="mono">{"{{persona.name}}"}</code> or <code class="mono">{"{{npc.name}}"}</code>.
        </span>
      </label>
    </div>
  </section>

  <!-- SCHEDULING & FLAGS -->
  <section class="edit-section">
    <h3 class="section-heading">Scheduling & Pacing</h3>
    <div class="edit-surface">
      <div class="grid-3">
        <label class="field">
          <span class="field-label">Priority</span>
          <input
            type="number"
            step="1"
            class="input mono tabular"
            value={draft.priority}
            oninput={(e) =>
              patch({ priority: parseIntOr((e.currentTarget as HTMLInputElement).value, 0) })}
          />
          <span class="field-hint">Higher priority wins selection tie-breaks.</span>
        </label>

        <label class="field">
          <span class="field-label">Weight</span>
          <input
            type="number"
            step="0.1"
            min="0.01"
            class="input mono tabular"
            value={draft.weight}
            oninput={(e) =>
              patch({ weight: parsePositiveFloat((e.currentTarget as HTMLInputElement).value, 1) })}
          />
          <span class="field-hint">Positive relative draw weight (default 1).</span>
        </label>

        <label class="field">
          <span class="field-label">Cooldown Turns</span>
          <input
            type="number"
            step="1"
            min="0"
            class="input mono tabular"
            value={draft.cooldownTurns}
            oninput={(e) =>
              patch({
                cooldownTurns: parseIntOr((e.currentTarget as HTMLInputElement).value, 0, 0),
              })}
          />
          <span class="field-hint">Turns before this storylet can repeat.</span>
        </label>
      </div>

      <div class="checkbox-row">
        <label class="check-item">
          <input
            type="checkbox"
            checked={draft.isBeatCheckpoint}
            onchange={(e) =>
              patch({ isBeatCheckpoint: (e.currentTarget as HTMLInputElement).checked })}
          />
          <span>
            <strong>Beat Checkpoint</strong>
            <span class="field-hint">Marks a major milestone event in this chunk.</span>
          </span>
        </label>

        <label class="check-item">
          <input
            type="checkbox"
            checked={draft.repeatable}
            onchange={(e) => patch({ repeatable: (e.currentTarget as HTMLInputElement).checked })}
          />
          <span>
            <strong>Repeatable</strong>
            <span class="field-hint">Allows firing more than once per run.</span>
          </span>
        </label>
      </div>
    </div>
  </section>

  <!-- SCENE & MEDIA -->
  <section class="edit-section">
    <h3 class="section-heading">Scene, Audio & Target NPC</h3>
    <div class="edit-surface">
      <div class="media-edit-top">
        {#if sceneThumb}
          <div class="scene-thumb-wrap">
            <img
              src={sceneThumb.src}
              alt="Scene preview {draft.bgTag}"
              class="scene-thumb"
              class:pixelated={sceneThumb.pixelated}
            />
          </div>
        {/if}
        <div class="grid-3 media-fields">
          <label class="field">
            <span class="field-label">bgTag (required)</span>
            <input
              type="text"
              class="input mono"
              list="storylet-bg-tags"
              value={draft.bgTag}
              oninput={(e) => patch({ bgTag: (e.currentTarget as HTMLInputElement).value.trim() })}
            />
          </label>

          <label class="field">
            <span class="field-label">audioTag (optional)</span>
            <input
              type="text"
              class="input mono"
              list="storylet-audio-tags"
              placeholder="none"
              value={draft.audioTag ?? ""}
              oninput={(e) => setOptionalTag("audioTag", (e.currentTarget as HTMLInputElement).value)}
            />
          </label>

          <label class="field">
            <span class="field-label">sfxTag (optional)</span>
            <input
              type="text"
              class="input mono"
              list="storylet-sfx-tags"
              placeholder="none"
              value={draft.sfxTag ?? ""}
              oninput={(e) => setOptionalTag("sfxTag", (e.currentTarget as HTMLInputElement).value)}
            />
          </label>
        </div>
      </div>

      <div class="npc-toggle-block">
        <label class="check-item">
          <input
            type="checkbox"
            checked={Boolean(draft.targetNpc)}
            onchange={(e) => toggleTargetNpc((e.currentTarget as HTMLInputElement).checked)}
          />
          <span>
            <strong>Bind Target NPC</strong>
            <span class="field-hint">Resolve a matching cast member as <code class="mono">$target</code> / <code class="mono">{"{{npc.name}}"}</code>.</span>
          </span>
        </label>

        {#if draft.targetNpc}
          <div class="npc-grid">
            <label class="field">
              <span class="field-label">Category</span>
              <select
                class="select"
                value={draft.targetNpc.category ?? ""}
                onchange={(e) => {
                  const val = (e.currentTarget as HTMLSelectElement).value;
                  patchTargetNpc({ category: val ? (val as NpcCategory) : undefined });
                }}
              >
                <option value="">Any category</option>
                {#each NPC_CATEGORIES as cat}
                  <option value={cat}>{cat}</option>
                {/each}
              </select>
            </label>

            <label class="field">
              <span class="field-label">Template ID</span>
              {#if data.npcTemplates.length > 0}
                <select
                  class="select mono"
                  value={draft.targetNpc.templateId ?? ""}
                  onchange={(e) => {
                    const val = (e.currentTarget as HTMLSelectElement).value;
                    patchTargetNpc({ templateId: val || undefined });
                  }}
                >
                  <option value="">Any template</option>
                  {#each data.npcTemplates as tpl}
                    <option value={tpl.id}>{tpl.id} ({tpl.role})</option>
                  {/each}
                </select>
              {:else}
                <input
                  type="text"
                  class="input mono"
                  placeholder="optional"
                  value={draft.targetNpc.templateId ?? ""}
                  oninput={(e) =>
                    patchTargetNpc({
                      templateId: (e.currentTarget as HTMLInputElement).value.trim() || undefined,
                    })}
                />
              {/if}
            </label>

            <label class="field">
              <span class="field-label">Status</span>
              <select
                class="select"
                value={draft.targetNpc.status ?? "alive"}
                onchange={(e) =>
                  patchTargetNpc({
                    status: (e.currentTarget as HTMLSelectElement).value as NpcStatus,
                  })}
              >
                {#each NPC_STATUSES as st}
                  <option value={st}>{st}</option>
                {/each}
              </select>
            </label>

            <label class="field">
              <span class="field-label">Pick Strategy</span>
              <select
                class="select"
                value={draft.targetNpc.pick ?? "random"}
                onchange={(e) =>
                  patchTargetNpc({
                    pick: (e.currentTarget as HTMLSelectElement).value as StoryletTargetNpcPick,
                  })}
              >
                {#each NPC_PICKS as p}
                  <option value={p}>{p}</option>
                {/each}
              </select>
            </label>

            <label class="field">
              <span class="field-label">Min Affinity</span>
              <input
                type="number"
                class="input mono tabular"
                placeholder="any"
                value={draft.targetNpc.minAffinity ?? ""}
                oninput={(e) => {
                  const raw = (e.currentTarget as HTMLInputElement).value.trim();
                  patchTargetNpc({ minAffinity: raw ? Number(raw) : undefined });
                }}
              />
            </label>

            <label class="field">
              <span class="field-label">Max Affinity</span>
              <input
                type="number"
                class="input mono tabular"
                placeholder="any"
                value={draft.targetNpc.maxAffinity ?? ""}
                oninput={(e) => {
                  const raw = (e.currentTarget as HTMLInputElement).value.trim();
                  patchTargetNpc({ maxAffinity: raw ? Number(raw) : undefined });
                }}
              />
            </label>
          </div>
        {/if}
      </div>
    </div>
  </section>

  <!-- ELIGIBILITY CONDITION -->
  <section class="edit-section">
    <h3 class="section-heading">Eligibility Condition</h3>
    <div class="edit-surface">
      <PredicateEditor
        predicate={draft.condition}
        {statLabels}
        {axisLabels}
        {itemLabels}
        {firstStatId}
        {firstItemId}
        {firstFlagId}
        emptyHint="No storylet-level predicate — eligible whenever its chunk is active."
        onChange={setCondition}
      />
    </div>
  </section>

  <!-- CHOICES / ACTIONS -->
  <section class="edit-section">
    <div class="section-head-row">
      <div class="section-title-pair">
        <h3 class="section-heading">Choices</h3>
        <span class="badge tabular">{draft.actions.length}</span>
      </div>
      <button type="button" class="btn btn-sm" onclick={addAction}>
        <Icon name="plus" size={13} />
        <span>Add choice</span>
      </button>
    </div>

    <div class="actions-edit-list">
      {#each draft.actions as action, idx}
        <article class="action-edit-block">
          <div class="action-edit-head">
            <div class="action-head-left">
              <span class="action-index mono tabular">{idx + 1}</span>
              <span class="mono action-head-id">{action.id || "(untitled)"}</span>
            </div>
            <div class="action-head-controls">
              <button
                type="button"
                class="btn btn-sm btn-ghost"
                disabled={idx === 0}
                aria-label="Move choice up"
                onclick={() => moveAction(idx, -1)}
              >
                <Icon name="arrow-up" size={13} />
              </button>
              <button
                type="button"
                class="btn btn-sm btn-ghost"
                disabled={idx === draft.actions.length - 1}
                aria-label="Move choice down"
                onclick={() => moveAction(idx, 1)}
              >
                <Icon name="arrow-down" size={13} />
              </button>
              <button
                type="button"
                class="btn btn-sm btn-ghost remove-btn"
                disabled={draft.actions.length <= 1}
                title={draft.actions.length <= 1 ? "At least 1 choice is required" : "Remove choice"}
                aria-label="Remove choice"
                onclick={() => removeAction(idx)}
              >
                <Icon name="trash" size={13} />
              </button>
            </div>
          </div>

          <div class="action-grid-top">
            <label class="field">
              <span class="field-label">Action ID</span>
              <input
                type="text"
                class="input mono"
                value={action.id}
                oninput={(e) =>
                  patchAction(idx, { id: (e.currentTarget as HTMLInputElement).value.trim() })}
              />
            </label>

            <label class="field action-label-col">
              <span class="field-label">Button Label ({data.defaultLocale.toUpperCase()})</span>
              <input
                type="text"
                class="input"
                value={action.label}
                oninput={(e) =>
                  patchAction(idx, { label: (e.currentTarget as HTMLInputElement).value })}
              />
            </label>

            <label class="field">
              <span class="field-label">Time Cost</span>
              <input
                type="number"
                min="0"
                step="1"
                class="input mono tabular"
                value={action.timeCost}
                oninput={(e) =>
                  patchAction(idx, {
                    timeCost: parseIntOr((e.currentTarget as HTMLInputElement).value, 1, 0),
                  })}
              />
            </label>

            <label class="field">
              <span class="field-label">sfxTag</span>
              <input
                type="text"
                class="input mono"
                list="storylet-sfx-tags"
                placeholder="optional"
                value={action.sfxTag ?? ""}
                oninput={(e) => setActionSfx(idx, (e.currentTarget as HTMLInputElement).value)}
              />
            </label>
          </div>

          <label class="field">
            <span class="field-label">Outcome Text ({data.defaultLocale.toUpperCase()})</span>
            <textarea
              class="textarea"
              rows="2"
              value={action.outcomeText}
              oninput={(e) =>
                patchAction(idx, { outcomeText: (e.currentTarget as HTMLTextAreaElement).value })}
            ></textarea>
          </label>

          <div class="action-sub-block">
            <span class="field-label">Choice Condition (optional)</span>
            <PredicateEditor
              predicate={action.condition}
              {statLabels}
              {axisLabels}
              {itemLabels}
              {firstStatId}
              {firstItemId}
              {firstFlagId}
              emptyHint="Always selectable."
              onChange={(next) => setActionCondition(idx, next)}
            />
          </div>

          <div class="action-sub-block">
            <span class="field-label">Effects</span>
            <EffectListEditor
              effects={action.effects}
              stats={data.stats}
              axes={data.axes}
              items={data.items}
              milestones={data.milestones}
              npcTemplates={data.npcTemplates}
              {knownFlags}
              datalistIdPrefix={`act-${idx}`}
              onChange={(next) => setActionEffects(idx, next)}
            />
          </div>
        </article>
      {/each}
    </div>
  </section>
</div>

<style>
  .editor-stack {
    display: flex;
    flex-direction: column;
    gap: 22px;
  }
  .edit-section {
    display: flex;
    flex-direction: column;
    gap: 9px;
  }
  .section-head-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }
  .section-title-pair {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .section-heading {
    font-size: 14px;
    font-weight: 700;
    color: var(--ink-primary);
  }
  .edit-surface {
    padding: 16px 18px;
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
    border-radius: var(--radius-md);
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .body-textarea {
    font-size: 14px;
    line-height: 1.62;
  }
  .grid-3 {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 12px;
  }
  .checkbox-row {
    display: flex;
    flex-wrap: wrap;
    gap: 18px;
    padding-top: 4px;
    border-top: 1px solid var(--border-subtle);
  }
  .check-item {
    display: inline-flex;
    align-items: flex-start;
    gap: 8px;
    cursor: pointer;
    font-size: 13px;
  }
  .check-item input[type="checkbox"] {
    margin-top: 3px;
    accent-color: var(--accent);
    width: 15px;
    height: 15px;
    flex-shrink: 0;
  }
  .check-item > span {
    display: flex;
    flex-direction: column;
    gap: 1px;
  }
  .media-edit-top {
    display: flex;
    align-items: flex-start;
    gap: 14px;
  }
  .scene-thumb-wrap {
    width: 66px;
    height: 66px;
    border-radius: var(--radius-sm);
    overflow: hidden;
    border: 1px solid var(--border-default);
    background: var(--bg-recessed);
    flex-shrink: 0;
    margin-top: 20px;
  }
  .scene-thumb {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .scene-thumb.pixelated {
    image-rendering: pixelated;
  }
  .media-fields {
    flex: 1;
    min-width: 0;
  }
  .npc-toggle-block {
    padding-top: 12px;
    border-top: 1px solid var(--border-subtle);
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .npc-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 10px;
  }
  .actions-edit-list {
    display: flex;
    flex-direction: column;
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
    border-radius: var(--radius-md);
    overflow: hidden;
  }
  .action-edit-block {
    padding: 16px 18px;
    border-bottom: 1px solid var(--border-subtle);
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .action-edit-block:last-child {
    border-bottom: none;
  }
  .action-edit-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }
  .action-head-left {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .action-index {
    width: 22px;
    height: 22px;
    border-radius: 50%;
    background: var(--bg-recessed);
    border: 1px solid var(--border-default);
    color: var(--ink-secondary);
    font-size: 11.5px;
    font-weight: 700;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .action-head-id {
    font-size: 12.5px;
    font-weight: 600;
    color: var(--ink-secondary);
  }
  .action-head-controls {
    display: flex;
    align-items: center;
    gap: 2px;
  }
  .remove-btn:hover:not(:disabled) {
    color: var(--danger);
  }
  .action-grid-top {
    display: grid;
    grid-template-columns: minmax(120px, 1fr) minmax(180px, 1.8fr) 92px minmax(110px, 1fr);
    gap: 10px;
  }
  .action-sub-block {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 10px 12px;
    background: var(--bg-ground);
    border: 1px solid var(--border-subtle);
    border-radius: var(--radius-sm);
  }

  @media (max-width: 900px) {
    .grid-3,
    .npc-grid {
      grid-template-columns: 1fr;
    }
    .media-edit-top {
      flex-direction: column;
    }
    .scene-thumb-wrap {
      margin-top: 0;
    }
    .action-grid-top {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .action-label-col {
      grid-column: 1 / -1;
    }
  }
</style>
