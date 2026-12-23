/* GlycoVir — Client-Side Glycan NER Engine (v2)
 * Unified IUPAC/CFG glycan chain recognizer + 11-category GlycoVir profile.
 * Supports linear, branched (...)/[...], Unicode dashes (–, −, →), German ß,
 * parenthesized linkages α(2-3)/(α2-3), sulfated (6S)/(SO3--6), repeating units,
 * spaced linkages, hyphen-linked chains, and MS glycan compositions.
 * Runs 100% locally in the browser with zero server dependency.
 */
(function (global) {
  "use strict";

  const GlycoVir = (global.GlycoVir = global.GlycoVir || {});

  const DASH = "(?:[-–—−‑→,/]|->)";
  const ANOM = "(?:alpha|beta|[αβßab])";

  const MONOSACCHARIDE_CORE =
    "(?:Neu5,9Ac2|Neu5Ac9Ac|Neu5Ac|Neu5Gc|NeuNAc|NeuNGc|NeuAc|NeuGc|" +
    "GlcNAc|GalNAc|ManNAc|AllNAc|LAltNAc|GulNAc|LIdoNAc|TalNAc|FucNAc|LFucNAc|LRhaNAc|QuiNAc|MurNAc|MurNGc|" +
    "HexNAc|LacNAc|GlcNS|GlcN|GalN|ManN|AllN|GulN|TalN|" +
    "GlcA|GalA|ManA|IdoA|LIdoA|GulA|HexA|dHex|" +
    "Sia|Neu|Kdn|Kdo|Pse|Leg|Hex|" +
    "Galf|Galp|Gal|LGal|Manp|Man|Fucp|Fuc|LFuc|Glc|Xyl|Araf|Ara|Ribf|Rib|Rha|LRha|Qui|Fruf|Fru|Hep|Lac)";

  const PREFIX_MOD = "(?:(?:[DL]-|(?:[234689]-O-(?:sulfo|Ac|acetyl|Me|methyl|P)|[234689]S)-))?";
  const LINK_COMPACT =
    "(?:[-–—−‑])?(?:[\\(\\[]?" + ANOM + "?\\s*\\(?\\d\\s*" + DASH + "\\s*\\d\\)?[\\)\\]]?|" + ANOM + "\\d)(?:[-–—−‑])?";
  const MOD_INNER = "(?:[234689]S|SO3[-–—−]*\\d|[234689]-O-(?:sulfo|Ac|Me))";
  const BRANCH_INNER =
    "(?:" +
    PREFIX_MOD +
    MONOSACCHARIDE_CORE +
    "(?:" +
    LINK_COMPACT +
    PREFIX_MOD +
    MONOSACCHARIDE_CORE +
    ")*(?:" +
    LINK_COMPACT +
    ")?|" +
    MOD_INNER +
    ")";
  const BRANCH_OPT = "(?:(?:\\(" + BRANCH_INNER + "\\)|\\[" + BRANCH_INNER + "\\])[-–—−‑]?)*";

  const GLYCAN_CHAIN_REGEXES = [
    // 1) Repeating unit glycan chains: e.g. Neu5Acα2-6(Galβ1-4GlcNAc)3
    new RegExp(
      "\\b" +
        PREFIX_MOD +
        MONOSACCHARIDE_CORE +
        LINK_COMPACT +
        "\\(" +
        PREFIX_MOD +
        MONOSACCHARIDE_CORE +
        "(?:" +
        LINK_COMPACT +
        PREFIX_MOD +
        MONOSACCHARIDE_CORE +
        ")+\\)(?:\\d+|n)(?![A-Za-z0-9])",
      "g"
    ),
    // 2) Full linear, branched, sulfated, parenthesized-linkage, Unicode-dash chains
    //    e.g. Neu5Acα2-3Galβ1-4GlcNAc, Neu5Acα2-3Galβ1-4(Fucα1-3)GlcNAc,
    //         Manα1-3(Manα1-6)Manβ1-4GlcNAcβ1-4GlcNAc, Neu5Acα2–3Galβ1–4GlcNAc,
    //         Neu5Acα(2-3)Galβ(1-4)GlcNAc, Neu5Acα2-3Galβ1-4(6S)GlcNAc
    new RegExp(
      "\\b" +
        PREFIX_MOD +
        MONOSACCHARIDE_CORE +
        "(?:" +
        "(?:" +
        LINK_COMPACT +
        BRANCH_OPT +
        PREFIX_MOD +
        MONOSACCHARIDE_CORE +
        ")|" +
        "(?:" +
        BRANCH_OPT +
        "(?:\\(" +
        PREFIX_MOD +
        MONOSACCHARIDE_CORE +
        "(?:" +
        LINK_COMPACT +
        PREFIX_MOD +
        MONOSACCHARIDE_CORE +
        ")*" +
        LINK_COMPACT +
        "?\\)|\\[" +
        PREFIX_MOD +
        MONOSACCHARIDE_CORE +
        "(?:" +
        LINK_COMPACT +
        PREFIX_MOD +
        MONOSACCHARIDE_CORE +
        ")*" +
        LINK_COMPACT +
        "?\\])[-–—−‑]?" +
        PREFIX_MOD +
        MONOSACCHARIDE_CORE +
        ")" +
        ")+" +
        "(?:[αβß]|b(?![A-Za-z]))?(?![A-Za-z0-9])",
      "g"
    ),
    // 3) Spaced IUPAC chains: e.g. Neu5Ac alpha2-3 Gal beta1-4 GlcNAc
    new RegExp(
      "\\b" +
        PREFIX_MOD +
        MONOSACCHARIDE_CORE +
        "(?:\\s+(?:alpha|beta|[αβß])?\\d\\s*" +
        DASH +
        "\\s*\\d\\s+" +
        PREFIX_MOD +
        MONOSACCHARIDE_CORE +
        ")+(?![A-Za-z0-9])",
      "g"
    ),
    // 4) Hyphen-linked monosaccharide chains (3+ residues): e.g. NeuAc-Gal-GlcNAc
    /\b(?:Neu5Ac|Neu5Gc|NeuAc|NeuGc|NeuNAc|Sia|GlcNAc|GalNAc|Man|Gal|Fuc|Glc)(?:[-–—−‑](?:Neu5Ac|Neu5Gc|NeuAc|NeuGc|NeuNAc|Sia|GlcNAc|GalNAc|Man|Gal|Fuc|Glc)){2,}(?![A-Za-z0-9])/g,
    // 5) Mass-spectrometry glycan composition formulas: e.g. NeuAc2Hex5HexNAc5Fuc
    /\b(?=[A-Za-z0-9]*\d)(?:(?:Neu5Ac|Neu5Gc|NeuAc|NeuGc|HexNAc|GlcNAc|GalNAc|dHex|HexA|Hex|Fuc|Man|Gal|Sia)\d+){2,}(?:(?:Neu5Ac|Neu5Gc|NeuAc|NeuGc|HexNAc|GlcNAc|GalNAc|dHex|HexA|Hex|Fuc|Man|Gal|Sia)\d*)*(?![A-Za-z0-9])/g,
    // 6) Descriptive sialylated chain phrases
    /(?<![A-Za-z0-9αβß])(?:α2[-–—−,][36]|alpha[- ]?2[-–—−,][36])[- ]?sialylated\s+(?:N-|O-)?(?:glycans?|oligosaccharides?|LacNAc)\b/gi,
  ];

  // Compiled regex patterns per core NER label
  const PROFILE_PATTERNS = {
    MUTATION: [
      /\b[ACDEFGHIKLMNPQRSTVWY]\d{2,4}[ACDEFGHIKLMNPQRSTVWY]\b/g,
      /\b[A-Z][a-z]{2}\d{1,4}[A-Z][a-z]{2}\b/g,
      /\b(?:HA|NA|PB2|PB1|PA|NP|M1|M2|NS1|NS2|NEP)\d?-[A-Z]\d{1,4}[A-Z]\b/g,
      /[Δ∆][A-Z]?\d{1,4}(?:[-–]\d{1,4})?/g,
      /\b\d{2,3}[ACDEFGHIKLMNPQRSTVWY]\b/g,
    ],
    IAV_SUBTYPE: [
      /\bH\d{1,2}N\d{1,2}\b/g,
      /\bA\(H\d{1,2}N\d{1,2}\)(?:pdm09)?\b/g,
    ],
    IAV_PROTEIN: [
      /\b(?:HA[0-2]?|NA|PB2|PB1(?:-F2)?|PA(?:-X)?|NP|M1|M2|NS1|NS2|NEP)\b/g,
      /\b(?:hemagglutinin|haemagglutinin|neuraminidase|nucleoprotein)\b/gi,
    ],
    GLYCAN_CHAIN: GLYCAN_CHAIN_REGEXES,
    GLYCAN: [
      /\b(?:Glc|Galf|Galp|Gal|LGal|Manp|Man|LAlt|Gul|LIdo|Tal)\b/g,
      /\b(?:Ribf|Rib|Araf|Ara|LAraf|LAra|Xyl|Lyx)\b/g,
      /\b(?:Ery|Tho|Hep|Lgro-manHep|gro-manHep)\b/g,
      /\b(?:L6dAlt|6dGul|6dTal|Fucp|Fuc|LFuc|Rha|LRha|Qui|2dGlc|dRib)\b/g,
      /\b(?:Oli|Tyv|Asc|Abe|Col)\b/g,
      /\b(?:GlcN|GalN|ManN|AllN|LAltN|GulN|LIdoN|TalN)\b/g,
      /\b(?:GlcNAc|GalNAc|ManNAc|AllNAc|LAltNAc|GulNAc|LIdoNAc|TalNAc|FucNAc|LFucNAc|LRhaNAc|QuiNAc|L6dAltNAc|6dTalNAc|HexNAc)\b/g,
      /\b(?:GlcA|GalA|ManA|AllA|LAltA|GulA|LGulA|LIdoA|TalA|IdoA|HexA)\b/g,
      /\b(?:Sia|Neu|Neu5Ac|Neu5Gc|NeuNAc|NeuNGc|NeuAc|NeuGc|Neu5,9Ac2|6'-SLN|3'-SLN|6'-SL|3'-SL|SLN|LSTa|LSTb|LSTc|SLe[xa])\b/g,
      /\b(?:Ery-ol|Ara-ol|Xyl-ol|Rib-ol|Glc-ol|Gal-ol|Man-ol)\b/g,
      /\b(?:Fruf|Fru|LSor|Xulf|Sed|MurNAc|MurNGc|Kdo|Kdn|Pse|4eLeg)\b/g,
      /\b(?:sialic\s+acids?|N-acetylneuraminic\s+acid|N-glycolylneuraminic\s+acid|neuraminic\s+acid)\b/gi,
      /\b(?:sialyllactose|sialyllactosamine|sialyloligosaccharides?|sialoglycans?|sialosides?|sialyl\s+Lewis\s+[Xa]|oligosaccharides?|polysaccharides?|monosaccharides?)\b/gi,
      /\b(?:N-acetylglucosamine|N-acetylgalactosamine|D-galactose|D-mannose|L-fucose|mannose|fucose|galactose|glucosamine|lactosamine|poly-LacNAc|LacNAc)\b/gi,
      /\b(?:high-mannose|oligomannose|complex-type|hybrid-type)\s+(?:N-)?glycans?\b/gi,
    ],
    GLYCOSIDIC_LINKAGE: [
      /(?<![A-Za-z0-9αβß])[αβß]\s*\d[-–—−→,]\d(?:-linked)?\b/g,
      /[αβß]\(\d[-–—−→,]\d\)/g,
      /\(\d→\d\)/g,
      /\b(?:alpha|beta)[-\s]?\d[-–—−,\s]\d(?:[-\s]linked)?\b/gi,
      /\b\d,\d-linked\b/gi,
      /\b\d,\d-glycosidic\b/gi,
      /\bglycosidic\s+(?:bond|linkage)s?\b/gi,
      /\b[ON]-glycosidic(?:ally)?\b/gi,
      /\b[ON]-linked\s+(?:glycans?|oligosaccharides?|glycosylation|sialoglycans?)\b/gi,
      /\b[ON]-glycans?\b/g,
      /\b[ON]-glycosylat(?:ion|ed)\b/gi,
      /\b[ON]-glycopeptides?\b/gi,
      /\b[ON]-glycoproteins?\b/gi,
      /\bN-[Ll]inked\b/g,
      /\bO-[Ll]inked\b/g,
      /\bglycosylation(?:\s+sites?)?\b/gi,
      /\bglycosylated\b/gi,
      /\bglycan\s+shield\b/gi,
      /\bglycans?\b/gi,
      /\bO-fucosylat(?:ion|ed)\b/gi,
      /\bO-fucosyltransferase\b/gi,
      /\bO-GlcNAcylat(?:ion|ed)\b/gi,
      /\bO-GlcNAc(?:ase|-modified|-dependent|-deficient)?\b/g,
      /\bsialylat(?:ion|ed)\b/gi,
      /\bfucosylat(?:ion|ed)\b/gi,
      /\bsulfat(?:ion|ed)\b/gi,
    ],
    AMINO_ACID: [
      /\b(?:Ala|Arg|Asn|Asp|Cys|Gln|Glu|Gly|His|Ile|Leu|Lys|Met|Phe|Pro|Ser|Thr|Trp|Tyr|Val)(?:\d{1,4})?\b/g,
      /\b(?:Alanine|Arginine|Asparagine|Aspartate|Aspartic\s+acid|Cysteine|Glutamine|Glutamate|Glutamic\s+acid|Glycine|Histidine|Isoleucine|Leucine|Lysine|Methionine|Phenylalanine|Proline|Serine|Threonine|Tryptophan|Tyrosine|Valine)\b/gi,
    ],
    HOST: [
      /\b(?:humans?|avian|swine|porcine|equine|canine|bovine|ferrets?|mice|murine|feline|ducks?|chickens?|turkeys?|quails?|seals?|whales?|gulls?|poultry|wild\s+birds?)\b/gi,
    ],
    VIRUS: [
      /\b(?:influenza\s+[AB](?:\s+virus(?:es)?)?|IAVs?|IBVs?|FLUAV|HPAI|LPAI|influenza\s+virus(?:es)?|avian\s+influenza(?:\s+virus(?:es)?)?)\b/gi,
    ],
    DRUG: [
      /\b(?:oseltamivir|zanamivir|peramivir|laninamivir|baloxavir|amantadine|rimantadine|Tamiflu|Relenza)\b/gi,
    ],
    RECEPTOR: [
      /\b(?:SA|Sia)[αa]2[-–—−,][36](?:-linked)?\b/g,
      /\b(?:sialic\s+acid|glycan|sialoglycan|human-type|avian-type)\s+receptors?\b/gi,
      /\breceptor[- ]binding\s+(?:site|domain|pocket|specificity|preference|avidity|affinity)s?\b/gi,
      /\bRBS\b/g,
    ],
  };

  const LABEL_PRIORITY = {
    GLYCAN_CHAIN: 4,
    MUTATION: 3,
    IAV_SUBTYPE: 3,
    GLYCAN: 2,
    GLYCOSIDIC_LINKAGE: 2,
    RECEPTOR: 2,
    IAV_PROTEIN: 2,
    AMINO_ACID: 1,
    HOST: 1,
    VIRUS: 1,
    DRUG: 1,
  };

  const GLYCAN_RELEVANCE_RE =
    /(?:(?<![A-Za-z0-9αβß])(?:α2[-–—−,][36]|SAα2[-–—−,][36])|\b(?:glycan|glycans|glycosylat\w*|glycoprotein\w*|glycopeptide\w*|glycolipid\w*|glycoconjugate\w*|glycobiology|glycomics|glycoform\w*|glycomimetic\w*|glycocluster\w*|glycopolymer\w*|sialic\s+acid\w*|sialyl\w*|sialoglycan\w*|sialoside\w*|asialo\w*|desialyl\w*|neuraminic|Neu5Ac|Neu5Gc|NeuNAc|NeuAc|NeuGc|Sia|GlcNAc|GalNAc|ManNAc|HexNAc|Fuc|Glc|Gal|Man|Xyl|LacNAc|SLN|LST[abc]|oligosaccharide\w*|polysaccharide\w*|monosaccharide\w*|carbohydrate\w*|sugar\w*|N-linked|O-linked|N-glycan\w*|O-glycan\w*|O-GlcNAc\w*|O-fucosyl\w*|glycosidic|mannose|fucose|fucosyl\w*|galactose|glucosamine|lectin\w*|alpha[- ]?2[-–—−,][36]|receptor[- ]binding|hemagglutinin|haemagglutinin|neuraminidase)\b)/i;

  const GLYCAN_ENTITY_LABELS = new Set([
    "GLYCAN",
    "GLYCAN_CHAIN",
    "GLYCOSIDIC_LINKAGE",
    "RECEPTOR",
    "sialic acid",
    "_2,6",
    "_2,3",
    "Sia",
  ]);

  function escapeRegex(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function decodeCommonEntities(text) {
    if (!text || text.indexOf("&") === -1) return text;
    return text
      .replace(/&alpha;|&#945;|&#x3b1;/gi, "α")
      .replace(/&beta;|&#946;|&#x3b2;/gi, "β")
      .replace(/&ndash;|&#8211;/gi, "–")
      .replace(/&minus;|&#8722;/gi, "−")
      .replace(/&rarr;|&#8594;/gi, "→");
  }

  function compileKeywordRegex(keyword) {
    const kw = (keyword || "").trim();
    if (!kw || GlycoVir.CORE_LABELS.includes(kw)) return null;
    if (kw === "_2,6") return /(?:α|alpha|a)?\s*2[-–—−,]6(?:-linked)?/gi;
    if (kw === "_2,3") return /(?:α|alpha|a)?\s*2[-–—−,]3(?:-linked)?/gi;
    if (/^H\d{1,2}$/.test(kw)) return new RegExp("\\b" + escapeRegex(kw) + "(?:N\\d{1,2})?\\b", "g");
    if (kw === "Sia") return /\bSia\b/g;
    return new RegExp("\\b" + escapeRegex(kw) + "\\b", "gi");
  }

  GlycoVir.splitSentences = function (text) {
    if (!text || !text.trim()) return [];
    let cleaned = decodeCommonEntities(text).replace(/\s+/g, " ").trim();
    // Preserve short standalone inputs (e.g. a single glycan chain like "Galβ1-4GlcNAc")
    if (cleaned.length > 0 && cleaned.length < 15) return [cleaned];
    cleaned = cleaned.replace(/\b(Fig|Figs|Dr|Prof|al|vs|e\.g|i\.e|No|Ref|Eq|Vol|St)\./g, "$1<DOT>");
    cleaned = cleaned.replace(/(\d)\./g, "$1<DOT>");
    const parts = cleaned.split(/(?<=[.!?])\s+(?=[A-Z0-9αβ(])/);
    const out = [];
    for (let s of parts) {
      s = s.replace(/<DOT>/g, ".").trim();
      if (s.length >= 4) out.push(s);
    }
    return out.length ? out : [cleaned];
  };

  function resolveOverlaps(spans) {
    if (!spans.length) return [];
    const ordered = spans.slice().sort((a, b) => {
      const lenDiff = (b.end - b.begin) - (a.end - a.begin);
      if (lenDiff !== 0) return lenDiff;
      const prioDiff = (b.priority || 1) - (a.priority || 1);
      if (prioDiff !== 0) return prioDiff;
      return a.begin - b.begin;
    });

    const accepted = [];
    for (const cand of ordered) {
      const overlaps = accepted.some((acc) => !(cand.end <= acc.begin || cand.begin >= acc.end));
      if (!overlaps) {
        accepted.push({
          begin: cand.begin,
          end: cand.end,
          label: cand.label,
          text: cand.text,
          source: cand.source,
        });
      }
    }
    accepted.sort((a, b) => a.begin - b.begin);
    return accepted;
  }

  GlycoVir.annotateSentence = function (sentence, options) {
    const opts = options || {};
    const text = decodeCommonEntities(sentence || "");
    const activeSet = opts.activeLabels ? new Set(opts.activeLabels) : null;
    const includeKeywords = Boolean(opts.includeDoccanoKeywords);
    const profile = opts.profile || GlycoVir.DEFAULT_PROFILE;

    const candidates = [];

    // 1) Core 11 NER categories (GLYCAN_CHAIN highest priority)
    for (const [label, regexList] of Object.entries(PROFILE_PATTERNS)) {
      if (activeSet && !activeSet.has(label)) continue;
      const priority = LABEL_PRIORITY[label] || 1;
      for (const rx of regexList) {
        rx.lastIndex = 0;
        let m;
        while ((m = rx.exec(text)) !== null) {
          if (m[0].length === 0) {
            rx.lastIndex++;
            continue;
          }
          candidates.push({
            begin: m.index,
            end: m.index + m[0].length,
            label,
            text: m[0],
            source: "glycan_profile",
            priority,
          });
        }
      }
    }

    // 2) Optional Doccano keyword labels (H1-H18, _2,3, _2,6, binding site, custom labels)
    if (includeKeywords) {
      for (const item of profile) {
        const lbl = item.text;
        if (GlycoVir.CORE_LABELS.includes(lbl)) continue;
        if (activeSet && !activeSet.has(lbl)) continue;
        const rx = compileKeywordRegex(lbl);
        if (!rx) continue;
        let m;
        while ((m = rx.exec(text)) !== null) {
          if (m[0].length === 0) {
            rx.lastIndex++;
            continue;
          }
          candidates.push({
            begin: m.index,
            end: m.index + m[0].length,
            label: lbl,
            text: m[0],
            source: "doccano_keyword",
            priority: 1,
          });
        }
      }
    }

    return {
      text,
      spans: resolveOverlaps(candidates),
    };
  };

  GlycoVir.isGlycanRelated = function (text, spans) {
    if (spans.some((s) => GLYCAN_ENTITY_LABELS.has(s.label))) return true;
    return GLYCAN_RELEVANCE_RE.test(text);
  };

  GlycoVir.annotatePapers = function (papers, options, progressCb) {
    const opts = options || {};
    const maxSentences = opts.maxSentences || 1500;
    const glycanOnly = opts.glycanOnly !== false;

    const records = [];
    const entityCounts = {};
    const papersWithHits = new Set();
    let totalScanned = 0;
    let stoppedByCap = false;

    for (let idx = 0; idx < papers.length; idx++) {
      if (records.length >= maxSentences) {
        stoppedByCap = true;
        break;
      }

      const paper = papers[idx];
      const pmid = String(paper.pmid || "DOC_" + (idx + 1));
      const title = (paper.title || "").trim();
      const abstract = (paper.abstract || "").trim();
      const fulltext = (paper.fulltext || "").trim();
      const journal = (paper.journal || "").trim();
      const year = String(paper.year || "").trim();
      const pmcid = (paper.pmcid || "").trim();
      const source = (paper.source || "PubMed").trim();

      const sentencePairs = [];
      if (Array.isArray(paper.sentences) && paper.sentences.length) {
        paper.sentences.forEach((s) => {
          if (typeof s === "string" && s.trim()) sentencePairs.push(["File", s.trim()]);
        });
      } else {
        if (title || abstract) {
          const combined = title && abstract ? title + ". " + abstract : title || abstract;
          GlycoVir.splitSentences(combined).forEach((s) => sentencePairs.push(["Abstract", s]));
        }
        if (fulltext) {
          GlycoVir.splitSentences(fulltext).forEach((s) => sentencePairs.push(["PMC Full Text", s]));
        }
      }

      for (const [secName, sent] of sentencePairs) {
        if (records.length >= maxSentences) {
          stoppedByCap = true;
          break;
        }
        totalScanned++;

        const res = GlycoVir.annotateSentence(sent, opts);
        if (glycanOnly && !GlycoVir.isGlycanRelated(res.text, res.spans)) {
          continue;
        }

        const labelTriples = res.spans.map((s) => [s.begin, s.end, s.label]);
        for (const [, , lbl] of labelTriples) {
          entityCounts[lbl] = (entityCounts[lbl] || 0) + 1;
        }

        if (labelTriples.length || !glycanOnly) {
          papersWithHits.add(pmid);
          records.push({
            text: res.text,
            label: labelTriples,
            meta: {
              pmid,
              pmcid,
              title,
              journal,
              year,
              section: secName,
              source,
            },
          });
        }
      }

      if (progressCb && ((idx + 1) % 3 === 0 || idx + 1 === papers.length)) {
        const totalEnts = Object.values(entityCounts).reduce((a, b) => a + b, 0);
        progressCb(
          `Annotated paper ${idx + 1}/${papers.length} (${records.length} sentences kept, ${totalEnts} entities)`,
          idx + 1,
          papers.length
        );
      }
    }

    const sortedCounts = {};
    Object.entries(entityCounts)
      .sort((a, b) => b[1] - a[1])
      .forEach(([k, v]) => (sortedCounts[k] = v));

    const stats = {
      papers_fetched: papers.length,
      papers_annotated: papersWithHits.size,
      sentences_scanned: totalScanned,
      sentences_annotated: records.length,
      total_entities: Object.values(sortedCounts).reduce((a, b) => a + b, 0),
      stopped_by_cap: stoppedByCap,
      mode: "browser_profile",
      glycan_only: glycanOnly,
    };

    return { records, entityCounts: sortedCounts, stats };
  };
})(window);
