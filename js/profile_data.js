/* GlycoVir — Embedded Glycan Annotation Profile & Defaults
 * Synced with Doccano label file_config.json (36 labels, IDs 136-171)
 */
(function (global) {
  "use strict";

  const GlycoVir = (global.GlycoVir = global.GlycoVir || {});

  GlycoVir.CORE_LABELS = [
    "MUTATION",
    "IAV_SUBTYPE",
    "IAV_PROTEIN",
    "GLYCAN",
    "GLYCAN_CHAIN",
    "AMINO_ACID",
    "HOST",
    "VIRUS",
    "DRUG",
    "RECEPTOR",
    "GLYCOSIDIC_LINKAGE",
  ];

  GlycoVir.DARK_TEXT_LABELS = new Set(["H4", "H10", "H14", "GLYCOSIDIC_LINKAGE"]);

  GlycoVir.DEFAULT_PROFILE = [
    { id: 136, text: "MUTATION",           suffixKey: "a", backgroundColor: "#E74C3C", textColor: "#ffffff", isCore: true },
    { id: 137, text: "IAV_SUBTYPE",        suffixKey: "b", backgroundColor: "#8E44AD", textColor: "#ffffff", isCore: true },
    { id: 138, text: "IAV_PROTEIN",        suffixKey: "c", backgroundColor: "#2980B9", textColor: "#ffffff", isCore: true },
    { id: 139, text: "GLYCAN",             suffixKey: "d", backgroundColor: "#27AE60", textColor: "#ffffff", isCore: true },
    { id: 140, text: "GLYCAN_CHAIN",       suffixKey: "e", backgroundColor: "#1ABC9C", textColor: "#ffffff", isCore: true },
    { id: 141, text: "AMINO_ACID",         suffixKey: "f", backgroundColor: "#F39C12", textColor: "#ffffff", isCore: true },
    { id: 142, text: "HOST",               suffixKey: "g", backgroundColor: "#D35400", textColor: "#ffffff", isCore: true },
    { id: 143, text: "VIRUS",              suffixKey: "h", backgroundColor: "#C0392B", textColor: "#ffffff", isCore: true },
    { id: 144, text: "DRUG",               suffixKey: "i", backgroundColor: "#7F8C8D", textColor: "#ffffff", isCore: true },
    { id: 145, text: "RECEPTOR",           suffixKey: "j", backgroundColor: "#16A085", textColor: "#ffffff", isCore: true },
    { id: 146, text: "GLYCOSIDIC_LINKAGE", suffixKey: "k", backgroundColor: "#F1C40F", textColor: "#000000", isCore: true },
    { id: 147, text: "sialic acid",        suffixKey: "l", backgroundColor: "#CE1E59", textColor: "#ffffff", isCore: false },
    { id: 148, text: "_2,6",               suffixKey: "m", backgroundColor: "#DE57A7", textColor: "#ffffff", isCore: false },
    { id: 149, text: "_2,3",               suffixKey: "n", backgroundColor: "#A66CE9", textColor: "#ffffff", isCore: false },
    { id: 150, text: "Sia",                suffixKey: "o", backgroundColor: "#69CB73", textColor: "#ffffff", isCore: false },
    { id: 151, text: "H1",                 suffixKey: "p", backgroundColor: "#F15B8E", textColor: "#ffffff", isCore: false },
    { id: 152, text: "H2",                 suffixKey: "q", backgroundColor: "#9C9188", textColor: "#ffffff", isCore: false },
    { id: 153, text: "H3",                 suffixKey: "r", backgroundColor: "#9C5D72", textColor: "#ffffff", isCore: false },
    { id: 154, text: "H4",                 suffixKey: "s", backgroundColor: "#B5F24A", textColor: "#000000", isCore: false },
    { id: 155, text: "H5",                 suffixKey: "t", backgroundColor: "#229109", textColor: "#ffffff", isCore: false },
    { id: 156, text: "H6",                 suffixKey: "u", backgroundColor: "#243C5E", textColor: "#ffffff", isCore: false },
    { id: 157, text: "H7",                 suffixKey: "v", backgroundColor: "#CBB53A", textColor: "#ffffff", isCore: false },
    { id: 158, text: "H8",                 suffixKey: "w", backgroundColor: "#97CBD4", textColor: "#ffffff", isCore: false },
    { id: 159, text: "H9",                 suffixKey: "x", backgroundColor: "#232DA0", textColor: "#ffffff", isCore: false },
    { id: 160, text: "H10",                suffixKey: "y", backgroundColor: "#4EFE38", textColor: "#000000", isCore: false },
    { id: 161, text: "H11",                suffixKey: "z", backgroundColor: "#9496BE", textColor: "#ffffff", isCore: false },
    { id: 162, text: "H12",                suffixKey: "0", backgroundColor: "#8B819C", textColor: "#ffffff", isCore: false },
    { id: 163, text: "H13",                suffixKey: "1", backgroundColor: "#15761E", textColor: "#ffffff", isCore: false },
    { id: 164, text: "H14",                suffixKey: "2", backgroundColor: "#F7DD82", textColor: "#000000", isCore: false },
    { id: 165, text: "H15",                suffixKey: "3", backgroundColor: "#D3B35C", textColor: "#ffffff", isCore: false },
    { id: 166, text: "H16",                suffixKey: "4", backgroundColor: "#DC2980", textColor: "#ffffff", isCore: false },
    { id: 167, text: "H17",                suffixKey: "5", backgroundColor: "#5BCF2D", textColor: "#ffffff", isCore: false },
    { id: 168, text: "H18",                suffixKey: "6", backgroundColor: "#086496", textColor: "#ffffff", isCore: false },
    { id: 169, text: "binding site",       suffixKey: "7", backgroundColor: "#715165", textColor: "#ffffff", isCore: false },
    { id: 170, text: "substitution",       suffixKey: "8", backgroundColor: "#7A17C6", textColor: "#ffffff", isCore: false },
    { id: 171, text: "receptor",           suffixKey: "9", backgroundColor: "#50BF0E", textColor: "#ffffff", isCore: false },
  ];

  GlycoVir.PRESET_QUERIES = [
    "influenza virus hemagglutinin sialic acid glycan binding",
    "influenza A virus neuraminidase oseltamivir glycan",
    "N-glycosylation influenza hemagglutinin receptor specificity",
    "IAV H3N2 glycan receptor binding avian human",
    "influenza virus glycan shield immune evasion",
    "H5N1 hemagglutinin alpha2-3 alpha2-6 sialic acid receptor",
  ];

  GlycoVir.SAMPLE_SENTENCES = [
    {
      label: "H5N1 Q226L & Neu5Acα2-3Galβ1-4GlcNAc",
      text: "The Q226L substitution in H5N1 influenza A virus hemagglutinin (HA) shifts receptor-binding specificity from avian α2-3-linked sialic acid (Neu5Acα2-3Galβ1-4GlcNAc) to human α2-6-linked N-glycans, whereas oseltamivir inhibits neuraminidase (NA).",
    },
    {
      label: "H3N2 N-glycosylation Asn158 & poly-LacNAc",
      text: "N-glycosylation at Asn158 on H3N2 HA shields the receptor binding site from neutralizing antibodies while preserving binding to extended poly-LacNAc α2,6-sialoglycans.",
    },
    {
      label: "H1N1 H275Y & oseltamivir resistance",
      text: "The H275Y mutation in H1N1 neuraminidase confers resistance to oseltamivir and peramivir without impairing viral fitness in ferret hosts.",
    },
  ];

  GlycoVir.buildColourMap = function (profile) {
    const map = {};
    (profile || GlycoVir.DEFAULT_PROFILE).forEach((item) => {
      let bg = item.backgroundColor || item.background_color || "#BDC3C7";
      let fg = item.textColor || item.text_color || "#ffffff";
      if (!bg.startsWith("#")) bg = "#" + bg;
      if (!fg.startsWith("#")) fg = "#" + fg;
      if (GlycoVir.DARK_TEXT_LABELS.has(item.text)) fg = "#000000";
      map[item.text] = [bg, fg];
    });
    return map;
  };

  GlycoVir.normalizeUploadedProfile = function (rawItems) {
    if (!Array.isArray(rawItems)) throw new Error("Doccano label config must be a JSON array.");
    const coreSet = new Set(GlycoVir.CORE_LABELS);
    const out = [];
    rawItems.forEach((item, idx) => {
      if (!item || typeof item !== "object") return;
      let text = String(item.text || item.name || "").trim();
      if (text.length >= 2 && text.startsWith('"') && text.endsWith('"')) {
        text = text.slice(1, -1);
      }
      if (!text) return;
      let bg = item.backgroundColor || item.background_color || "#27AE60";
      let fg = item.textColor || item.text_color || "#ffffff";
      if (!bg.startsWith("#")) bg = "#" + bg;
      if (!fg.startsWith("#")) fg = "#" + fg;
      if (GlycoVir.DARK_TEXT_LABELS.has(text)) fg = "#000000";
      out.push({
        id: item.id || idx + 1,
        text,
        suffixKey: item.suffixKey || item.suffix_key || null,
        backgroundColor: bg,
        textColor: fg,
        isCore: coreSet.has(text),
      });
    });
    if (!out.length) throw new Error("No valid labels found in uploaded JSON.");
    return out;
  };
})(window);
