<script lang="ts">
import { page } from "$app/state";

const slug = $derived(page.params.slug ?? "");
</script>

<div class="header">
  <h1>Coverage Heatmap: {slug}</h1>
  <a href="/projects/{slug}/preview">9:16 Preview &amp; Export →</a>
</div>

<iframe
  class="report-frame"
  title="Phase/Beat Matrix and Coverage Heatmap"
  src="/api/projects/{slug}/report"
></iframe>

<style>
  .header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 12px;
  }
  a {
    color: #5bc0be;
    text-decoration: none;
    font-weight: 600;
  }
  .report-frame {
    width: 100%;
    height: calc(100vh - 150px);
    border: 1px solid rgba(255, 255, 255, 0.14);
    border-radius: 12px;
    background: #0b132b;
  }
</style>
