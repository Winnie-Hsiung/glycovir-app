/* GlycoVir Standalone Web Application Controller
 * Direct public homepage access (no login required), live PubMed/PMC search,
 * interactive SVG visualizations, and one-click 5-sheet Excel & multi-format exports.
 */
(function (global) {
  "use strict";

  const GlycoVir = global.GlycoVir;
  const LOCAL_API = "http://127.0.0.1:8000";
  const HISTORY_KEY = "glycovir_recent_runs_v1";

  const SAMPLE_CORPUS_PAPERS = [
    {
      pmid: "SAMPLE-01",
      pmcid: "",
      title: "Receptor-binding specificity switch in H5N1 hemagglutinin driven by Q226L and G228S",
      journal: "J Virol",
      year: "2024",
      abstract:
        "H5N1 influenza A virus hemagglutinin (HA) with Q226L and G228S substitutions exhibits a marked shift in receptor-binding specificity from avian α2-3-linked sialic acid (Neu5Acα2-3Galβ1-4GlcNAc) toward human α2-6-linked sialoglycans (Neu5Acα2-6Galβ1-4GlcNAc).",
      fulltext: "",
      source: "Sample Corpus",
    },
    {
      pmid: "SAMPLE-02",
      pmcid: "",
      title: "N-glycosylation glycan shielding at Asn158 and Asn169 in seasonal H3N2 HA",
      journal: "PLoS Pathog",
      year: "2023",
      abstract:
        "Acquisition of N-glycosylation at Asn158 and Asn169 on the globular head of H3N2 HA creates a glycan shield that modulates antibody neutralization while preserving avidity for extended poly-LacNAc α2,6-linked N-glycans.",
      fulltext: "",
      source: "Sample Corpus",
    },
    {
      pmid: "SAMPLE-03",
      pmcid: "",
      title: "Neuraminidase H275Y resistance to oseltamivir and peramivir in H1N1",
      journal: "Antiviral Res",
      year: "2022",
      abstract:
        "The H275Y mutation in H1N1 neuraminidase (NA) reduces susceptibility to oseltamivir and peramivir without compromising sialic acid cleavage or ferret transmission.",
      fulltext: "",
      source: "Sample Corpus",
    },
    {
      pmid: "SAMPLE-04",
      pmcid: "",
      title: "Glycan microarray profiling of bovine and avian H5N1 clades on sialyl Lewis X",
      journal: "Nat Commun",
      year: "2025",
      abstract:
        "Glycan microarray profiling revealed that bovine and avian H5N1 clades bind fucosylated α2-3 sialyl Lewis X oligosaccharides (Neu5Acα2-3Galβ1-4(Fucα1-3)GlcNAc), whereas human-adapted H1N1 preferentially recognizes LSTc.",
      fulltext: "",
      source: "Sample Corpus",
    },
    {
      pmid: "SAMPLE-05",
      pmcid: "",
      title: "Sulfation and fucosylation of N-linked oligosaccharides regulate IAV host tropism",
      journal: "Glycobiology",
      year: "2024",
      abstract:
        "Sulfation and fucosylation of N-linked oligosaccharides on influenza A virus hemagglutinin influence host tropism across chicken, duck, swine, and human respiratory epithelium.",
      fulltext: "",
      source: "Sample Corpus",
    },
  ];

  const SAMPLE_FILE_TEXT = SAMPLE_CORPUS_PAPERS.map((p) => p.abstract).join("\n");

  const state = {
    source: "pubmed",
    profile: GlycoVir.DEFAULT_PROFILE.slice(),
    customProfileName: null,
    activeLabels: new Set(GlycoVir.CORE_LABELS),
    colourMap: GlycoVir.buildColourMap(GlycoVir.DEFAULT_PROFILE),
    localServerAvailable: false,
    currentRun: null,
    selectedLabelFilter: null,
    searchFilter: "",
    secondaryChartMode: "lollipop",
    lastQuickResult: null,
  };

  let toastTimer = null;

  function showToast(msg, isError) {
    const el = document.getElementById("toastBar");
    if (!el) return;
    el.textContent = msg;
    el.classList.toggle("error", Boolean(isError));
    el.classList.add("visible");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.classList.remove("visible");
    }, 3200);
  }

  function esc(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function makeTimestamp() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  }

  function getLabelStyle(label) {
    const pair = state.colourMap[label];
    if (pair) return { bg: pair[0], fg: pair[1] };
    return { bg: "#CBD5E1", fg: "#0F172A" };
  }

  function renderEntityBadge(label) {
    const { bg, fg } = getLabelStyle(label);
    return `<span class="entity-badge" style="background:${bg};color:${fg};">${esc(label)}</span>`;
  }

  function renderHighlightedText(text, labelTriples) {
    if (!labelTriples || !labelTriples.length) return esc(text);
    const valid = labelTriples
      .filter((l) => l[0] >= 0 && l[1] > l[0] && l[1] <= text.length)
      .sort((a, b) => a[0] - b[0]);

    let out = "";
    let cursor = 0;
    for (const [s, e, lbl] of valid) {
      if (s < cursor) continue;
      if (s > cursor) out += esc(text.slice(cursor, s));
      const { bg, fg } = getLabelStyle(lbl);
      out += `<mark class="ner-mark" style="background:${bg};color:${fg};" title="${esc(lbl)}">${esc(
        text.slice(s, e)
      )}<sup>${esc(lbl)}</sup></mark>`;
      cursor = e;
    }
    if (cursor < text.length) out += esc(text.slice(cursor));
    return out;
  }

  function pmidLinkHtml(pmid) {
    if (pmid && /^\d+$/.test(String(pmid))) {
      return `<a href="https://pubmed.ncbi.nlm.nih.gov/${esc(pmid)}/" target="_blank" rel="noopener">PMID:${esc(pmid)}</a>`;
    }
    return `<span class="mono">${esc(pmid || "N/A")}</span>`;
  }

  // ── Optional Local BiLSTM-CRF Auto-Detection ─────────────────────
  async function detectOptionalLocalServer() {
    if (location.protocol === "https:") return;
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 1200);
      const res = await fetch(`${LOCAL_API}/api/config`, { signal: ctrl.signal });
      clearTimeout(t);
      if (!res.ok) return;
      const data = await res.json();
      if (data.model_status && data.model_status.available) {
        state.localServerAvailable = true;
        const f1 = data.model_status.best_f1 ? ` (F1 ${data.model_status.best_f1})` : "";
        const statusEl = document.getElementById("engineStatusText");
        if (statusEl) statusEl.textContent = `Browser + Local BiLSTM-CRF${f1}`;
        const optH = document.getElementById("optLocalHybrid");
        const optB = document.getElementById("optLocalBilstm");
        if (optH) {
          optH.disabled = false;
          optH.textContent = "Hybrid: BiLSTM-CRF + Glycan Profile (Local Server)";
        }
        if (optB) {
          optB.disabled = false;
          optB.textContent = "BiLSTM-CRF Model Only (Local Server)";
        }
      }
    } catch (_) {
      // Pure browser engine mode
    }
  }

  // ── View Switching ───────────────────────────────────────────────
  function switchView(viewId) {
    document.querySelectorAll(".nav-link").forEach((b) => {
      b.classList.toggle("active", b.dataset.view === viewId);
    });
    document.querySelectorAll(".section-view").forEach((v) => {
      v.classList.toggle("active", v.id === viewId);
    });
    if (viewId === "historyView") renderHistory();
    if (viewId === "vizView") renderVisualizationStudio();
  }

  document.querySelectorAll(".nav-link").forEach((btn) => {
    btn.addEventListener("click", () => switchView(btn.dataset.view));
  });

  document.getElementById("brandHomeLink").addEventListener("click", (e) => {
    e.preventDefault();
    switchView("pipelineView");
  });

  document.getElementById("openFullVizBtn").addEventListener("click", () => {
    switchView("vizView");
  });

  // ── Header Export Dropdown Menu ──────────────────────────────────
  const exportToggle = document.getElementById("headerExportToggle");
  const exportMenu = document.getElementById("headerExportMenu");

  exportToggle.addEventListener("click", (e) => {
    e.stopPropagation();
    const isOpen = exportMenu.classList.toggle("open");
    exportToggle.setAttribute("aria-expanded", String(isOpen));
  });

  document.addEventListener("click", (e) => {
    if (!exportMenu.contains(e.target) && e.target !== exportToggle) {
      exportMenu.classList.remove("open");
      exportToggle.setAttribute("aria-expanded", "false");
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      exportMenu.classList.remove("open");
      exportToggle.setAttribute("aria-expanded", "false");
    }
  });

  exportMenu.querySelectorAll(".export-menu-item").forEach((item) => {
    item.addEventListener("click", () => {
      exportMenu.classList.remove("open");
      exportToggle.setAttribute("aria-expanded", "false");
      handleExportAction(item.dataset.export);
    });
  });

  // ── Unified Export Dispatcher ────────────────────────────────────
  async function handleExportAction(format, triggerBtn) {
    if (format === "profile") {
      exportProfileJson();
      return;
    }

    if (!state.currentRun || !state.currentRun.records.length) {
      showToast("Run a search or load the sample corpus before exporting.", true);
      return;
    }

    const r = state.currentRun;
    if (format === "xlsx") {
      const btn = triggerBtn || document.getElementById("dlExcelBtn");
      const origHtml = btn ? btn.innerHTML : "";
      if (btn) {
        btn.disabled = true;
        btn.textContent = "Building Excel…";
      }
      try {
        const blob = await GlycoVir.buildExcelBlob(r.records, state.profile, r.queries.join("; "));
        GlycoVir.triggerDownload(blob, `GlycoVir_annotations_${r.timestamp}.xlsx`);
        showToast(`Exported GlycoVir_annotations_${r.timestamp}.xlsx (5 sheets)`);
      } catch (err) {
        showToast("Excel export failed: " + err.message, true);
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.innerHTML = origHtml;
        }
      }
    } else if (format === "jsonl") {
      GlycoVir.triggerDownload(GlycoVir.buildJsonlBlob(r.records), `annotations_${r.timestamp}.jsonl`);
      showToast(`Exported annotations_${r.timestamp}.jsonl`);
    } else if (format === "csv") {
      GlycoVir.triggerDownload(GlycoVir.buildCsvBlob(r.records), `entity_table_${r.timestamp}.csv`);
      showToast(`Exported entity_table_${r.timestamp}.csv`);
    } else if (format === "html") {
      const blob = GlycoVir.buildHtmlBlob(r.records, r.entityCounts, r.timestamp, r.queries, state.profile);
      GlycoVir.triggerDownload(blob, `highlighted_${r.timestamp}.html`);
      showToast(`Exported highlighted_${r.timestamp}.html`);
    } else if (format === "svg") {
      const blob = GlycoVir.buildChartSvgBlob(r._agg, state.colourMap, r.queries.join("; "));
      GlycoVir.triggerDownload(blob, `glycovir_chart_${r.timestamp}.svg`);
      showToast(`Exported glycovir_chart_${r.timestamp}.svg`);
    } else if (format === "summary") {
      const blob = GlycoVir.buildSummaryBlob(r.records, r.entityCounts, r.timestamp, r.queries, r.stats);
      GlycoVir.triggerDownload(blob, `summary_${r.timestamp}.json`);
      showToast(`Exported summary_${r.timestamp}.json`);
    }
  }

  function exportProfileJson() {
    const exportable = state.profile.map((p) => ({
      id: p.id,
      text: p.text,
      prefixKey: null,
      suffixKey: p.suffixKey || null,
      backgroundColor: p.backgroundColor,
      textColor: p.textColor,
    }));
    const blob = new Blob([JSON.stringify(exportable, null, 2)], { type: "application/json" });
    GlycoVir.triggerDownload(blob, "GlycoVir_doccano_label_profile.json");
    showToast("Exported GlycoVir_doccano_label_profile.json");
  }

  // ── Profile Controls ─────────────────────────────────────────────
  function updateProfileMeta() {
    const src = state.customProfileName || "GlycoVir Profile";
    const statusEl = document.getElementById("profileStatusText");
    if (statusEl) {
      statusEl.textContent = `${state.profile.length}-label ${src} (${state.activeLabels.size} active)`;
    }
    const summaryEl = document.getElementById("profileSourceText");
    if (summaryEl) {
      summaryEl.textContent = `${state.activeLabels.size} of ${state.profile.length} active`;
    }
  }

  function renderProfileChips() {
    const wrap = document.getElementById("profileChips");
    wrap.innerHTML = "";
    state.profile.forEach((item) => {
      const lbl = item.text;
      const active = state.activeLabels.has(lbl);
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = `label-chip ${active ? "" : "inactive"}`;
      chip.style.background = item.backgroundColor || "#0F766E";
      chip.style.color = item.textColor || "#ffffff";
      chip.textContent = lbl;
      chip.title = active ? `Exclude ${lbl}` : `Include ${lbl}`;
      chip.addEventListener("click", () => {
        if (state.activeLabels.has(lbl)) {
          state.activeLabels.delete(lbl);
        } else {
          state.activeLabels.add(lbl);
          if (!item.isCore) {
            document.getElementById("doccanoKeywordsToggle").checked = true;
          }
        }
        renderProfileChips();
        updateProfileMeta();
      });
      wrap.appendChild(chip);
    });
  }

  // ── Source & Form Controls ───────────────────────────────────────
  document.querySelectorAll(".source-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".source-btn").forEach((b) => {
        b.classList.remove("active");
        b.setAttribute("aria-selected", "false");
      });
      btn.classList.add("active");
      btn.setAttribute("aria-selected", "true");
      state.source = btn.dataset.source;
      const isCustom = state.source === "custom_text";
      document.getElementById("queryPanel").style.display = isCustom ? "none" : "block";
      document.getElementById("customTextPanel").style.display = isCustom ? "block" : "none";
      document.getElementById("yearRow").style.display = isCustom ? "none" : "grid";
      document.getElementById("emailField").style.display = isCustom ? "none" : "block";
      document.getElementById("maxPapersField").style.display = isCustom ? "none" : "block";
    });
  });

  document.getElementById("loadSampleTextBtn").addEventListener("click", () => {
    document.getElementById("customTextInput").value = SAMPLE_FILE_TEXT;
    document.getElementById("customFilenameInput").value = "sample_glycan_abstracts.txt";
  });

  document.getElementById("runDemoSampleBtn").addEventListener("click", () => {
    loadStarterSampleCorpus(true);
  });

  document.getElementById("selectCoreBtn").addEventListener("click", () => {
    state.activeLabels = new Set(GlycoVir.CORE_LABELS);
    document.getElementById("doccanoKeywordsToggle").checked = false;
    renderProfileChips();
    updateProfileMeta();
  });

  document.getElementById("selectAllLabelsBtn").addEventListener("click", () => {
    state.activeLabels = new Set(state.profile.map((x) => x.text));
    document.getElementById("doccanoKeywordsToggle").checked = true;
    renderProfileChips();
    updateProfileMeta();
  });

  document.getElementById("doccanoKeywordsToggle").addEventListener("change", (e) => {
    if (e.target.checked) {
      state.profile.forEach((p) => state.activeLabels.add(p.text));
    } else {
      state.activeLabels = new Set(GlycoVir.CORE_LABELS);
    }
    renderProfileChips();
    updateProfileMeta();
  });

  document.getElementById("downloadProfileBtn").addEventListener("click", exportProfileJson);

  document.getElementById("profileUploadInput").addEventListener("change", async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    try {
      const txt = await file.text();
      const parsed = JSON.parse(txt);
      const norm = GlycoVir.normalizeUploadedProfile(parsed);
      state.profile = norm;
      state.customProfileName = file.name;
      state.colourMap = GlycoVir.buildColourMap(norm);
      state.activeLabels = new Set(norm.map((x) => x.text));
      document.getElementById("doccanoKeywordsToggle").checked = true;
      renderProfileChips();
      updateProfileMeta();
      showFormError("");
      showToast(`Loaded custom profile: ${file.name} (${norm.length} labels)`);
    } catch (err) {
      showFormError("Could not load Doccano JSON: " + err.message);
    }
  });

  function showFormError(msg) {
    const el = document.getElementById("formError");
    if (!msg) {
      el.classList.remove("visible");
      el.textContent = "";
      return;
    }
    el.textContent = msg;
    el.classList.add("visible");
  }

  function appendLog(msg, pct) {
    const now = new Date().toTimeString().slice(0, 8);
    const box = document.getElementById("logBox");
    const line = document.createElement("div");
    line.textContent = `[${now}] ${msg}`;
    box.appendChild(line);
    box.scrollTop = box.scrollHeight;
    document.getElementById("progressStage").textContent = msg;
    if (pct != null) {
      const clamped = Math.max(0, Math.min(100, Math.round(pct)));
      document.getElementById("progressBar").style.width = clamped + "%";
      document.getElementById("progressPct").textContent = clamped + "%";
    }
  }

  // ── Starter Sample Corpus (Instant Visualizations on Homepage) ───
  function loadStarterSampleCorpus(notify) {
    const out = GlycoVir.annotatePapers(SAMPLE_CORPUS_PAPERS, {
      activeLabels: Array.from(state.activeLabels),
      includeDoccanoKeywords: document.getElementById("doccanoKeywordsToggle").checked,
      profile: state.profile,
      maxSentences: 500,
      glycanOnly: document.getElementById("glycanOnlyToggle").checked,
    });

    const runData = {
      timestamp: makeTimestamp(),
      queries: ["Influenza A hemagglutinin sialic acid & N-glycosylation sample corpus"],
      source: "sample_corpus",
      isSample: true,
      records: out.records,
      entityCounts: out.entityCounts,
      stats: out.stats,
      fetchMeta: { source: "Sample Corpus", documents: SAMPLE_CORPUS_PAPERS.length },
    };

    state.currentRun = runData;
    renderResults(runData, false);
    if (notify) {
      showToast(`Annotated ${out.stats.papers_annotated} sample abstracts (${out.stats.total_entities} entities)`);
    }
  }

  // ── Run Live Pipeline ────────────────────────────────────────────
  document.getElementById("runPipelineBtn").addEventListener("click", runPipeline);

  async function runPipeline() {
    showFormError("");
    const engine = document.getElementById("engineSelect").value;
    const maxPapers = Math.max(1, parseInt(document.getElementById("maxPapersInput").value || "15", 10));
    const maxSentences = Math.max(10, parseInt(document.getElementById("maxSentencesInput").value || "1500", 10));
    const yearFromRaw = document.getElementById("yearFromInput").value.trim();
    const yearToRaw = document.getElementById("yearToInput").value.trim();
    const email = document.getElementById("emailInput").value.trim();
    const glycanOnly = document.getElementById("glycanOnlyToggle").checked;
    const includeKeywords = document.getElementById("doccanoKeywordsToggle").checked;
    const activeLabels = Array.from(state.activeLabels);

    const runBtn = document.getElementById("runPipelineBtn");
    const progressCard = document.getElementById("progressCard");
    const jobErr = document.getElementById("jobError");

    runBtn.disabled = true;
    runBtn.textContent = "Running Pipeline…";
    progressCard.classList.add("visible");
    document.getElementById("progressTitle").textContent = "Running GlycoVir Pipeline";
    document.getElementById("logBox").innerHTML = "";
    jobErr.classList.remove("visible");

    try {
      const timestamp = makeTimestamp();
      let papers = [];
      let queries = [];
      let fetchMeta = {};

      if (state.source === "custom_text") {
        const fileEl = document.getElementById("articleFileInput");
        const file = fileEl.files && fileEl.files[0];
        let content = "";
        let fname = document.getElementById("customFilenameInput").value.trim() || "pasted_article.txt";
        if (file) {
          fname = file.name;
          appendLog(`Reading local file: ${fname}…`, 15);
          content = await file.text();
        } else {
          content = document.getElementById("customTextInput").value.trim();
          if (!content) {
            throw new Error("Please upload a .txt/.jsonl file or paste article text.");
          }
          appendLog(`Parsing pasted text (${fname})…`, 15);
        }
        papers = GlycoVir.parseUploadedContent(fname, content);
        queries = [`file:${fname}`];
        fetchMeta = { source: fname, documents: papers.length };
      } else {
        queries = document.getElementById("queryInput").value.split("\n").map((s) => s.trim()).filter(Boolean);
        if (!queries.length) throw new Error("Please enter at least one PubMed search keyword or query.");

        appendLog(`Querying PubMed (${queries.length} query/queries)…`, 8);
        const fetched = await GlycoVir.fetchPubMedArticles(
          {
            queries,
            maxPerQuery: maxPapers,
            email,
            yearFrom: yearFromRaw ? parseInt(yearFromRaw, 10) : null,
            yearTo: yearToRaw ? parseInt(yearToRaw, 10) : null,
            includePmcFulltext: state.source === "pubmed_pmc",
            maxPmcPapers: Math.min(maxPapers, 10),
          },
          (msg, cur, tot, phase) => {
            const base = phase === "search" ? 10 : phase === "fetch" ? 28 : 48;
            const span = phase === "search" ? 18 : phase === "fetch" ? 20 : 18;
            appendLog(msg, base + (cur / Math.max(tot, 1)) * span);
          }
        );
        papers = fetched.papers;
        fetchMeta = fetched.fetchMeta;
      }

      if (!papers.length) {
        throw new Error("No articles with text were found. Try broader keywords.");
      }

      appendLog(`Retrieved ${papers.length} article(s). Running GlycoVir annotation…`, 68);

      let records, entityCounts, stats;

      if ((engine === "local_hybrid" || engine === "local_bilstm") && state.localServerAvailable) {
        appendLog("Using local BiLSTM-CRF server at http://127.0.0.1:8000…", 72);
        const backendMode = engine === "local_hybrid" ? "hybrid" : "bilstm_crf";
        records = [];
        entityCounts = {};
        const papersHit = new Set();
        let scanned = 0;

        for (let i = 0; i < papers.length; i++) {
          const p = papers[i];
          const textBlob = [p.title, p.abstract, p.fulltext].filter(Boolean).join(". ");
          const sents = p.sentences && p.sentences.length ? p.sentences : GlycoVir.splitSentences(textBlob);
          for (const sent of sents) {
            if (records.length >= maxSentences) break;
            scanned++;
            const authHeaders = (global.GlycoVirAuth && global.GlycoVirAuth.getAuthHeaders()) || {};
            const r = await fetch(`${LOCAL_API}/api/quick-annotate`, {
              method: "POST",
              headers: Object.assign({ "Content-Type": "application/json" }, authHeaders),
              body: JSON.stringify({
                text: sent,
                mode: backendMode,
                filter_model_noise: true,
                include_doccano_keywords: includeKeywords,
                active_labels: activeLabels,
                custom_profile: state.customProfileName ? state.profile : null,
              }),
            });
            const ans = await r.json();
            const spans = ans.spans || [];
            if (glycanOnly && !GlycoVir.isGlycanRelated(ans.text, spans)) continue;
            const triples = spans.map((s) => [s.begin, s.end, s.label]);
            triples.forEach(([, , l]) => (entityCounts[l] = (entityCounts[l] || 0) + 1));
            if (triples.length || !glycanOnly) {
              papersHit.add(p.pmid);
              records.push({
                text: ans.text,
                label: triples,
                meta: {
                  pmid: p.pmid,
                  pmcid: p.pmcid || "",
                  title: p.title,
                  journal: p.journal,
                  year: p.year,
                  section: p.fulltext ? "Full Text" : "Abstract",
                },
              });
            }
          }
          appendLog(`Annotated paper ${i + 1}/${papers.length} via BiLSTM-CRF…`, 72 + ((i + 1) / papers.length) * 20);
        }
        stats = {
          papers_fetched: papers.length,
          papers_annotated: papersHit.size,
          sentences_scanned: scanned,
          sentences_annotated: records.length,
          total_entities: Object.values(entityCounts).reduce((a, b) => a + b, 0),
          mode: backendMode,
          glycan_only: glycanOnly,
        };
      } else {
        const out = GlycoVir.annotatePapers(
          papers,
          {
            activeLabels: activeLabels.length ? activeLabels : null,
            includeDoccanoKeywords: includeKeywords,
            profile: state.profile,
            maxSentences,
            glycanOnly,
          },
          (msg, cur, tot) => {
            appendLog(msg, 68 + (cur / Math.max(tot, 1)) * 24);
          }
        );
        records = out.records;
        entityCounts = out.entityCounts;
        stats = out.stats;
      }

      appendLog(`Annotated ${records.length} sentences (${stats.total_entities} entities). Ready to export.`, 100);
      document.getElementById("progressTitle").textContent = "Pipeline Completed";

      const runData = {
        timestamp,
        queries,
        source: state.source,
        isSample: false,
        records,
        entityCounts,
        stats,
        fetchMeta,
      };
      state.currentRun = runData;
      saveRunToHistory(runData);
      renderResults(runData, true);
      showToast(`Annotated ${stats.papers_annotated} papers · ${stats.total_entities} entities found`);
    } catch (err) {
      document.getElementById("progressTitle").textContent = "Pipeline Stopped";
      jobErr.textContent = err.message || String(err);
      jobErr.classList.add("visible");
      appendLog("Error: " + (err.message || err), 100);
    } finally {
      runBtn.disabled = false;
      runBtn.textContent = "Search & Annotate";
    }
  }

  // ── Direct Export Button Listeners ───────────────────────────────
  document.getElementById("dlExcelBtn").addEventListener("click", function () {
    handleExportAction("xlsx", this);
  });
  document.getElementById("dlCsvBtn").addEventListener("click", () => handleExportAction("csv"));
  document.getElementById("dlJsonlBtn").addEventListener("click", () => handleExportAction("jsonl"));
  document.getElementById("dlHtmlBtn").addEventListener("click", () => handleExportAction("html"));
  document.getElementById("dlChartSvgBtn").addEventListener("click", () => handleExportAction("svg"));
  document.getElementById("dlSummaryBtn").addEventListener("click", () => handleExportAction("summary"));

  document.getElementById("vizExportExcelBtn").addEventListener("click", function () {
    handleExportAction("xlsx", this);
  });
  document.getElementById("vizExportSvgBtn").addEventListener("click", () => handleExportAction("svg"));

  // ── Cross-Filtering Helpers ──────────────────────────────────────
  function toggleLabelFilter(label) {
    state.selectedLabelFilter = state.selectedLabelFilter === label ? null : label;
    syncFilterButtons();
    renderAllVisualizations();
    renderExplorerViews();
  }

  function applySearchAndFocusExplorer(term, label) {
    if (label !== undefined) {
      state.selectedLabelFilter = label;
    }
    if (term != null) {
      state.searchFilter = String(term).trim().toLowerCase();
      document.getElementById("resultSearchInput").value = term;
    }
    syncFilterButtons();
    renderAllVisualizations();
    renderExplorerViews();
    switchView("pipelineView");
    const pane = document.getElementById("sentencesPane");
    if (pane) pane.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function clearAllFilters() {
    state.selectedLabelFilter = null;
    state.searchFilter = "";
    document.getElementById("resultSearchInput").value = "";
    syncFilterButtons();
    renderAllVisualizations();
    renderExplorerViews();
  }

  function syncFilterButtons() {
    const hasLabel = Boolean(state.selectedLabelFilter);
    const hasSearch = Boolean(state.searchFilter);
    const hasAny = hasLabel || hasSearch;
    document.getElementById("clearLabelFilterBtn").style.display = hasAny ? "inline-flex" : "none";
    document.getElementById("vizClearFilterBtn").style.display = hasAny ? "inline-flex" : "none";
    document.getElementById("clearSearchBtn").style.display = hasSearch ? "inline-block" : "none";
  }

  document.getElementById("clearLabelFilterBtn").addEventListener("click", clearAllFilters);
  document.getElementById("vizClearFilterBtn").addEventListener("click", clearAllFilters);
  document.getElementById("clearSearchBtn").addEventListener("click", () => {
    state.searchFilter = "";
    document.getElementById("resultSearchInput").value = "";
    syncFilterButtons();
    renderExplorerViews();
  });

  // ── Secondary Chart Mode Switcher on Homepage ────────────────────
  document.querySelectorAll(".mini-seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".mini-seg-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.secondaryChartMode = btn.dataset.chart;
      renderHomeSecondaryChart();
    });
  });

  // ── Render Results Dashboard ─────────────────────────────────────
  function renderResults(run, shouldScroll) {
    const agg = GlycoVir.aggregateRecords(run.records);
    run._agg = agg;

    state.selectedLabelFilter = null;
    state.searchFilter = "";
    document.getElementById("resultSearchInput").value = "";
    syncFilterButtons();

    const sec = document.getElementById("resultsSection");
    sec.classList.add("visible");

    document.getElementById("resultDatasetTitle").textContent = run.isSample
      ? "Interactive Sample Analysis"
      : "Annotation Results";
    document.getElementById("sampleDataNotice").textContent = run.isSample
      ? "Sample Corpus · Run PubMed search on left for live articles"
      : "";
    document.getElementById("resultSummarySubtitle").textContent =
      `${run.queries.join("; ")} · Run ${run.timestamp}`;

    document.getElementById("kpiPapers").textContent = agg.papers.length.toLocaleString();
    document.getElementById("kpiPapersSub").textContent = `of ${run.stats.papers_fetched.toLocaleString()} retrieved`;
    document.getElementById("kpiSentences").textContent = run.records.length.toLocaleString();
    document.getElementById("kpiSentencesSub").textContent = `${run.stats.sentences_scanned.toLocaleString()} scanned`;
    document.getElementById("kpiEntities").textContent = agg.entityRows.length.toLocaleString();
    document.getElementById("kpiEntitiesSub").textContent = `${Object.keys(agg.labelCounts).length} active categories`;
    document.getElementById("kpiUnique").textContent = agg.freqList.length.toLocaleString();
    const topLabel = Object.entries(agg.labelCounts)[0];
    document.getElementById("kpiUniqueSub").textContent = topLabel
      ? `Top class: ${topLabel[0]} (${topLabel[1]})`
      : "Distinct label + text pairs";

    renderAllVisualizations();
    renderExplorerViews();

    if (shouldScroll) {
      sec.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  function renderAllVisualizations() {
    if (!state.currentRun || !state.currentRun._agg) return;
    const agg = state.currentRun._agg;

    GlycoVir.renderDonutChart(
      document.getElementById("homeDonutChart"),
      agg.labelCounts,
      state.colourMap,
      state.selectedLabelFilter,
      toggleLabelFilter
    );
    renderEntityBarsInto(document.getElementById("entityBars"), agg.labelCounts);
    renderHomeSecondaryChart();

    // If Visualization Studio view is currently active, keep it synced too
    if (document.getElementById("vizView").classList.contains("active")) {
      renderVisualizationStudio();
    }
  }

  function renderHomeSecondaryChart() {
    if (!state.currentRun || !state.currentRun._agg) return;
    const agg = state.currentRun._agg;
    const container = document.getElementById("homeSecondaryChart");
    const titleEl = document.getElementById("secondaryVizTitle");

    if (state.secondaryChartMode === "lollipop") {
      titleEl.textContent = "Top Recurring Mentions";
      GlycoVir.renderTopMentionsChart(
        container,
        agg,
        state.colourMap,
        state.selectedLabelFilter,
        (term) => applySearchAndFocusExplorer(term, state.selectedLabelFilter)
      );
    } else if (state.secondaryChartMode === "trend") {
      titleEl.textContent = "Timeline & Document Density";
      GlycoVir.renderTrendOrDensityChart(container, agg, (val) => {
        applySearchAndFocusExplorer(val, state.selectedLabelFilter);
      });
    } else {
      titleEl.textContent = "Paper × Entity Co-Occurrence";
      GlycoVir.renderHeatmap(
        container,
        agg,
        state.colourMap,
        state.selectedLabelFilter,
        (lbl, pmid) => {
          if (pmid) {
            applySearchAndFocusExplorer(pmid, lbl);
          } else {
            toggleLabelFilter(lbl);
          }
        }
      );
    }
  }

  function renderVisualizationStudio() {
    if (!state.currentRun || !state.currentRun._agg) return;
    const agg = state.currentRun._agg;
    document.getElementById("vizStudioMeta").textContent =
      `${state.currentRun.queries.join("; ")} · ${agg.papers.length} papers · ${agg.entityRows.length} entity mentions`;

    GlycoVir.renderDonutChart(
      document.getElementById("studioDonutChart"),
      agg.labelCounts,
      state.colourMap,
      state.selectedLabelFilter,
      toggleLabelFilter
    );
    renderEntityBarsInto(document.getElementById("studioEntityBars"), agg.labelCounts);
    GlycoVir.renderTopMentionsChart(
      document.getElementById("studioTopMentions"),
      agg,
      state.colourMap,
      state.selectedLabelFilter,
      (term) => applySearchAndFocusExplorer(term, state.selectedLabelFilter)
    );
    GlycoVir.renderTrendOrDensityChart(document.getElementById("studioTrendChart"), agg, (val) => {
      applySearchAndFocusExplorer(val, state.selectedLabelFilter);
    });
    GlycoVir.renderHeatmap(
      document.getElementById("studioHeatmap"),
      agg,
      state.colourMap,
      state.selectedLabelFilter,
      (lbl, pmid) => {
        if (pmid) {
          applySearchAndFocusExplorer(pmid, lbl);
        } else {
          toggleLabelFilter(lbl);
        }
      }
    );
  }

  function renderEntityBarsInto(wrap, counts) {
    if (!wrap) return;
    const entries = Object.entries(counts || {});
    if (!entries.length) {
      wrap.innerHTML = `<div class="viz-empty">No entities matched the active labels.</div>`;
      return;
    }
    const total = entries.reduce((a, [, v]) => a + v, 0) || 1;
    const maxVal = entries[0][1] || 1;

    wrap.innerHTML = "";
    entries.forEach(([lbl, cnt]) => {
      const { bg } = getLabelStyle(lbl);
      const pct = ((cnt / total) * 100).toFixed(1);
      const barW = Math.max(3, (cnt / maxVal) * 100);
      const row = document.createElement("div");
      row.className = `bar-row ${state.selectedLabelFilter === lbl ? "selected" : ""}`;
      row.setAttribute("role", "button");
      row.setAttribute("tabindex", "0");
      row.innerHTML = `
        <div class="bar-label-cell" title="${esc(lbl)}">
          <span class="bar-swatch" style="background:${bg};"></span>
          <span class="bar-label-text">${esc(lbl)}</span>
        </div>
        <div class="bar-track"><div class="bar-fill" style="width:${barW}%;background:${bg};"></div></div>
        <div class="bar-count">${cnt.toLocaleString()} <span class="bar-pct">(${pct}%)</span></div>
      `;
      const onTrigger = () => toggleLabelFilter(lbl);
      row.addEventListener("click", onTrigger);
      row.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onTrigger();
        }
      });
      wrap.appendChild(row);
    });
  }

  // ── Explorer Filter & Tabs ───────────────────────────────────────
  document.getElementById("resultSearchInput").addEventListener("input", (e) => {
    state.searchFilter = e.target.value.trim().toLowerCase();
    syncFilterButtons();
    renderExplorerViews();
  });

  document.querySelectorAll(".explorer-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      document.querySelectorAll(".explorer-tab").forEach((t) => t.classList.remove("active"));
      tab.classList.add("active");
      document.querySelectorAll(".explorer-pane").forEach((p) => p.classList.remove("active"));
      document.getElementById(tab.dataset.tab).classList.add("active");
    });
  });

  function renderExplorerViews() {
    if (!state.currentRun) return;
    const lblF = state.selectedLabelFilter;
    const q = state.searchFilter;
    const notes = [];
    if (lblF) notes.push(`Label: ${lblF}`);
    if (q) notes.push(`Query: "${q}"`);
    const noteEl = document.getElementById("activeFilterNote");
    noteEl.textContent = notes.length ? `Active filters: ${notes.join(" · ")}` : "";

    renderSentencesPane(lblF, q);
    renderPapersPane(lblF, q);
    renderFreqPane(lblF, q);
    renderAllAnnotationsPane(lblF, q);
  }

  function renderSentencesPane(lblF, q) {
    const pane = document.getElementById("sentencesPane");
    let sents = state.currentRun.records || [];
    if (lblF) sents = sents.filter((s) => (s.label || []).some((l) => l[2] === lblF));
    if (q) {
      sents = sents.filter((s) => {
        const m = s.meta || {};
        return `${s.text} ${m.pmid || ""} ${m.title || ""} ${m.journal || ""} ${m.year || ""}`.toLowerCase().includes(q);
      });
    }
    if (!sents.length) {
      pane.innerHTML = `<div class="empty-state">No annotated sentences match your current filter.</div>`;
      return;
    }

    const shown = sents.slice(0, 150);
    let html = "";
    if (sents.length > 150) {
      html += `<div class="meta-line-sm" style="margin-bottom:8px;">Showing 150 of ${sents.length} sentences (Excel export includes all ${state.currentRun.records.length} sentences).</div>`;
    }
    html += shown
      .map((s) => {
        const m = s.meta || {};
        const jy = [m.journal, m.year].filter(Boolean).join(" ");
        const titleHtml = m.title ? ` - <span class="sentence-article-title">${esc(m.title)}</span>` : "";
        return `<div class="sentence-row">
          <div class="sentence-meta">
            <div class="sentence-meta-info">${pmidLinkHtml(m.pmid)}${jy ? ` · ${esc(jy)}` : ""}${m.section ? ` · ${esc(m.section)}` : ""}${titleHtml}</div>
            <div class="mono sentence-entity-count">${(s.label || []).length} entities</div>
          </div>
          <div class="sentence-text">${renderHighlightedText(s.text, s.label)}</div>
        </div>`;
      })
      .join("");
    pane.innerHTML = html;
  }

  function renderPapersPane(lblF, q) {
    const pane = document.getElementById("papersPane");
    const agg = state.currentRun._agg;
    let papers = agg.papers.slice().sort((a, b) => b.entities.length - a.entities.length);
    if (lblF) papers = papers.filter((p) => (agg.paperCounts[p.pmid]?.[lblF] || 0) > 0);
    if (q) papers = papers.filter((p) => `${p.pmid} ${p.title} ${p.journal} ${p.year}`.toLowerCase().includes(q));
    if (!papers.length) {
      pane.innerHTML = `<div class="empty-state">No papers match your filter.</div>`;
      return;
    }

    const rows = papers
      .map((p) => {
        const badges = Object.entries(agg.paperCounts[p.pmid] || {})
          .sort((a, b) => b[1] - a[1])
          .map(([lbl, cnt]) => {
            const { bg, fg } = getLabelStyle(lbl);
            return `<span class="entity-badge" style="background:${bg};color:${fg};margin:1px 3px 1px 0;">${esc(lbl)}: ${cnt}</span>`;
          })
          .join("");
        return `<tr>
          <td class="mono">${pmidLinkHtml(p.pmid)}</td>
          <td>${esc(p.journal)}</td>
          <td class="mono">${esc(p.year)}</td>
          <td style="min-width:220px;">${esc(p.title)}</td>
          <td class="num-col">${p.sentences.length}</td>
          <td class="num-col" style="font-weight:700;">${p.entities.length}</td>
          <td>${badges}</td>
        </tr>`;
      })
      .join("");

    pane.innerHTML = `<div class="table-wrap"><table>
      <thead><tr><th>PMID / ID</th><th>Journal</th><th>Year</th><th>Article Title</th><th class="num-col">Sents</th><th class="num-col">Entities</th><th>Label Breakdown</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>`;
  }

  function renderFreqPane(lblF, q) {
    const pane = document.getElementById("freqPane");
    let items = state.currentRun._agg.freqList;
    if (lblF) items = items.filter((x) => x.label === lblF);
    if (q) items = items.filter((x) => `${x.label} ${x.entity} ${x.pmids.join(" ")}`.toLowerCase().includes(q));
    if (!items.length) {
      pane.innerHTML = `<div class="empty-state">No entities match your filter.</div>`;
      return;
    }

    const rows = items
      .slice(0, 250)
      .map((x) => {
        const pmidsHtml = x.pmids.slice(0, 12).map(pmidLinkHtml).join(", ");
        const extra = x.pmids.length > 12 ? ` <span style="color:var(--muted);">+${x.pmids.length - 12} more</span>` : "";
        return `<tr>
          <td>${renderEntityBadge(x.label)}</td>
          <td class="mono" style="font-weight:600;">${esc(x.entity)}</td>
          <td class="num-col" style="font-weight:700;">${x.count}</td>
          <td style="font-size:0.8rem;">${pmidsHtml}${extra}</td>
        </tr>`;
      })
      .join("");

    pane.innerHTML = `<div class="table-wrap"><table>
      <thead><tr><th>Label</th><th>Entity Text</th><th class="num-col">Count</th><th>Sources / PMIDs</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>`;
  }

  function renderAllAnnotationsPane(lblF, q) {
    const pane = document.getElementById("allAnnPane");
    let items = state.currentRun._agg.entityRows;
    if (lblF) items = items.filter((x) => x.label === lblF);
    if (q) items = items.filter((x) => `${x.pmid} ${x.journal} ${x.year} ${x.label} ${x.entity} ${x.sentence}`.toLowerCase().includes(q));
    if (!items.length) {
      pane.innerHTML = `<div class="empty-state">No entity mentions match your filter.</div>`;
      return;
    }

    const rows = items
      .slice(0, 250)
      .map(
        (x, i) => `<tr>
          <td class="num-col">${i + 1}</td>
          <td class="mono">${pmidLinkHtml(x.pmid)}</td>
          <td>${esc(x.journal)} ${esc(x.year)}</td>
          <td>${renderEntityBadge(x.label)}</td>
          <td class="mono" style="font-weight:600;">${esc(x.entity)}</td>
          <td style="max-width:420px;">${esc(x.sentence)}</td>
        </tr>`
      )
      .join("");

    pane.innerHTML = `<div class="table-wrap"><table>
      <thead><tr><th class="num-col">#</th><th>PMID / ID</th><th>Journal</th><th>Label</th><th>Entity Text</th><th>Sentence</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>`;
  }

  // ── Quick Sentence Tester ────────────────────────────────────────
  document.getElementById("quickRunBtn").addEventListener("click", runQuickTester);

  document.getElementById("quickExportJsonBtn").addEventListener("click", () => {
    if (!state.lastQuickResult) {
      showToast("Annotate a sentence first to export its spans.", true);
      return;
    }
    const blob = new Blob([JSON.stringify(state.lastQuickResult, null, 2)], { type: "application/json" });
    GlycoVir.triggerDownload(blob, `glycovir_sentence_${makeTimestamp()}.json`);
    showToast("Exported sentence annotation JSON");
  });

  function runQuickTester() {
    const text = document.getElementById("quickTextInput").value.trim();
    const out = document.getElementById("quickOutput");
    const tableWrap = document.getElementById("quickTableWrap");
    if (!text) {
      out.innerHTML = `<span style="color:var(--muted);">Enter a sentence above.</span>`;
      tableWrap.innerHTML = "";
      state.lastQuickResult = null;
      return;
    }

    const res = GlycoVir.annotateSentence(text, {
      activeLabels: Array.from(state.activeLabels),
      includeDoccanoKeywords: document.getElementById("doccanoKeywordsToggle").checked,
      profile: state.profile,
    });
    state.lastQuickResult = res;
    const triples = res.spans.map((s) => [s.begin, s.end, s.label]);
    out.innerHTML = renderHighlightedText(res.text, triples);

    if (res.spans.length) {
      const rows = res.spans
        .map(
          (s) => `<tr>
            <td>${renderEntityBadge(s.label)}</td>
            <td class="mono" style="font-weight:600;">${esc(s.text)}</td>
            <td class="mono">${s.begin}–${s.end}</td>
            <td style="color:var(--muted);">${esc(s.source)}</td>
          </tr>`
        )
        .join("");
      tableWrap.innerHTML = `<div class="table-wrap"><table>
        <thead><tr><th>Label</th><th>Entity Text</th><th>Offsets</th><th>Matcher</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>`;
    } else {
      tableWrap.innerHTML = `<div class="empty-state">No entities matched the active labels.</div>`;
    }
  }

  // ── LocalStorage Recent History ──────────────────────────────────
  function getHistory() {
    try {
      return JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
    } catch (_) {
      return [];
    }
  }

  function saveRunToHistory(run) {
    try {
      const list = getHistory();
      const compact = {
        timestamp: run.timestamp,
        queries: run.queries,
        source: run.source,
        stats: run.stats,
        entityCounts: run.entityCounts,
        records: run.records.slice(0, 400),
      };
      list.unshift(compact);
      localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, 8)));
    } catch (_) {
      // Ignore storage quota errors
    }
  }

  function renderHistory() {
    const wrap = document.getElementById("historyList");
    const zipBtn = document.getElementById("downloadAllHistoryZipBtn");
    const list = getHistory();
    if (zipBtn) {
      zipBtn.disabled = !list.length;
      zipBtn.textContent = list.length
        ? `Download All (${list.length}) (.zip)`
        : "Download All (.zip)";
    }
    if (!list.length) {
      wrap.innerHTML = `<div class="empty-state">No live runs saved yet. Run a PubMed search or upload a file in Workspace to store runs here.</div>`;
      return;
    }

    const rows = list
      .map(
        (r, idx) => `<tr>
          <td class="mono" style="white-space:nowrap;">${esc(r.timestamp)}</td>
          <td>${esc((r.queries || []).join("; "))}</td>
          <td class="mono">${esc(r.source)}</td>
          <td class="num-col">${r.stats?.papers_annotated || 0}</td>
          <td class="num-col">${r.stats?.sentences_annotated || 0}</td>
          <td class="num-col" style="font-weight:700;">${r.stats?.total_entities || 0}</td>
          <td style="white-space:nowrap;">
            <button type="button" class="btn btn-outline btn-sm hist-open" data-idx="${idx}">Inspect</button>
            <button type="button" class="btn btn-primary btn-sm hist-xlsx" data-idx="${idx}">Export Excel</button>
          </td>
        </tr>`
      )
      .join("");

    wrap.innerHTML = `<div class="table-wrap"><table>
      <thead><tr><th>Timestamp</th><th>Queries</th><th>Source</th><th class="num-col">Papers</th><th class="num-col">Sents</th><th class="num-col">Entities</th><th>Actions</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>`;

    wrap.querySelectorAll(".hist-open").forEach((btn) => {
      btn.addEventListener("click", () => {
        const item = list[parseInt(btn.dataset.idx, 10)];
        state.currentRun = item;
        switchView("pipelineView");
        renderResults(item, true);
      });
    });

    wrap.querySelectorAll(".hist-xlsx").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const item = list[parseInt(btn.dataset.idx, 10)];
        try {
          const blob = await GlycoVir.buildExcelBlob(item.records, state.profile, (item.queries || []).join("; "));
          GlycoVir.triggerDownload(blob, `GlycoVir_annotations_${item.timestamp}.xlsx`);
          showToast(`Exported GlycoVir_annotations_${item.timestamp}.xlsx`);
        } catch (err) {
          showToast("Excel export failed: " + err.message, true);
        }
      });
    });
  }

  document.getElementById("downloadAllHistoryZipBtn").addEventListener("click", () => {
    const list = getHistory();
    if (!list.length) {
      showToast("No saved runs available to export.", true);
      return;
    }
    try {
      const zipBlob = GlycoVir.buildHistoryZipBlob(list);
      const filename = `GlycoVir_recent_runs_${makeTimestamp()}.zip`;
      GlycoVir.triggerDownload(zipBlob, filename);
      showToast(`Downloaded ${list.length} run${list.length === 1 ? "" : "s"} as ${filename}`);
    } catch (err) {
      showToast("ZIP export failed: " + err.message, true);
    }
  });

  document.getElementById("clearHistoryBtn").addEventListener("click", () => {
    localStorage.removeItem(HISTORY_KEY);
    renderHistory();
    showToast("Cleared local run history");
  });

  // ── Init Application ─────────────────────────────────────────────
  function init() {
    document.getElementById("queryInput").value = GlycoVir.PRESET_QUERIES[0];

    const presetWrap = document.getElementById("presetChips");
    GlycoVir.PRESET_QUERIES.forEach((q) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "preset-chip";
      btn.textContent = q;
      btn.addEventListener("click", () => {
        const ta = document.getElementById("queryInput");
        const existing = ta.value.split("\n").map((s) => s.trim()).filter(Boolean);
        if (!existing.includes(q)) {
          ta.value = existing.length ? `${ta.value.trim()}\n${q}` : q;
        }
      });
      presetWrap.appendChild(btn);
    });

    const quickWrap = document.getElementById("quickSamples");
    document.getElementById("quickTextInput").value = GlycoVir.SAMPLE_SENTENCES[0].text;
    GlycoVir.SAMPLE_SENTENCES.forEach((s) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "preset-chip";
      btn.textContent = s.label;
      btn.addEventListener("click", () => {
        document.getElementById("quickTextInput").value = s.text;
        runQuickTester();
      });
      quickWrap.appendChild(btn);
    });

    renderProfileChips();
    updateProfileMeta();
    runQuickTester();
    renderHistory();
    loadStarterSampleCorpus(false);
    detectOptionalLocalServer();
  }

  init();
})(window);
