<script lang="ts">
import { type ChatStreamProgress, studioApi } from "$lib/api";
import Icon from "$lib/components/Icon.svelte";
import { type ChatThreadItem, workspace } from "$lib/stores/workspace.svelte";

const { slug }: { slug: string } = $props();

let input = $state("");
let sending = $state(false);
let liveProgress = $state<ChatStreamProgress | null>(null);
let abortController = $state<AbortController | null>(null);
let applyingId = $state<string | null>(null);
let error = $state("");
let scrollEl = $state<HTMLDivElement | null>(null);

const thread = $derived(workspace.getChatThread(slug));

const QUICK_PROMPTS = [
  "Make the survival pacing harder and tighten the win rate band",
  "Fix any diagnostics or unreachable endings from the last Forge run",
  "Add a Sanity stat and update the theme prompt to match",
  "Polish the EN & TH exemplars to feel more atmospheric",
];

function scrollToBottom(): void {
  queueMicrotask(() => {
    if (scrollEl) {
      scrollEl.scrollTop = scrollEl.scrollHeight;
    }
  });
}

async function sendPrompt(promptText?: string): Promise<void> {
  const text = (promptText ?? input).trim();
  if (!text || sending) return;

  error = "";
  if (!promptText) input = "";

  const userItem: ChatThreadItem = {
    id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    role: "user",
    content: text,
  };
  const nextThread = [...thread, userItem];
  workspace.setChatThread(slug, nextThread);
  scrollToBottom();

  sending = true;
  const controller = new AbortController();
  abortController = controller;
  liveProgress = {
    phase: "thinking",
    statusText: "Connecting to model...",
    wipText: "",
    completionTokens: 0,
    tokensPerSec: 0,
    elapsedMs: 0,
  };
  scrollToBottom();

  try {
    const res = await studioApi.sendChatStream(
      slug,
      nextThread.map((m) => ({ role: m.role, content: m.content })),
      {
        signal: controller.signal,
        onProgress: (progress) => {
          liveProgress = progress;
          scrollToBottom();
        },
      },
    );
    const assistantItem: ChatThreadItem = {
      id: `a-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      role: "assistant",
      content: res.reply,
      changeSummary: res.changeSummary,
      proposedRecipe: res.proposedRecipe,
      recipeDiff: res.recipeDiff,
      localeEdits: res.localeEdits,
      applied: false,
      metrics: res.metrics,
    };
    workspace.setChatThread(slug, [...nextThread, assistantItem]);
    scrollToBottom();
  } catch (err) {
    if (!controller.signal.aborted) {
      error = err instanceof Error ? err.message : String(err);
    }
  } finally {
    sending = false;
    liveProgress = null;
    if (abortController === controller) {
      abortController = null;
    }
  }
}

function stopGeneration(): void {
  abortController?.abort();
}

async function applyProposal(item: ChatThreadItem): Promise<void> {
  if (applyingId || item.applied) return;
  if (!item.proposedRecipe && (!item.localeEdits || item.localeEdits.length === 0)) return;

  error = "";
  applyingId = item.id;
  try {
    const res = await studioApi.applyChatEdits(slug, {
      ...(item.proposedRecipe ? { recipe: item.proposedRecipe } : {}),
      ...(item.localeEdits && item.localeEdits.length > 0 ? { localeEdits: item.localeEdits } : {}),
    });
    const updated = thread.map((m) => (m.id === item.id ? { ...m, applied: true } : m));
    workspace.setChatThread(slug, updated);
    if (res.recipeUpdated) {
      workspace.bumpRecipeVersion();
      void workspace.refreshProjects();
    }
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  } finally {
    applyingId = null;
  }
}

function handleKeydown(e: KeyboardEvent): void {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    void sendPrompt();
  }
}

function handleWindowKeydown(e: KeyboardEvent): void {
  if (e.key === "Escape" && workspace.chatOpen) {
    workspace.chatOpen = false;
  }
}
</script>

<svelte:window onkeydown={handleWindowKeydown} />

{#if workspace.chatOpen}
  <button
    type="button"
    class="chat-backdrop"
    aria-label="Close Fix & Edit chat"
    onclick={() => (workspace.chatOpen = false)}
  ></button>

  <aside class="chat-drawer" aria-label="Fix and edit assistant">
    <header class="chat-header">
      <div class="chat-title">
        <Icon name="message" size={16} />
        <div>
          <h2>Ask to Fix or Edit</h2>
          <p class="chat-sub mono">{slug}</p>
        </div>
      </div>

      <div class="chat-header-actions">
        {#if thread.length > 0}
          <button
            type="button"
            class="btn btn-sm"
            onclick={() => workspace.clearChatThread(slug)}
            disabled={sending}
          >
            Clear
          </button>
        {/if}
        <button
          type="button"
          class="icon-btn"
          aria-label="Close chat"
          onclick={() => (workspace.chatOpen = false)}
        >
          <Icon name="close" size={16} />
        </button>
      </div>
    </header>

    <div class="chat-body" bind:this={scrollEl}>
      {#if thread.length === 0}
        <div class="chat-empty">
          <p class="empty-lead">
            Describe what you want to fix or edit — recipe balance, stats, palette, exemplars, or
            built storylet text &amp; translations.
          </p>
          <div class="quick-list">
            {#each QUICK_PROMPTS as prompt}
              <button
                type="button"
                class="quick-chip"
                onclick={() => sendPrompt(prompt)}
                disabled={sending}
              >
                {prompt}
              </button>
            {/each}
          </div>
        </div>
      {:else}
        {#each thread as item (item.id)}
          <div class="msg" class:user={item.role === "user"} class:assistant={item.role === "assistant"}>
            <div class="msg-bubble">
              <div class="msg-text">{item.content}</div>

              {#if item.proposedRecipe || (item.localeEdits && item.localeEdits.length > 0)}
                <div class="proposal-card">
                  <div class="proposal-head">
                    <span class="proposal-title">
                      {item.changeSummary || "Proposed Changes"}
                    </span>
                    {#if item.applied}
                      <span class="badge badge-success">Applied</span>
                    {/if}
                  </div>

                  {#if item.recipeDiff && item.recipeDiff.length > 0}
                    <ul class="diff-list">
                      {#each item.recipeDiff as line}
                        <li>{line}</li>
                      {/each}
                    </ul>
                  {/if}

                  {#if item.localeEdits && item.localeEdits.length > 0}
                    <div class="locale-edits">
                      <div class="locale-edits-label">
                        {item.localeEdits.length} built text edit(s):
                      </div>
                      {#each item.localeEdits.slice(0, 6) as edit}
                        <div class="locale-edit-row mono">
                          <span class="edit-key">{edit.locale}/{edit.chunkId}:{edit.key}</span>
                          <span class="edit-val">{edit.value}</span>
                        </div>
                      {/each}
                    </div>
                  {/if}

                  <div class="proposal-actions">
                    {#if !item.applied}
                      <button
                        type="button"
                        class="btn btn-sm btn-primary"
                        onclick={() => applyProposal(item)}
                        disabled={applyingId === item.id}
                      >
                        <Icon name="check" size={13} />
                        <span>{applyingId === item.id ? "Applying..." : "Apply Changes"}</span>
                      </button>
                    {:else if item.proposedRecipe}
                      <a
                        class="btn btn-sm"
                        href="/projects/{slug}/run"
                        onclick={() => (workspace.chatOpen = false)}
                      >
                        <Icon name="play" size={13} />
                        <span>Go to Forge Run</span>
                      </a>
                    {/if}
                  </div>
                </div>
              {/if}

              {#if item.role === "assistant" && item.metrics}
                <div class="msg-meta mono tabular">
                  <span>{item.metrics.tokensPerSec.toFixed(1)} tok/s</span>
                  <span>·</span>
                  <span>{item.metrics.completionTokens} tok</span>
                  <span>·</span>
                  <span>{(item.metrics.durationMs / 1000).toFixed(1)}s</span>
                </div>
              {/if}
            </div>
          </div>
        {/each}
      {/if}

      {#if sending}
        <div class="msg assistant">
          <div class="msg-bubble wip-bubble" aria-live="polite">
            <div class="wip-header">
              <span class="wip-status">
                <span class="wip-dot" aria-hidden="true"></span>
                <span>{liveProgress?.statusText ?? "Thinking..."}</span>
              </span>
              <span class="wip-telemetry mono tabular">
                {#if liveProgress && liveProgress.tokensPerSec > 0}
                  <span class="wip-tps">{liveProgress.tokensPerSec.toFixed(1)} tok/s</span>
                {/if}
                {#if liveProgress && liveProgress.completionTokens > 0}
                  <span>{liveProgress.completionTokens} tok</span>
                {/if}
                <span>{((liveProgress?.elapsedMs ?? 0) / 1000).toFixed(1)}s</span>
              </span>
            </div>

            {#if liveProgress?.reasoningText}
              <div class="wip-reasoning">
                <span class="wip-reasoning-label mono">Reasoning</span>
                <div class="wip-reasoning-body">{liveProgress.reasoningText}</div>
              </div>
            {/if}

            {#if liveProgress?.wipText}
              <div class="msg-text wip-text">
                {liveProgress.wipText}<span class="wip-cursor" aria-hidden="true"></span>
              </div>
            {/if}
          </div>
        </div>
      {/if}
    </div>

    {#if error}
      <div class="chat-error" role="alert">{error}</div>
    {/if}

    <form
      class="chat-composer"
      onsubmit={(e) => {
        e.preventDefault();
        void sendPrompt();
      }}
    >
      <textarea
        bind:value={input}
        rows="2"
        placeholder="Ask to fix an issue or edit your world..."
        onkeydown={handleKeydown}
        disabled={sending}
      ></textarea>
      {#if sending}
        <button type="button" class="btn btn-danger send-btn" onclick={stopGeneration}>
          <Icon name="pause" size={14} />
          <span>Stop</span>
        </button>
      {:else}
        <button type="submit" class="btn btn-primary send-btn" disabled={!input.trim()}>
          <Icon name="send" size={14} />
          <span>Send</span>
        </button>
      {/if}
    </form>
  </aside>
{/if}

<style>
  .chat-backdrop {
    position: fixed;
    inset: 0;
    z-index: 60;
    background: rgba(15, 24, 30, 0.35);
    border: none;
    cursor: default;
  }

  .chat-drawer {
    position: fixed;
    top: 0;
    right: 0;
    bottom: 0;
    width: min(440px, 100vw);
    z-index: 70;
    background: var(--bg-surface);
    border-left: 1px solid var(--border-subtle);
    box-shadow: -8px 0 32px rgba(15, 24, 30, 0.16);
    display: flex;
    flex-direction: column;
  }

  .chat-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 14px 16px;
    border-bottom: 1px solid var(--border-subtle);
    background: var(--bg-surface);
  }

  .chat-title {
    display: flex;
    align-items: center;
    gap: 10px;
    color: var(--ink-primary);
  }

  .chat-title h2 {
    margin: 0;
    font-size: 14.5px;
    font-weight: 700;
    line-height: 1.2;
  }

  .chat-sub {
    margin: 2px 0 0;
    font-size: 11.5px;
    color: var(--ink-muted);
  }

  .chat-header-actions {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .icon-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 30px;
    height: 30px;
    border-radius: 6px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-recessed);
    color: var(--ink-secondary);
    cursor: pointer;
  }

  .icon-btn:hover {
    color: var(--ink-primary);
    border-color: var(--border-strong);
  }

  .chat-body {
    flex: 1;
    overflow-y: auto;
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    background: var(--bg-ground);
  }

  .chat-empty {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 8px 4px;
  }

  .empty-lead {
    margin: 0;
    font-size: 13px;
    line-height: 1.5;
    color: var(--ink-secondary);
  }

  .quick-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .quick-chip {
    text-align: left;
    padding: 10px 12px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    color: var(--ink-primary);
    font-size: 12.5px;
    line-height: 1.35;
    cursor: pointer;
    transition: border-color var(--dur-fast) var(--ease-out);
  }

  .quick-chip:hover {
    border-color: var(--accent);
  }

  .msg {
    display: flex;
  }

  .msg.user {
    justify-content: flex-end;
  }

  .msg.assistant {
    justify-content: flex-start;
  }

  .msg-bubble {
    max-width: 92%;
    padding: 10px 13px;
    border-radius: var(--radius-md);
    font-size: 13px;
    line-height: 1.5;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .msg.user .msg-bubble {
    background: var(--rail-bg);
    color: #ffffff;
  }

  .msg.assistant .msg-bubble {
    background: var(--bg-surface);
    color: var(--ink-primary);
    border: 1px solid var(--border-subtle);
  }

  .msg-text {
    white-space: pre-wrap;
    word-break: break-word;
  }

  .msg-meta {
    display: flex;
    align-items: center;
    gap: 5px;
    font-size: 11px;
    color: var(--ink-muted);
    padding-top: 2px;
  }

  .wip-bubble {
    width: 92%;
    gap: 8px;
  }

  .wip-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
    font-size: 11.5px;
    color: var(--ink-secondary);
  }

  .wip-status {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    font-weight: 600;
    color: var(--ink-primary);
  }

  .wip-dot {
    width: 7px;
    height: 7px;
    border-radius: 999px;
    background: var(--accent);
    animation: wip-pulse 1.2s ease-in-out infinite;
    flex-shrink: 0;
  }

  .wip-telemetry {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    font-size: 11px;
    color: var(--ink-muted);
  }

  .wip-tps {
    color: var(--accent);
    font-weight: 600;
  }

  .wip-reasoning {
    padding: 7px 9px;
    border-radius: var(--radius-sm);
    background: var(--bg-recessed);
    border: 1px solid var(--border-subtle);
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .wip-reasoning-label {
    font-size: 10px;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--ink-muted);
  }

  .wip-reasoning-body {
    font-size: 11.5px;
    line-height: 1.45;
    color: var(--ink-secondary);
    white-space: pre-wrap;
    word-break: break-word;
    max-height: 92px;
    overflow-y: auto;
  }

  .wip-text {
    color: var(--ink-primary);
  }

  .wip-cursor {
    display: inline-block;
    width: 2px;
    height: 1em;
    margin-left: 2px;
    vertical-align: -0.15em;
    background: var(--accent);
    animation: wip-blink 1s steps(2, start) infinite;
  }

  @keyframes wip-pulse {
    0%,
    100% {
      opacity: 1;
      transform: scale(1);
    }
    50% {
      opacity: 0.4;
      transform: scale(0.85);
    }
  }

  @keyframes wip-blink {
    0%,
    100% {
      opacity: 1;
    }
    50% {
      opacity: 0;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .wip-dot,
    .wip-cursor {
      animation: none;
    }
  }

  .proposal-card {
    padding: 10px 12px;
    border-radius: var(--radius-sm);
    background: var(--bg-recessed);
    border: 1px solid var(--border-subtle);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .proposal-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .proposal-title {
    font-size: 12px;
    font-weight: 700;
    color: var(--ink-primary);
  }

  .diff-list {
    margin: 0;
    padding-left: 16px;
    font-size: 12px;
    color: var(--ink-secondary);
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .locale-edits {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .locale-edits-label {
    font-size: 11.5px;
    font-weight: 600;
    color: var(--ink-secondary);
  }

  .locale-edit-row {
    font-size: 11px;
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 5px 7px;
    border-radius: 4px;
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
  }

  .edit-key {
    color: var(--ink-muted);
  }

  .edit-val {
    color: var(--ink-primary);
    word-break: break-word;
  }

  .proposal-actions {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .chat-error {
    padding: 8px 14px;
    font-size: 12px;
    color: var(--danger);
    background: rgba(220, 38, 38, 0.08);
    border-top: 1px solid rgba(220, 38, 38, 0.2);
  }

  .chat-composer {
    padding: 12px 14px;
    border-top: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    display: flex;
    gap: 8px;
    align-items: flex-end;
  }

  .chat-composer textarea {
    flex: 1;
    resize: none;
    padding: 8px 10px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background: var(--bg-ground);
    color: var(--ink-primary);
    font: inherit;
    font-size: 13px;
    line-height: 1.4;
  }

  .send-btn {
    flex-shrink: 0;
  }
</style>
