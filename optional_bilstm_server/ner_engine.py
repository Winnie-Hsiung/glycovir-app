"""
glycovir_app/ner_engine.py
Core NER engine combining:
  1. Trained BiLSTM-CRF model (loaded from BERT modeling/models/best_bilstm_crf.pt)
  2. GlycoVir Glycan Annotation Profile regex patterns (from label_keywords.py)
  3. Doccano label config keyword profile (from Doccano label file_config.json)
"""

from __future__ import annotations

import re
import threading
from collections import defaultdict
from pathlib import Path
from typing import Any, Callable

import torch
import torch.nn as nn

from config import DEFAULT_CHECKPOINT, CORE_LABELS, load_doccano_profile

DEVICE = torch.device("cuda" if torch.cuda.is_available() else "cpu")
MAX_WORD_LEN = 30


# ══════════════════════════════════════════════════════════════════════
#  1. BiLSTM-CRF MODEL ARCHITECTURE (Exact match to best_bilstm_crf.pt)
# ══════════════════════════════════════════════════════════════════════

class CRF(nn.Module):
    """Pure PyTorch CRF matching the GlycoVir BiLSTM-CRF checkpoint."""

    def __init__(self, num_tags: int, batch_first: bool = True):
        super().__init__()
        self.num_tags = num_tags
        self.batch_first = batch_first
        self.transitions = nn.Parameter(torch.randn(num_tags, num_tags) * 0.1)
        self.start_transitions = nn.Parameter(torch.randn(num_tags) * 0.1)
        self.end_transitions = nn.Parameter(torch.randn(num_tags) * 0.1)

    def decode(self, emissions: torch.Tensor, mask: torch.Tensor | None = None) -> list[list[int]]:
        if mask is None:
            mask = torch.ones(emissions.shape[:2], dtype=torch.bool, device=emissions.device)
        batch_size, seq_len, _ = emissions.shape
        score = self.start_transitions + emissions[:, 0]
        history = []
        for t in range(1, seq_len):
            broadcast_score = score.unsqueeze(2)
            broadcast_emission = emissions[:, t].unsqueeze(1)
            next_score = broadcast_score + self.transitions + broadcast_emission
            best_score, best_prev = next_score.max(dim=1)
            history.append(best_prev)
            score = torch.where(mask[:, t].unsqueeze(1), best_score, score)
        score = score + self.end_transitions
        best_paths = []
        for b in range(batch_size):
            seq_len_b = int(mask[b].sum().item())
            _, best_last = score[b].max(dim=0)
            best_path = [int(best_last.item())]
            for hist in reversed(history[: seq_len_b - 1]):
                best_last = hist[b][best_last]
                best_path.append(int(best_last.item()))
            best_path.reverse()
            best_paths.append(best_path)
        return best_paths


class CharCNN(nn.Module):
    def __init__(self, vocab_size: int, embed_dim: int = 30, out_channels: int = 50, kernel_size: int = 3):
        super().__init__()
        self.embed = nn.Embedding(vocab_size, embed_dim, padding_idx=0)
        self.conv = nn.Conv1d(embed_dim, out_channels, kernel_size, padding=1)
        self.pool = nn.AdaptiveMaxPool1d(1)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        e = self.embed(x).permute(0, 2, 1)
        return self.pool(torch.relu(self.conv(e))).squeeze(-1)


class BiLSTM_CRF(nn.Module):
    def __init__(
        self,
        word_vocab: int,
        char_vocab: int,
        num_tags: int,
        word_embed: int = 100,
        char_out: int = 50,
        hidden_dim: int = 256,
        dropout: float = 0.5,
    ):
        super().__init__()
        self.word_embed = nn.Embedding(word_vocab, word_embed, padding_idx=0)
        self.char_cnn = CharCNN(char_vocab)
        self.dropout = nn.Dropout(dropout)
        self.bilstm = nn.LSTM(
            word_embed + char_out,
            hidden_dim // 2,
            num_layers=2,
            bidirectional=True,
            batch_first=True,
            dropout=dropout,
        )
        self.hidden2tag = nn.Linear(hidden_dim, num_tags)
        self.crf = CRF(num_tags, batch_first=True)

    def predict(self, word_ids: torch.Tensor, char_ids: torch.Tensor, mask: torch.Tensor) -> list[list[int]]:
        we = self.word_embed(word_ids)
        b, s, w = char_ids.shape
        ce = self.char_cnn(char_ids.view(b * s, w)).view(b, s, -1)
        x, _ = self.bilstm(self.dropout(torch.cat([we, ce], dim=-1)))
        emit = self.hidden2tag(self.dropout(x))
        return self.crf.decode(emit, mask=mask)


# ── Model Singleton Cache ─────────────────────────────────────────────
_MODEL_LOCK = threading.Lock()
_MODEL_CACHE: dict[str, dict[str, Any]] = {}


def get_model_bundle(checkpoint_path: str | Path | None = None) -> dict[str, Any]:
    """Load and cache the trained BiLSTM-CRF checkpoint."""
    ckpt_path = str(checkpoint_path or DEFAULT_CHECKPOINT)
    with _MODEL_LOCK:
        if ckpt_path in _MODEL_CACHE:
            return _MODEL_CACHE[ckpt_path]

        if not Path(ckpt_path).exists():
            raise FileNotFoundError(f"BiLSTM-CRF checkpoint not found: {ckpt_path}")

        ckpt = torch.load(ckpt_path, map_location=DEVICE, weights_only=False)
        word2idx = ckpt["word2idx"]
        char2idx = ckpt["char2idx"]
        tag2idx = ckpt["tag2idx"]
        idx2tag = ckpt["idx2tag"]

        model = BiLSTM_CRF(
            word_vocab=len(word2idx),
            char_vocab=len(char2idx),
            num_tags=len(tag2idx),
        ).to(DEVICE)
        model.load_state_dict(ckpt["model_state"])
        model.eval()

        bundle = {
            "model": model,
            "word2idx": word2idx,
            "char2idx": char2idx,
            "tag2idx": tag2idx,
            "idx2tag": idx2tag,
            "best_f1": ckpt.get("best_f1"),
            "epoch": ckpt.get("epoch"),
            "checkpoint_path": ckpt_path,
            "device": str(DEVICE),
        }
        _MODEL_CACHE[ckpt_path] = bundle
        return bundle


def get_model_status(checkpoint_path: str | Path | None = None) -> dict[str, Any]:
    """Return metadata about the BiLSTM-CRF checkpoint without failing if absent."""
    ckpt_path = Path(checkpoint_path or DEFAULT_CHECKPOINT)
    if not ckpt_path.exists():
        return {"available": False, "path": str(ckpt_path)}
    try:
        bundle = get_model_bundle(ckpt_path)
        entity_labels = sorted({
            t[2:] for t in bundle["tag2idx"].keys()
            if t.startswith("B-") or t.startswith("I-")
        })
        return {
            "available": True,
            "path": str(ckpt_path),
            "device": bundle["device"],
            "best_f1": round(float(bundle["best_f1"]), 4) if bundle["best_f1"] is not None else None,
            "vocab_size": len(bundle["word2idx"]),
            "char_vocab_size": len(bundle["char2idx"]),
            "num_tags": len(bundle["tag2idx"]),
            "model_labels": entity_labels,
        }
    except Exception as exc:
        return {"available": False, "path": str(ckpt_path), "error": str(exc)}


# ══════════════════════════════════════════════════════════════════════
#  2. GLYCAN ANNOTATION PROFILE PATTERNS
#     Synced with glycovir/label_keywords.py & Pre-Annotation script
#     with case-sensitivity preserved where needed to prevent false positives
# ══════════════════════════════════════════════════════════════════════

# (pattern, flags) tuples per entity category
_MONOSACCHARIDE_CORE = (
    r"(?:Neu5Ac|Neu5Gc|NeuAc|NeuGc|GlcNAc|GalNAc|ManNAc|FucNAc|MurNAc|MurNGc|"
    r"GlcA|GalA|ManA|IdoA|GlcN|GalN|ManN|Sia|Neu|Glc|Gal|Man|Fuc|Xyl|Ara|Rib|Rha|Kdn|Kdo|Fru)"
)

PROFILE_PATTERNS: dict[str, list[tuple[str, int]]] = {
    "MUTATION": [
        (r"\b[ACDEFGHIKLMNPQRSTVWY]\d{2,4}[ACDEFGHIKLMNPQRSTVWY]\b", 0),       # K627E, Q226L, H275Y
        (r"\b[A-Z][a-z]{2}\d{1,4}[A-Z][a-z]{2}\b", 0),                         # Lys627Glu
        (r"\b(?:HA|NA|PB2|PB1|PA|NP|M1|M2|NS1|NS2|NEP)\d?-[A-Z]\d{1,4}[A-Z]\b", 0),  # PB2-K627E
        (r"[Δ∆][A-Z]?\d{1,4}(?:-\d{1,4})?", 0),                                # ΔR292, Δ144-146
        (r"\b\d{2,3}[ACDEFGHIKLMNPQRSTVWY]\b", 0),                             # 627K, 226L
    ],
    "IAV_SUBTYPE": [
        (r"\bH\d{1,2}N\d{1,2}\b", 0),                                          # H1N1, H3N2, H5N1
        (r"\bA\(H\d{1,2}N\d{1,2}\)(?:pdm09)?\b", 0),                           # A(H1N1)pdm09
    ],
    "IAV_PROTEIN": [
        (r"\b(HA[0-2]?|NA|PB2|PB1(?:-F2)?|PA(?:-X)?|NP|M1|M2|NS1|NS2|NEP)\b", 0),
        (r"\b(hemagglutinin|haemagglutinin|neuraminidase|nucleoprotein)\b", re.IGNORECASE),
    ],
    "GLYCAN": [
        # Case-sensitive monosaccharide IUPAC codes (avoid matching English 'all', 'man', 'the', 'ara', 'dig')
        (r"\b(Glc|Galf|Gal|LGal|Man|LAlt|Gul|LIdo|Tal)\b", 0),
        (r"\b(Ribf|Rib|Araf|Ara|LAraf|LAra|Xyl|Lyx)\b", 0),
        (r"\b(Ery|Tho|Hep|Lgro-manHep|gro-manHep)\b", 0),
        (r"\b(L6dAlt|6dGul|6dTal|Fuc|LFuc|Rha|LRha|Qui|2dGlc|dRib)\b", 0),
        (r"\b(Oli|Tyv|Asc|Abe|Col)\b", 0),
        (r"\b(GlcN|GalN|ManN|AllN|LAltN|GulN|LIdoN|TalN)\b", 0),
        (r"\b(GlcNAc|GalNAc|ManNAc|AllNAc|LAltNAc|GulNAc|LIdoNAc|TalNAc|FucNAc|LFucNAc|LRhaNAc|QuiNAc|L6dAltNAc|6dTalNAc)\b", 0),
        (r"\b(GlcA|GalA|ManA|AllA|LAltA|GulA|LGulA|LIdoA|TalA|IdoA)\b", 0),
        (r"\b(Sia|Neu|Neu5Ac|Neu5Gc|NeuAc|NeuGc|6'-SLN|3'-SLN|6'-SL|3'-SL|SLN|LSTa|LSTb|LSTc)\b", 0),
        (r"\b(Ery-ol|Ara-ol|Xyl-ol|Rib-ol|Glc-ol|Gal-ol|Man-ol)\b", 0),
        (r"\b(Fruf|Fru|LSor|Xulf|Sed|MurNAc|MurNGc|Kdo|Kdn|Pse|4eLeg)\b", 0),
        # Full carbohydrate / glycan names (case-insensitive)
        (r"\b(sialic\s+acids?|N-acetylneuraminic\s+acid|N-glycolylneuraminic\s+acid|neuraminic\s+acid)\b", re.IGNORECASE),
        (r"\b(sialyllactose|sialyllactosamine|sialyloligosaccharides?|sialoglycans?|sialosides?|sialyl\s+Lewis\s+[Xa]|oligosaccharides?|polysaccharides?|monosaccharides?)\b", re.IGNORECASE),
        (r"\b(N-acetylglucosamine|N-acetylgalactosamine|D-galactose|D-mannose|L-fucose|mannose|fucose|galactose|glucosamine|lactosamine|poly-LacNAc|LacNAc)\b", re.IGNORECASE),
        (r"\b(high-mannose|oligomannose|complex-type|hybrid-type)\s+(?:N-)?glycans?\b", re.IGNORECASE),
    ],
    "GLYCAN_CHAIN": [
        # Chained monosaccharide formulas such as Neu5Acα2-3Galβ1-4GlcNAc, Neu5Ac2-3Gal1-4GlcNAc, Galβ1-4GlcNAc
        (rf"\b{_MONOSACCHARIDE_CORE}(?:[\(\[]?[αβab]?\d[-→,]\d[\)\]]?[- ]?{_MONOSACCHARIDE_CORE})+\b", 0),
        (rf"\b{_MONOSACCHARIDE_CORE}(?:[- ]?\(?[αβ]?\d[-→,]\d\)?)+", 0),
        (r"\b(?:α2[-,][36]|alpha2[-,][36])[- ]?sialylated\s+(?:N-|O-)?(?:glycans?|oligosaccharides?|LacNAc)\b", re.IGNORECASE),
    ],
    "GLYCOSIDIC_LINKAGE": [
        (r"\b[αβ]\s*\d[-→,]\d(?:-linked)?\b", 0),
        (r"[αβ]\(\d[-→,]\d\)", 0),
        (r"\(\d→\d\)", 0),
        (r"\b(?:alpha|beta)[-\s]?\d[-,\s]\d(?:[-\s]linked)?\b", re.IGNORECASE),
        (r"\b\d,\d-linked\b", re.IGNORECASE),
        (r"\b\d,\d-glycosidic\b", re.IGNORECASE),
        (r"\bglycosidic\s+(?:bond|linkage)s?\b", re.IGNORECASE),
        (r"\b[ON]-glycosidic(?:ally)?\b", re.IGNORECASE),
        (r"\b[ON]-linked\s+(?:glycans?|oligosaccharides?|glycosylation|sialoglycans?)\b", re.IGNORECASE),
        (r"\b[ON]-glycans?\b", 0),
        (r"\b[ON]-glycosylat(?:ion|ed)\b", re.IGNORECASE),
        (r"\b[ON]-glycopeptides?\b", re.IGNORECASE),
        (r"\b[ON]-glycoproteins?\b", re.IGNORECASE),
        (r"\bN-[Ll]inked\b", 0),
        (r"\bO-[Ll]inked\b", 0),
        (r"\bglycosylation(?:\s+sites?)?\b", re.IGNORECASE),
        (r"\bglycosylated\b", re.IGNORECASE),
        (r"\bglycan\s+shield\b", re.IGNORECASE),
        (r"\bglycans?\b", re.IGNORECASE),
        (r"\bO-fucosylat(?:ion|ed)\b", re.IGNORECASE),
        (r"\bO-fucosyltransferase\b", re.IGNORECASE),
        (r"\bO-GlcNAcylat(?:ion|ed)\b", re.IGNORECASE),
        (r"\bO-GlcNAc(?:ase|-modified|-dependent|-deficient)?\b", 0),
        (r"\bsialylat(?:ion|ed)\b", re.IGNORECASE),
        (r"\bfucosylat(?:ion|ed)\b", re.IGNORECASE),
        (r"\bsulfat(?:ion|ed)\b", re.IGNORECASE),
    ],
    "AMINO_ACID": [
        # Case-sensitive 3-letter codes (exclude 'His', 'Pro', 'Met', 'Ala' lowercase collisions)
        (r"\b(Ala|Arg|Asn|Asp|Cys|Gln|Glu|Gly|His|Ile|Leu|Lys|Met|Phe|Pro|Ser|Thr|Trp|Tyr|Val)(?:\d{1,4})?\b", 0),
        (
            r"\b(Alanine|Arginine|Asparagine|Aspartate|Aspartic\s+acid|Cysteine|"
            r"Glutamine|Glutamate|Glutamic\s+acid|Glycine|Histidine|Isoleucine|"
            r"Leucine|Lysine|Methionine|Phenylalanine|Proline|"
            r"Serine|Threonine|Tryptophan|Tyrosine|Valine)\b",
            re.IGNORECASE,
        ),
    ],
    "HOST": [
        (
            r"\b(humans?|avian|swine|porcine|equine|canine|bovine|ferrets?|mice|murine|"
            r"feline|ducks?|chickens?|turkeys?|quails?|seals?|whales?|gulls?|poultry|wild\s+birds?)\b",
            re.IGNORECASE,
        ),
    ],
    "VIRUS": [
        (
            r"\b(influenza\s+[AB](?:\s+virus(?:es)?)?|IAVs?|IBVs?|FLUAV|HPAI|LPAI|"
            r"influenza\s+virus(?:es)?|avian\s+influenza(?:\s+virus(?:es)?)?)\b",
            re.IGNORECASE,
        ),
    ],
    "DRUG": [
        (
            r"\b(oseltamivir|zanamivir|peramivir|laninamivir|baloxavir|"
            r"amantadine|rimantadine|Tamiflu|Relenza)\b",
            re.IGNORECASE,
        ),
    ],
    "RECEPTOR": [
        (r"\b(?:SA|Sia)[αa]2[-,][36](?:-linked)?\b", 0),
        (r"\b(?:sialic\s+acid|glycan|sialoglycan|human-type|avian-type)\s+receptors?\b", re.IGNORECASE),
        (r"\breceptor[- ]binding\s+(?:site|domain|pocket|specificity|preference|avidity|affinity)s?\b", re.IGNORECASE),
        (r"\bRBS\b", 0),
    ],
}

# Common English stopwords / junk tokens that the raw BiLSTM-CRF checkpoint occasionally mis-tags
_MODEL_STOPWORDS = {
    "a", "an", "the", "of", "in", "to", "for", "with", "on", "at", "from", "by", "about",
    "as", "into", "like", "through", "after", "over", "between", "out", "against", "during",
    "without", "before", "under", "around", "among", "and", "or", "but", "if", "while",
    "that", "which", "who", "whom", "this", "these", "those", "it", "its", "we", "our",
    "they", "their", "be", "is", "are", "was", "were", "been", "being", "have", "has", "had",
    "do", "does", "did", "will", "would", "shall", "should", "can", "could", "may", "might",
    "must", "not", "no", "nor", "only", "also", "very", "more", "most", "other", "such",
    "than", "then", "so", "both", "each", "few", "all", "any", "some", "however", "therefore",
    "thus", "here", "there", "where", "when", "how", "what", "why", "using", "used", "use",
    "study", "studies", "results", "result", "method", "methods", "showed", "shown", "shows",
    "found", "observed", "suggest", "suggested", "suggesting", "indicating", "indicate",
    "important", "role", "roles", "effect", "effects", "activity", "analysis", "data",
    "different", "specific", "high", "low", "new", "novel", "two", "three", "one", "first",
    "second", "well", "many", "several", "various", "significant", "significantly",
    "increased", "decreased", "reduced", "enhanced", "associated", "including", "based",
    "compared", "between", "within", "across", "further", "potential", "present", "previous",
    "recent", "major", "key", "critical", "essential", "known", "unknown", "respectively",
    "cells", "cell", "surface", "protein", "proteins", "virus", "viruses", "viral", "strain",
    "strains", "infection", "infections", "host", "hosts", "binding", "bind", "binds",
    "bound", "recognition", "specificity", "transmission", "adaptation", "evolution",
    "clade", "pathogenicity", "determinants", "susceptibility", "immune", "antibody",
    "antibodies", "vaccine", "vaccines", "neutralizing", "screening", "plasma", "serum",
    "applied", "technique", "assay", "assays", "model", "models", "structure", "structures",
    "structural", "molecular", "functional", "mechanisms", "mechanism", "interaction",
    "interactions", "complex", "complexes", "site", "sites", "region", "regions", "domain",
    "domains", "residue", "residues", "position", "positions", "mutation", "mutations",
    "mutant", "mutants", "substitutions", "substitution", "variants", "variant",
}

# Regex to decide whether a sentence is glycan-related
GLYCAN_RELEVANCE_RE = re.compile(
    r"\b("
    r"glycan|glycans|glycosylat\w*|glycoprotein\w*|glycopeptide\w*|glycolipid\w*|glycoconjugate\w*|"
    r"glycobiology|glycomics|glycoform\w*|glycomimetic\w*|glycocluster\w*|glycopolymer\w*|"
    r"sialic\s+acid\w*|sialyl\w*|sialoglycan\w*|sialoside\w*|asialo\w*|desialyl\w*|"
    r"neuraminic|Neu5Ac|Neu5Gc|NeuAc|NeuGc|Sia|"
    r"GlcNAc|GalNAc|ManNAc|Fuc|Glc|Gal|Man|Xyl|LacNAc|SLN|LST[abc]|"
    r"oligosaccharide\w*|polysaccharide\w*|monosaccharide\w*|carbohydrate\w*|sugar\w*|"
    r"N-linked|O-linked|N-glycan\w*|O-glycan\w*|O-GlcNAc\w*|O-fucosyl\w*|"
    r"glycosidic|mannose|fucose|fucosyl\w*|galactose|glucosamine|lectin\w*|"
    r"alpha[- ]?2[-,][36]|α2[-,][36]|SAα2[-,][36]|"
    r"receptor[- ]binding|hemagglutinin|haemagglutinin|neuraminidase"
    r")\b",
    re.IGNORECASE,
)

GLYCAN_ENTITY_LABELS = {
    "GLYCAN",
    "GLYCAN_CHAIN",
    "GLYCOSIDIC_LINKAGE",
    "RECEPTOR",
    "sialic acid",
    "_2,6",
    "_2,3",
    "Sia",
}


# ══════════════════════════════════════════════════════════════════════
#  3. TOKENISER & SENTENCE SPLITTER
# ══════════════════════════════════════════════════════════════════════

def split_sentences(text: str) -> list[str]:
    """
    Split text into sentences while protecting biomedical notations
    (e.g. α2.3, Fig. 1, clade 2.3.4.4b, Dr., et al.).
    """
    if not text or not text.strip():
        return []
    cleaned = re.sub(r"\s+", " ", text).strip()
    protected = re.sub(r"\b(Fig|Figs|Dr|Prof|al|vs|e\.g|i\.e|No|Ref|Eq|Vol|St)\.", r"\1<DOT>", cleaned)
    protected = re.sub(r"(\d)\.", r"\1<DOT>", protected)
    raw_sents = re.split(r"(?<=[.!?])\s+(?=[A-Z0-9αβ(])", protected)
    out = []
    for s in raw_sents:
        s = s.replace("<DOT>", ".").strip()
        if len(s) >= 15:
            out.append(s)
    return out


def tokenise(sentence: str) -> list[str]:
    """Whitespace + punctuation tokeniser matching the GlycoVir BiLSTM-CRF pipeline."""
    tokens = re.findall(r"[A-Za-z0-9\-αβΔ∆]+(?:'s)?|[.,;:!?()\"']", sentence)
    return [t for t in tokens if t.strip()]


# ══════════════════════════════════════════════════════════════════════
#  4. INFERENCE ENGINES
# ══════════════════════════════════════════════════════════════════════

def _encode_sentence(tokens: list[str], word2idx: dict, char2idx: dict):
    word_ids = [word2idx.get(t.lower(), 1) for t in tokens]
    char_ids = [[char2idx.get(c, 1) for c in t[:MAX_WORD_LEN]] for t in tokens]
    seq_len = len(tokens)
    word_t = torch.tensor([word_ids], dtype=torch.long, device=DEVICE)
    char_t = torch.zeros(1, seq_len, MAX_WORD_LEN, dtype=torch.long, device=DEVICE)
    for j, ch_seq in enumerate(char_ids):
        length = min(len(ch_seq), MAX_WORD_LEN)
        if length > 0:
            char_t[0, j, :length] = torch.tensor(ch_seq[:length], dtype=torch.long)
    mask = torch.ones(1, seq_len, dtype=torch.bool, device=DEVICE)
    return word_t, char_t, mask


def _is_plausible_model_entity(text: str, label: str) -> bool:
    """Filter out obvious stopword false positives from the raw BiLSTM-CRF model."""
    t = text.strip()
    if not t or len(t) <= 1:
        return False
    low = t.lower()
    if low in _MODEL_STOPWORDS:
        return False
    # Filter pure punctuation or pure numbers
    if re.fullmatch(r"[\W\d_]+", t):
        return False
    # For GLYCAN and GLYCAN_CHAIN, require biological/glycan signal when noise filtering is on
    if label in ("GLYCAN", "GLYCAN_CHAIN"):
        # Multi-word spans shouldn't be just stopwords
        words = [w.lower() for w in re.findall(r"[A-Za-z0-9]+", t)]
        if words and all(w in _MODEL_STOPWORDS for w in words):
            return False
        # Single everyday English words are rarely glycan chains unless they match glycan terms
        if label == "GLYCAN_CHAIN":
            has_glycan_pattern = bool(
                re.search(_MONOSACCHARIDE_CORE, t)
                or re.search(r"glycan|sial|neuram|oligo|fucos|mannos|galact|glucos|lactos|α2|alpha2|β1|beta1", t, re.IGNORECASE)
            )
            if not has_glycan_pattern:
                return False
        elif label == "GLYCAN":
            has_glycan_cue = bool(
                re.search(_MONOSACCHARIDE_CORE, t)
                or re.search(r"glycan|sial|neuram|sugar|carbohydr|oligo|mono|poly|fucos|mannos|galact|glucos|lactos|mucin|heparin|chondroitin|SLN|LST", t, re.IGNORECASE)
            )
            if not has_glycan_cue:
                return False
    return True


def predict_bilstm_spans(
    sentence: str,
    bundle: dict[str, Any],
    filter_noise: bool = True,
) -> tuple[str, list[dict[str, Any]]]:
    """
    Run trained BiLSTM-CRF on a sentence.
    Returns (normalised_text, spans) where each span is {begin, end, label, text, source}.
    """
    tokens = tokenise(sentence)
    if not tokens:
        return sentence, []

    word_t, char_t, mask = _encode_sentence(tokens, bundle["word2idx"], bundle["char2idx"])
    with torch.no_grad():
        pred_ids = bundle["model"].predict(word_t, char_t, mask)[0]

    idx2tag = bundle["idx2tag"]
    tagged = [(tok, idx2tag.get(p, "O")) for tok, p in zip(tokens, pred_ids)]

    norm_text = " ".join(tokens)
    char_idx = 0
    tcmap: list[tuple[int, int]] = []
    for tok in tokens:
        tcmap.append((char_idx, char_idx + len(tok)))
        char_idx += len(tok) + 1

    spans: list[dict[str, Any]] = []
    i = 0
    while i < len(tagged):
        _, tag = tagged[i]
        if tag.startswith("B-"):
            label = tag[2:]
            j = i + 1
            while j < len(tagged) and tagged[j][1] == f"I-{label}":
                j += 1
            ent_text = " ".join(t for t, _ in tagged[i:j])
            if not filter_noise or _is_plausible_model_entity(ent_text, label):
                spans.append({
                    "begin": tcmap[i][0],
                    "end": tcmap[j - 1][1],
                    "label": label,
                    "text": ent_text,
                    "source": "bilstm_crf",
                })
            i = j
        else:
            i += 1

    return norm_text, spans


def _compile_keyword_regex(keyword: str) -> re.Pattern | None:
    """Turn a Doccano keyword label (e.g. 'sialic acid', '_2,6', 'H5') into a safe regex."""
    kw = keyword.strip()
    if not kw or kw in CORE_LABELS:
        return None
    if kw == "_2,6":
        return re.compile(r"(?:α|alpha|a)?\s*2[-,]6(?:-linked)?", re.IGNORECASE)
    if kw == "_2,3":
        return re.compile(r"(?:α|alpha|a)?\s*2[-,]3(?:-linked)?", re.IGNORECASE)
    if re.fullmatch(r"H\d{1,2}", kw):
        return re.compile(rf"\b{re.escape(kw)}(?:N\d{{1,2}})?\b")
    if kw == "Sia":
        return re.compile(r"\bSia\b")
    return re.compile(rf"\b{re.escape(kw)}\b", re.IGNORECASE)


def predict_profile_spans(
    text: str,
    active_labels: set[str] | None = None,
    include_doccano_keywords: bool = False,
    doccano_profile: list[dict[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    """Apply the GlycoVir regex annotation profile (and optional Doccano keyword labels)."""
    candidates: list[dict[str, Any]] = []

    for label, pattern_list in PROFILE_PATTERNS.items():
        if active_labels is not None and label not in active_labels:
            continue
        for pat, flags in pattern_list:
            for m in re.finditer(pat, text, flags):
                candidates.append({
                    "begin": m.start(),
                    "end": m.end(),
                    "label": label,
                    "text": text[m.start(): m.end()],
                    "source": "profile",
                    "priority": 2 if label in ("GLYCAN_CHAIN", "MUTATION", "IAV_SUBTYPE") else 1,
                })

    if include_doccano_keywords:
        profile = doccano_profile or load_doccano_profile()
        for item in profile:
            lbl = item["text"]
            if lbl in CORE_LABELS:
                continue
            if active_labels is not None and lbl not in active_labels:
                continue
            rx = _compile_keyword_regex(lbl)
            if rx is None:
                continue
            for m in rx.finditer(text):
                candidates.append({
                    "begin": m.start(),
                    "end": m.end(),
                    "label": lbl,
                    "text": text[m.start(): m.end()],
                    "source": "doccano_keyword",
                    "priority": 0,
                })

    return _resolve_overlaps(candidates)


def _resolve_overlaps(spans: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Keep longest, highest-priority non-overlapping spans sorted by start offset."""
    if not spans:
        return []
    # Sort by: longer span first, higher priority first, earlier start first
    ordered = sorted(
        spans,
        key=lambda s: (-(s["end"] - s["begin"]), -s.get("priority", 1), s["begin"]),
    )
    accepted: list[dict[str, Any]] = []
    for cand in ordered:
        overlap = any(
            not (cand["end"] <= acc["begin"] or cand["begin"] >= acc["end"])
            for acc in accepted
        )
        if not overlap:
            accepted.append({
                "begin": cand["begin"],
                "end": cand["end"],
                "label": cand["label"],
                "text": cand["text"],
                "source": cand.get("source", "profile"),
            })
    accepted.sort(key=lambda s: s["begin"])
    return accepted


def annotate_sentence(
    sentence: str,
    mode: str = "hybrid",
    bundle: dict[str, Any] | None = None,
    active_labels: set[str] | None = None,
    filter_model_noise: bool = True,
    include_doccano_keywords: bool = False,
    doccano_profile: list[dict[str, Any]] | None = None,
) -> tuple[str, list[dict[str, Any]]]:
    """
    Annotate a single sentence using the chosen engine mode:
      - 'hybrid'          : BiLSTM-CRF model + Glycan Annotation Profile patterns (merged cleanly)
      - 'bilstm_crf'      : Trained BiLSTM-CRF model only (pipeline native)
      - 'pattern_profile' : Curated Glycan Annotation Profile + optional Doccano keywords
    """
    if mode == "bilstm_crf":
        if bundle is None:
            bundle = get_model_bundle()
        norm_text, spans = predict_bilstm_spans(sentence, bundle, filter_noise=filter_model_noise)
        if active_labels is not None:
            spans = [s for s in spans if s["label"] in active_labels]
        return norm_text, spans

    if mode == "pattern_profile":
        spans = predict_profile_spans(
            sentence,
            active_labels=active_labels,
            include_doccano_keywords=include_doccano_keywords,
            doccano_profile=doccano_profile,
        )
        return sentence, spans

    # Default: hybrid mode (run both on the same text space so offsets align cleanly)
    model_spans: list[dict[str, Any]] = []
    text_for_eval = sentence
    if bundle is not None:
        text_for_eval, raw_model_spans = predict_bilstm_spans(
            sentence, bundle, filter_noise=filter_model_noise
        )
        for s in raw_model_spans:
            if active_labels is None or s["label"] in active_labels:
                s_copy = dict(s)
                s_copy["priority"] = 2
                model_spans.append(s_copy)

    profile_spans = predict_profile_spans(
        text_for_eval,
        active_labels=active_labels,
        include_doccano_keywords=include_doccano_keywords,
        doccano_profile=doccano_profile,
    )
    for s in profile_spans:
        s["priority"] = 3 if s["label"] in ("GLYCAN_CHAIN", "MUTATION", "GLYCAN", "IAV_SUBTYPE", "GLYCOSIDIC_LINKAGE") else 1

    merged = _resolve_overlaps(profile_spans + model_spans)
    return text_for_eval, merged


def is_glycan_related_sentence(text: str, spans: list[dict[str, Any]]) -> bool:
    """Return True if sentence mentions glycan terminology or contains glycan-related entities."""
    if any(s["label"] in GLYCAN_ENTITY_LABELS for s in spans):
        return True
    return bool(GLYCAN_RELEVANCE_RE.search(text))


def annotate_papers(
    papers: list[dict[str, Any]],
    mode: str = "hybrid",
    max_sentences: int = 2000,
    glycan_only: bool = True,
    active_labels: list[str] | None = None,
    filter_model_noise: bool = True,
    include_doccano_keywords: bool = False,
    doccano_profile: list[dict[str, Any]] | None = None,
    checkpoint_path: str | Path | None = None,
    progress_cb: Callable[[str, int, int], None] | None = None,
) -> tuple[list[dict[str, Any]], dict[str, int], dict[str, Any]]:
    """
    Annotate a list of papers ({pmid, title, abstract, fulltext?, journal, year, source?}).
    Returns (doccano_records, entity_counts, stats).
    Each doccano_record matches the exact GlycoVir pipeline JSONL schema:
      {
        "text": "...",
        "label": [[begin, end, "LABEL"], ...],
        "meta": {"pmid": ..., "title": ..., "journal": ..., "year": ..., "section": ...}
      }
    """
    bundle = None
    if mode in ("hybrid", "bilstm_crf"):
        if progress_cb:
            progress_cb("Loading trained BiLSTM-CRF model checkpoint...", 0, max(len(papers), 1))
        try:
            bundle = get_model_bundle(checkpoint_path)
        except FileNotFoundError:
            if mode == "bilstm_crf":
                raise
            # Graceful fallback for hybrid if checkpoint missing
            bundle = None

    label_set = set(active_labels) if active_labels else None
    records: list[dict[str, Any]] = []
    entity_counts: dict[str, int] = defaultdict(int)
    papers_with_hits: set[str] = set()
    total_scanned_sentences = 0
    stopped_by_cap = False

    for idx, paper in enumerate(papers):
        if len(records) >= max_sentences:
            stopped_by_cap = True
            break

        pmid = str(paper.get("pmid") or f"DOC_{idx + 1}")
        title = (paper.get("title") or "").strip()
        abstract = (paper.get("abstract") or "").strip()
        fulltext = (paper.get("fulltext") or "").strip()
        journal = (paper.get("journal") or "").strip()
        year = str(paper.get("year") or "").strip()
        pmcid = (paper.get("pmcid") or "").strip()
        source = (paper.get("source") or "PubMed").strip()

        sections: list[tuple[str, str]] = []
        if title or abstract:
            combined = f"{title}. {abstract}" if (title and abstract) else (title or abstract)
            sections.append(("Abstract", combined))
        if fulltext:
            sections.append(("PMC Full Text", fulltext))

        # Pre-split sentences if provided directly (e.g., from local JSONL corpus)
        pre_sentences = paper.get("sentences")
        if pre_sentences:
            sentence_pairs = [("Corpus", s) for s in pre_sentences if isinstance(s, str) and s.strip()]
        else:
            sentence_pairs = []
            for sec_name, sec_text in sections:
                for sent in split_sentences(sec_text):
                    sentence_pairs.append((sec_name, sent))

        for sec_name, sent in sentence_pairs:
            if len(records) >= max_sentences:
                stopped_by_cap = True
                break
            total_scanned_sentences += 1

            annotated_text, spans = annotate_sentence(
                sent,
                mode=mode,
                bundle=bundle,
                active_labels=label_set,
                filter_model_noise=filter_model_noise,
                include_doccano_keywords=include_doccano_keywords,
                doccano_profile=doccano_profile,
            )

            if glycan_only and not is_glycan_related_sentence(annotated_text, spans):
                continue

            label_triples = [
                [s["begin"], s["end"], s["label"]]
                for s in spans
                if 0 <= s["begin"] < s["end"] <= len(annotated_text)
            ]
            for _, _, lbl in label_triples:
                entity_counts[lbl] += 1

            if label_triples or not glycan_only:
                papers_with_hits.add(pmid)
                records.append({
                    "text": annotated_text,
                    "label": label_triples,
                    "meta": {
                        "pmid": pmid,
                        "pmcid": pmcid,
                        "title": title,
                        "journal": journal,
                        "year": year,
                        "section": sec_name,
                        "source": source,
                    },
                })

        if progress_cb and ((idx + 1) % 5 == 0 or idx + 1 == len(papers)):
            progress_cb(
                f"Annotated paper {idx + 1}/{len(papers)} ({len(records)} sentences kept, {sum(entity_counts.values())} entities)",
                idx + 1,
                len(papers),
            )

    stats = {
        "papers_fetched": len(papers),
        "papers_annotated": len(papers_with_hits),
        "sentences_scanned": total_scanned_sentences,
        "sentences_annotated": len(records),
        "total_entities": sum(entity_counts.values()),
        "stopped_by_cap": stopped_by_cap,
        "mode": mode,
        "glycan_only": glycan_only,
    }
    return records, dict(sorted(entity_counts.items(), key=lambda x: -x[1])), stats
