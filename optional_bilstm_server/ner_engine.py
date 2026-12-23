"""
ner_engine.py (v2 — Revised Glycan Chain Recognizer & Glycan-Aware BiLSTM-CRF)
Core NER engine combining:
  1. Trained BiLSTM-CRF v2 model (glycan-aware tokeniser, max_word_len=64,
     preserves exact original character offsets without shattering glycan chains)
  2. Unified IUPAC/CFG Glycan Annotation Profile regex patterns (linear, branched,
     Unicode dashes, sulfated, parenthesized linkages, repeating units, compositions)
  3. Doccano label config keyword profile
"""

from __future__ import annotations

import re
import threading
from collections import defaultdict
from pathlib import Path
from typing import Any, Callable

import torch
import torch.nn as nn

from config import CORE_LABELS, DEFAULT_CHECKPOINT, load_doccano_profile

DEVICE = torch.device("cuda" if torch.cuda.is_available() else "cpu")
DEFAULT_MAX_WORD_LEN = 64


# ══════════════════════════════════════════════════════════════════════
#  1. BiLSTM-CRF MODEL ARCHITECTURE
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
        max_word_len = int(ckpt.get("max_word_len", 30))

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
            "max_word_len": max_word_len,
            "best_f1": ckpt.get("best_f1"),
            "epoch": ckpt.get("epoch"),
            "checkpoint_path": ckpt_path,
            "device": str(DEVICE),
        }
        _MODEL_CACHE[ckpt_path] = bundle
        return bundle


def get_model_status(checkpoint_path: str | Path | None = None) -> dict[str, Any]:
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
            "max_word_len": bundle["max_word_len"],
            "model_labels": entity_labels,
        }
    except Exception as exc:
        return {"available": False, "path": str(ckpt_path), "error": str(exc)}


# ══════════════════════════════════════════════════════════════════════
#  2. UNIFIED GLYCAN CHAIN GRAMMAR & PROFILE PATTERNS
# ══════════════════════════════════════════════════════════════════════

_DASH = r"(?:[-–—−‑→,/]|->)"
_ANOM = r"(?:alpha|beta|[αβßab])"

_MONOSACCHARIDE_CORE = (
    r"(?:Neu5,9Ac2|Neu5Ac9Ac|Neu5Ac|Neu5Gc|NeuNAc|NeuNGc|NeuAc|NeuGc|"
    r"GlcNAc|GalNAc|ManNAc|AllNAc|LAltNAc|GulNAc|LIdoNAc|TalNAc|FucNAc|LFucNAc|LRhaNAc|QuiNAc|MurNAc|MurNGc|"
    r"HexNAc|LacNAc|GlcNS|GlcN|GalN|ManN|AllN|GulN|TalN|"
    r"GlcA|GalA|ManA|IdoA|LIdoA|GulA|HexA|dHex|"
    r"Sia|Neu|Kdn|Kdo|Pse|Leg|Hex|"
    r"Galf|Galp|Gal|LGal|Manp|Man|Fucp|Fuc|LFuc|Glc|Xyl|Araf|Ara|Ribf|Rib|Rha|LRha|Qui|Fruf|Fru|Hep|Lac)"
)

_PREFIX_MOD = r"(?:(?:[DL]-|(?:[234689]-O-(?:sulfo|Ac|acetyl|Me|methyl|P)|[234689]S)-))?"
_LINK_COMPACT = rf"(?:[-–—−‑])?(?:[\(\[]?{_ANOM}?\s*\(?\d\s*{_DASH}\s*\d\)?[\)\]]?|{_ANOM}\d)(?:[-–—−‑])?"
_MOD_INNER = r"(?:[234689]S|SO3[-–—−]*\d|[234689]-O-(?:sulfo|Ac|Me))"
_BRANCH_INNER = rf"(?:{_PREFIX_MOD}{_MONOSACCHARIDE_CORE}(?:{_LINK_COMPACT}{_PREFIX_MOD}{_MONOSACCHARIDE_CORE})*(?:{_LINK_COMPACT})?|{_MOD_INNER})"
_BRANCH_OPT = rf"(?:(?:\({_BRANCH_INNER}\)|\[{_BRANCH_INNER}\])[-–—−‑]?)*"

GLYCAN_CHAIN_PATTERNS: list[tuple[str, int]] = [
    (
        rf"\b{_PREFIX_MOD}{_MONOSACCHARIDE_CORE}{_LINK_COMPACT}\({_PREFIX_MOD}{_MONOSACCHARIDE_CORE}"
        rf"(?:{_LINK_COMPACT}{_PREFIX_MOD}{_MONOSACCHARIDE_CORE})+\)(?:\d+|n)(?![A-Za-z0-9])",
        0,
    ),
    (
        rf"\b{_PREFIX_MOD}{_MONOSACCHARIDE_CORE}"
        rf"(?:"
        rf"(?:{_LINK_COMPACT}{_BRANCH_OPT}{_PREFIX_MOD}{_MONOSACCHARIDE_CORE})"
        rf"|(?:{_BRANCH_OPT}(?:\({_PREFIX_MOD}{_MONOSACCHARIDE_CORE}(?:{_LINK_COMPACT}{_PREFIX_MOD}{_MONOSACCHARIDE_CORE})*{_LINK_COMPACT}?\)"
        rf"|\[{_PREFIX_MOD}{_MONOSACCHARIDE_CORE}(?:{_LINK_COMPACT}{_PREFIX_MOD}{_MONOSACCHARIDE_CORE})*{_LINK_COMPACT}?\])[-–—−‑]?{_PREFIX_MOD}{_MONOSACCHARIDE_CORE})"
        rf")+"
        rf"(?:[αβß]|b(?![A-Za-z]))?(?![A-Za-z0-9])",
        0,
    ),
    (
        rf"\b{_PREFIX_MOD}{_MONOSACCHARIDE_CORE}"
        rf"(?:\s+(?:alpha|beta|[αβß])?\d\s*{_DASH}\s*\d\s+{_PREFIX_MOD}{_MONOSACCHARIDE_CORE})+"
        rf"(?![A-Za-z0-9])",
        0,
    ),
    (
        r"\b(?:Neu5Ac|Neu5Gc|NeuAc|NeuGc|NeuNAc|Sia|GlcNAc|GalNAc|Man|Gal|Fuc|Glc)"
        r"(?:[-–—−‑](?:Neu5Ac|Neu5Gc|NeuAc|NeuGc|NeuNAc|Sia|GlcNAc|GalNAc|Man|Gal|Fuc|Glc)){2,}"
        r"(?![A-Za-z0-9])",
        0,
    ),
    (
        r"\b(?=[A-Za-z0-9]*\d)"
        r"(?:(?:Neu5Ac|Neu5Gc|NeuAc|NeuGc|HexNAc|GlcNAc|GalNAc|dHex|HexA|Hex|Fuc|Man|Gal|Sia)\d+){2,}"
        r"(?:(?:Neu5Ac|Neu5Gc|NeuAc|NeuGc|HexNAc|GlcNAc|GalNAc|dHex|HexA|Hex|Fuc|Man|Gal|Sia)\d*)*"
        r"(?![A-Za-z0-9])",
        0,
    ),
    (
        r"\b(?:α2[-–—−,][36]|alpha[- ]?2[-–—−,][36])[- ]?sialylated\s+(?:N-|O-)?(?:glycans?|oligosaccharides?|LacNAc)\b",
        re.IGNORECASE,
    ),
]

_COMPILED_GLYCAN_CHAINS = [re.compile(p, fl) for p, fl in GLYCAN_CHAIN_PATTERNS]

PROFILE_PATTERNS: dict[str, list[tuple[str, int]]] = {
    "MUTATION": [
        (r"\b[ACDEFGHIKLMNPQRSTVWY]\d{2,4}[ACDEFGHIKLMNPQRSTVWY]\b", 0),
        (r"\b[A-Z][a-z]{2}\d{1,4}[A-Z][a-z]{2}\b", 0),
        (r"\b(?:HA|NA|PB2|PB1|PA|NP|M1|M2|NS1|NS2|NEP)\d?-[A-Z]\d{1,4}[A-Z]\b", 0),
        (r"[Δ∆][A-Z]?\d{1,4}(?:[-–]\d{1,4})?", 0),
        (r"\b\d{2,3}[ACDEFGHIKLMNPQRSTVWY]\b", 0),
    ],
    "IAV_SUBTYPE": [
        (r"\bH\d{1,2}N\d{1,2}\b", 0),
        (r"\bA\(H\d{1,2}N\d{1,2}\)(?:pdm09)?\b", 0),
    ],
    "IAV_PROTEIN": [
        (r"\b(HA[0-2]?|NA|PB2|PB1(?:-F2)?|PA(?:-X)?|NP|M1|M2|NS1|NS2|NEP)\b", 0),
        (r"\b(hemagglutinin|haemagglutinin|neuraminidase|nucleoprotein)\b", re.IGNORECASE),
    ],
    "GLYCAN_CHAIN": GLYCAN_CHAIN_PATTERNS,
    "GLYCAN": [
        (r"\b(Glc|Galf|Galp|Gal|LGal|Manp|Man|LAlt|Gul|LIdo|Tal)\b", 0),
        (r"\b(Ribf|Rib|Araf|Ara|LAraf|LAra|Xyl|Lyx)\b", 0),
        (r"\b(Ery|Tho|Hep|Lgro-manHep|gro-manHep)\b", 0),
        (r"\b(L6dAlt|6dGul|6dTal|Fucp|Fuc|LFuc|Rha|LRha|Qui|2dGlc|dRib)\b", 0),
        (r"\b(Oli|Tyv|Asc|Abe|Col)\b", 0),
        (r"\b(GlcN|GalN|ManN|AllN|LAltN|GulN|LIdoN|TalN)\b", 0),
        (r"\b(GlcNAc|GalNAc|ManNAc|AllNAc|LAltNAc|GulNAc|LIdoNAc|TalNAc|FucNAc|LFucNAc|LRhaNAc|QuiNAc|L6dAltNAc|6dTalNAc|HexNAc)\b", 0),
        (r"\b(GlcA|GalA|ManA|AllA|LAltA|GulA|LGulA|LIdoA|TalA|IdoA|HexA)\b", 0),
        (r"\b(Sia|Neu|Neu5Ac|Neu5Gc|NeuNAc|NeuNGc|NeuAc|NeuGc|Neu5,9Ac2|6'-SLN|3'-SLN|6'-SL|3'-SL|SLN|LSTa|LSTb|LSTc|SLe[xa])\b", 0),
        (r"\b(Ery-ol|Ara-ol|Xyl-ol|Rib-ol|Glc-ol|Gal-ol|Man-ol)\b", 0),
        (r"\b(Fruf|Fru|LSor|Xulf|Sed|MurNAc|MurNGc|Kdo|Kdn|Pse|4eLeg)\b", 0),
        (r"\b(sialic\s+acids?|N-acetylneuraminic\s+acid|N-glycolylneuraminic\s+acid|neuraminic\s+acid)\b", re.IGNORECASE),
        (r"\b(sialyllactose|sialyllactosamine|sialyloligosaccharides?|sialoglycans?|sialosides?|sialyl\s+Lewis\s+[Xa]|oligosaccharides?|polysaccharides?|monosaccharides?)\b", re.IGNORECASE),
        (r"\b(N-acetylglucosamine|N-acetylgalactosamine|D-galactose|D-mannose|L-fucose|mannose|fucose|galactose|glucosamine|lactosamine|poly-LacNAc|LacNAc)\b", re.IGNORECASE),
        (r"\b(high-mannose|oligomannose|complex-type|hybrid-type)\s+(?:N-)?glycans?\b", re.IGNORECASE),
    ],
    "GLYCOSIDIC_LINKAGE": [
        (r"\b[αβß]\s*\d[-–—−→,]\d(?:-linked)?\b", 0),
        (r"[αβß]\(\d[-–—−→,]\d\)", 0),
        (r"\(\d→\d\)", 0),
        (r"\b(?:alpha|beta)[-\s]?\d[-–—−,\s]\d(?:[-\s]linked)?\b", re.IGNORECASE),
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
        (r"\b(?:SA|Sia)[αa]2[-–—−,][36](?:-linked)?\b", 0),
        (r"\b(?:sialic\s+acid|glycan|sialoglycan|human-type|avian-type)\s+receptors?\b", re.IGNORECASE),
        (r"\breceptor[- ]binding\s+(?:site|domain|pocket|specificity|preference|avidity|affinity)s?\b", re.IGNORECASE),
        (r"\bRBS\b", 0),
    ],
}

_LABEL_PRIORITY = {
    "GLYCAN_CHAIN": 4,
    "MUTATION": 3,
    "IAV_SUBTYPE": 3,
    "GLYCAN": 2,
    "GLYCOSIDIC_LINKAGE": 2,
    "RECEPTOR": 2,
    "IAV_PROTEIN": 2,
    "AMINO_ACID": 1,
    "HOST": 1,
    "VIRUS": 1,
    "DRUG": 1,
}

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
    "compared", "within", "across", "further", "potential", "present", "previous",
    "recent", "major", "key", "critical", "essential", "known", "unknown", "respectively",
    "cells", "cell", "surface", "protein", "proteins", "virus", "viruses", "viral", "strain",
    "strains", "infection", "infections", "host", "hosts", "binding", "bind", "binds",
    "bound", "recognition", "specificity", "transmission", "adaptation", "evolution",
    "clade", "pathogenicity", "determinants", "susceptibility", "immune", "antibody",
    "antibodies", "vaccine", "vaccines", "neutralizing", "screening", "plasma", "serum",
}

GLYCAN_RELEVANCE_RE = re.compile(
    r"\b("
    r"glycan|glycans|glycosylat\w*|glycoprotein\w*|glycopeptide\w*|glycolipid\w*|glycoconjugate\w*|"
    r"glycobiology|glycomics|glycoform\w*|glycomimetic\w*|glycocluster\w*|glycopolymer\w*|"
    r"sialic\s+acid\w*|sialyl\w*|sialoglycan\w*|sialoside\w*|asialo\w*|desialyl\w*|"
    r"neuraminic|Neu5Ac|Neu5Gc|NeuNAc|NeuAc|NeuGc|Sia|"
    r"GlcNAc|GalNAc|ManNAc|HexNAc|Fuc|Glc|Gal|Man|Xyl|LacNAc|SLN|LST[abc]|"
    r"oligosaccharide\w*|polysaccharide\w*|monosaccharide\w*|carbohydrate\w*|sugar\w*|"
    r"N-linked|O-linked|N-glycan\w*|O-glycan\w*|O-GlcNAc\w*|O-fucosyl\w*|"
    r"glycosidic|mannose|fucose|fucosyl\w*|galactose|glucosamine|lectin\w*|"
    r"alpha[- ]?2[-–—−,][36]|α2[-–—−,][36]|SAα2[-–—−,][36]|"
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
#  3. GLYCAN-AWARE TOKENISER & SENTENCE SPLITTER
# ══════════════════════════════════════════════════════════════════════

_WORD_TOKEN_RE = re.compile(
    r"[A-Za-z0-9αβßΔ∆]+(?:['’]s|[-–—−‑→][A-Za-z0-9αβßΔ∆]+)*|[.,;:!?()\[\]\"'/]"
)


def _decode_common_entities(text: str) -> str:
    if "&" not in text:
        return text
    text = re.sub(r"&alpha;|&#945;|&#x3b1;", "α", text, flags=re.IGNORECASE)
    text = re.sub(r"&beta;|&#946;|&#x3b2;", "β", text, flags=re.IGNORECASE)
    text = re.sub(r"&ndash;|&#8211;", "–", text, flags=re.IGNORECASE)
    text = re.sub(r"&minus;|&#8722;", "−", text, flags=re.IGNORECASE)
    text = re.sub(r"&rarr;|&#8594;", "→", text, flags=re.IGNORECASE)
    return text


def split_sentences(text: str) -> list[str]:
    if not text or not text.strip():
        return []
    cleaned = re.sub(r"\s+", " ", _decode_common_entities(text)).strip()
    if 0 < len(cleaned) < 15:
        return [cleaned]
    protected = re.sub(r"\b(Fig|Figs|Dr|Prof|al|vs|e\.g|i\.e|No|Ref|Eq|Vol|St)\.", r"\1<DOT>", cleaned)
    protected = re.sub(r"(\d)\.", r"\1<DOT>", protected)
    raw_sents = re.split(r"(?<=[.!?])\s+(?=[A-Z0-9αβ(])", protected)
    out = [s.replace("<DOT>", ".").strip() for s in raw_sents if len(s.replace("<DOT>", ".").strip()) >= 4]
    return out or [cleaned]


def tokenise_with_spans(sentence: str) -> list[tuple[str, int, int]]:
    """
    Tokenise *sentence* into (token, start, end) keeping complete glycan chains
    intact (preserving Unicode dashes, arrows, commas, and branch parentheses).
    """
    chain_hits: list[tuple[int, int]] = []
    for rx in _COMPILED_GLYCAN_CHAINS:
        for m in rx.finditer(sentence):
            chain_hits.append((m.start(), m.end()))
    chain_hits.sort(key=lambda x: (-(x[1] - x[0]), x[0]))
    protected: list[tuple[int, int]] = []
    for s, e in chain_hits:
        if not any(not (e <= ps or s >= pe) for ps, pe in protected):
            protected.append((s, e))
    protected.sort()

    tokens: list[tuple[str, int, int]] = []
    cursor = 0
    for ps, pe in protected:
        if ps > cursor:
            for m in _WORD_TOKEN_RE.finditer(sentence, cursor, ps):
                tokens.append((m.group(0), m.start(), m.end()))
        chain_tok = sentence[ps:pe]
        if " " in chain_tok:
            for m in re.finditer(r"\S+", chain_tok):
                tokens.append((m.group(0), ps + m.start(), ps + m.end()))
        else:
            tokens.append((chain_tok, ps, pe))
        cursor = pe

    if cursor < len(sentence):
        for m in _WORD_TOKEN_RE.finditer(sentence, cursor, len(sentence)):
            tokens.append((m.group(0), m.start(), m.end()))
    return tokens


def tokenise(sentence: str) -> list[str]:
    return [tok for tok, _, _ in tokenise_with_spans(sentence)]


# ══════════════════════════════════════════════════════════════════════
#  4. INFERENCE ENGINES
# ══════════════════════════════════════════════════════════════════════

def _encode_sentence(tokens: list[str], word2idx: dict, char2idx: dict, max_word_len: int):
    word_ids = [word2idx.get(t.lower(), 1) for t in tokens]
    char_ids = [[char2idx.get(c, 1) for c in t[:max_word_len]] for t in tokens]
    seq_len = len(tokens)
    word_t = torch.tensor([word_ids], dtype=torch.long, device=DEVICE)
    char_t = torch.zeros(1, seq_len, max_word_len, dtype=torch.long, device=DEVICE)
    for j, ch_seq in enumerate(char_ids):
        length = min(len(ch_seq), max_word_len)
        if length > 0:
            char_t[0, j, :length] = torch.tensor(ch_seq[:length], dtype=torch.long)
    mask = torch.ones(1, seq_len, dtype=torch.bool, device=DEVICE)
    return word_t, char_t, mask


def _is_plausible_model_entity(text: str, label: str) -> bool:
    t = text.strip()
    if not t or len(t) <= 1:
        return False
    low = t.lower()
    if low in _MODEL_STOPWORDS:
        return False
    if re.fullmatch(r"[\W\d_]+", t):
        return False
    if label in ("GLYCAN", "GLYCAN_CHAIN"):
        words = [w.lower() for w in re.findall(r"[A-Za-z0-9]+", t)]
        if words and all(w in _MODEL_STOPWORDS for w in words):
            return False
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
    Run trained BiLSTM-CRF on *sentence* and map spans back to EXACT original
    character offsets (never altering original text or shattering glycan chains).
    """
    text = _decode_common_entities(sentence)
    tok_spans = tokenise_with_spans(text)
    if not tok_spans:
        return text, []

    tokens = [t for t, _, _ in tok_spans]
    max_wl = int(bundle.get("max_word_len", DEFAULT_MAX_WORD_LEN))
    word_t, char_t, mask = _encode_sentence(tokens, bundle["word2idx"], bundle["char2idx"], max_wl)
    with torch.no_grad():
        pred_ids = bundle["model"].predict(word_t, char_t, mask)[0]

    idx2tag = bundle["idx2tag"]
    tagged = [(tok, idx2tag.get(p, "O")) for tok, p in zip(tokens, pred_ids)]

    spans: list[dict[str, Any]] = []
    i = 0
    while i < len(tagged):
        _, tag = tagged[i]
        if tag.startswith("B-"):
            label = tag[2:]
            j = i + 1
            while j < len(tagged) and tagged[j][1] == f"I-{label}":
                j += 1
            s_begin = tok_spans[i][1]
            s_end = tok_spans[j - 1][2]
            ent_text = text[s_begin:s_end]
            if not filter_noise or _is_plausible_model_entity(ent_text, label):
                spans.append({
                    "begin": s_begin,
                    "end": s_end,
                    "label": label,
                    "text": ent_text,
                    "source": "bilstm_crf",
                })
            i = j
        else:
            i += 1

    return text, spans


def _compile_keyword_regex(keyword: str) -> re.Pattern | None:
    kw = keyword.strip()
    if not kw or kw in CORE_LABELS:
        return None
    if kw == "_2,6":
        return re.compile(r"(?:α|alpha|a)?\s*2[-–—−,]6(?:-linked)?", re.IGNORECASE)
    if kw == "_2,3":
        return re.compile(r"(?:α|alpha|a)?\s*2[-–—−,]3(?:-linked)?", re.IGNORECASE)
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
    candidates: list[dict[str, Any]] = []

    for label, pattern_list in PROFILE_PATTERNS.items():
        if active_labels is not None and label not in active_labels:
            continue
        prio = _LABEL_PRIORITY.get(label, 1)
        for pat, flags in pattern_list:
            for m in re.finditer(pat, text, flags):
                candidates.append({
                    "begin": m.start(),
                    "end": m.end(),
                    "label": label,
                    "text": text[m.start(): m.end()],
                    "source": "profile",
                    "priority": prio,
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
    if not spans:
        return []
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
    text = _decode_common_entities(sentence)

    if mode == "bilstm_crf":
        if bundle is None:
            bundle = get_model_bundle()
        norm_text, spans = predict_bilstm_spans(text, bundle, filter_noise=filter_model_noise)
        if active_labels is not None:
            spans = [s for s in spans if s["label"] in active_labels]
        return norm_text, spans

    if mode == "pattern_profile":
        spans = predict_profile_spans(
            text,
            active_labels=active_labels,
            include_doccano_keywords=include_doccano_keywords,
            doccano_profile=doccano_profile,
        )
        return text, spans

    # Hybrid mode: both run on the EXACT original text offsets!
    model_spans: list[dict[str, Any]] = []
    if bundle is not None:
        _, raw_model_spans = predict_bilstm_spans(text, bundle, filter_noise=filter_model_noise)
        for s in raw_model_spans:
            if active_labels is None or s["label"] in active_labels:
                s_copy = dict(s)
                s_copy["priority"] = _LABEL_PRIORITY.get(s["label"], 2)
                model_spans.append(s_copy)

    profile_spans = predict_profile_spans(
        text,
        active_labels=active_labels,
        include_doccano_keywords=include_doccano_keywords,
        doccano_profile=doccano_profile,
    )
    for s in profile_spans:
        s["priority"] = _LABEL_PRIORITY.get(s["label"], 1) + 1

    merged = _resolve_overlaps(profile_spans + model_spans)
    return text, merged


def is_glycan_related_sentence(text: str, spans: list[dict[str, Any]]) -> bool:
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
    bundle = None
    if mode in ("hybrid", "bilstm_crf"):
        if progress_cb:
            progress_cb("Loading trained BiLSTM-CRF model checkpoint...", 0, max(len(papers), 1))
        try:
            bundle = get_model_bundle(checkpoint_path)
        except FileNotFoundError:
            if mode == "bilstm_crf":
                raise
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
