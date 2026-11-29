/* GlycoVir — Direct Browser PubMed & PMC Open-Access Client
 * Uses NCBI E-utilities REST API (CORS-enabled: Access-Control-Allow-Origin: *)
 */
(function (global) {
  "use strict";

  const GlycoVir = (global.GlycoVir = global.GlycoVir || {});
  const ENTREZ_BASE = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils";

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function buildParams(obj) {
    const p = new URLSearchParams();
    p.set("tool", "GlycoVirWebApp");
    for (const [k, v] of Object.entries(obj)) {
      if (v !== undefined && v !== null && String(v).trim() !== "") {
        p.set(k, String(v));
      }
    }
    return p.toString();
  }

  async function searchPubMedIds(query, maxResults, email, yearFrom, yearTo) {
    const params = {
      db: "pubmed",
      term: query,
      retmax: maxResults,
      retmode: "json",
      sort: "relevance",
      email: email || undefined,
    };
    if (yearFrom || yearTo) {
      params.datetype = "pdat";
      params.mindate = (yearFrom || 1900) + "/01/01";
      params.maxdate = (yearTo || 2100) + "/12/31";
    }

    const url = `${ENTREZ_BASE}/esearch.fcgi?${buildParams(params)}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`PubMed search error (HTTP ${res.status})`);
    const data = await res.json();
    await sleep(360); // Polite NCBI rate limit (<= 3 req/sec)
    const esr = data.esearchresult || {};
    return {
      pmids: esr.idlist || [],
      totalHits: parseInt(esr.count || "0", 10),
    };
  }

  function parseMedline(rawText) {
    const papers = [];
    let current = null;
    let lastField = "";

    const lines = rawText.split(/\r?\n/);
    for (const line of lines) {
      if (line.startsWith("PMID- ")) {
        if (current && current.pmid) papers.push(current);
        current = {
          pmid: line.slice(6).trim(),
          pmcid: "",
          title: "",
          abstract: "",
          fulltext: "",
          journal: "",
          year: "",
          source: "PubMed",
        };
        lastField = "PMID";
      } else if (!current) {
        continue;
      } else if (line.startsWith("TI  - ")) {
        current.title = line.slice(6).trim();
        lastField = "TI";
      } else if (line.startsWith("AB  - ")) {
        current.abstract = line.slice(6).trim();
        lastField = "AB";
      } else if (line.startsWith("TA  - ")) {
        current.journal = line.slice(6).trim();
        lastField = "TA";
      } else if (line.startsWith("DP  - ")) {
        const m = line.slice(6).match(/\b(19|20)\d{2}\b/);
        current.year = m ? m[0] : line.slice(6).trim().slice(0, 4);
        lastField = "DP";
      } else if (line.startsWith("PMC - ")) {
        current.pmcid = line.slice(6).trim();
        lastField = "PMC";
      } else if (line.startsWith("      ")) {
        const cont = line.trim();
        if (lastField === "TI") current.title = (current.title + " " + cont).trim();
        else if (lastField === "AB") current.abstract = (current.abstract + " " + cont).trim();
      } else if (line.length >= 6 && line.slice(4, 6) === "- ") {
        lastField = line.slice(0, 4).trim();
      }
    }
    if (current && current.pmid) papers.push(current);
    return papers;
  }

  async function fetchPmcFullText(pmcid, email) {
    if (!pmcid) return "";
    const cleanId = pmcid.toUpperCase().replace(/^PMC/, "");
    try {
      const url = `${ENTREZ_BASE}/efetch.fcgi?${buildParams({
        db: "pmc",
        id: cleanId,
        retmode: "xml",
        email: email || undefined,
      })}`;
      const res = await fetch(url);
      await sleep(380);
      if (!res.ok) return "";
      const xmlStr = await res.text();
      const doc = new DOMParser().parseFromString(xmlStr, "application/xml");
      const body = doc.querySelector("body");
      if (!body) return "";
      const paragraphs = [];
      body.querySelectorAll("p").forEach((pEl) => {
        const txt = (pEl.textContent || "").replace(/\s+/g, " ").trim();
        if (txt.length > 30) paragraphs.push(txt);
      });
      return paragraphs.join(" ");
    } catch (_) {
      return "";
    }
  }

  GlycoVir.fetchPubMedArticles = async function (options, progressCb) {
    const {
      queries = [],
      maxPerQuery = 20,
      email = "",
      yearFrom = null,
      yearTo = null,
      includePmcFulltext = false,
      maxPmcPapers = 10,
    } = options || {};

    const cleanQueries = queries.map((q) => q.trim()).filter(Boolean);
    if (!cleanQueries.length) {
      throw new Error("Please enter at least one PubMed search keyword or query.");
    }

    const allPmids = [];
    const seen = new Set();
    const queryStats = [];

    for (let i = 0; i < cleanQueries.length; i++) {
      const q = cleanQueries[i];
      if (progressCb) {
        progressCb(`Searching PubMed (${i + 1}/${cleanQueries.length}): ${q.slice(0, 60)}…`, i, cleanQueries.length, "search");
      }
      const { pmids, totalHits } = await searchPubMedIds(q, maxPerQuery, email, yearFrom, yearTo);
      let newCount = 0;
      for (const p of pmids) {
        if (!seen.has(p)) {
          seen.add(p);
          allPmids.push(p);
          newCount++;
        }
      }
      queryStats.push({ query: q, fetched: pmids.length, new_unique: newCount, total_hits: totalHits });
    }

    if (!allPmids.length) {
      throw new Error("No PubMed articles matched your query. Try broader keywords or remove year filters.");
    }

    const papers = [];
    const batchSize = 35;
    for (let start = 0; start < allPmids.length; start += batchSize) {
      const batch = allPmids.slice(start, start + batchSize);
      const done = Math.min(start + batchSize, allPmids.length);
      if (progressCb) {
        progressCb(`Fetching PubMed abstracts (${done}/${allPmids.length})…`, done, allPmids.length, "fetch");
      }
      const url = `${ENTREZ_BASE}/efetch.fcgi?${buildParams({
        db: "pubmed",
        id: batch.join(","),
        rettype: "medline",
        retmode: "text",
        email: email || undefined,
      })}`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`PubMed fetch error (HTTP ${res.status})`);
      const medlineText = await res.text();
      papers.push(...parseMedline(medlineText));
      await sleep(380);
    }

    const validPapers = papers.filter((p) => p.abstract || p.title);

    let pmcFetched = 0;
    if (includePmcFulltext) {
      const candidates = validPapers.filter((p) => p.pmcid).slice(0, maxPmcPapers);
      for (let i = 0; i < candidates.length; i++) {
        const paper = candidates[i];
        if (progressCb) {
          progressCb(
            `Fetching PMC Open-Access full text (${i + 1}/${candidates.length}): ${paper.pmcid}…`,
            i + 1,
            candidates.length,
            "pmc"
          );
        }
        const ft = await fetchPmcFullText(paper.pmcid, email);
        if (ft) {
          paper.fulltext = ft;
          paper.source = "PubMed + PMC Full Text";
          pmcFetched++;
        }
      }
    }

    return {
      papers: validPapers,
      fetchMeta: {
        queries: queryStats,
        unique_pmids: allPmids.length,
        papers_with_text: validPapers.length,
        pmc_fulltexts_fetched: pmcFetched,
      },
    };
  };

  GlycoVir.parseUploadedContent = function (filename, content) {
    const name = filename || "custom_input.txt";
    const trimmed = (content || "").trim();
    if (!trimmed) return [];

    if (name.toLowerCase().endsWith(".jsonl")) {
      const grouped = new Map();
      const lines = trimmed.split(/\r?\n/);
      lines.forEach((line, idx) => {
        const l = line.trim();
        if (!l) return;
        let rec;
        try {
          rec = JSON.parse(l);
        } catch (_) {
          return;
        }
        const text = (rec.text || "").trim();
        if (!text) return;
        const meta = rec.meta || {};
        const pmid = String(meta.pmid || rec.pmid || "UPLOAD_" + (idx + 1));
        if (!grouped.has(pmid)) {
          grouped.set(pmid, {
            pmid,
            pmcid: meta.pmcid || "",
            title: meta.title || rec.title || name,
            journal: meta.journal || rec.journal || "Uploaded JSONL",
            year: String(meta.year || rec.year || ""),
            sentences: [],
            source: name,
          });
        }
        grouped.get(pmid).sentences.push(text);
      });
      return Array.from(grouped.values());
    }

    // Plain text: check if file has multiple PMID/Title sections or treat as one doc
    return [
      {
        pmid: name.replace(/\.[^.]+$/, "").slice(0, 24) || "CUSTOM_DOC",
        pmcid: "",
        title: name,
        journal: "Uploaded / Custom Text",
        year: "",
        abstract: trimmed,
        fulltext: "",
        source: name,
      },
    ];
  };
})(window);
