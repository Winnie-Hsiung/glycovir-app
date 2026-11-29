/* GlycoVir — Interactive Scientific SVG Visualizations
 * Renders crisp, zero-dependency SVG analytics from aggregated NER results:
 *   1. Entity Category Proportion Donut Chart
 *   2. Paper × Entity Label Co-Occurrence Heatmap Matrix
 *   3. Publication Timeline / Per-Paper Entity Density Chart
 *   4. Top Entity Mentions Ranked Lollipop Plot
 */
(function (global) {
  "use strict";

  const GlycoVir = (global.GlycoVir = global.GlycoVir || {});

  function esc(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function truncate(str, max) {
    const s = String(str || "");
    return s.length > max ? s.slice(0, max - 1) + "…" : s;
  }

  function getColor(label, colourMap) {
    const pair = colourMap && colourMap[label];
    return pair ? pair[0] : "#0F766E";
  }

  // ── 1. Entity Category Proportion Donut Chart ────────────────────
  GlycoVir.renderDonutChart = function (container, labelCounts, colourMap, selectedLabel, onSelectLabel) {
    if (!container) return;
    const entries = Object.entries(labelCounts || {});
    if (!entries.length) {
      container.innerHTML = `<div class="viz-empty">No annotated entities to chart yet.</div>`;
      return;
    }

    const total = entries.reduce((sum, [, v]) => sum + v, 0) || 1;
    const size = 210;
    const cx = size / 2;
    const cy = size / 2;
    const r = 74;
    const strokeW = 24;
    const circumference = 2 * Math.PI * r;

    let offset = 0;
    const slices = entries.map(([lbl, cnt]) => {
      const frac = cnt / total;
      const dash = frac * circumference;
      const gap = entries.length > 1 ? 1.5 : 0;
      const seg = {
        label: lbl,
        count: cnt,
        pct: ((cnt / total) * 100).toFixed(1),
        color: getColor(lbl, colourMap),
        dash: Math.max(0, dash - gap),
        offset,
      };
      offset += dash;
      return seg;
    });

    const selectedEntry = selectedLabel
      ? slices.find((s) => s.label === selectedLabel)
      : null;
    const centerVal = selectedEntry ? selectedEntry.count.toLocaleString() : total.toLocaleString();
    const centerSub = selectedEntry ? `${selectedEntry.pct}% · ${truncate(selectedEntry.label, 14)}` : "Total Mentions";

    const circlesSvg = slices
      .map((s) => {
        const isSel = selectedLabel === s.label;
        const dimmed = selectedLabel && !isSel;
        return `<circle
          class="donut-seg ${isSel ? "is-selected" : ""}"
          data-label="${esc(s.label)}"
          data-count="${s.count}"
          data-pct="${s.pct}"
          cx="${cx}" cy="${cy}" r="${r}"
          fill="none"
          stroke="${esc(s.color)}"
          stroke-width="${isSel ? strokeW + 4 : strokeW}"
          stroke-dasharray="${s.dash.toFixed(2)} ${circumference.toFixed(2)}"
          stroke-dashoffset="${(-s.offset).toFixed(2)}"
          opacity="${dimmed ? "0.28" : "1"}"
          transform="rotate(-90 ${cx} ${cy})"
        ><title>${esc(s.label)}: ${s.count.toLocaleString()} (${s.pct}%)</title></circle>`;
      })
      .join("");

    container.innerHTML = `
      <div class="donut-wrap">
        <svg viewBox="0 0 ${size} ${size}" class="viz-svg donut-svg" role="img" aria-label="Entity label distribution donut chart">
          <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#E2E8F0" stroke-width="${strokeW}" />
          ${circlesSvg}
          <text x="${cx}" y="${cy - 4}" text-anchor="middle" class="donut-center-val">${esc(centerVal)}</text>
          <text x="${cx}" y="${cy + 15}" text-anchor="middle" class="donut-center-sub">${esc(centerSub)}</text>
        </svg>
        <div class="donut-hover-readout" aria-live="polite">
          ${selectedEntry
            ? `Filtered: <strong>${esc(selectedEntry.label)}</strong> · ${selectedEntry.count.toLocaleString()} mentions (${selectedEntry.pct}%)`
            : `Hover or click any segment to filter across tables`}
        </div>
      </div>
    `;

    const readout = container.querySelector(".donut-hover-readout");
    container.querySelectorAll(".donut-seg").forEach((el) => {
      el.addEventListener("mouseenter", () => {
        const l = el.getAttribute("data-label");
        const c = Number(el.getAttribute("data-count")).toLocaleString();
        const p = el.getAttribute("data-pct");
        if (readout) readout.innerHTML = `<strong>${esc(l)}</strong> · ${c} mentions (${p}%)`;
      });
      el.addEventListener("mouseleave", () => {
        if (!readout) return;
        readout.innerHTML = selectedEntry
          ? `Filtered: <strong>${esc(selectedEntry.label)}</strong> · ${selectedEntry.count.toLocaleString()} mentions (${selectedEntry.pct}%)`
          : `Hover or click any segment to filter across tables`;
      });
      el.addEventListener("click", () => {
        if (typeof onSelectLabel === "function") {
          onSelectLabel(el.getAttribute("data-label"));
        }
      });
    });
  };

  // ── 2. Paper × Entity Label Co-Occurrence Heatmap Matrix ─────────
  GlycoVir.renderHeatmap = function (container, agg, colourMap, selectedLabel, onCellClick) {
    if (!container) return;
    const papers = (agg?.papers || []).slice().sort((a, b) => b.entities.length - a.entities.length).slice(0, 12);
    const labels = Object.keys(agg?.labelCounts || {}).slice(0, 11);

    if (!papers.length || !labels.length) {
      container.innerHTML = `<div class="viz-empty">Run an annotation pipeline to generate the Paper × Entity co-occurrence matrix.</div>`;
      return;
    }

    let maxCell = 1;
    papers.forEach((p) => {
      const row = agg.paperCounts[p.pmid] || {};
      labels.forEach((l) => {
        if ((row[l] || 0) > maxCell) maxCell = row[l];
      });
    });

    function heatFill(val) {
      if (!val) return "#F7F8F8";
      const ratio = val / maxCell;
      if (ratio <= 0.25) return "#D2ECEA";
      if (ratio <= 0.5) return "#6BC0BC";
      if (ratio <= 0.75) return "#13807A";
      return "#0A4A46";
    }

    function heatText(val) {
      if (!val) return "#C2C8C8";
      return val / maxCell > 0.5 ? "#FFFFFF" : "#222525";
    }

    const colHeaders = labels
      .map((l) => {
        const isSel = selectedLabel === l;
        const short = l.replace("GLYCOSIDIC_LINKAGE", "LINKAGE").replace("GLYCAN_CHAIN", "G_CHAIN").replace("IAV_PROTEIN", "PROTEIN").replace("IAV_SUBTYPE", "SUBTYPE").replace("AMINO_ACID", "AA");
        return `<th class="hm-col-head ${isSel ? "is-selected" : ""}" title="${esc(l)}" data-label="${esc(l)}">
          <span class="hm-swatch" style="background:${esc(getColor(l, colourMap))};"></span>${esc(short)}
        </th>`;
      })
      .join("");

    const bodyRows = papers
      .map((p) => {
        const counts = agg.paperCounts[p.pmid] || {};
        const label = /^\d+$/.test(String(p.pmid)) ? `PMID:${p.pmid}` : truncate(p.pmid, 14);
        const cells = labels
          .map((l) => {
            const v = counts[l] || 0;
            const bg = heatFill(v);
            const fg = heatText(v);
            return `<td class="hm-cell ${v ? "has-val" : ""}"
              style="background:${bg};color:${fg};"
              data-pmid="${esc(p.pmid)}"
              data-label="${esc(l)}"
              title="${esc(label)} · ${esc(l)}: ${v} mention${v === 1 ? "" : "s"}"
            >${v || "·"}</td>`;
          })
          .join("");

        return `<tr>
          <th class="hm-row-head" title="${esc(p.title || label)}">
            <span class="mono hm-pmid">${esc(label)}</span>
            <span class="hm-paper-title">${esc(truncate(p.title || p.journal || "", 34))}</span>
          </th>
          ${cells}
        </tr>`;
      })
      .join("");

    const midVal = Math.max(1, Math.round(maxCell / 2));
    container.innerHTML = `
      <div class="hm-scroll">
        <table class="hm-table" aria-label="Paper by entity label heatmap">
          <thead>
            <tr>
              <th class="hm-corner">Paper / Source</th>
              ${colHeaders}
            </tr>
          </thead>
          <tbody>${bodyRows}</tbody>
        </table>
      </div>
      <div class="hm-legend">
        <span class="hm-legend-label">Mention density:</span>
        <span class="hm-step"><i style="background:#F7F8F8;border:1px solid #DCDFE0;"></i>0</span>
        <span class="hm-step"><i style="background:#D2ECEA;"></i>1</span>
        <span class="hm-step"><i style="background:#6BC0BC;"></i>${midVal}</span>
        <span class="hm-step"><i style="background:#13807A;"></i>${Math.max(midVal + 1, Math.round(maxCell * 0.75))}</span>
        <span class="hm-step"><i style="background:#0A4A46;"></i>${maxCell}</span>
        <span class="hm-legend-hint">Click any populated cell to filter sentences below</span>
      </div>
    `;

    container.querySelectorAll(".hm-cell.has-val").forEach((cell) => {
      cell.addEventListener("click", () => {
        if (typeof onCellClick === "function") {
          onCellClick(cell.getAttribute("data-label"), cell.getAttribute("data-pmid"));
        }
      });
    });

    container.querySelectorAll(".hm-col-head").forEach((th) => {
      th.addEventListener("click", () => {
        if (typeof onCellClick === "function") {
          onCellClick(th.getAttribute("data-label"), null);
        }
      });
    });
  };

  // ── 3. Top Entity Mentions Ranked Lollipop Chart ─────────────────
  GlycoVir.renderTopMentionsChart = function (container, agg, colourMap, selectedLabel, onSelectTerm) {
    if (!container) return;
    let list = (agg?.freqList || []).slice();
    if (selectedLabel) list = list.filter((item) => item.label === selectedLabel);
    const top = list.slice(0, 12);

    if (!top.length) {
      container.innerHTML = `<div class="viz-empty">No recurring entity terms match the active filter.</div>`;
      return;
    }

    const maxVal = top[0].count || 1;
    const rowH = 28;
    const padL = 165;
    const padR = 54;
    const padT = 10;
    const padB = 22;
    const width = 520;
    const plotW = width - padL - padR;
    const height = padT + top.length * rowH + padB;

    const gridTicks = [0, 0.25, 0.5, 0.75, 1].map((frac) => {
      const x = padL + frac * plotW;
      const val = Math.round(frac * maxVal);
      return `
        <line x1="${x.toFixed(1)}" y1="${padT}" x2="${x.toFixed(1)}" y2="${height - padB}" stroke="#E2E8F0" stroke-width="1" stroke-dasharray="${frac === 0 ? "none" : "2 3"}" />
        <text x="${x.toFixed(1)}" y="${height - 6}" text-anchor="middle" class="viz-axis-tick">${val}</text>
      `;
    }).join("");

    const rowsSvg = top
      .map((item, idx) => {
        const y = padT + idx * rowH + rowH / 2;
        const xEnd = padL + (item.count / maxVal) * plotW;
        const color = getColor(item.label, colourMap);
        return `
          <g class="lollipop-row" data-term="${esc(item.entity)}" data-label="${esc(item.label)}" role="button" tabindex="0">
            <rect x="0" y="${y - rowH / 2}" width="${width}" height="${rowH}" fill="transparent" class="lollipop-hit" />
            <text x="${padL - 10}" y="${y + 4}" text-anchor="end" class="lollipop-label">${esc(truncate(item.entity, 22))}</text>
            <line x1="${padL}" y1="${y}" x2="${xEnd.toFixed(1)}" y2="${y}" stroke="${esc(color)}" stroke-width="2.5" stroke-linecap="round" />
            <circle cx="${xEnd.toFixed(1)}" cy="${y}" r="5" fill="${esc(color)}" stroke="#FFFFFF" stroke-width="1.5" />
            <text x="${(xEnd + 9).toFixed(1)}" y="${y + 4}" class="lollipop-val">${item.count}</text>
            <title>${esc(item.entity)} [${esc(item.label)}]: ${item.count} mentions across ${item.pmids.length} paper(s)</title>
          </g>
        `;
      })
      .join("");

    container.innerHTML = `
      <svg viewBox="0 0 ${width} ${height}" class="viz-svg lollipop-svg" role="img" aria-label="Top entity mentions lollipop plot">
        ${gridTicks}
        ${rowsSvg}
      </svg>
    `;

    container.querySelectorAll(".lollipop-row").forEach((g) => {
      const trigger = () => {
        if (typeof onSelectTerm === "function") {
          onSelectTerm(g.getAttribute("data-term"));
        }
      };
      g.addEventListener("click", trigger);
      g.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          trigger();
        }
      });
    });
  };

  // ── 4. Publication Year Trend OR Per-Paper Entity Density Chart ──
  GlycoVir.renderTrendOrDensityChart = function (container, agg, onFilterQuery) {
    if (!container) return;
    const papers = agg?.papers || [];
    if (!papers.length) {
      container.innerHTML = `<div class="viz-empty">No papers available for temporal or density analysis.</div>`;
      return;
    }

    // Group by valid 4-digit publication year if at least 2 distinct years exist
    const yearMap = new Map();
    papers.forEach((p) => {
      const y = String(p.year || "").trim();
      if (/^(19|20)\d{2}$/.test(y)) {
        const cur = yearMap.get(y) || { key: y, papers: 0, entities: 0, sentences: 0 };
        cur.papers += 1;
        cur.entities += p.entities.length;
        cur.sentences += p.sentences.length;
        yearMap.set(y, cur);
      }
    });

    let mode = "year";
    let series = [];
    if (yearMap.size >= 2) {
      series = Array.from(yearMap.values()).sort((a, b) => Number(a.key) - Number(b.key)).slice(-12);
    } else {
      mode = "paper";
      series = papers
        .slice()
        .sort((a, b) => b.entities.length - a.entities.length)
        .slice(0, 10)
        .map((p) => ({
          key: /^\d+$/.test(String(p.pmid)) ? p.pmid : truncate(p.pmid, 10),
          fullKey: p.pmid,
          papers: 1,
          entities: p.entities.length,
          sentences: p.sentences.length,
          title: p.title,
        }));
    }

    const maxEntities = Math.max(...series.map((d) => d.entities), 1);
    const width = 520;
    const height = 220;
    const padL = 42;
    const padR = 16;
    const padT = 18;
    const padB = 38;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;
    const slotW = plotW / series.length;
    const barW = Math.min(34, Math.max(12, slotW * 0.56));

    const yTicks = [0, 0.5, 1].map((frac) => {
      const y = padT + plotH - frac * plotH;
      const val = Math.round(frac * maxEntities);
      return `
        <line x1="${padL}" y1="${y.toFixed(1)}" x2="${width - padR}" y2="${y.toFixed(1)}" stroke="#E2E8F0" stroke-width="1" stroke-dasharray="${frac === 0 ? "none" : "2 3"}" />
        <text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" class="viz-axis-tick">${val}</text>
      `;
    }).join("");

    const barsSvg = series
      .map((d, i) => {
        const cx = padL + i * slotW + slotW / 2;
        const barH = Math.max(3, (d.entities / maxEntities) * plotH);
        const y = padT + plotH - barH;
        const sentH = Math.max(2, (Math.min(d.sentences, maxEntities) / maxEntities) * plotH);
        const sentY = padT + plotH - sentH;
        const filterVal = mode === "year" ? d.key : d.fullKey;
        const tip = mode === "year"
          ? `${d.key}: ${d.entities} entities across ${d.papers} paper(s), ${d.sentences} sentence(s)`
          : `${d.fullKey}: ${d.entities} entities in ${d.sentences} sentence(s) — ${d.title || ""}`;
        return `
          <g class="trend-col" data-filter="${esc(filterVal)}" role="button" tabindex="0">
            <rect x="${(cx - barW / 2).toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" rx="2" fill="#13807A" opacity="0.9" class="trend-bar" />
            <circle cx="${cx.toFixed(1)}" cy="${sentY.toFixed(1)}" r="3.5" fill="#4E5454" stroke="#FFFFFF" stroke-width="1.2" />
            <text x="${cx.toFixed(1)}" y="${(y - 5).toFixed(1)}" text-anchor="middle" class="trend-val">${d.entities}</text>
            <text x="${cx.toFixed(1)}" y="${height - 14}" text-anchor="middle" class="viz-axis-tick">${esc(truncate(d.key, 9))}</text>
            <title>${esc(tip)}</title>
          </g>
        `;
      })
      .join("");

    const subtitle = mode === "year"
      ? "Entities (bars) & glycan sentences (markers) by publication year"
      : "Entity mentions (bars) & glycan sentences (markers) per source document";

    container.innerHTML = `
      <div class="viz-subcaption">${subtitle}</div>
      <svg viewBox="0 0 ${width} ${height}" class="viz-svg trend-svg" role="img" aria-label="${esc(subtitle)}">
        ${yTicks}
        ${barsSvg}
      </svg>
    `;

    container.querySelectorAll(".trend-col").forEach((g) => {
      g.addEventListener("click", () => {
        if (typeof onFilterQuery === "function") {
          onFilterQuery(g.getAttribute("data-filter"));
        }
      });
    });
  };

  // ── 5. Export Standalone Publication-Grade Chart SVG ─────────────
  GlycoVir.buildChartSvgBlob = function (agg, colourMap, querySummary) {
    const entries = Object.entries(agg?.labelCounts || {}).slice(0, 12);
    const total = entries.reduce((a, [, v]) => a + v, 0) || 1;
    const maxVal = entries.length ? entries[0][1] : 1;
    const rowH = 30;
    const width = 760;
    const height = 110 + Math.max(entries.length, 1) * rowH;
    const padL = 190;
    const padR = 110;
    const barMaxW = width - padL - padR;

    const rows = entries
      .map(([lbl, cnt], i) => {
        const y = 84 + i * rowH;
        const w = Math.max(4, (cnt / maxVal) * barMaxW);
        const pct = ((cnt / total) * 100).toFixed(1);
        const color = getColor(lbl, colourMap);
        return `
          <text x="${padL - 12}" y="${y + 15}" text-anchor="end" font-family="IBM Plex Sans, Arial, sans-serif" font-size="12" font-weight="600" fill="#0F172A">${esc(lbl)}</text>
          <rect x="${padL}" y="${y + 2}" width="${barMaxW}" height="18" rx="3" fill="#F1F5F9" />
          <rect x="${padL}" y="${y + 2}" width="${w.toFixed(1)}" height="18" rx="3" fill="${esc(color)}" />
          <text x="${padL + barMaxW + 10}" y="${y + 15}" font-family="IBM Plex Mono, monospace" font-size="12" fill="#334155">${cnt} (${pct}%)</text>
        `;
      })
      .join("");

    const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect width="100%" height="100%" fill="#FFFFFF" />
  <rect width="100%" height="58" fill="#13807A" />
  <text x="24" y="31" font-family="IBM Plex Sans, Arial, sans-serif" font-size="18" font-weight="500" fill="#FFFFFF">GlycoVir Entity Distribution</text>
  <text x="24" y="49" font-family="IBM Plex Sans, Arial, sans-serif" font-size="11.5" fill="#D2ECEA">${esc(truncate(querySummary || "Glycan Literature Annotation", 92))} · Total Mentions: ${total}</text>
  <line x1="24" y1="68" x2="${width - 24}" y2="68" stroke="#DCDFE0" stroke-width="1" />
  ${rows}
</svg>`;
    return new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
  };
})(window);
