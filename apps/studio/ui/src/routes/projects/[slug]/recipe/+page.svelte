<script lang="ts">
import { page } from "$app/state";
import { studioApi } from "$lib/api";
import { type WorldRecipe, WorldRecipeSchema } from "@zerostory/schema";
import { onMount } from "svelte";

const slug = $derived(page.params.slug ?? "");
let recipeJson = $state("");
let validationError = $state("");
let status = $state("");

onMount(async () => {
  try {
    const recipe = await studioApi.getRecipe(slug);
    recipeJson = JSON.stringify(recipe, null, 2);
  } catch (err) {
    validationError = err instanceof Error ? err.message : String(err);
  }
});

function validateLive(): WorldRecipe | null {
  try {
    const parsed = JSON.parse(recipeJson);
    const res = WorldRecipeSchema.safeParse(parsed);
    if (!res.success) {
      validationError = res.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("\n");
      return null;
    }
    validationError = "";
    return res.data;
  } catch (err) {
    validationError = err instanceof Error ? err.message : String(err);
    return null;
  }
}

async function save(): Promise<void> {
  status = "";
  const valid = validateLive();
  if (!valid) return;
  try {
    await studioApi.saveRecipe(slug, valid);
    status = "Recipe saved and validated.";
  } catch (err) {
    validationError = err instanceof Error ? err.message : String(err);
  }
}
</script>

<div class="header">
  <h1>World Recipe: {slug}</h1>
  <div class="subnav">
    <a href="/projects/{slug}/run">Run Build →</a>
    <a href="/projects/{slug}/coverage">Coverage</a>
    <a href="/projects/{slug}/preview">Preview</a>
  </div>
</div>

<textarea
  rows="26"
  bind:value={recipeJson}
  oninput={() => validateLive()}
></textarea>

<div class="actions">
  <button type="button" onclick={save} disabled={Boolean(validationError)}>Save Recipe</button>
</div>

{#if status}<p class="ok">{status}</p>{/if}
{#if validationError}<pre class="err">{validationError}</pre>{/if}

<style>
  .header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 14px;
  }
  .subnav {
    display: flex;
    gap: 14px;
  }
  .subnav a {
    color: #5bc0be;
    text-decoration: none;
    font-weight: 600;
  }
  textarea {
    width: 100%;
    background: #1c2541;
    color: #f8fafc;
    border: 1px solid rgba(255, 255, 255, 0.16);
    border-radius: 10px;
    padding: 12px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 0.85rem;
  }
  .actions {
    margin-top: 12px;
  }
  button {
    background: #f4a261;
    color: #0b132b;
    border: none;
    padding: 10px 18px;
    border-radius: 8px;
    font-weight: 700;
    cursor: pointer;
  }
  button:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .ok { color: #5bc0be; }
  .err {
    color: #ffb4a2;
    background: rgba(231, 111, 81, 0.15);
    padding: 10px;
    border-radius: 8px;
    white-space: pre-wrap;
  }
</style>
