/* GlycoVir — Client-Side 5-Sheet Styled Excel (.xlsx) & Pipeline Exporter
 * Produces the exact 5 formatted sheets from BiLSTM model in journal annotation.py:
 *   1. Summary
 *   2. All Annotations
 *   3. Per-Paper Breakdown
 *   4. Entity Frequency
 *   5. Annotated Sentences
 * Plus Doccano .jsonl, flat .csv, highlighted .html, and summary .json downloads.
 */
(function (global) {
  "use strict";

  const GlycoVir = (global.GlycoVir = global.GlycoVir || {});

  const NAV_BG = "1A5276";
  const NAV_FG = "FFFFFF";
  const SEC_BG = "D6EAF8";
  const ROW_A = "FDFEFE";
  const ROW_B = "EBF5FB";

  function hexNoHash(color) {
    return String(color || "BDC3C7").replace(/^#/, "").toUpperCase();
  }

  function blendTint(hexColor, alpha) {
    const clean = hexNoHash(hexColor);
    if (clean.length !== 6) return "EBF5FB";
    const a = alpha == null ? 0.28 : alpha;
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    const tr = Math.round(r * a + 255 * (1 - a));
    const tg = Math.round(g * a + 255 * (1 - a));
    const tb = Math.round(b * a + 255 * (1 - a));
    return [tr, tg, tb].map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase();
  }

  function solidFill(hex6) {
    return { type: "pattern", pattern: "solid", fgColor: { argb: "FF" + hexNoHash(hex6) } };
  }

  const THIN_BORDER = {
    top: { style: "thin", color: { argb: "FFBDC3C7" } },
    left: { style: "thin", color: { argb: "FFBDC3C7" } },
    bottom: { style: "thin", color: { argb: "FFBDC3C7" } },
    right: { style: "thin", color: { argb: "FFBDC3C7" } },
  };

  function colLetter(n) {
    let s = "";
    let num = n;
    while (num > 0) {
      const rem = (num - 1) % 26;
      s = String.fromCharCode(65 + rem) + s;
      num = Math.floor((num - 1) / 26);
    }
    return s;
  }

  function styleHeaderRow(ws, rowNum, headers, widths, bgHex) {
    const row = ws.getRow(rowNum);
    row.height = 28;
    headers.forEach((h, i) => {
      const col = i + 1;
      const cell = row.getCell(col);
      cell.value = h;
      cell.font = { name: "Arial", bold: true, size: 10, color: { argb: "FF" + NAV_FG } };
      cell.fill = solidFill(bgHex || NAV_BG);
      cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
      cell.border = THIN_BORDER;
      if (widths && widths[i]) {
        ws.getColumn(col).width = widths[i];
      }
    });
  }

  function styleDataCell(cell, rowIdx, wrap, align) {
    cell.font = { name: "Arial", size: 10, color: { argb: "FF14231C" } };
    cell.fill = solidFill(rowIdx % 2 === 0 ? ROW_A : ROW_B);
    cell.border = THIN_BORDER;
    cell.alignment = { horizontal: align || "left", vertical: "top", wrapText: Boolean(wrap) };
  }

  function styleLabelCell(cell, label, colourMap) {
    const pair = colourMap[label] || ["#BDC3C7", "#000000"];
    const bg = hexNoHash(pair[0]);
    const fg = GlycoVir.DARK_TEXT_LABELS.has(label) ? "000000" : hexNoHash(pair[1]);
    cell.fill = solidFill(bg);
    cell.font = { name: "Arial", bold: true, size: 10, color: { argb: "FF" + fg } };
    cell.alignment = { horizontal: "center", vertical: "top", wrapText: false };
    cell.border = THIN_BORDER;
  }

  function setPubMedCell(cell, pmid) {
    const s = String(pmid || "");
    if (/^\d+$/.test(s)) {
      cell.value = { text: s, hyperlink: `https://pubmed.ncbi.nlm.nih.gov/${s}/` };
      cell.font = { name: "Arial", size: 10, color: { argb: "FF2980B9" }, underline: true };
    } else {
      cell.value = s;
    }
  }

  // ── Shared Aggregation ────────────────────────────────────────────
  GlycoVir.aggregateRecords = function (records) {
    const papersMap = new Map();
    const entityRows = [];
    const labelCounts = {};
    const paperCounts = {};
    const entityFreq = {};
    const entityPapers = {};

    for (const rec of records) {
      const meta = rec.meta || {};
      const pmid = String(meta.pmid || "N/A");
      const title = meta.title || "";
      const journal = meta.journal || "";
      const year = String(meta.year || "");
      const section = meta.section || "";
      const text = rec.text || "";
      const labels = rec.label || [];

      if (!papersMap.has(pmid)) {
        papersMap.set(pmid, {
          pmid,
          pmcid: meta.pmcid || "",
          title,
          journal,
          year,
          sentences: [],
          entities: [],
        });
        paperCounts[pmid] = {};
      }
      papersMap.get(pmid).sentences.push(text);

      for (const [start, end, lbl] of labels) {
        if (start < 0 || end <= start || end > text.length) continue;
        const span = text.slice(start, end);
        entityRows.push({ pmid, journal, year, title, section, label: lbl, entity: span, sentence: text });
        labelCounts[lbl] = (labelCounts[lbl] || 0) + 1;
        paperCounts[pmid][lbl] = (paperCounts[pmid][lbl] || 0) + 1;
        if (!entityFreq[lbl]) entityFreq[lbl] = {};
        entityFreq[lbl][span] = (entityFreq[lbl][span] || 0) + 1;
        if (!entityPapers[lbl]) entityPapers[lbl] = {};
        if (!entityPapers[lbl][span]) entityPapers[lbl][span] = new Set();
        entityPapers[lbl][span].add(pmid);
        papersMap.get(pmid).entities.push({ label: lbl, text: span });
      }
    }

    const papers = Array.from(papersMap.values());
    const freqList = [];
    for (const [lbl, mapObj] of Object.entries(entityFreq)) {
      for (const [ent, cnt] of Object.entries(mapObj)) {
        freqList.push({
          label: lbl,
          entity: ent,
          count: cnt,
          pmids: Array.from(entityPapers[lbl][ent]).sort(),
        });
      }
    }
    freqList.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label) || a.entity.localeCompare(b.entity));

    const sortedLabelCounts = {};
    Object.entries(labelCounts)
      .sort((a, b) => b[1] - a[1])
      .forEach(([k, v]) => (sortedLabelCounts[k] = v));

    return {
      papers,
      entityRows,
      labelCounts: sortedLabelCounts,
      paperCounts,
      freqList,
    };
  };

  // ── 5-Sheet Styled Excel Workbook (.xlsx) ─────────────────────────
  GlycoVir.buildExcelBlob = async function (records, profile, querySummary) {
    if (!global.ExcelJS) {
      throw new Error("ExcelJS library not loaded.");
    }
    const colourMap = GlycoVir.buildColourMap(profile);
    const { papers, entityRows, labelCounts, paperCounts, freqList } = GlycoVir.aggregateRecords(records);

    const wb = new global.ExcelJS.Workbook();
    wb.creator = "GlycoVir Web Annotator";
    wb.created = new Date();

    // ── Sheet 1: Summary ────────────────────────────────────────────
    const ws1 = wb.addWorksheet("Summary", {
      views: [{ state: "frozen", ySplit: 3, showGridLines: false }],
      properties: { tabColor: { argb: "FF1A5276" } },
    });

    ws1.mergeCells("A1:F1");
    const c1 = ws1.getCell("A1");
    c1.value = "GlycoVir — Annotation Summary";
    c1.font = { name: "Arial", bold: true, size: 14, color: { argb: "FF" + NAV_FG } };
    c1.fill = solidFill(NAV_BG);
    c1.alignment = { horizontal: "center", vertical: "middle" };
    ws1.getRow(1).height = 36;

    ws1.mergeCells("A2:F2");
    const c2 = ws1.getCell("A2");
    let subtitle = `Papers: ${papers.length}   |   Sentences: ${records.length}   |   Total entities: ${entityRows.length}`;
    if (querySummary) subtitle += `   |   Query: ${querySummary.slice(0, 90)}`;
    c2.value = subtitle;
    c2.font = { name: "Arial", size: 10, color: { argb: "FF2C3E50" } };
    c2.fill = solidFill(SEC_BG);
    c2.alignment = { horizontal: "center", vertical: "middle" };
    ws1.getRow(2).height = 22;

    styleHeaderRow(ws1, 3, ["Entity Label", "Count", "% of Total", "Frequency Bar"], [22, 11, 13, 34]);
    const totalEnts = entityRows.length || 1;
    const labelEntries = Object.entries(labelCounts);
    const maxCount = labelEntries.length ? labelEntries[0][1] : 1;

    labelEntries.forEach(([lbl, cnt], idx) => {
      const r = idx + 4;
      const barLen = Math.max(1, Math.round((cnt / maxCount) * 28));
      const row = ws1.getRow(r);
      const vals = [lbl, cnt, cnt / totalEnts, "█".repeat(barLen)];
      vals.forEach((val, ci) => {
        const cell = row.getCell(ci + 1);
        cell.value = val;
        styleDataCell(cell, r, false, ci === 1 || ci === 2 ? "right" : "left");
      });
      styleLabelCell(row.getCell(1), lbl, colourMap);
      row.getCell(3).numFmt = "0.0%";
      const hexC = hexNoHash((colourMap[lbl] || ["#BDC3C7"])[0]);
      row.getCell(4).font = { name: "Arial", size: 9, color: { argb: "FF" + hexC } };
    });

    const pStart = labelEntries.length + 5;
    styleHeaderRow(
      ws1,
      pStart,
      ["PMID", "Journal", "Year", "Article Title", "Sentences", "Entities"],
      [14, 20, 8, 52, 12, 12],
      "1E8449"
    );
    papers.forEach((p, idx) => {
      const r = pStart + 1 + idx;
      const row = ws1.getRow(r);
      const vals = [p.pmid, p.journal, p.year, p.title, p.sentences.length, p.entities.length];
      vals.forEach((val, ci) => {
        const cell = row.getCell(ci + 1);
        cell.value = val;
        styleDataCell(cell, r, ci === 3, ci >= 4 ? "right" : "left");
      });
      setPubMedCell(row.getCell(1), p.pmid);
    });

    // ── Sheet 2: All Annotations ────────────────────────────────────
    const ws2 = wb.addWorksheet("All Annotations", {
      views: [{ state: "frozen", ySplit: 1, showGridLines: false }],
      properties: { tabColor: { argb: "FF27AE60" } },
    });
    styleHeaderRow(
      ws2,
      1,
      ["#", "PMID", "Journal", "Year", "Article Title", "Label", "Entity Text", "Sentence"],
      [6, 13, 18, 7, 38, 20, 24, 65]
    );
    entityRows.forEach((item, idx) => {
      const r = idx + 2;
      const row = ws2.getRow(r);
      row.height = 48;
      const vals = [idx + 1, item.pmid, item.journal, item.year, item.title, item.label, item.entity, item.sentence];
      vals.forEach((val, ci) => {
        const cell = row.getCell(ci + 1);
        cell.value = val;
        styleDataCell(cell, r, ci === 4 || ci === 6 || ci === 7);
      });
      setPubMedCell(row.getCell(2), item.pmid);
      styleLabelCell(row.getCell(6), item.label, colourMap);
    });
    ws2.autoFilter = `A1:H${Math.max(entityRows.length + 1, 1)}`;

    // ── Sheet 3: Per-Paper Breakdown ────────────────────────────────
    const ws3 = wb.addWorksheet("Per-Paper Breakdown", {
      views: [{ state: "frozen", ySplit: 1, showGridLines: false }],
      properties: { tabColor: { argb: "FF8E44AD" } },
    });
    const allLabels = Object.keys(labelCounts).sort();
    const headers3 = ["PMID", "Journal", "Year", "Article Title", "Total Entities"].concat(allLabels);
    const widths3 = [13, 18, 7, 44, 14].concat(allLabels.map(() => 15));
    styleHeaderRow(ws3, 1, headers3, widths3);

    papers.forEach((p, idx) => {
      const r = idx + 2;
      const row = ws3.getRow(r);
      row.height = 30;
      const countsForPaper = paperCounts[p.pmid] || {};
      const totalP = Object.values(countsForPaper).reduce((a, b) => a + b, 0);
      const vals = [p.pmid, p.journal, p.year, p.title, totalP].concat(allLabels.map((l) => countsForPaper[l] || 0));
      vals.forEach((val, ci) => {
        const cell = row.getCell(ci + 1);
        cell.value = val;
        styleDataCell(cell, r, ci === 3, ci >= 4 ? "center" : "left");
      });
      setPubMedCell(row.getCell(1), p.pmid);
      allLabels.forEach((lbl, li) => {
        const cnt = countsForPaper[lbl] || 0;
        if (cnt > 0) {
          const cell = row.getCell(6 + li);
          const hexC = hexNoHash((colourMap[lbl] || ["#BDC3C7"])[0]);
          cell.fill = solidFill(blendTint(hexC, 0.28));
          cell.font = { name: "Arial", bold: true, size: 10, color: { argb: "FF2C3E50" } };
        }
      });
    });
    ws3.autoFilter = `A1:${colLetter(headers3.length)}${Math.max(papers.length + 1, 1)}`;

    // ── Sheet 4: Entity Frequency ───────────────────────────────────
    const ws4 = wb.addWorksheet("Entity Frequency", {
      views: [{ state: "frozen", ySplit: 1, showGridLines: false }],
      properties: { tabColor: { argb: "FFE74C3C" } },
    });
    styleHeaderRow(ws4, 1, ["Label", "Entity Text", "Count", "PMIDs"], [20, 30, 10, 52]);
    // Group sorted by label then descending count (matches original script)
    const groupedFreq = freqList.slice().sort((a, b) => a.label.localeCompare(b.label) || b.count - a.count);
    groupedFreq.forEach((item, idx) => {
      const r = idx + 2;
      const row = ws4.getRow(r);
      const vals = [item.label, item.entity, item.count, item.pmids.join(", ")];
      vals.forEach((val, ci) => {
        const cell = row.getCell(ci + 1);
        cell.value = val;
        styleDataCell(cell, r, ci === 3, ci === 2 ? "right" : "left");
      });
      styleLabelCell(row.getCell(1), item.label, colourMap);
    });
    ws4.autoFilter = `A1:D${Math.max(groupedFreq.length + 1, 1)}`;

    // ── Sheet 5: Annotated Sentences ────────────────────────────────
    const ws5 = wb.addWorksheet("Annotated Sentences", {
      views: [{ state: "frozen", ySplit: 1, showGridLines: false }],
      properties: { tabColor: { argb: "FF2980B9" } },
    });
    styleHeaderRow(
      ws5,
      1,
      ["PMID", "Journal", "Year", "Sentence Text", "Labels Found", "Entity Texts"],
      [13, 18, 7, 72, 32, 42]
    );
    records.forEach((rec, idx) => {
      const r = idx + 2;
      const row = ws5.getRow(r);
      row.height = 54;
      const m = rec.meta || {};
      const text = rec.text || "";
      const lbls = rec.label || [];
      const uniqueLabels = Array.from(new Set(lbls.map((x) => x[2]))).sort().join(", ");
      const entTexts = lbls
        .filter((x) => x[0] >= 0 && x[1] > x[0] && x[1] <= text.length)
        .map((x) => text.slice(x[0], x[1]))
        .join(", ");
      const vals = [m.pmid || "", m.journal || "", m.year || "", text, uniqueLabels, entTexts];
      vals.forEach((val, ci) => {
        const cell = row.getCell(ci + 1);
        cell.value = val;
        styleDataCell(cell, r, ci >= 3);
      });
      setPubMedCell(row.getCell(1), m.pmid);
    });
    ws5.autoFilter = `A1:F${Math.max(records.length + 1, 1)}`;

    const buffer = await wb.xlsx.writeBuffer();
    return new Blob([buffer], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
  };

  // ── Other Pipeline Formats (JSONL, CSV, HTML, Summary JSON) ───────
  GlycoVir.buildJsonlBlob = function (records) {
    const lines = records.map((r) => JSON.stringify(r)).join("\n") + "\n";
    return new Blob([lines], { type: "application/x-ndjson;charset=utf-8" });
  };

  GlycoVir.buildCsvBlob = function (records) {
    const escCsv = (v) => '"' + String(v == null ? "" : v).replace(/"/g, '""') + '"';
    const lines = ["pmid,journal,year,label,entity,sentence"];
    for (const rec of records) {
      const m = rec.meta || {};
      const text = rec.text || "";
      for (const [s, e, lbl] of rec.label || []) {
        if (s >= 0 && e > s && e <= text.length) {
          lines.push(
            [m.pmid || "", m.journal || "", m.year || "", lbl, text.slice(s, e), text].map(escCsv).join(",")
          );
        }
      }
    }
    return new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8" });
  };

  function escHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  GlycoVir.buildHtmlBlob = function (records, entityCounts, timestamp, queries, profile) {
    const colourMap = GlycoVir.buildColourMap(profile);
    const legend = Object.entries(entityCounts)
      .sort((a, b) => b[1] - a[1])
      .map(([lbl, cnt]) => {
        const [bg, fg] = colourMap[lbl] || ["#BDC3C7", "#000"];
        return `<span style="background:${bg};color:${fg};padding:3px 10px;border-radius:4px;font-size:0.84em;font-weight:600;">${escHtml(lbl)} (${cnt})</span>`;
      })
      .join("");

    const grouped = new Map();
    for (const rec of records) {
      const pmid = String((rec.meta && rec.meta.pmid) || "N/A");
      if (!grouped.has(pmid)) grouped.set(pmid, []);
      grouped.get(pmid).push(rec);
    }

    let cards = "";
    grouped.forEach((recs, pmid) => {
      const m = recs[0].meta || {};
      const pmidLink = /^\d+$/.test(pmid)
        ? `<a href="https://pubmed.ncbi.nlm.nih.gov/${pmid}/" target="_blank" style="color:#1A5276;text-decoration:none;">PMID: ${escHtml(pmid)}</a>`
        : `ID: ${escHtml(pmid)}`;
      const nEnts = recs.reduce((acc, r) => acc + (r.label ? r.label.length : 0), 0);
      const sentsHtml = recs
        .map((r) => {
          const text = r.text || "";
          const sorted = (r.label || []).slice().sort((a, b) => a[0] - b[0]);
          let out = "";
          let cur = 0;
          for (const [s, e, lbl] of sorted) {
            if (s < cur || e <= s || e > text.length) continue;
            if (s > cur) out += escHtml(text.slice(cur, s));
            const [bg, fg] = colourMap[lbl] || ["#BDC3C7", "#000"];
            out += `<mark style="background:${bg};color:${fg};padding:1px 6px;border-radius:4px;margin:0 1px;">${escHtml(
              text.slice(s, e)
            )}<sup style="font-size:0.65em;margin-left:3px;">${escHtml(lbl)}</sup></mark>`;
            cur = e;
          }
          if (cur < text.length) out += escHtml(text.slice(cur));
          return `<p style="line-height:2.1;margin:6px 0;">${out}</p>`;
        })
        .join("");

      cards += `<div style="border:1px solid #D8E1DA;background:#fff;border-radius:10px;padding:18px 22px;margin-bottom:18px;">
        <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;">
          <h3 style="margin:0;font-size:1rem;">${pmidLink}</h3>
          <span style="font-size:0.82em;color:#5C6B63;">${escHtml(m.journal || "")} ${escHtml(m.year || "")} · ${recs.length} sentences · ${nEnts} entities</span>
        </div>
        <p style="margin:6px 0 10px;font-weight:600;">${escHtml(m.title || "")}</p>
        ${sentsHtml}
      </div>`;
    });

    const htmlDoc = `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8">
<title>GlycoVir — Highlighted Annotations (${escHtml(timestamp)})</title>
<style>body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#F1F4F1;color:#14231C;max-width:980px;margin:32px auto;padding:0 20px;}h1{border-bottom:2px solid #27AE60;padding-bottom:10px;}</style>
</head><body>
<h1>GlycoVir — Annotated Glycan Sentences</h1>
<p style="color:#5C6B63;">Generated: ${escHtml(timestamp)} | Queries: ${escHtml((queries || []).join("; "))} | Papers: ${grouped.size} | Sentences: ${records.length}</p>
<div style="margin:14px 0;display:flex;flex-wrap:wrap;gap:8px;">${legend}</div>
${cards}
</body></html>`;
    return new Blob([htmlDoc], { type: "text/html;charset=utf-8" });
  };

  GlycoVir.buildSummaryBlob = function (records, entityCounts, timestamp, queries, stats) {
    const { papers } = GlycoVir.aggregateRecords(records);
    const summary = {
      timestamp,
      search_queries: queries,
      papers_annotated: papers.length,
      total_sentences: records.length,
      total_entities: Object.values(entityCounts).reduce((a, b) => a + b, 0),
      entity_counts: entityCounts,
      stats,
      papers: papers.map((p) => ({
        pmid: p.pmid,
        title: p.title.slice(0, 120),
        journal: p.journal,
        year: p.year,
        n_sentences: p.sentences.length,
        n_entities: p.entities.length,
      })),
    };
    return new Blob([JSON.stringify(summary, null, 2)], { type: "application/json;charset=utf-8" });
  };

  // ── Pure-JS Standards-Compliant PKZIP Builder (Zero Dependency) ──
  const CRC32_TABLE = (function () {
    const tbl = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) {
        c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      }
      tbl[i] = c >>> 0;
    }
    return tbl;
  })();

  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  }

  function toDosDateTime(date) {
    const d = date || new Date();
    const year = Math.max(1980, d.getFullYear());
    const dosTime = ((d.getHours() & 0x1f) << 11) | ((d.getMinutes() & 0x3f) << 5) | ((d.getSeconds() >> 1) & 0x1f);
    const dosDate = (((year - 1980) & 0x7f) << 9) | (((d.getMonth() + 1) & 0x0f) << 5) | (d.getDate() & 0x1f);
    return { dosTime, dosDate };
  }

  GlycoVir.buildZipBlob = function (entries) {
    const encoder = new TextEncoder();
    const { dosTime, dosDate } = toDosDateTime(new Date());
    const localParts = [];
    const centralParts = [];
    let offset = 0;

    for (const entry of entries) {
      const nameBytes = encoder.encode(entry.name);
      const dataBytes = entry.content instanceof Uint8Array
        ? entry.content
        : encoder.encode(String(entry.content || ""));
      const checksum = crc32(dataBytes);
      const size = dataBytes.length;

      // Local file header (30 bytes + filename)
      const localHeader = new ArrayBuffer(30);
      const lv = new DataView(localHeader);
      lv.setUint32(0, 0x04034b50, true); // signature
      lv.setUint16(4, 20, true);         // version needed (2.0)
      lv.setUint16(6, 0x0800, true);     // UTF-8 filename flag
      lv.setUint16(8, 0, true);          // compression: STORE
      lv.setUint16(10, dosTime, true);
      lv.setUint16(12, dosDate, true);
      lv.setUint32(14, checksum, true);
      lv.setUint32(18, size, true);
      lv.setUint32(22, size, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);         // extra length

      localParts.push(new Uint8Array(localHeader), nameBytes, dataBytes);

      // Central directory header (46 bytes + filename)
      const centralHeader = new ArrayBuffer(46);
      const cv = new DataView(centralHeader);
      cv.setUint32(0, 0x02014b50, true); // signature
      cv.setUint16(4, 20, true);         // version made by
      cv.setUint16(6, 20, true);         // version needed
      cv.setUint16(8, 0x0800, true);     // UTF-8 filename flag
      cv.setUint16(10, 0, true);         // compression: STORE
      cv.setUint16(12, dosTime, true);
      cv.setUint16(14, dosDate, true);
      cv.setUint32(16, checksum, true);
      cv.setUint32(20, size, true);
      cv.setUint32(24, size, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);         // extra length
      cv.setUint16(32, 0, true);         // comment length
      cv.setUint16(34, 0, true);         // disk number
      cv.setUint16(36, 0, true);         // internal attrs
      cv.setUint32(38, 0, true);         // external attrs
      cv.setUint32(42, offset, true);    // local header offset

      centralParts.push(new Uint8Array(centralHeader), nameBytes);
      offset += 30 + nameBytes.length + size;
    }

    const centralOffset = offset;
    let centralSize = 0;
    for (const part of centralParts) centralSize += part.length;

    // End of central directory record (22 bytes)
    const eocd = new ArrayBuffer(22);
    const ev = new DataView(eocd);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, entries.length, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, centralOffset, true);
    ev.setUint16(20, 0, true);

    return new Blob([...localParts, ...centralParts, new Uint8Array(eocd)], {
      type: "application/zip",
    });
  };

  GlycoVir.buildHistoryZipBlob = function (runs) {
    const usedNames = new Set();
    const entries = (runs || []).map((run, idx) => {
      const records = run.records || [];
      const entityCounts = run.entityCounts || {};
      const { papers } = GlycoVir.aggregateRecords(records);

      const safeTs = String(run.timestamp || `run_${idx + 1}`).replace(/[^a-zA-Z0-9_-]/g, "_");
      const safeSrc = String(run.source || "run").replace(/[^a-zA-Z0-9_-]/g, "_");
      let baseName = `run_${String(idx + 1).padStart(2, "0")}_${safeTs}_${safeSrc}`;
      let filename = `${baseName}.json`;
      let suffix = 2;
      while (usedNames.has(filename)) {
        filename = `${baseName}_${suffix++}.json`;
      }
      usedNames.add(filename);

      const payload = {
        timestamp: run.timestamp || null,
        source: run.source || null,
        search_queries: run.queries || [],
        papers_annotated: papers.length,
        total_sentences: records.length,
        total_entities: Object.values(entityCounts).reduce((a, b) => a + b, 0),
        entity_counts: entityCounts,
        stats: run.stats || {},
        papers: papers.map((p) => ({
          pmid: p.pmid,
          title: p.title,
          journal: p.journal,
          year: p.year,
          n_sentences: p.sentences.length,
          n_entities: p.entities.length,
        })),
        records,
      };

      return {
        name: filename,
        content: JSON.stringify(payload, null, 2),
      };
    });

    return GlycoVir.buildZipBlob(entries);
  };

  GlycoVir.triggerDownload = function (blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 500);
  };
})(window);
