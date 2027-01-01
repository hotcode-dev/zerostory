<script lang="ts">
import { t } from "../i18n/index.ts";
import type { SeedPromptState } from "../lib/game-store.svelte.ts";

interface Props {
  prompt: SeedPromptState;
  locale: string;
}

let { prompt, locale }: Props = $props();
</script>

<div
  class="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
  role="dialog"
  aria-modal="true"
  data-seed-modal="true"
>
  <div class="flex w-full max-w-sm flex-col gap-3 rounded-2xl border border-rule bg-surface-elevated p-5 shadow-xl">
    <h2 class="text-base font-extrabold text-ink">{t(locale, "seedConfirmTitle")}</h2>
    <p class="text-xs leading-relaxed text-ink-muted">
      {t(locale, "seedConfirmBody", {
        existing: prompt.existingSeed,
        incoming: prompt.incomingSeed,
      })}
    </p>
    <div class="mt-1 grid grid-cols-2 gap-2">
      <button
        type="button"
        data-action="seed-cancel"
        class="tactile-btn min-h-[42px] rounded-xl border border-rule bg-surface px-3 text-xs font-bold text-ink"
        onclick={() => prompt.resolve(false)}
      >
        {t(locale, "seedConfirmCancel")}
      </button>
      <button
        type="button"
        data-action="seed-confirm"
        class="tactile-btn min-h-[42px] rounded-xl bg-accent px-3 text-xs font-bold text-accent-contrast"
        onclick={() => prompt.resolve(true)}
      >
        {t(locale, "seedConfirmProceed")}
      </button>
    </div>
  </div>
</div>
