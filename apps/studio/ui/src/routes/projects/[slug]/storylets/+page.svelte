<script lang="ts">
import { page } from "$app/state";
import {
  ApiError,
  type StoryletLocaleUpdateInput,
  type StoryletsResponse,
  type StudioStoryletItem,
  connectStudioEvents,
  studioApi,
} from "$lib/api";
import DiagnosticsPanel from "$lib/components/DiagnosticsPanel.svelte";
import Icon from "$lib/components/Icon.svelte";
import PredicateView from "$lib/components/PredicateView.svelte";
import ProseText from "$lib/components/ProseText.svelte";
import StoryletEditorForm from "$lib/components/StoryletEditorForm.svelte";
import WorldMeridian from "$lib/components/WorldMeridian.svelte";
import { workspace } from "$lib/stores/workspace.svelte";
import { type PendingSwitchTarget, resolvePendingSwitchHistory } from "$lib/storylet-nav";
import { formatZodError } from "$lib/zod-errors";
import {
  type Effect,
  EntityIdSchema,
  type HarnessDiagnostic,
  type StoryletSource,
  StoryletSourceSchema,
  type WorldManifest,
} from "@zerostory/schema";

type SortMode = "chunk" | "priority_desc" | "visits_desc" | "visits_asc" | "id_asc";
type DetailTab = "inspect" | "edit" | "json";
type EntityFilter = { kind: "flag" | "item" | "bgTag"; id: string };

const slug = $derived(page.params.slug ?? "");

let loading = $state(true);
let refreshing = $state(false);
let errorMsg = $state("");
let statusMsg = $state("");
let statusOk = $state(true);
let conflictMsg = $state("");
let externalChangeNotice = $state(false);
let data = $state<StoryletsResponse | null>(null);
let sseConnected = $state(false);

let previewOriginBase = $state("");
let sceneAssets = $state<
  Record<string, { path: string; width: number; height: number; pixelated: boolean }>
>({});

let activeLocale = $state("");
let compareLocales = $state(false);
let detailTab = $state<DetailTab>("inspect");

let searchQuery = $state("");
let selectedChunk = $state("all");
let sortMode = $state<SortMode>("chunk");
let onlyBeats = $state(false);
let onlyGated = $state(false);
let onlyRepeatable = $state(false);
let onlyIssues = $state(false);
let onlyMissingI18n = $state(false);
let onlyUnvisited = $state(false);
let entityFilter = $state<EntityFilter | null>(null);

let selectedId = $state("");
let mobileShowingDetail = $state(false);
let navHistory = $state<string[]>([]);
let copiedKey = $state("");
let searchInputEl = $state<HTMLInputElement | null>(null);

// Editor state (source storylet JSON + secondary locale overlay)
let editDraft = $state<StoryletSource | null>(null);
let editSavedSnapshot = $state("");
let editJsonText = $state("");
let editEtag = $state<string | null>(null);
let saving = $state(false);
let deleting = $state(false);
let confirmDelete = $state(false);
let pendingSwitchTarget = $state<PendingSwitchTarget | null>(null);

// Secondary locale draft state
let localeDraft = $state<{
  lang: string;
  title: string;
  body: string;
  actions: Record<string, { label: string; outcomeText: string }>;
} | null>(null);
let localeSavedSnapshot = $state("");

// Create new storylet panel state
let creatingNew = $state(false);
let newChunkId = $state("");
let newStoryletId = $state("");
let newStoryletTitle = $state("");
let newStoryletBgTag = $state("");
let newStoryletBeat = $state(false);
let createError = $state("");

let loadedSlug = "";

const defaultLocale = $derived(data?.defaultLocale ?? "en");
const availableLocales = $derived(data?.locales ?? ["en"]);
const hasMultipleLocales = $derived(availableLocales.length > 1);
const editingSecondaryLocale = $derived(
  detailTab === "edit" && Boolean(activeLocale) && activeLocale !== defaultLocale,
);
const compareLocale = $derived.by(() => {
  if (!hasMultipleLocales) return "";
  if (activeLocale && activeLocale !== defaultLocale) return activeLocale;
  return availableLocales.find((l) => l !== defaultLocale) ?? "";
});

const statLabels = $derived.by(() => {
  const map: Record<string, string> = {};
  for (const st of data?.stats ?? []) map[st.id] = st.label;
  return map;
});

const axisLabels = $derived.by(() => {
  const map: Record<string, string> = {};
  for (const ax of data?.axes ?? []) map[ax.id] = ax.label;
  return map;
});

const itemLabels = $derived.by(() => {
  const map: Record<string, string> = {};
  for (const it of data?.items ?? []) map[it.id] = it.label;
  return map;
});

const milestoneLabels = $derived.by(() => {
  const map: Record<string, string> = {};
  for (const m of data?.milestones ?? []) map[m.id] = m.label;
  return map;
});

const knownFlags = $derived.by(() => Object.keys(data?.producerConsumerMap.flags ?? {}).sort());

const chunkById = $derived.by(() => {
  const map = new Map<string, StoryletsResponse["chunks"][number]>();
  for (const ch of data?.chunks ?? []) map.set(ch.id, ch);
  return map;
});

const storyletById = $derived.by(() => {
  const map = new Map<string, StudioStoryletItem>();
  for (const s of data?.storylets ?? []) map.set(s.id, s);
  return map;
});

const chunkOrderIndex = $derived.by(() => {
  const map = new Map<string, number>();
  (data?.chunks ?? []).forEach((ch, idx) => map.set(ch.id, idx));
  return map;
});

const selectedStorylet = $derived(selectedId ? (storyletById.get(selectedId) ?? null) : null);

function itemToSource(item: StudioStoryletItem): StoryletSource {
  return {
    id: item.id,
    bgTag: item.bgTag,
    ...(item.audioTag ? { audioTag: item.audioTag } : {}),
    ...(item.sfxTag ? { sfxTag: item.sfxTag } : {}),
    ...(item.condition ? { condition: structuredClone(item.condition) } : {}),
    ...(item.targetNpc ? { targetNpc: structuredClone(item.targetNpc) } : {}),
    isBeatCheckpoint: item.isBeatCheckpoint,
    priority: item.priority,
    weight: item.weight,
    cooldownTurns: item.cooldownTurns,
    repeatable: item.repeatable,
    title: item.title,
    body: item.body,
    actions: item.actions.map((a) => ({
      id: a.id,
      label: a.label,
      outcomeText: a.outcomeText,
      timeCost: a.timeCost,
      ...(a.sfxTag ? { sfxTag: a.sfxTag } : {}),
      ...(a.condition ? { condition: structuredClone(a.condition) } : {}),
      effects: structuredClone(a.effects),
    })),
  };
}

function buildLocaleDraftFor(item: StudioStoryletItem, lang: string) {
  const actions: Record<string, { label: string; outcomeText: string }> = {};
  for (const a of item.actions) {
    actions[a.id] = {
      label: a.translations[lang]?.label ?? "",
      outcomeText: a.translations[lang]?.outcomeText ?? "",
    };
  }
  return {
    lang,
    title: item.translations[lang]?.title ?? "",
    body: item.translations[lang]?.body ?? "",
    actions,
  };
}

function hydrateEditorFromStorylet(item: StudioStoryletItem | null): void {
  confirmDelete = false;
  conflictMsg = "";
  externalChangeNotice = false;
  if (!item) {
    editDraft = null;
    editSavedSnapshot = "";
    editJsonText = "";
    editEtag = null;
    localeDraft = null;
    localeSavedSnapshot = "";
    return;
  }
  const src = itemToSource(item);
  const serialized = JSON.stringify(src, null, 2);
  editDraft = src;
  editSavedSnapshot = serialized;
  editJsonText = item.rawJson?.trim() ? item.rawJson.trimEnd() : serialized;
  editEtag = item.etag;

  const lang = activeLocale || defaultLocale;
  if (lang !== defaultLocale) {
    const ld = buildLocaleDraftFor(item, lang);
    localeDraft = ld;
    localeSavedSnapshot = JSON.stringify(ld);
  } else {
    localeDraft = null;
    localeSavedSnapshot = "";
  }
}

const sourceDirty = $derived.by(() => {
  if (!editDraft || !editSavedSnapshot) return false;
  if (detailTab === "json") {
    const baseline = selectedStorylet?.rawJson?.trim()
      ? selectedStorylet.rawJson.trimEnd()
      : editSavedSnapshot;
    return editJsonText.trimEnd() !== baseline.trimEnd();
  }
  return JSON.stringify(editDraft, null, 2) !== editSavedSnapshot;
});

const localeDirty = $derived.by(() => {
  if (!localeDraft || !localeSavedSnapshot) return false;
  return JSON.stringify(localeDraft) !== localeSavedSnapshot;
});

const isDirty = $derived(editingSecondaryLocale ? localeDirty : sourceDirty);

function switchDetailTab(next: DetailTab): void {
  if (next === detailTab) return;
  errorMsg = "";
  statusMsg = "";

  if (detailTab === "json" && next !== "json") {
    if (sourceDirty) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(editJsonText);
      } catch (err) {
        errorMsg = `Invalid JSON — fix syntax before leaving Raw JSON: ${err instanceof Error ? err.message : String(err)}`;
        return;
      }
      const res = StoryletSourceSchema.safeParse(parsed);
      if (!res.success) {
        errorMsg = `Schema error — fix before leaving Raw JSON: ${formatZodError(res.error.issues)}`;
        return;
      }
      editDraft = structuredClone(res.data);
    }
  } else if (next === "json" && editDraft) {
    if (sourceDirty) {
      editJsonText = JSON.stringify(editDraft, null, 2);
    } else if (selectedStorylet?.rawJson?.trim()) {
      editJsonText = selectedStorylet.rawJson.trimEnd();
    } else {
      editJsonText = JSON.stringify(editDraft, null, 2);
    }
  }

  detailTab = next;
  if (next === "edit" && selectedStorylet && activeLocale && activeLocale !== defaultLocale) {
    if (!localeDraft || localeDraft.lang !== activeLocale) {
      const ld = buildLocaleDraftFor(selectedStorylet, activeLocale);
      localeDraft = ld;
      localeSavedSnapshot = JSON.stringify(ld);
    }
  }
}

function setActiveLocale(nextLoc: string): void {
  if (nextLoc === activeLocale) return;
  activeLocale = nextLoc;
  if (selectedStorylet && nextLoc !== defaultLocale) {
    const ld = buildLocaleDraftFor(selectedStorylet, nextLoc);
    localeDraft = ld;
    localeSavedSnapshot = JSON.stringify(ld);
  }
}

function revertEdits(): void {
  errorMsg = "";
  conflictMsg = "";
  if (editingSecondaryLocale && selectedStorylet) {
    const ld = buildLocaleDraftFor(selectedStorylet, activeLocale);
    localeDraft = ld;
    localeSavedSnapshot = JSON.stringify(ld);
    statusOk = true;
    statusMsg = `Reverted unsaved ${activeLocale.toUpperCase()} translation changes.`;
    return;
  }
  if (selectedStorylet) {
    hydrateEditorFromStorylet(selectedStorylet);
    statusOk = true;
    statusMsg = "Reverted unsaved changes.";
  }
}

async function handleSave(): Promise<boolean> {
  if (!slug || !selectedStorylet) return false;
  errorMsg = "";
  conflictMsg = "";
  statusMsg = "";

  // Secondary locale translation save
  if (editingSecondaryLocale && localeDraft) {
    saving = true;
    try {
      const input: StoryletLocaleUpdateInput = {
        title: localeDraft.title,
        body: localeDraft.body,
        actions: localeDraft.actions,
      };
      const res = await studioApi.saveStoryletLocale(
        slug,
        selectedStorylet.chunkId,
        selectedStorylet.id,
        localeDraft.lang,
        input,
      );
      data = res.payload;
      const updated = res.payload.storylets.find((s) => s.id === selectedStorylet.id) ?? null;
      hydrateEditorFromStorylet(updated);
      statusOk = true;
      statusMsg = `Saved ${localeDraft.lang.toUpperCase()} translation to ${res.file ?? "locale overlay"}.`;
      await workspace.refreshProjects();
      return true;
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
      return false;
    } finally {
      saving = false;
    }
  }

  // Source storylet JSON save
  if (!editEtag) {
    errorMsg = "Missing ETag for storylet file. Reload and try again.";
    return false;
  }
  let candidate: unknown;
  if (detailTab === "json") {
    try {
      candidate = JSON.parse(editJsonText);
    } catch (err) {
      errorMsg = `Invalid JSON: ${err instanceof Error ? err.message : String(err)}`;
      return false;
    }
  } else if (editDraft) {
    candidate = editDraft;
  } else {
    return false;
  }

  const parsed = StoryletSourceSchema.safeParse(candidate);
  if (!parsed.success) {
    errorMsg = `Validation failed: ${formatZodError(parsed.error.issues)}`;
    return false;
  }
  if (parsed.data.id !== selectedStorylet.id) {
    errorMsg = `Storylet id "${parsed.data.id}" must stay "${selectedStorylet.id}" to match ${selectedStorylet.file}.`;
    return false;
  }

  saving = true;
  try {
    const res = await studioApi.saveStorylet(
      slug,
      selectedStorylet.chunkId,
      selectedStorylet.id,
      parsed.data,
      editEtag,
    );
    data = res.payload;
    const updated = res.payload.storylets.find((s) => s.id === selectedStorylet.id) ?? null;
    hydrateEditorFromStorylet(updated);
    const storyletDiags = res.payload.diagnostics.filter(
      (d) => d.storyletId === selectedStorylet.id || d.file === selectedStorylet.file,
    );
    const errs = storyletDiags.filter((d) => d.severity === "error").length;
    const warns = storyletDiags.filter((d) => d.severity === "warning").length;
    statusOk = errs === 0;
    statusMsg = `Saved ${selectedStorylet.file} (${errs} error${errs === 1 ? "" : "s"}, ${warns} warning${warns === 1 ? "" : "s"}).`;
    await workspace.refreshProjects();
    return true;
  } catch (err) {
    if (err instanceof ApiError && err.status === 412) {
      conflictMsg = `${selectedStorylet.file} changed on disk since you loaded it (412 Precondition Failed). Reload to inspect the latest file.`;
    } else {
      errorMsg = err instanceof Error ? err.message : String(err);
    }
    return false;
  } finally {
    saving = false;
  }
}

async function handleDeleteStorylet(): Promise<void> {
  if (!slug || !selectedStorylet || !editEtag) return;
  deleting = true;
  errorMsg = "";
  conflictMsg = "";
  statusMsg = "";
  const deletedFile = selectedStorylet.file;
  const deletedId = selectedStorylet.id;
  try {
    const res = await studioApi.deleteStorylet(
      slug,
      selectedStorylet.chunkId,
      selectedStorylet.id,
      editEtag,
    );
    data = res.payload;
    confirmDelete = false;
    navHistory = navHistory.filter((id) => id !== deletedId);
    const nextItem = res.payload.storylets[0] ?? null;
    selectedId = nextItem?.id ?? "";
    hydrateEditorFromStorylet(nextItem);
    detailTab = "inspect";
    statusOk = true;
    statusMsg = `Deleted ${deletedFile}.`;
    await workspace.refreshProjects();
  } catch (err) {
    if (err instanceof ApiError && err.status === 412) {
      conflictMsg = `${deletedFile} changed on disk before delete (412). Reload first.`;
    } else {
      errorMsg = err instanceof Error ? err.message : String(err);
    }
  } finally {
    deleting = false;
  }
}

function openCreateForm(): void {
  if (!data) return;
  creatingNew = true;
  createError = "";
  confirmDelete = false;
  newChunkId =
    selectedChunk !== "all"
      ? selectedChunk
      : (selectedStorylet?.chunkId ?? data.chunks[0]?.id ?? "global");
  newStoryletId = "";
  newStoryletTitle = "";
  newStoryletBgTag = selectedStorylet?.bgTag ?? data.knownBgTags[0] ?? "scene_default";
  newStoryletBeat = false;
  mobileShowingDetail = true;
}

async function handleCreateStorylet(e: SubmitEvent): Promise<void> {
  e.preventDefault();
  if (!slug || !data) return;
  createError = "";
  const id = newStoryletId.trim();
  const title = newStoryletTitle.trim();
  const bgTag = newStoryletBgTag.trim();
  const chunkId = newChunkId.trim();

  if (!EntityIdSchema.safeParse(id).success) {
    createError = "ID must be a valid snake_case/kebab-case identifier (letters, digits, _ or -).";
    return;
  }
  if (data.storylets.some((s) => s.id === id)) {
    createError = `Storylet "${id}" already exists in this world.`;
    return;
  }
  if (!title) {
    createError = "Title is required.";
    return;
  }
  if (!EntityIdSchema.safeParse(bgTag).success) {
    createError = "bgTag must be a valid identifier (e.g. rocky_base).";
    return;
  }

  const starter: StoryletSource = {
    id,
    bgTag,
    isBeatCheckpoint: newStoryletBeat,
    priority: 0,
    weight: 1,
    cooldownTurns: 0,
    repeatable: false,
    title,
    body: "Write the opening scene narration here.",
    actions: [
      {
        id: "continue",
        label: "Continue",
        outcomeText: "Describe the outcome of this choice.",
        timeCost: 1,
        effects: [],
      },
    ],
  };

  saving = true;
  try {
    const res = await studioApi.createStorylet(slug, chunkId, starter);
    data = res.payload;
    creatingNew = false;
    selectedId = id;
    const created = res.payload.storylets.find((s) => s.id === id) ?? null;
    hydrateEditorFromStorylet(created);
    detailTab = "edit";
    activeLocale = res.payload.defaultLocale;
    statusOk = true;
    statusMsg = `Created storylets/${chunkId}/${id}.json.`;
    await workspace.refreshProjects();
  } catch (err) {
    createError = err instanceof Error ? err.message : String(err);
  } finally {
    saving = false;
  }
}

function localizedTitle(s: StudioStoryletItem, lang: string): string {
  const t = s.translations[lang]?.title;
  return t?.trim() ? t : s.title;
}

function localizedBody(s: StudioStoryletItem, lang: string): string {
  const t = s.translations[lang]?.body;
  return t !== undefined ? t : lang === defaultLocale ? s.body : "";
}

function storyletMatchesEntity(s: StudioStoryletItem, filter: EntityFilter): boolean {
  if (filter.kind === "bgTag") return s.bgTag === filter.id;
  if (filter.kind === "flag") {
    return (
      s.refs.flagsRead.includes(filter.id) ||
      s.refs.flagsWritten.includes(filter.id) ||
      s.refs.flagsCleared.includes(filter.id)
    );
  }
  return (
    s.refs.itemsRead.includes(filter.id) ||
    s.refs.itemsAdded.includes(filter.id) ||
    s.refs.itemsRemoved.includes(filter.id)
  );
}

const totalBeats = $derived((data?.storylets ?? []).filter((s) => s.isBeatCheckpoint).length);
const totalWithIssues = $derived(
  (data?.storylets ?? []).filter(
    (s) => s.diagnosticCounts.errors > 0 || s.diagnosticCounts.warnings > 0,
  ).length,
);
const totalMissingI18n = $derived(
  (data?.storylets ?? []).filter((s) => s.missingLocales.length > 0).length,
);
const totalUnvisited = $derived((data?.storylets ?? []).filter((s) => s.visits === 0).length);

const hasActiveFilters = $derived(
  Boolean(
    searchQuery.trim() ||
      selectedChunk !== "all" ||
      onlyBeats ||
      onlyGated ||
      onlyRepeatable ||
      onlyIssues ||
      onlyMissingI18n ||
      onlyUnvisited ||
      entityFilter,
  ),
);

const filteredStorylets = $derived.by(() => {
  const all = data?.storylets ?? [];
  const q = searchQuery.trim().toLowerCase();

  const matches = all.filter((s) => {
    if (selectedChunk !== "all" && s.chunkId !== selectedChunk) return false;
    if (onlyBeats && !s.isBeatCheckpoint) return false;
    if (onlyGated && !s.condition) return false;
    if (onlyRepeatable && !s.repeatable) return false;
    if (onlyIssues && s.diagnosticCounts.errors === 0 && s.diagnosticCounts.warnings === 0) {
      return false;
    }
    if (onlyMissingI18n && s.missingLocales.length === 0) return false;
    if (onlyUnvisited && s.visits !== 0) return false;
    if (entityFilter && !storyletMatchesEntity(s, entityFilter)) return false;

    if (!q) return true;
    if (s.id.toLowerCase().includes(q)) return true;
    if (s.title.toLowerCase().includes(q)) return true;
    if (s.body.toLowerCase().includes(q)) return true;
    if (s.bgTag.toLowerCase().includes(q)) return true;
    if (s.chunkId.toLowerCase().includes(q)) return true;
    for (const loc of Object.values(s.translations)) {
      if (loc.title?.toLowerCase().includes(q) || loc.body?.toLowerCase().includes(q)) return true;
    }
    for (const act of s.actions) {
      if (act.id.toLowerCase().includes(q) || act.label.toLowerCase().includes(q)) return true;
      for (const aloc of Object.values(act.translations)) {
        if (aloc.label?.toLowerCase().includes(q)) return true;
      }
    }
    const refMatch = [
      ...s.refs.flagsRead,
      ...s.refs.flagsWritten,
      ...s.refs.flagsCleared,
      ...s.refs.itemsRead,
      ...s.refs.itemsAdded,
      ...s.refs.itemsRemoved,
      ...s.refs.milestones,
    ].some((r) => r.toLowerCase().includes(q));
    return refMatch;
  });

  if (sortMode === "chunk") return matches;
  return [...matches].sort((a, b) => {
    if (sortMode === "priority_desc") {
      if (b.priority !== a.priority) return b.priority - a.priority;
      return a.id.localeCompare(b.id);
    }
    if (sortMode === "visits_desc") {
      return (b.visits ?? -1) - (a.visits ?? -1) || a.id.localeCompare(b.id);
    }
    if (sortMode === "visits_asc") {
      return (
        (a.visits ?? Number.MAX_SAFE_INTEGER) - (b.visits ?? Number.MAX_SAFE_INTEGER) ||
        a.id.localeCompare(b.id)
      );
    }
    return a.id.localeCompare(b.id);
  });
});

const groupedStorylets = $derived.by(() => {
  if (sortMode !== "chunk") {
    return [{ chunkId: "__flat__", items: filteredStorylets }];
  }
  const map = new Map<string, StudioStoryletItem[]>();
  for (const s of filteredStorylets) {
    const arr = map.get(s.chunkId);
    if (arr) arr.push(s);
    else map.set(s.chunkId, [s]);
  }
  return [...map.entries()]
    .sort((a, b) => (chunkOrderIndex.get(a[0]) ?? 999) - (chunkOrderIndex.get(b[0]) ?? 999))
    .map(([chunkId, items]) => ({ chunkId, items }));
});

const selectedDiagnostics = $derived.by((): HarnessDiagnostic[] => {
  if (!selectedStorylet || !data) return [];
  return data.diagnostics.filter(
    (d) =>
      d.storyletId === selectedStorylet.id ||
      d.file === selectedStorylet.file ||
      d.entityId === selectedStorylet.id,
  );
});

const globalLoadErrors = $derived.by((): HarnessDiagnostic[] => {
  if (!data) return [];
  return data.diagnostics.filter(
    (d) =>
      d.severity === "error" &&
      (d.code === "WORLD_LOAD_ERROR" ||
        d.code === "STORYLET_PARSE_ERROR" ||
        d.code === "INVALID_STORYLET_SOURCE" ||
        d.code === "STORYLET_ID_FILENAME_MISMATCH" ||
        d.code === "UNDECLARED_CHUNK_FOLDER"),
  );
});

const activeBgTag = $derived(
  detailTab === "edit" && editDraft ? editDraft.bgTag : (selectedStorylet?.bgTag ?? ""),
);

const selectedSceneThumb = $derived.by(() => {
  if (!activeBgTag || !previewOriginBase) return null;
  const asset = sceneAssets[activeBgTag];
  if (!asset) return null;
  return {
    src: `${previewOriginBase}/${asset.path.replace(/^\/+/, "")}`,
    width: asset.width,
    height: asset.height,
    pixelated: asset.pixelated,
  };
});

interface NarrativeLinkRow {
  kind: "flag" | "item";
  id: string;
  role: "read" | "write" | "both";
  producers: string[];
  consumers: string[];
}

const narrativeLinks = $derived.by((): NarrativeLinkRow[] => {
  if (!selectedStorylet || !data) return [];
  const rows: NarrativeLinkRow[] = [];
  const pc = data.producerConsumerMap;

  const allFlags = new Set([
    ...selectedStorylet.refs.flagsRead,
    ...selectedStorylet.refs.flagsWritten,
    ...selectedStorylet.refs.flagsCleared,
  ]);
  for (const flag of [...allFlags].sort()) {
    const reads = selectedStorylet.refs.flagsRead.includes(flag);
    const writes =
      selectedStorylet.refs.flagsWritten.includes(flag) ||
      selectedStorylet.refs.flagsCleared.includes(flag);
    const entry = pc.flags[flag];
    rows.push({
      kind: "flag",
      id: flag,
      role: reads && writes ? "both" : writes ? "write" : "read",
      producers: (entry?.producers ?? []).filter((p) => p !== selectedStorylet.id),
      consumers: (entry?.consumers ?? []).filter((c) => c !== selectedStorylet.id),
    });
  }

  const allItems = new Set([
    ...selectedStorylet.refs.itemsRead,
    ...selectedStorylet.refs.itemsAdded,
    ...selectedStorylet.refs.itemsRemoved,
  ]);
  for (const item of [...allItems].sort()) {
    const reads = selectedStorylet.refs.itemsRead.includes(item);
    const writes =
      selectedStorylet.refs.itemsAdded.includes(item) ||
      selectedStorylet.refs.itemsRemoved.includes(item);
    const entry = pc.items[item];
    rows.push({
      kind: "item",
      id: item,
      role: reads && writes ? "both" : writes ? "write" : "read",
      producers: (entry?.producers ?? []).filter((p) => p !== selectedStorylet.id),
      consumers: (entry?.consumers ?? []).filter((c) => c !== selectedStorylet.id),
    });
  }

  return rows;
});

function formatEffect(e: Effect): {
  label: string;
  tone: "neutral" | "pos" | "neg" | "accent";
  clickable?: { kind: "flag" | "item"; id: string };
} {
  switch (e.op) {
    case "stat_delta": {
      const name = statLabels[e.stat] ?? e.stat;
      const sign = e.delta > 0 ? "+" : "";
      return { label: `${name} ${sign}${e.delta}`, tone: e.delta >= 0 ? "pos" : "neg" };
    }
    case "stat_delta_random": {
      const name = statLabels[e.stat] ?? e.stat;
      const minSign = e.min > 0 ? "+" : "";
      const maxSign = e.max > 0 ? "+" : "";
      return {
        label: `${name} ${minSign}${e.min}..${maxSign}${e.max}`,
        tone: e.min >= 0 ? "pos" : e.max <= 0 ? "neg" : "neutral",
      };
    }
    case "stat_set": {
      const name = statLabels[e.stat] ?? e.stat;
      return { label: `${name} = ${e.value}`, tone: "neutral" };
    }
    case "axis_delta": {
      const name = axisLabels[e.axis] ?? e.axis;
      const sign = e.delta > 0 ? "+" : "";
      return { label: `${name} ${sign}${e.delta}`, tone: "neutral" };
    }
    case "set_flag":
      return { label: `+flag ${e.flag}`, tone: "accent", clickable: { kind: "flag", id: e.flag } };
    case "clear_flag":
      return { label: `-flag ${e.flag}`, tone: "neg", clickable: { kind: "flag", id: e.flag } };
    case "add_item": {
      const name = itemLabels[e.item] ?? e.item;
      return {
        label: `+${e.qty ?? 1} ${name}`,
        tone: "pos",
        clickable: { kind: "item", id: e.item },
      };
    }
    case "remove_item": {
      const name = itemLabels[e.item] ?? e.item;
      return {
        label: `-${e.qty ?? 1} ${name}`,
        tone: "neg",
        clickable: { kind: "item", id: e.item },
      };
    }
    case "add_milestone": {
      const name = milestoneLabels[e.milestoneId] ?? e.milestoneId;
      return { label: `Milestone: ${name}`, tone: "accent" };
    }
    case "advance_phase":
      return { label: `Phase +${e.delta}`, tone: "neutral" };
    case "age_delta":
      return { label: `Age ${e.delta >= 0 ? "+" : ""}${e.delta}`, tone: "neutral" };
    case "npc_delta":
      return {
        label: `NPC ${e.target} ${e.affinityDelta >= 0 ? "+" : ""}${e.affinityDelta}`,
        tone: e.affinityDelta >= 0 ? "pos" : "neg",
      };
    case "npc_spawn":
      return {
        label: `Spawn ${e.templateId}${e.initialAffinity !== undefined ? ` (${e.initialAffinity})` : ""}`,
        tone: "accent",
      };
    case "npc_status":
      return { label: `NPC ${e.target} → ${e.status}`, tone: "neutral" };
  }
}

function commitSelectStorylet(id: string, recordHistory = false): void {
  creatingNew = false;
  pendingSwitchTarget = null;
  errorMsg = "";
  statusMsg = "";
  if (recordHistory && selectedId && selectedId !== id) {
    navHistory = [...navHistory.slice(-19), selectedId];
  }
  selectedId = id;
  mobileShowingDetail = true;
  hydrateEditorFromStorylet(storyletById.get(id) ?? null);
}

function selectStorylet(id: string, recordHistory = false): void {
  if (id === selectedId && !creatingNew) {
    mobileShowingDetail = true;
    return;
  }
  if (isDirty) {
    pendingSwitchTarget = { id, recordHistory, popHistory: false };
    return;
  }
  commitSelectStorylet(id, recordHistory);
}

async function saveAndSwitch(): Promise<void> {
  const target = pendingSwitchTarget;
  if (!target) return;
  const ok = await handleSave();
  if (ok) {
    navHistory = resolvePendingSwitchHistory(navHistory, target);
    commitSelectStorylet(target.id, target.recordHistory);
  }
}

function discardAndSwitch(): void {
  const target = pendingSwitchTarget;
  if (!target) return;
  navHistory = resolvePendingSwitchHistory(navHistory, target);
  commitSelectStorylet(target.id, target.recordHistory);
}

function goBackHistory(): void {
  const prev = navHistory[navHistory.length - 1];
  if (!prev) return;
  if (isDirty) {
    pendingSwitchTarget = { id: prev, recordHistory: false, popHistory: true };
    return;
  }
  navHistory = navHistory.slice(0, -1);
  commitSelectStorylet(prev, false);
}

function applyEntityFilter(kind: "flag" | "item" | "bgTag", id: string): void {
  if (entityFilter?.kind === kind && entityFilter.id === id) {
    entityFilter = null;
  } else {
    entityFilter = { kind, id };
    mobileShowingDetail = false;
  }
}

function clearAllFilters(): void {
  searchQuery = "";
  selectedChunk = "all";
  onlyBeats = false;
  onlyGated = false;
  onlyRepeatable = false;
  onlyIssues = false;
  onlyMissingI18n = false;
  onlyUnvisited = false;
  entityFilter = null;
}

async function copyText(key: string, value: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(value);
    copiedKey = key;
    setTimeout(() => {
      if (copiedKey === key) copiedKey = "";
    }, 1500);
  } catch {
    // Ignore clipboard failure in restricted contexts
  }
}

function handleListKeydown(e: KeyboardEvent): void {
  if (filteredStorylets.length === 0) return;
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
  e.preventDefault();
  const idx = filteredStorylets.findIndex((s) => s.id === selectedId);
  const nextIdx =
    e.key === "ArrowDown"
      ? Math.min(filteredStorylets.length - 1, idx + 1)
      : Math.max(0, idx <= 0 ? 0 : idx - 1);
  const next = filteredStorylets[nextIdx];
  if (next) {
    selectStorylet(next.id, false);
  }
}

function handleGlobalKeydown(e: KeyboardEvent): void {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
    if (detailTab === "edit" || detailTab === "json") {
      e.preventDefault();
      if (isDirty && !saving) void handleSave();
    }
    return;
  }
  if (
    e.key === "/" &&
    !e.metaKey &&
    !e.ctrlKey &&
    !e.altKey &&
    !(e.target instanceof HTMLInputElement) &&
    !(e.target instanceof HTMLTextAreaElement) &&
    !(e.target instanceof HTMLSelectElement)
  ) {
    e.preventDefault();
    searchInputEl?.focus();
  }
}

async function loadSceneManifest(): Promise<void> {
  if (!slug) return;
  try {
    const urls = await studioApi.getPreviewUrls(slug);
    const manifestRes = await fetch(urls.manifestUrl);
    if (!manifestRes.ok) {
      sceneAssets = {};
      previewOriginBase = "";
      return;
    }
    const manifest = (await manifestRes.json()) as WorldManifest;
    const base = urls.manifestUrl.replace(/\/manifest\.json$/, "");
    const nextAssets: Record<
      string,
      { path: string; width: number; height: number; pixelated: boolean }
    > = {};
    for (const [tag, asset] of Object.entries(manifest.assets)) {
      if (asset.kind === "image") {
        nextAssets[tag] = {
          path: asset.path,
          width: asset.width,
          height: asset.height,
          pixelated: Boolean(asset.pixelated),
        };
      }
    }
    previewOriginBase = base;
    sceneAssets = nextAssets;
  } catch {
    sceneAssets = {};
    previewOriginBase = "";
  }
}

async function loadStorylets(silent = false, forceHydrate = false): Promise<void> {
  if (!slug) return;
  if (silent) refreshing = true;
  else loading = true;
  errorMsg = "";
  try {
    const res = await studioApi.getStorylets(slug);
    data = res;
    if (!activeLocale || !res.locales.includes(activeLocale)) {
      activeLocale = res.defaultLocale;
    }
    const queryId = page.url.searchParams.get("id");
    let nextSelected = selectedId;
    if (!nextSelected || !res.storylets.some((s) => s.id === nextSelected)) {
      if (queryId && res.storylets.some((s) => s.id === queryId)) {
        nextSelected = queryId;
      } else {
        nextSelected = res.storylets[0]?.id ?? "";
      }
    }
    selectedId = nextSelected;
    const item = res.storylets.find((s) => s.id === nextSelected) ?? null;
    if (forceHydrate || !isDirty) {
      hydrateEditorFromStorylet(item);
    } else {
      externalChangeNotice = true;
    }
    void loadSceneManifest();
  } catch (err) {
    errorMsg = err instanceof Error ? err.message : String(err);
  } finally {
    loading = false;
    refreshing = false;
  }
}

$effect(() => {
  if (!slug) return;
  if (loadedSlug !== slug) {
    loadedSlug = slug;
    selectedId = "";
    navHistory = [];
    clearAllFilters();
    activeLocale = "";
    compareLocales = false;
    detailTab = "inspect";
    creatingNew = false;
    mobileShowingDetail = false;
    statusMsg = "";
    conflictMsg = "";
    void loadStorylets(false, true);
  }
});

$effect(() => {
  if (!slug) return;
  return connectStudioEvents(
    slug,
    (ev) => {
      if (
        ev.type === "source_changed" ||
        ev.type === "simulation_completed" ||
        ev.type === "build_completed"
      ) {
        if (isDirty) {
          externalChangeNotice = true;
        } else {
          void loadStorylets(true, true);
        }
        void workspace.refreshProjects();
      }
    },
    (connected) => {
      sseConnected = connected;
    },
  );
});

const visitShareText = $derived.by(() => {
  if (!selectedStorylet || selectedStorylet.visits === null || !data?.reportSummary) return "";
  const totalRuns = Math.max(1, data.reportSummary.totalRuns);
  if (selectedStorylet.visits > totalRuns) {
    const avgPerRun = selectedStorylet.visits / totalRuns;
    return `${avgPerRun.toFixed(1)}× / run`;
  }
  const pct = (selectedStorylet.visits / totalRuns) * 100;
  return `${pct < 1 && pct > 0 ? pct.toFixed(1) : Math.round(pct)}% of runs`;
});

const inspectCliCmd = $derived(
  selectedStorylet && data ? `zerostory inspect "${data.worldDir}" ${selectedStorylet.id}` : "",
);
</script>

<svelte:window onkeydown={handleGlobalKeydown} />

<WorldMeridian
  {slug}
  activeStage="storylets"
  subtitle="Browse and edit narrative storylets, rules, choices, and translations"
>
  {#snippet actions()}
    {#if hasMultipleLocales}
      <div class="segmented" role="group" aria-label="Active locale">
        {#each availableLocales as loc}
          <button
            type="button"
            class:active={activeLocale === loc}
            onclick={() => setActiveLocale(loc)}
          >
            {loc.toUpperCase()}
          </button>
        {/each}
      </div>
    {/if}
    <span
      class="sse-pill"
      class:connected={sseConnected}
      title={sseConnected ? "Live file sync active" : "Reconnecting file watcher"}
    >
      <span class="sse-dot"></span>
      <span>{sseConnected ? "Live" : "Sync"}</span>
    </span>
    <button
      type="button"
      class="btn"
      disabled={loading || refreshing}
      onclick={() => loadStorylets(true, true)}
    >
      <Icon name="refresh" size={14} />
      <span>{refreshing ? "Refreshing..." : "Refresh"}</span>
    </button>
  {/snippet}
</WorldMeridian>

<div class="storylets-page">
  {#if errorMsg}
    <div class="top-alert">
      <div class="banner banner-danger" role="alert">
        <span>{errorMsg}</span>
        <button type="button" class="btn btn-sm" onclick={() => (errorMsg = "")}>Dismiss</button>
      </div>
    </div>
  {/if}

  {#if statusMsg}
    <div class="top-alert">
      <div
        class="banner"
        class:banner-success={statusOk}
        class:banner-warning={!statusOk}
        role="status"
      >
        <span>{statusMsg}</span>
        <button type="button" class="btn btn-sm" onclick={() => (statusMsg = "")}>Dismiss</button>
      </div>
    </div>
  {/if}

  {#if conflictMsg}
    <div class="top-alert">
      <div class="banner banner-warning" role="alert">
        <span>{conflictMsg}</span>
        <button type="button" class="btn btn-sm" onclick={() => loadStorylets(true, true)}>
          Reload from disk
        </button>
      </div>
    </div>
  {/if}

  {#if externalChangeNotice && !conflictMsg}
    <div class="top-alert">
      <div class="banner banner-warning" role="status">
        <span>Storylet files changed on disk while you have unsaved edits.</span>
        <button type="button" class="btn btn-sm" onclick={() => loadStorylets(true, true)}>
          Reload from disk
        </button>
      </div>
    </div>
  {/if}

  {#if pendingSwitchTarget}
    <div class="top-alert">
      <div class="banner banner-warning" role="alert">
        <span>
          You have unsaved edits on <code class="mono">{selectedId}</code> before switching to
          <code class="mono">{pendingSwitchTarget.id}</code>.
        </span>
        <div class="banner-actions">
          <button type="button" class="btn btn-sm btn-primary" disabled={saving} onclick={saveAndSwitch}>
            Save & Switch
          </button>
          <button type="button" class="btn btn-sm" onclick={discardAndSwitch}>
            Discard & Switch
          </button>
          <button type="button" class="btn btn-sm btn-ghost" onclick={() => (pendingSwitchTarget = null)}>
            Stay
          </button>
        </div>
      </div>
    </div>
  {/if}

  {#if globalLoadErrors.length > 0}
    <div class="top-alert">
      <DiagnosticsPanel
        diagnostics={globalLoadErrors}
        title="Source File Load Errors"
        subtitle="Broken storylets are omitted from the index until valid JSON is saved on disk"
      />
    </div>
  {/if}

  {#if loading && !data}
    <div class="workbench loading-grid" aria-busy="true" aria-label="Loading storylets">
      <aside class="index-pane">
        <div class="index-controls">
          <div class="skeleton" style="height: 34px; width: 100%;"></div>
          <div class="skeleton" style="height: 28px; width: 72%;"></div>
        </div>
        <div class="skeleton-rows">
          {#each [1, 2, 3, 4, 5, 6] as _}
            <div class="skeleton" style="height: 54px; width: 100%;"></div>
          {/each}
        </div>
      </aside>
      <section class="detail-pane">
        <div class="detail-inner">
          <div class="skeleton" style="height: 28px; width: 46%;"></div>
          <div class="skeleton" style="height: 16px; width: 32%; margin-top: 8px;"></div>
          <div class="skeleton" style="height: 76px; width: 100%; margin-top: 20px;"></div>
          <div class="skeleton" style="height: 120px; width: 100%; margin-top: 16px;"></div>
        </div>
      </section>
    </div>
  {:else if data && data.storylets.length === 0 && !creatingNew}
    <div class="empty-wrap">
      <section class="panel empty-panel">
        <Icon name="book" size={30} />
        <h2>No storylets found in this world</h2>
        <p>
          Create your first storylet directly in Studio or add JSON files under
          <code class="mono">storylets/&lt;chunkId&gt;/&lt;id&gt;.json</code>.
        </p>
        <div class="empty-actions">
          <button type="button" class="btn btn-primary" onclick={openCreateForm}>
            <Icon name="plus" size={14} />
            <span>New Storylet</span>
          </button>
          <a class="btn" href="/projects/{slug}/recipe">Open World Config</a>
        </div>
      </section>
    </div>
  {:else if data}
    <div class="workbench" class:mobile-detail={mobileShowingDetail}>
      <!-- LEFT PANE: STORYLET INDEX -->
      <aside class="index-pane" aria-label="Storylet index">
        <div class="index-controls">
          <div class="search-row">
            <div class="search-box">
              <span class="search-icon"><Icon name="search" size={14} /></span>
              <input
                bind:this={searchInputEl}
                type="search"
                class="input search-input"
                placeholder="Search id, title, prose, flag..."
                aria-label="Search storylets"
                bind:value={searchQuery}
              />
              {#if searchQuery}
                <button
                  type="button"
                  class="search-clear"
                  aria-label="Clear search"
                  onclick={() => (searchQuery = "")}
                >
                  <Icon name="close" size={13} />
                </button>
              {:else}
                <kbd class="search-kbd mono" aria-hidden="true">/</kbd>
              {/if}
            </div>
            <button
              type="button"
              class="btn btn-sm btn-primary new-btn"
              title="Create new storylet"
              onclick={openCreateForm}
            >
              <Icon name="plus" size={13} />
              <span>New</span>
            </button>
          </div>

          <div class="select-row">
            <select
              class="select compact-select"
              aria-label="Filter by chunk"
              bind:value={selectedChunk}
            >
              <option value="all">All chunks ({data.storylets.length})</option>
              {#each data.chunks as ch}
                <option value={ch.id}>{ch.id} ({ch.storyletCount})</option>
              {/each}
            </select>

            <select
              class="select compact-select sort-select"
              aria-label="Sort storylets"
              bind:value={sortMode}
            >
              <option value="chunk">Chunk order</option>
              <option value="priority_desc">Priority ↓</option>
              {#if data.reportSummary}
                <option value="visits_desc">Visits ↓</option>
                <option value="visits_asc">Visits ↑</option>
              {/if}
              <option value="id_asc">ID A–Z</option>
            </select>
          </div>

          <div class="filter-chips" role="group" aria-label="Quick filters">
            <button
              type="button"
              class="chip"
              class:active={onlyBeats}
              aria-pressed={onlyBeats}
              onclick={() => (onlyBeats = !onlyBeats)}
            >
              Beats <span class="tabular">{totalBeats}</span>
            </button>
            <button
              type="button"
              class="chip"
              class:active={onlyGated}
              aria-pressed={onlyGated}
              onclick={() => (onlyGated = !onlyGated)}
            >
              Gated
            </button>
            <button
              type="button"
              class="chip"
              class:active={onlyRepeatable}
              aria-pressed={onlyRepeatable}
              onclick={() => (onlyRepeatable = !onlyRepeatable)}
            >
              Repeatable
            </button>
            {#if data.reportSummary && totalUnvisited > 0}
              <button
                type="button"
                class="chip"
                class:active={onlyUnvisited}
                aria-pressed={onlyUnvisited}
                onclick={() => (onlyUnvisited = !onlyUnvisited)}
              >
                0 visits <span class="tabular">{totalUnvisited}</span>
              </button>
            {/if}
            {#if hasMultipleLocales && totalMissingI18n > 0}
              <button
                type="button"
                class="chip chip-warn"
                class:active={onlyMissingI18n}
                aria-pressed={onlyMissingI18n}
                onclick={() => (onlyMissingI18n = !onlyMissingI18n)}
              >
                Missing i18n <span class="tabular">{totalMissingI18n}</span>
              </button>
            {/if}
            {#if totalWithIssues > 0}
              <button
                type="button"
                class="chip chip-danger"
                class:active={onlyIssues}
                aria-pressed={onlyIssues}
                onclick={() => (onlyIssues = !onlyIssues)}
              >
                Issues <span class="tabular">{totalWithIssues}</span>
              </button>
            {/if}
          </div>

          {#if entityFilter}
            <div class="active-entity-filter">
              <span class="mono">{entityFilter.kind}: {entityFilter.id}</span>
              <button
                type="button"
                class="entity-clear"
                aria-label="Clear entity filter"
                onclick={() => (entityFilter = null)}
              >
                <Icon name="close" size={12} />
              </button>
            </div>
          {/if}

          <div class="index-meta">
            <span class="tabular">
              Showing {filteredStorylets.length} of {data.storylets.length}
            </span>
            {#if hasActiveFilters}
              <button type="button" class="link-reset" onclick={clearAllFilters}>
                Clear filters
              </button>
            {/if}
          </div>
        </div>

        <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
        <div
          class="index-list"
          role="listbox"
          aria-label="Storylets"
          tabindex="0"
          onkeydown={handleListKeydown}
        >
          {#if filteredStorylets.length === 0}
            <div class="index-empty">
              <p>No storylets match the current filters.</p>
              <button type="button" class="btn btn-sm" onclick={clearAllFilters}>
                Reset filters
              </button>
            </div>
          {:else}
            {#each groupedStorylets as group}
              {#if group.chunkId !== "__flat__"}
                <div class="chunk-divider">
                  <span class="chunk-divider-id mono">{group.chunkId}</span>
                  <span class="chunk-divider-count tabular">{group.items.length}</span>
                </div>
              {/if}
              {#each group.items as item}
                {@const isSelected = !creatingNew && item.id === selectedId}
                {@const displayTitle = localizedTitle(item, activeLocale || defaultLocale)}
                {@const missingActiveLocale =
                  activeLocale &&
                  activeLocale !== defaultLocale &&
                  item.missingLocales.includes(activeLocale)}
                <button
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  class="storylet-row"
                  class:selected={isSelected}
                  onclick={() => selectStorylet(item.id)}
                >
                  <div class="row-top">
                    <span class="row-title" title={displayTitle}>{displayTitle}</span>
                    <span class="row-indicators">
                      {#if item.isBeatCheckpoint}
                        <span class="mini-tag mini-beat" title="Beat checkpoint">BEAT</span>
                      {/if}
                      {#if item.diagnosticCounts.errors > 0}
                        <span
                          class="status-dot dot-danger"
                          title="{item.diagnosticCounts.errors} validation error(s)"
                        ></span>
                      {:else if item.diagnosticCounts.warnings > 0}
                        <span
                          class="status-dot dot-warn"
                          title="{item.diagnosticCounts.warnings} validation warning(s)"
                        ></span>
                      {/if}
                      {#if item.visits !== null}
                        <span
                          class="row-visits mono tabular"
                          class:unvisited={item.visits === 0}
                          title="{item.visits} simulation visits"
                        >
                          {item.visits}
                        </span>
                      {/if}
                    </span>
                  </div>
                  <div class="row-sub">
                    <span class="mono row-id">{item.id}</span>
                    <span class="row-sep" aria-hidden="true">·</span>
                    <span class="tabular"
                      >{item.actions.length} choice{item.actions.length === 1 ? "" : "s"}</span
                    >
                    {#if item.priority !== 0}
                      <span class="row-sep" aria-hidden="true">·</span>
                      <span class="mono tabular">P{item.priority}</span>
                    {/if}
                    {#if item.condition}
                      <span class="row-sep" aria-hidden="true">·</span>
                      <span>gated</span>
                    {/if}
                    {#if missingActiveLocale}
                      <span class="row-sep" aria-hidden="true">·</span>
                      <span class="row-missing">missing {activeLocale}</span>
                    {/if}
                  </div>
                </button>
              {/each}
            {/each}
          {/if}
        </div>
      </aside>

      <!-- RIGHT PANE: CREATE OR INSPECT / EDIT STORYLET -->
      <section class="detail-pane" aria-label="Storylet inspector">
        {#if creatingNew}
          <div class="detail-inner">
            <div class="mobile-back-row">
              <button
                type="button"
                class="btn btn-sm btn-ghost"
                onclick={() => {
                  creatingNew = false;
                  mobileShowingDetail = false;
                }}
              >
                <Icon name="arrow-left" size={14} />
                <span>All storylets</span>
              </button>
            </div>

            <header class="detail-header">
              <div class="detail-title-col">
                <div class="title-line">
                  <h2>New Storylet</h2>
                </div>
                <div class="file-line">
                  <span class="mono">
                    storylets/{newChunkId || "<chunk>"}/{newStoryletId.trim() || "<id>"}.json
                  </span>
                </div>
              </div>
              <button type="button" class="btn btn-sm" onclick={() => (creatingNew = false)}>
                Cancel
              </button>
            </header>

            {#if createError}
              <div class="banner banner-danger" role="alert"><span>{createError}</span></div>
            {/if}

            <form class="create-form" onsubmit={handleCreateStorylet}>
              <div class="create-grid">
                <label class="field">
                  <span class="field-label">Chunk</span>
                  <select class="select mono" bind:value={newChunkId}>
                    {#each data.chunks as ch}
                      <option value={ch.id}>{ch.id}</option>
                    {/each}
                    {#if !data.chunks.some((c) => c.id === "global")}
                      <option value="global">global</option>
                    {/if}
                  </select>
                </label>

                <label class="field">
                  <span class="field-label">Storylet ID (filename stem)</span>
                  <input
                    type="text"
                    class="input mono"
                    placeholder="e.g. s13_fog_signal"
                    required
                    bind:value={newStoryletId}
                  />
                </label>
              </div>

              <label class="field">
                <span class="field-label">Title ({defaultLocale.toUpperCase()})</span>
                <input
                  type="text"
                  class="input"
                  placeholder="Storylet headline"
                  required
                  bind:value={newStoryletTitle}
                />
              </label>

              <label class="field">
                <span class="field-label">Scene bgTag</span>
                <input
                  type="text"
                  class="input mono"
                  list="create-bg-tags"
                  required
                  bind:value={newStoryletBgTag}
                />
                <datalist id="create-bg-tags">
                  {#each data.knownBgTags as tag}
                    <option value={tag}></option>
                  {/each}
                </datalist>
              </label>

              <label class="create-check">
                <input type="checkbox" bind:checked={newStoryletBeat} />
                <span>Mark as Beat Checkpoint</span>
              </label>

              <div class="create-actions">
                <button type="submit" class="btn btn-primary" disabled={saving}>
                  <Icon name="plus" size={14} />
                  <span>{saving ? "Creating..." : "Create Storylet"}</span>
                </button>
                <button type="button" class="btn" onclick={() => (creatingNew = false)}>
                  Cancel
                </button>
              </div>
            </form>
          </div>
        {:else if !selectedStorylet}
          <div class="detail-empty">
            <Icon name="book" size={26} />
            <p>Select a storylet from the index to inspect or edit its prose, rules, and choices.</p>
          </div>
        {:else}
          {@const currentLocale = activeLocale || defaultLocale}
          {@const chunkInfo = chunkById.get(selectedStorylet.chunkId)}
          <div class="detail-inner">
            <div class="mobile-back-row">
              <button
                type="button"
                class="btn btn-sm btn-ghost"
                onclick={() => (mobileShowingDetail = false)}
              >
                <Icon name="arrow-left" size={14} />
                <span>All storylets</span>
              </button>
            </div>

            <!-- DETAIL HEADER -->
            <header class="detail-header">
              <div class="detail-title-col">
                {#if navHistory.length > 0}
                  <button type="button" class="history-back" onclick={goBackHistory}>
                    <Icon name="arrow-left" size={12} />
                    <span>Back to <code class="mono">{navHistory[navHistory.length - 1]}</code></span>
                  </button>
                {/if}
                <div class="title-line">
                  <h2>
                    {detailTab === "edit" && editDraft && !editingSecondaryLocale
                      ? editDraft.title || selectedStorylet.id
                      : localizedTitle(selectedStorylet, currentLocale)}
                  </h2>
                  {#if (detailTab === "edit" && editDraft ? editDraft.isBeatCheckpoint : selectedStorylet.isBeatCheckpoint)}
                    <span class="badge badge-accent">Beat Checkpoint</span>
                  {/if}
                  {#if isDirty}
                    <span class="badge badge-warning">Unsaved</span>
                  {/if}
                </div>
                <div class="file-line">
                  <span class="mono">{selectedStorylet.id}</span>
                  <span class="sep" aria-hidden="true">·</span>
                  <span class="mono file-path">{selectedStorylet.file}</span>
                  <button
                    type="button"
                    class="inline-copy"
                    onclick={() => copyText("path", selectedStorylet.file)}
                  >
                    <Icon name={copiedKey === "path" ? "check" : "copy"} size={12} />
                    <span>{copiedKey === "path" ? "Copied" : "Copy path"}</span>
                  </button>
                </div>
              </div>

              <div class="detail-header-actions">
                {#if hasMultipleLocales && detailTab === "inspect"}
                  <button
                    type="button"
                    class="btn btn-sm"
                    class:btn-active-toggle={compareLocales}
                    aria-pressed={compareLocales}
                    onclick={() => (compareLocales = !compareLocales)}
                  >
                    <span>Compare {defaultLocale.toUpperCase()} / {compareLocale.toUpperCase()}</span>
                  </button>
                {/if}
                <div class="segmented" role="tablist" aria-label="Storylet view mode">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={detailTab === "inspect"}
                    class:active={detailTab === "inspect"}
                    onclick={() => switchDetailTab("inspect")}
                  >
                    <Icon name="sliders" size={13} />
                    <span>Inspect</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={detailTab === "edit"}
                    class:active={detailTab === "edit"}
                    onclick={() => switchDetailTab("edit")}
                  >
                    <Icon name="edit" size={13} />
                    <span>Edit</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={detailTab === "json"}
                    class:active={detailTab === "json"}
                    onclick={() => switchDetailTab("json")}
                  >
                    <Icon name="code" size={13} />
                    <span>Raw JSON</span>
                  </button>
                </div>
              </div>
            </header>

            <!-- SAVE / DELETE TOOLBAR (Edit & Raw JSON modes) -->
            {#if detailTab === "edit" || detailTab === "json"}
              <div class="editor-toolbar">
                <div class="toolbar-left">
                  <button
                    type="button"
                    class="btn btn-sm btn-primary"
                    disabled={!isDirty || saving}
                    onclick={handleSave}
                  >
                    <Icon name="save" size={13} />
                    <span>
                      {saving
                        ? "Saving..."
                        : editingSecondaryLocale
                          ? `Save ${activeLocale.toUpperCase()} Translation`
                          : "Save Storylet"}
                    </span>
                  </button>
                  {#if isDirty}
                    <button
                      type="button"
                      class="btn btn-sm"
                      disabled={saving}
                      onclick={revertEdits}
                    >
                      Revert
                    </button>
                  {/if}
                  <span class="toolbar-hint">
                    {#if editingSecondaryLocale}
                      Editing <code class="mono">locales/{activeLocale}/{selectedStorylet.chunkId}.json</code>
                    {:else}
                      ETag-guarded write to <code class="mono">{selectedStorylet.file}</code> · <kbd class="mono">⌘S</kbd>
                    {/if}
                  </span>
                </div>

                {#if !editingSecondaryLocale}
                  <div class="toolbar-right">
                    {#if confirmDelete}
                      <span class="delete-prompt">Delete file?</span>
                      <button
                        type="button"
                        class="btn btn-sm btn-danger"
                        disabled={deleting}
                        onclick={handleDeleteStorylet}
                      >
                        {deleting ? "Deleting..." : "Confirm Delete"}
                      </button>
                      <button
                        type="button"
                        class="btn btn-sm"
                        disabled={deleting}
                        onclick={() => (confirmDelete = false)}
                      >
                        Cancel
                      </button>
                    {:else}
                      <button
                        type="button"
                        class="btn btn-sm btn-ghost delete-trigger"
                        onclick={() => (confirmDelete = true)}
                      >
                        <Icon name="trash" size={13} />
                        <span>Delete</span>
                      </button>
                    {/if}
                  </div>
                {/if}
              </div>
            {/if}

            {#if selectedDiagnostics.length > 0}
              <DiagnosticsPanel
                diagnostics={selectedDiagnostics}
                title="Storylet Diagnostics"
                subtitle={selectedStorylet.file}
              />
            {/if}

            {#if detailTab === "json"}
              <section class="panel json-panel">
                <div class="panel-header">
                  <div class="json-header-left">
                    <h2>Raw Source JSON</h2>
                    <span class="mono json-file-label">{selectedStorylet.file}</span>
                  </div>
                  <div class="json-header-actions">
                    <button
                      type="button"
                      class="btn btn-sm"
                      onclick={() => copyText("cli", inspectCliCmd)}
                    >
                      <Icon name={copiedKey === "cli" ? "check" : "copy"} size={13} />
                      <span>{copiedKey === "cli" ? "Copied CLI" : "Copy inspect CLI"}</span>
                    </button>
                    <button
                      type="button"
                      class="btn btn-sm"
                      onclick={() => copyText("json", editJsonText)}
                    >
                      <Icon name={copiedKey === "json" ? "check" : "copy"} size={13} />
                      <span>{copiedKey === "json" ? "Copied JSON" : "Copy JSON"}</span>
                    </button>
                  </div>
                </div>
                <textarea
                  class="code-editor mono"
                  spellcheck="false"
                  aria-label="Raw storylet JSON editor"
                  bind:value={editJsonText}
                ></textarea>
              </section>
            {:else if detailTab === "edit"}
              {#if editingSecondaryLocale && localeDraft}
                <section class="locale-editor">
                  <div class="locale-banner">
                    <span>
                      Editing <strong>{activeLocale.toUpperCase()}</strong> overlay strings for
                      <code class="mono">{selectedStorylet.id}</code>.
                    </span>
                    <button
                      type="button"
                      class="btn btn-sm"
                      onclick={() => setActiveLocale(defaultLocale)}
                    >
                      Edit {defaultLocale.toUpperCase()} structure & rules
                    </button>
                  </div>

                  <div class="edit-surface">
                    <div class="field">
                      <span class="field-label">Title ({activeLocale.toUpperCase()})</span>
                      <div class="ref-source">
                        <span class="mono ref-tag">{defaultLocale.toUpperCase()}</span>
                        <span>{selectedStorylet.title}</span>
                      </div>
                      <input
                        type="text"
                        class="input"
                        placeholder="Translate title..."
                        bind:value={localeDraft.title}
                      />
                    </div>

                    <div class="field">
                      <span class="field-label">Body ({activeLocale.toUpperCase()})</span>
                      <div class="ref-source">
                        <span class="mono ref-tag">{defaultLocale.toUpperCase()}</span>
                        <span>{selectedStorylet.body}</span>
                      </div>
                      <textarea
                        class="textarea"
                        rows="4"
                        placeholder="Translate narrative body..."
                        bind:value={localeDraft.body}
                      ></textarea>
                    </div>
                  </div>

                  <div class="detail-section">
                    <h3 class="section-heading">Choice Translations ({activeLocale.toUpperCase()})</h3>
                    <div class="actions-list">
                      {#each selectedStorylet.actions as act, idx}
                        {@const actEntry = localeDraft.actions[act.id]}
                        {#if actEntry}
                          <div class="action-item">
                            <div class="action-title-group">
                              <span class="action-index mono tabular">{idx + 1}</span>
                              <span class="mono action-id">{act.id}</span>
                            </div>

                            <div class="field">
                              <span class="field-label">Choice Label</span>
                              <div class="ref-source">
                                <span class="mono ref-tag">{defaultLocale.toUpperCase()}</span>
                                <span>{act.label}</span>
                              </div>
                              <input
                                type="text"
                                class="input"
                                placeholder="Translate choice label..."
                                bind:value={actEntry.label}
                              />
                            </div>

                            <div class="field">
                              <span class="field-label">Outcome Text</span>
                              <div class="ref-source">
                                <span class="mono ref-tag">{defaultLocale.toUpperCase()}</span>
                                <span>{act.outcomeText}</span>
                              </div>
                              <textarea
                                class="textarea"
                                rows="2"
                                placeholder="Translate outcome text..."
                                bind:value={actEntry.outcomeText}
                              ></textarea>
                            </div>
                          </div>
                        {/if}
                      {/each}
                    </div>
                  </div>
                </section>
              {:else if editDraft}
                <StoryletEditorForm
                  draft={editDraft}
                  {data}
                  sceneThumb={selectedSceneThumb}
                  {knownFlags}
                  {statLabels}
                  {axisLabels}
                  {itemLabels}
                  onChange={(next) => (editDraft = next)}
                />
              {/if}
            {:else}
              <!-- INSPECT MODE -->
              <dl class="specs-strip" aria-label="Storylet scheduling metadata">
                <div class="spec-cell">
                  <dt>Chunk</dt>
                  <dd class="mono">{selectedStorylet.chunkId}</dd>
                </div>
                <div class="spec-cell">
                  <dt>Priority</dt>
                  <dd class="mono tabular">{selectedStorylet.priority}</dd>
                </div>
                <div class="spec-cell">
                  <dt>Weight</dt>
                  <dd class="mono tabular">{selectedStorylet.weight}</dd>
                </div>
                <div class="spec-cell">
                  <dt>Cooldown</dt>
                  <dd class="tabular">
                    {selectedStorylet.cooldownTurns} turn{selectedStorylet.cooldownTurns === 1
                      ? ""
                      : "s"}
                  </dd>
                </div>
                <div class="spec-cell">
                  <dt>Repeatable</dt>
                  <dd>{selectedStorylet.repeatable ? "Yes" : "No"}</dd>
                </div>
                <div class="spec-cell">
                  <dt>Sim Visits</dt>
                  <dd class="tabular">
                    {#if selectedStorylet.visits !== null && data.reportSummary}
                      <span
                        class="visits-value"
                        class:visits-zero={selectedStorylet.visits === 0}
                      >
                        {selectedStorylet.visits.toLocaleString()}
                      </span>
                      <span class="visits-share">{visitShareText}</span>
                    {:else}
                      <a class="spec-link" href="/projects/{slug}/coverage">Run simulate</a>
                    {/if}
                  </dd>
                </div>
              </dl>

              <!-- SCENE & AUDIO CONTEXT -->
              <section class="detail-section">
                <h3 class="section-heading">Scene & Media</h3>
                <div class="media-strip">
                  {#if selectedSceneThumb}
                    <div class="scene-thumb-wrap">
                      <img
                        src={selectedSceneThumb.src}
                        alt="Scene background {selectedStorylet.bgTag}"
                        class="scene-thumb"
                        class:pixelated={selectedSceneThumb.pixelated}
                      />
                    </div>
                  {/if}
                  <div class="media-tags">
                    <button
                      type="button"
                      class="tag-chip tag-clickable"
                      class:tag-active={entityFilter?.kind === "bgTag" &&
                        entityFilter.id === selectedStorylet.bgTag}
                      title="Filter storylets sharing bgTag {selectedStorylet.bgTag}"
                      onclick={() => applyEntityFilter("bgTag", selectedStorylet.bgTag)}
                    >
                      <Icon name="image" size={13} />
                      <span class="tag-k">bgTag</span>
                      <span class="mono">{selectedStorylet.bgTag}</span>
                    </button>

                    {#if selectedStorylet.audioTag}
                      <span class="tag-chip">
                        <Icon name="volume" size={13} />
                        <span class="tag-k">audio</span>
                        <span class="mono">{selectedStorylet.audioTag}</span>
                      </span>
                    {/if}

                    {#if selectedStorylet.sfxTag}
                      <span class="tag-chip">
                        <Icon name="bolt" size={13} />
                        <span class="tag-k">sfx</span>
                        <span class="mono">{selectedStorylet.sfxTag}</span>
                      </span>
                    {/if}

                    {#if selectedStorylet.targetNpc}
                      <span class="tag-chip">
                        <Icon name="user" size={13} />
                        <span class="tag-k">targetNpc</span>
                        <span class="mono">
                          {[
                            selectedStorylet.targetNpc.category,
                            selectedStorylet.targetNpc.templateId,
                            selectedStorylet.targetNpc.status,
                            selectedStorylet.targetNpc.minAffinity !== undefined
                              ? `affinity≥${selectedStorylet.targetNpc.minAffinity}`
                              : undefined,
                            selectedStorylet.targetNpc.maxAffinity !== undefined
                              ? `affinity≤${selectedStorylet.targetNpc.maxAffinity}`
                              : undefined,
                            selectedStorylet.targetNpc.pick,
                          ]
                            .filter(Boolean)
                            .join(" · ") || "any"}
                        </span>
                      </span>
                    {/if}
                  </div>
                </div>
              </section>

              <!-- NARRATIVE PROSE -->
              <section class="detail-section">
                <div class="section-head-row">
                  <h3 class="section-heading">Narrative Prose</h3>
                  {#if !compareLocales && hasMultipleLocales}
                    <span class="badge mono">{currentLocale.toUpperCase()}</span>
                  {/if}
                </div>

                {#if compareLocales && compareLocale}
                  <div class="compare-grid">
                    <div class="compare-col">
                      <div class="compare-lang mono">{defaultLocale.toUpperCase()} (default)</div>
                      <div class="compare-title">{selectedStorylet.title}</div>
                      <p class="prose-body">
                        <ProseText text={selectedStorylet.body} />
                      </p>
                    </div>
                    <div class="compare-col">
                      <div class="compare-lang mono">
                        {compareLocale.toUpperCase()}
                        {#if selectedStorylet.missingLocales.includes(compareLocale)}
                          <span class="badge badge-warning">incomplete</span>
                        {/if}
                      </div>
                      <div class="compare-title">
                        <ProseText
                          text={selectedStorylet.translations[compareLocale]?.title}
                          missingLabel="Missing {compareLocale} title"
                        />
                      </div>
                      <p class="prose-body">
                        <ProseText
                          text={selectedStorylet.translations[compareLocale]?.body}
                          missingLabel="Missing {compareLocale} body"
                        />
                      </p>
                    </div>
                  </div>
                {:else}
                  <div class="prose-sheet">
                    <p class="prose-body">
                      <ProseText
                        text={localizedBody(selectedStorylet, currentLocale)}
                        missingLabel="Missing {currentLocale} translation for body"
                      />
                    </p>
                  </div>
                {/if}
              </section>

              <!-- ELIGIBILITY CONDITION -->
              <section class="detail-section">
                <h3 class="section-heading">Eligibility Condition</h3>
                <div class="condition-sheet">
                  {#if selectedStorylet.condition}
                    <PredicateView
                      predicate={selectedStorylet.condition}
                      {statLabels}
                      {axisLabels}
                      {itemLabels}
                      onSelectEntity={(kind, id) => applyEntityFilter(kind, id)}
                    />
                  {:else}
                    <p class="quiet-note">
                      No storylet-level predicate — eligible whenever its chunk is active.
                    </p>
                  {/if}

                  {#if chunkInfo?.loadTrigger}
                    <div class="chunk-trigger-row">
                      <span class="chunk-trigger-label"
                        >Chunk trigger (<code class="mono">{selectedStorylet.chunkId}</code>)</span
                      >
                      <PredicateView
                        predicate={chunkInfo.loadTrigger}
                        {statLabels}
                        {axisLabels}
                        {itemLabels}
                        onSelectEntity={(kind, id) => applyEntityFilter(kind, id)}
                      />
                    </div>
                  {/if}
                </div>
              </section>

              <!-- CHOICES / ACTIONS -->
              <section class="detail-section">
                <div class="section-head-row">
                  <h3 class="section-heading">Choices</h3>
                  <span class="badge tabular">{selectedStorylet.actions.length}</span>
                </div>

                <div class="actions-list">
                  {#each selectedStorylet.actions as action, idx}
                    {@const actLabel =
                      action.translations[currentLocale]?.label ??
                      (currentLocale === defaultLocale ? action.label : "")}
                    {@const actOutcome =
                      action.translations[currentLocale]?.outcomeText ??
                      (currentLocale === defaultLocale ? action.outcomeText : "")}
                    <article class="action-item">
                      <div class="action-head">
                        <div class="action-title-group">
                          <span class="action-index mono tabular">{idx + 1}</span>
                          <div class="action-label-wrap">
                            <div class="action-label">
                              <ProseText
                                text={actLabel}
                                missingLabel="Missing {currentLocale} label"
                              />
                            </div>
                            <span class="action-id mono">{action.id}</span>
                          </div>
                        </div>
                        <div class="action-meta">
                          <span class="badge tabular">
                            {action.timeCost === 0
                              ? "0 ticks (free)"
                              : `${action.timeCost} tick${action.timeCost === 1 ? "" : "s"}`}
                          </span>
                          {#if action.sfxTag}
                            <span class="badge mono">{action.sfxTag}</span>
                          {/if}
                        </div>
                      </div>

                      {#if action.condition}
                        <div class="action-condition">
                          <span class="sub-label">Requires</span>
                          <PredicateView
                            predicate={action.condition}
                            {statLabels}
                            {axisLabels}
                            {itemLabels}
                            onSelectEntity={(kind, id) => applyEntityFilter(kind, id)}
                          />
                        </div>
                      {/if}

                      {#if compareLocales && compareLocale}
                        <div class="action-compare-grid">
                          <div>
                            <div class="compare-lang mono">{defaultLocale.toUpperCase()}</div>
                            <div class="action-compare-label">{action.label}</div>
                            <p class="action-outcome">
                              <ProseText text={action.outcomeText} />
                            </p>
                          </div>
                          <div>
                            <div class="compare-lang mono">{compareLocale.toUpperCase()}</div>
                            <div class="action-compare-label">
                              <ProseText
                                text={action.translations[compareLocale]?.label}
                                missingLabel="Missing {compareLocale} label"
                              />
                            </div>
                            <p class="action-outcome">
                              <ProseText
                                text={action.translations[compareLocale]?.outcomeText}
                                missingLabel="Missing {compareLocale} outcome"
                              />
                            </p>
                          </div>
                        </div>
                      {:else}
                        <p class="action-outcome">
                          <ProseText
                            text={actOutcome}
                            missingLabel="Missing {currentLocale} outcome"
                          />
                        </p>
                      {/if}

                      {#if action.effects.length > 0}
                        <div class="effects-row" aria-label="Choice effects">
                          {#each action.effects as eff}
                            {@const fmt = formatEffect(eff)}
                            {#if fmt.clickable}
                              <button
                                type="button"
                                class="effect-pill effect-clickable tone-{fmt.tone}"
                                onclick={() =>
                                  fmt.clickable &&
                                  applyEntityFilter(fmt.clickable.kind, fmt.clickable.id)}
                              >
                                {fmt.label}
                              </button>
                            {:else}
                              <span class="effect-pill tone-{fmt.tone} tabular">{fmt.label}</span>
                            {/if}
                          {/each}
                        </div>
                      {:else}
                        <div class="quiet-note">No state effects</div>
                      {/if}
                    </article>
                  {/each}
                </div>
              </section>

              <!-- 1-HOP NARRATIVE LINKS -->
              {#if narrativeLinks.length > 0}
                <section class="detail-section">
                  <div class="section-head-row">
                    <h3 class="section-heading">Flag & Item Cross-References</h3>
                    <span class="badge tabular">{narrativeLinks.length}</span>
                  </div>

                  <div class="links-table">
                    {#each narrativeLinks as link}
                      <div class="link-row">
                        <div class="link-entity">
                          <button
                            type="button"
                            class="entity-pill mono"
                            title="Filter index by {link.kind} {link.id}"
                            onclick={() => applyEntityFilter(link.kind, link.id)}
                          >
                            <Icon name={link.kind === "flag" ? "flag" : "sparkles"} size={12} />
                            <span>{link.id}</span>
                          </button>
                          <span class="role-tag">
                            {link.role === "both"
                              ? "reads & writes"
                              : link.role === "write"
                                ? "writes"
                                : "reads"}
                          </span>
                        </div>

                        <div class="link-peers">
                          {#if link.producers.length > 0}
                            <div class="peer-group">
                              <span class="peer-dir">Produced by</span>
                              <div class="peer-chips">
                                {#each link.producers as peerId}
                                  {@const targetStorylet = storyletById.get(peerId)}
                                  {#if targetStorylet}
                                    <button
                                      type="button"
                                      class="peer-jump"
                                      onclick={() => selectStorylet(peerId, true)}
                                    >
                                      <span class="peer-jump-title">
                                        {localizedTitle(targetStorylet, currentLocale)}
                                      </span>
                                      <span class="mono peer-jump-id">{peerId}</span>
                                    </button>
                                  {:else}
                                    <span class="peer-static mono">{peerId}</span>
                                  {/if}
                                {/each}
                              </div>
                            </div>
                          {/if}

                          {#if link.consumers.length > 0}
                            <div class="peer-group">
                              <span class="peer-dir">Consumed by</span>
                              <div class="peer-chips">
                                {#each link.consumers as peerId}
                                  {@const targetStorylet = storyletById.get(peerId)}
                                  {#if targetStorylet}
                                    <button
                                      type="button"
                                      class="peer-jump"
                                      onclick={() => selectStorylet(peerId, true)}
                                    >
                                      <span class="peer-jump-title">
                                        {localizedTitle(targetStorylet, currentLocale)}
                                      </span>
                                      <span class="mono peer-jump-id">{peerId}</span>
                                    </button>
                                  {:else}
                                    <span class="peer-static mono">{peerId}</span>
                                  {/if}
                                {/each}
                              </div>
                            </div>
                          {/if}

                          {#if link.producers.length === 0 && link.consumers.length === 0}
                            <span class="quiet-note"
                              >No other storylets or endings reference this {link.kind}.</span
                            >
                          {/if}
                        </div>
                      </div>
                    {/each}
                  </div>
                </section>
              {/if}
            {/if}
          </div>
        {/if}
      </section>
    </div>
  {/if}
</div>

<style>
  .sse-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 10px;
    border-radius: 99px;
    background: var(--bg-recessed);
    border: 1px solid var(--border-subtle);
    font-size: 12px;
    font-weight: 600;
    color: var(--ink-muted);
  }
  .sse-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--warning);
  }
  .sse-pill.connected {
    color: var(--success);
    background: var(--success-soft);
    border-color: var(--success-border);
  }
  .sse-pill.connected .sse-dot {
    background: var(--success);
  }

  .storylets-page {
    flex: 1;
    display: flex;
    flex-direction: column;
    min-height: 0;
  }
  .top-alert {
    padding: 10px 24px 0;
  }
  .banner-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    flex-shrink: 0;
  }
  .empty-wrap {
    padding: 36px 24px;
  }
  .empty-panel {
    max-width: 540px;
    margin: 0 auto;
    padding: 36px 28px;
    text-align: center;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
  }
  .empty-panel p {
    margin: 0;
    color: var(--ink-secondary);
    max-width: 48ch;
  }
  .empty-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 4px;
  }

  /* Split Workbench */
  .workbench {
    flex: 1;
    display: grid;
    grid-template-columns: 360px minmax(0, 1fr);
    min-height: calc(100vh - 134px);
  }

  /* Left Index Pane */
  .index-pane {
    display: flex;
    flex-direction: column;
    background: var(--bg-surface);
    border-right: 1px solid var(--border-subtle);
    position: sticky;
    top: 132px;
    height: calc(100vh - 132px);
    min-height: 420px;
    overflow: hidden;
  }
  .index-controls {
    padding: 14px 14px 10px;
    border-bottom: 1px solid var(--border-subtle);
    display: flex;
    flex-direction: column;
    gap: 9px;
    background: var(--bg-surface);
  }
  .search-row {
    display: flex;
    align-items: center;
    gap: 7px;
  }
  .search-box {
    position: relative;
    display: flex;
    align-items: center;
    flex: 1;
    min-width: 0;
  }
  .new-btn {
    min-height: 34px;
    padding: 6px 10px;
    flex-shrink: 0;
  }
  .search-icon {
    position: absolute;
    left: 10px;
    color: var(--ink-muted);
    display: inline-flex;
    pointer-events: none;
  }
  .search-input {
    padding-left: 31px;
    padding-right: 30px;
    font-size: 13px;
  }
  .search-clear {
    position: absolute;
    right: 6px;
    width: 24px;
    height: 24px;
    border: none;
    border-radius: 4px;
    background: transparent;
    color: var(--ink-muted);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
  }
  .search-clear:hover {
    background: var(--bg-recessed);
    color: var(--ink-primary);
  }
  .search-kbd {
    position: absolute;
    right: 8px;
    font-size: 11px;
    padding: 1px 5px;
    border-radius: 4px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-recessed);
    color: var(--ink-muted);
    pointer-events: none;
  }
  .select-row {
    display: grid;
    grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr);
    gap: 7px;
  }
  .compact-select {
    padding: 5px 8px;
    font-size: 12.5px;
  }
  .filter-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 3px 8px;
    border-radius: 99px;
    border: 1px solid var(--border-default);
    background: var(--bg-ground);
    color: var(--ink-secondary);
    font-size: 11.5px;
    font-weight: 600;
    cursor: pointer;
    transition: background var(--dur-fast) var(--ease-out), border-color var(--dur-fast)
      var(--ease-out), color var(--dur-fast) var(--ease-out);
  }
  .chip:hover {
    border-color: var(--border-strong);
    color: var(--ink-primary);
  }
  .chip.active {
    background: var(--rail-bg);
    border-color: var(--rail-bg);
    color: var(--bg-surface);
  }
  .chip-warn.active {
    background: var(--warning);
    border-color: var(--warning);
    color: #fff;
  }
  .chip-danger.active {
    background: var(--danger);
    border-color: var(--danger);
    color: #fff;
  }
  .active-entity-filter {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 5px 9px;
    border-radius: var(--radius-sm);
    background: var(--accent-soft);
    border: 1px solid rgba(194, 82, 40, 0.28);
    color: var(--accent-hover);
    font-size: 12px;
    font-weight: 600;
  }
  .active-entity-filter span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .entity-clear {
    border: none;
    background: transparent;
    color: inherit;
    cursor: pointer;
    display: inline-flex;
    padding: 2px;
    border-radius: 4px;
  }
  .entity-clear:hover {
    background: rgba(194, 82, 40, 0.14);
  }
  .index-meta {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 11.5px;
    color: var(--ink-muted);
    padding-top: 2px;
  }
  .link-reset {
    border: none;
    background: transparent;
    color: var(--accent);
    font-size: 11.5px;
    font-weight: 600;
    cursor: pointer;
    padding: 0;
  }
  .link-reset:hover {
    text-decoration: underline;
  }
  .skeleton-rows {
    padding: 12px 14px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .index-list {
    flex: 1;
    overflow-y: auto;
    outline: none;
  }
  .index-empty {
    padding: 36px 18px;
    text-align: center;
    color: var(--ink-muted);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    font-size: 13px;
  }
  .index-empty p {
    margin: 0;
  }
  .chunk-divider {
    position: sticky;
    top: 0;
    z-index: 2;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 6px 14px;
    background: var(--bg-recessed);
    border-top: 1px solid var(--border-subtle);
    border-bottom: 1px solid var(--border-subtle);
    font-size: 11.5px;
    font-weight: 600;
    color: var(--ink-secondary);
  }
  .chunk-divider:first-child {
    border-top: none;
  }
  .chunk-divider-count {
    font-size: 11px;
    color: var(--ink-muted);
  }
  .storylet-row {
    width: 100%;
    text-align: left;
    border: none;
    border-bottom: 1px solid var(--border-subtle);
    background: transparent;
    padding: 10px 14px;
    cursor: pointer;
    display: flex;
    flex-direction: column;
    gap: 3px;
    transition: background var(--dur-fast) var(--ease-out);
  }
  .storylet-row:hover {
    background: var(--bg-ground);
  }
  .storylet-row.selected {
    background: var(--accent-soft);
  }
  .row-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-width: 0;
  }
  .row-title {
    font-size: 13.5px;
    font-weight: 600;
    color: var(--ink-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
  }
  .storylet-row.selected .row-title {
    color: var(--accent-hover);
  }
  .row-indicators {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    flex-shrink: 0;
  }
  .mini-tag {
    font-size: 9.5px;
    font-weight: 700;
    letter-spacing: 0.04em;
    padding: 1px 5px;
    border-radius: 3px;
  }
  .mini-beat {
    background: var(--accent-soft);
    color: var(--accent);
    border: 1px solid rgba(194, 82, 40, 0.25);
  }
  .storylet-row.selected .mini-beat {
    background: var(--bg-surface);
  }
  .status-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
  }
  .dot-danger {
    background: var(--danger);
  }
  .dot-warn {
    background: var(--warning);
  }
  .row-visits {
    font-size: 11px;
    color: var(--ink-secondary);
    background: var(--bg-recessed);
    padding: 0 5px;
    border-radius: 4px;
  }
  .row-visits.unvisited {
    background: var(--warning-soft);
    color: var(--warning);
  }
  .row-sub {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px;
    font-size: 11.5px;
    color: var(--ink-muted);
    min-width: 0;
  }
  .row-id {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 170px;
  }
  .row-sep {
    opacity: 0.6;
  }
  .row-missing {
    color: var(--warning);
    font-weight: 600;
  }

  /* Right Detail Pane */
  .detail-pane {
    min-width: 0;
    background: var(--bg-ground);
  }
  .detail-empty {
    padding: 80px 28px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    color: var(--ink-muted);
    text-align: center;
  }
  .detail-inner {
    max-width: 960px;
    padding: 24px 30px 56px;
    display: flex;
    flex-direction: column;
    gap: 20px;
  }
  .mobile-back-row {
    display: none;
  }
  .detail-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 16px;
    flex-wrap: wrap;
    padding-bottom: 16px;
    border-bottom: 1px solid var(--border-subtle);
  }
  .detail-title-col {
    min-width: 0;
    flex: 1 1 320px;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .history-back {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    width: fit-content;
    border: none;
    background: transparent;
    padding: 0;
    font-size: 12px;
    font-weight: 600;
    color: var(--accent);
    cursor: pointer;
  }
  .history-back:hover {
    text-decoration: underline;
  }
  .title-line {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 10px;
  }
  .title-line h2 {
    font-size: 1.35rem;
    font-weight: 700;
    line-height: 1.3;
    overflow-wrap: break-word;
  }
  .file-line {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    font-size: 12px;
    color: var(--ink-muted);
  }
  .file-path {
    overflow-wrap: anywhere;
  }
  .sep {
    opacity: 0.6;
  }
  .inline-copy {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 7px;
    border-radius: 4px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    color: var(--ink-secondary);
    font-size: 11.5px;
    font-weight: 600;
    cursor: pointer;
  }
  .inline-copy:hover {
    border-color: var(--border-strong);
    color: var(--ink-primary);
  }
  .detail-header-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .btn-active-toggle {
    background: var(--rail-bg);
    border-color: var(--rail-bg);
    color: var(--bg-surface);
  }
  .btn-active-toggle:hover {
    background: var(--rail-bg-hover);
    border-color: var(--rail-bg-hover);
    color: #fff;
  }

  /* Editor Toolbar */
  .editor-toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
    padding: 10px 14px;
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
    border-radius: var(--radius-md);
  }
  .toolbar-left,
  .toolbar-right {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .toolbar-hint {
    font-size: 12px;
    color: var(--ink-muted);
  }
  .delete-prompt {
    font-size: 12.5px;
    font-weight: 600;
    color: var(--danger);
  }
  .delete-trigger:hover {
    color: var(--danger);
  }

  /* Create New Storylet Form */
  .create-form {
    padding: 20px;
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
    border-radius: var(--radius-md);
    display: flex;
    flex-direction: column;
    gap: 14px;
    max-width: 640px;
  }
  .create-grid {
    display: grid;
    grid-template-columns: minmax(150px, 1fr) minmax(200px, 1.4fr);
    gap: 12px;
  }
  .create-check {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
  }
  .create-check input {
    accent-color: var(--accent);
    width: 15px;
    height: 15px;
  }
  .create-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    padding-top: 4px;
  }

  /* Secondary Locale Editor */
  .locale-editor {
    display: flex;
    flex-direction: column;
    gap: 18px;
  }
  .locale-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
    padding: 10px 14px;
    border-radius: var(--radius-md);
    background: var(--bg-recessed);
    border: 1px solid var(--border-subtle);
    font-size: 13px;
    color: var(--ink-secondary);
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
  .ref-source {
    display: flex;
    align-items: baseline;
    gap: 8px;
    padding: 6px 10px;
    border-radius: var(--radius-sm);
    background: var(--bg-ground);
    border: 1px solid var(--border-subtle);
    font-size: 12.5px;
    color: var(--ink-secondary);
    line-height: 1.5;
  }
  .ref-tag {
    font-size: 10.5px;
    font-weight: 700;
    color: var(--ink-muted);
    flex-shrink: 0;
  }

  /* Metadata Specs Strip */
  .specs-strip {
    margin: 0;
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
    border-radius: var(--radius-md);
    overflow: hidden;
  }
  .spec-cell {
    padding: 11px 14px;
    border-right: 1px solid var(--border-subtle);
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .spec-cell:last-child {
    border-right: none;
  }
  .spec-cell dt {
    font-size: 11px;
    font-weight: 600;
    color: var(--ink-muted);
  }
  .spec-cell dd {
    margin: 0;
    font-size: 13.5px;
    font-weight: 600;
    color: var(--ink-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .visits-value.visits-zero {
    color: var(--warning);
  }
  .visits-share {
    display: block;
    font-size: 11px;
    font-weight: 500;
    color: var(--ink-muted);
  }
  .spec-link {
    font-size: 12.5px;
    font-weight: 600;
    color: var(--accent);
    text-decoration: none;
  }
  .spec-link:hover {
    text-decoration: underline;
  }

  /* Detail Sections */
  .detail-section {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .section-head-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }
  .section-heading {
    font-size: 14px;
    font-weight: 700;
    color: var(--ink-primary);
  }

  /* Media Strip */
  .media-strip {
    display: flex;
    align-items: center;
    gap: 14px;
    flex-wrap: wrap;
    padding: 12px 14px;
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
    border-radius: var(--radius-md);
  }
  .scene-thumb-wrap {
    width: 68px;
    height: 68px;
    border-radius: var(--radius-sm);
    overflow: hidden;
    border: 1px solid var(--border-default);
    background: var(--bg-recessed);
    flex-shrink: 0;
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
  .media-tags {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
    min-width: 0;
  }
  .tag-chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 5px 10px;
    border-radius: var(--radius-sm);
    background: var(--bg-ground);
    border: 1px solid var(--border-subtle);
    font-size: 12.5px;
    color: var(--ink-primary);
  }
  .tag-k {
    font-size: 11px;
    font-weight: 600;
    color: var(--ink-muted);
  }
  .tag-clickable {
    cursor: pointer;
    transition: background var(--dur-fast) var(--ease-out), border-color var(--dur-fast)
      var(--ease-out);
  }
  .tag-clickable:hover {
    border-color: var(--border-strong);
    background: var(--bg-recessed);
  }
  .tag-clickable.tag-active {
    background: var(--accent-soft);
    border-color: rgba(194, 82, 40, 0.35);
    color: var(--accent-hover);
  }

  /* Narrative Prose */
  .prose-sheet {
    padding: 16px 20px;
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
    border-radius: var(--radius-md);
  }
  .prose-body {
    margin: 0;
    max-width: 72ch;
    font-size: 14.5px;
    line-height: 1.68;
    color: var(--ink-primary);
  }
  .compare-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;
  }
  .compare-col {
    padding: 14px 16px;
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
    border-radius: var(--radius-md);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .compare-lang {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 11px;
    font-weight: 700;
    color: var(--ink-muted);
  }
  .compare-title {
    font-size: 14px;
    font-weight: 700;
    color: var(--ink-primary);
  }

  /* Eligibility Condition */
  .condition-sheet {
    padding: 14px 16px;
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
    border-radius: var(--radius-md);
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .chunk-trigger-row {
    padding-top: 10px;
    border-top: 1px solid var(--border-subtle);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .chunk-trigger-label {
    font-size: 12px;
    font-weight: 600;
    color: var(--ink-muted);
  }
  .quiet-note {
    margin: 0;
    font-size: 12.5px;
    color: var(--ink-muted);
  }

  /* Actions / Choices */
  .actions-list {
    display: flex;
    flex-direction: column;
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
    border-radius: var(--radius-md);
    overflow: hidden;
  }
  .action-item {
    padding: 16px 18px;
    border-bottom: 1px solid var(--border-subtle);
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .action-item:last-child {
    border-bottom: none;
  }
  .action-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }
  .action-title-group {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    min-width: 0;
    flex: 1;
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
    margin-top: 1px;
  }
  .action-label-wrap {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .action-label {
    font-size: 14px;
    font-weight: 700;
    color: var(--ink-primary);
    overflow-wrap: break-word;
  }
  .action-id {
    font-size: 11.5px;
    color: var(--ink-muted);
  }
  .action-meta {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .action-condition {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 8px 10px;
    border-radius: var(--radius-sm);
    background: var(--bg-ground);
    border: 1px solid var(--border-subtle);
  }
  .sub-label {
    font-size: 11.5px;
    font-weight: 600;
    color: var(--ink-muted);
    padding-top: 3px;
    flex-shrink: 0;
  }
  .action-outcome {
    margin: 0;
    max-width: 72ch;
    font-size: 13.5px;
    line-height: 1.62;
    color: var(--ink-secondary);
  }
  .action-compare-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;
    padding: 10px 12px;
    border-radius: var(--radius-sm);
    background: var(--bg-ground);
    border: 1px solid var(--border-subtle);
  }
  .action-compare-label {
    font-size: 13px;
    font-weight: 600;
    color: var(--ink-primary);
    margin: 3px 0 4px;
  }
  .effects-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .effect-pill {
    display: inline-flex;
    align-items: center;
    padding: 3px 9px;
    border-radius: var(--radius-sm);
    font-size: 12px;
    font-weight: 600;
    border: 1px solid var(--border-subtle);
    background: var(--bg-recessed);
    color: var(--ink-secondary);
  }
  .effect-pill.tone-pos {
    background: var(--success-soft);
    border-color: var(--success-border);
    color: var(--success);
  }
  .effect-pill.tone-neg {
    background: var(--danger-soft);
    border-color: var(--danger-border);
    color: var(--danger);
  }
  .effect-pill.tone-accent {
    background: var(--accent-soft);
    border-color: rgba(194, 82, 40, 0.28);
    color: var(--accent-hover);
  }
  .effect-clickable {
    cursor: pointer;
    transition: opacity var(--dur-fast) var(--ease-out);
  }
  .effect-clickable:hover {
    opacity: 0.85;
  }

  /* 1-Hop Narrative Links */
  .links-table {
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
    border-radius: var(--radius-md);
    overflow: hidden;
  }
  .link-row {
    display: grid;
    grid-template-columns: minmax(170px, 230px) minmax(0, 1fr);
    gap: 14px;
    padding: 12px 16px;
    border-bottom: 1px solid var(--border-subtle);
    align-items: flex-start;
  }
  .link-row:last-child {
    border-bottom: none;
  }
  .link-entity {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 4px;
    min-width: 0;
  }
  .entity-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    max-width: 100%;
    padding: 3px 8px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-default);
    background: var(--bg-ground);
    color: var(--ink-primary);
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }
  .entity-pill span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .entity-pill:hover {
    background: var(--accent-soft);
    border-color: rgba(194, 82, 40, 0.35);
    color: var(--accent-hover);
  }
  .role-tag {
    font-size: 11px;
    color: var(--ink-muted);
    padding-left: 2px;
  }
  .link-peers {
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 0;
  }
  .peer-group {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .peer-dir {
    font-size: 11px;
    font-weight: 600;
    color: var(--ink-muted);
  }
  .peer-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .peer-jump {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    max-width: 100%;
    padding: 4px 9px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-default);
    background: var(--bg-ground);
    color: var(--ink-primary);
    font-size: 12px;
    cursor: pointer;
    transition: background var(--dur-fast) var(--ease-out), border-color var(--dur-fast)
      var(--ease-out);
  }
  .peer-jump:hover {
    background: var(--accent-soft);
    border-color: rgba(194, 82, 40, 0.35);
  }
  .peer-jump-title {
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 220px;
  }
  .peer-jump-id {
    font-size: 11px;
    color: var(--ink-muted);
  }
  .peer-static {
    display: inline-flex;
    align-items: center;
    padding: 3px 8px;
    border-radius: var(--radius-sm);
    background: var(--bg-recessed);
    border: 1px solid var(--border-subtle);
    font-size: 11.5px;
    color: var(--ink-secondary);
  }

  /* Raw JSON Editor */
  .json-panel {
    overflow: hidden;
  }
  .json-header-left {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }
  .json-file-label {
    font-size: 12px;
    color: var(--ink-muted);
  }
  .json-header-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .code-editor {
    display: block;
    width: 100%;
    min-height: 520px;
    margin: 0;
    padding: 18px 20px;
    border: none;
    background: var(--bg-code);
    color: #e6eef3;
    font-size: 12.5px;
    line-height: 1.6;
    resize: vertical;
  }
  .code-editor:focus {
    outline: none;
  }

  /* Responsive */
  @media (max-width: 1160px) {
    .specs-strip {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
    .spec-cell:nth-child(3) {
      border-right: none;
    }
    .spec-cell:nth-child(n + 4) {
      border-top: 1px solid var(--border-subtle);
    }
  }

  @media (max-width: 960px) {
    .workbench {
      grid-template-columns: 1fr;
    }
    .index-pane {
      position: static;
      height: auto;
      max-height: none;
      border-right: none;
      border-bottom: 1px solid var(--border-subtle);
    }
    .workbench.mobile-detail .index-pane {
      display: none;
    }
    .workbench:not(.mobile-detail) .detail-pane {
      display: none;
    }
    .mobile-back-row {
      display: flex;
    }
    .detail-inner {
      padding: 16px 18px 40px;
    }
    .compare-grid,
    .action-compare-grid,
    .link-row,
    .create-grid {
      grid-template-columns: 1fr;
    }
  }

  @media (max-width: 600px) {
    .detail-header {
      flex-direction: column;
      align-items: stretch;
    }
    .detail-title-col {
      flex: 1 1 auto;
    }
    .specs-strip {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .spec-cell {
      border-right: 1px solid var(--border-subtle);
      border-top: 1px solid var(--border-subtle);
    }
    .spec-cell:nth-child(1),
    .spec-cell:nth-child(2) {
      border-top: none;
    }
    .spec-cell:nth-child(even) {
      border-right: none;
    }
  }
</style>
