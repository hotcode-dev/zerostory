<script lang="ts">
const {
  text,
  missingLabel,
}: {
  text?: string;
  missingLabel?: string;
} = $props();

interface Segment {
  kind: "text" | "token";
  value: string;
}

const segments = $derived.by((): Segment[] => {
  if (!text) return [];
  const out: Segment[] = [];
  const re = /\{\{[^}]+\}\}/g;
  let lastIndex = 0;
  for (const match of text.matchAll(re)) {
    const idx = match.index ?? 0;
    if (idx > lastIndex) {
      out.push({ kind: "text", value: text.slice(lastIndex, idx) });
    }
    out.push({ kind: "token", value: match[0] });
    lastIndex = idx + match[0].length;
  }
  if (lastIndex < text.length) {
    out.push({ kind: "text", value: text.slice(lastIndex) });
  }
  return out;
});
</script>

{#if !text?.trim()}
  <span class="prose-missing">{missingLabel ?? "Missing text"}</span>
{:else}
  <span class="prose-run">
    {#each segments as seg}
      {#if seg.kind === "token"}
        <code class="prose-token mono">{seg.value}</code>
      {:else}
        {seg.value}
      {/if}
    {/each}
  </span>
{/if}

<style>
  .prose-run {
    white-space: pre-wrap;
    overflow-wrap: break-word;
  }
  .prose-token {
    display: inline-block;
    font-size: 0.86em;
    padding: 0 5px;
    margin: 0 1px;
    border-radius: 4px;
    background: var(--accent-soft);
    color: var(--accent-hover);
    border: 1px solid rgba(194, 82, 40, 0.22);
    vertical-align: baseline;
  }
  .prose-missing {
    font-style: italic;
    color: var(--warning);
    font-size: 13px;
  }
</style>
