import type { HarnessDiagnostic } from "@zerostory/schema";
import type { MonteCarloReport } from "./monte-carlo.ts";
import type { ProducerConsumerMap, WorldBundleData } from "./static-validator.ts";

export interface CoverageReportInput {
  worldTitle: string;
  bundle: WorldBundleData;
  monteCarlo: MonteCarloReport;
  producerConsumerMap: ProducerConsumerMap;
  diagnostics: HarnessDiagnostic[];
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function generateCoverageReportHtml(input: CoverageReportInput): string {
  const { worldTitle, bundle, monteCarlo, producerConsumerMap, diagnostics } = input;
  const maxVisits = Math.max(1, ...Object.values(monteCarlo.storyletVisits));

  const chunkSections = Object.entries(bundle.chunks)
    .map(([chunkId, chunk]) => {
      const cells = chunk.storylets
        .map((s) => {
          const visits = monteCarlo.storyletVisits[s.id] ?? 0;
          const intensity = Math.min(1, visits / maxVisits);
          const bg =
            visits === 0
              ? "rgba(231,111,81,0.28)"
              : `rgba(91,192,190,${(0.18 + intensity * 0.65).toFixed(2)})`;
          const badge = s.isBeatCheckpoint ? '<span class="beat">BEAT</span>' : "";
          return `<button type="button" class="cell" data-inspect-id="${escapeHtml(s.id)}" style="background:${bg}">
            <div class="cell-head"><strong>${escapeHtml(s.id)}</strong>${badge}</div>
            <div class="cell-meta">${visits} visits • ${escapeHtml(s.bgTag)}</div>
          </button>`;
        })
        .join("");

      return `<section class="chunk-block">
        <h3>${escapeHtml(chunkId)} <span class="muted">(${chunk.storylets.length} storylets)</span></h3>
        <div class="matrix-grid">${cells}</div>
      </section>`;
    })
    .join("");

  const endingRows = bundle.globalChunk.endings
    .map((e) => {
      const cov = monteCarlo.endingCoverage[e.id];
      const hits = cov?.hits ?? 0;
      const pct = ((cov?.share ?? 0) * 100).toFixed(1);
      const status = hits === 0 ? (e.secret ? "secret (0)" : "UNREACHABLE") : `${hits} (${pct}%)`;
      return `<tr class="ending-row" data-inspect-id="ending:${escapeHtml(e.id)}">
        <td><strong>${escapeHtml(e.id)}</strong></td>
        <td>${escapeHtml(e.category)}${e.secret ? " • secret" : ""}</td>
        <td>${status}</td>
        <td><div class="bar"><div class="bar-fill" style="width:${Math.min(100, Number(pct))}%"></div></div></td>
      </tr>`;
    })
    .join("");

  const diagRows =
    diagnostics.length === 0
      ? '<p class="ok">Zero diagnostics — all gates passed.</p>'
      : `<ul>${diagnostics
          .map(
            (d) =>
              `<li class="diag-${d.severity}"><strong>[${escapeHtml(d.code)}]</strong> ${escapeHtml(d.message)}</li>`,
          )
          .join("")}</ul>`;

  const embeddedData = JSON.stringify({
    producerConsumerMap,
    endingTraces: Object.fromEntries(
      Object.entries(monteCarlo.endingCoverage)
        .filter(([, c]) => c.sampleTrace !== undefined)
        .map(([id, c]) => [`ending:${id}`, c.sampleTrace]),
    ),
  }).replace(/</g, "\\u003c");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(worldTitle)} — ZeroStory Coverage Report</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; background:#0b132b; color:#f8fafc; margin:0; padding:20px; line-height:1.5; }
  h1,h2,h3 { margin:0 0 10px; }
  .summary { display:grid; grid-template-columns:repeat(auto-fit,minmax(160px,1fr)); gap:12px; margin-bottom:24px; }
  .kpi { background:#1c2541; border:1px solid rgba(255,255,255,0.12); border-radius:10px; padding:12px 14px; }
  .kpi-val { font-size:1.5rem; font-weight:700; color:#5bc0be; }
  .kpi-lbl { font-size:0.8rem; color:#cbd5e1; }
  .layout { display:grid; grid-template-columns: 1fr 340px; gap:20px; align-items:start; }
  @media (max-width: 900px) { .layout { grid-template-columns: 1fr; } }
  .chunk-block { margin-bottom:18px; }
  .matrix-grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(180px,1fr)); gap:8px; }
  .cell { text-align:left; border:1px solid rgba(255,255,255,0.14); border-radius:8px; padding:10px; color:#f8fafc; cursor:pointer; font:inherit; }
  .cell:hover { border-color:#f4a261; }
  .cell-head { display:flex; justify-content:space-between; gap:6px; align-items:center; font-size:0.86rem; }
  .cell-meta { font-size:0.75rem; color:#e2e8f0; margin-top:4px; }
  .beat { font-size:0.65rem; background:#f4a261; color:#0b132b; padding:1px 5px; border-radius:4px; font-weight:700; }
  .muted { color:#94a3b8; font-weight:400; font-size:0.85rem; }
  table { width:100%; border-collapse:collapse; margin-bottom:20px; }
  th, td { text-align:left; padding:8px; border-bottom:1px solid rgba(255,255,255,0.1); font-size:0.86rem; }
  .ending-row { cursor:pointer; }
  .ending-row:hover { background:rgba(255,255,255,0.05); }
  .bar { width:120px; height:8px; background:rgba(255,255,255,0.12); border-radius:99px; overflow:hidden; }
  .bar-fill { height:100%; background:#5bc0be; }
  .inspector { position:sticky; top:16px; background:#1c2541; border:1px solid rgba(255,255,255,0.14); border-radius:12px; padding:16px; }
  .diag-error { color:#ffb4a2; }
  .diag-warning { color:#e9c46a; }
  .ok { color:#5bc0be; }
  pre { background:#0b132b; padding:10px; border-radius:8px; overflow:auto; font-size:0.75rem; max-height:220px; }
</style>
</head>
<body>
  <h1>${escapeHtml(worldTitle)} — Phase/Beat Matrix &amp; Coverage Heatmap</h1>
  <div class="summary">
    <div class="kpi"><div class="kpi-val">${monteCarlo.totalRuns}</div><div class="kpi-lbl">Monte Carlo Runs</div></div>
    <div class="kpi"><div class="kpi-val">${(monteCarlo.winRate * 100).toFixed(1)}%</div><div class="kpi-lbl">Win Rate</div></div>
    <div class="kpi"><div class="kpi-val">${(monteCarlo.maxEndingShare * 100).toFixed(1)}%</div><div class="kpi-lbl">Max Ending Share</div></div>
    <div class="kpi"><div class="kpi-val">${monteCarlo.softLockCount}</div><div class="kpi-lbl">Soft Locks</div></div>
    <div class="kpi"><div class="kpi-val">${monteCarlo.avgTurns.toFixed(1)}</div><div class="kpi-lbl">Avg Turns</div></div>
  </div>
  <div class="layout">
    <div>
      <h2>Phase / Beat Matrix</h2>
      ${chunkSections}
      <h2>Ending Distribution</h2>
      <table>
        <thead><tr><th>Ending</th><th>Category</th><th>Hits</th><th>Share</th></tr></thead>
        <tbody>${endingRows}</tbody>
      </table>
      <h2>Diagnostics</h2>
      ${diagRows}
    </div>
    <aside class="inspector" id="inspector">
      <h3>1-Hop Inspector</h3>
      <p class="muted">Click any storylet or ending cell to inspect upstream flag/item producers, downstream consumers, and bot replay traces.</p>
    </aside>
  </div>
  <script>
    const DATA = ${embeddedData};
    const inspector = document.getElementById("inspector");
    function inspect(id) {
      const produced = [];
      const consumed = [];
      for (const [kind, map] of [["flag", DATA.producerConsumerMap.flags], ["item", DATA.producerConsumerMap.items]]) {
        for (const [name, entry] of Object.entries(map)) {
          if (entry.producers.includes(id)) produced.push(kind + ":" + name + " -> [" + entry.consumers.join(", ") + "]");
          if (entry.consumers.includes(id)) consumed.push(kind + ":" + name + " <- [" + entry.producers.join(", ") + "]");
        }
      }
      const trace = DATA.endingTraces[id];
      inspector.innerHTML =
        "<h3>" + id + "</h3>" +
        "<p><strong>Produces (downstream):</strong></p>" +
        (produced.length ? "<ul>" + produced.map(x => "<li>" + x + "</li>").join("") + "</ul>" : "<p class='muted'>None</p>") +
        "<p><strong>Consumes (upstream):</strong></p>" +
        (consumed.length ? "<ul>" + consumed.map(x => "<li>" + x + "</li>").join("") + "</ul>" : "<p class='muted'>None</p>") +
        (trace ? "<p><strong>Bot Replay Trace (" + trace.strategy + ", seed " + trace.seed + "):</strong></p><pre>" + trace.choiceTrace.join("\\n") + "</pre>" : "");
    }
    document.querySelectorAll("[data-inspect-id]").forEach(el => {
      el.addEventListener("click", () => inspect(el.getAttribute("data-inspect-id")));
    });
  </script>
</body>
</html>`;
}
