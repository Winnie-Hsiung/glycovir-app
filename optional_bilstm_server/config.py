"""
optional_bilstm_server/config.py
Sanitized, portable path configuration for the optional local BiLSTM-CRF server.
Contains zero hardcoded machine paths or personal credentials.
"""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

SERVER_DIR = Path(__file__).resolve().parent
PACKAGE_ROOT = SERVER_DIR.parent

DEFAULT_CHECKPOINT = SERVER_DIR / "model" / "best_bilstm_crf.pt"
DOCCANO_CONFIG_PRIMARY = PACKAGE_ROOT / "config" / "doccano_label_profile.json"
DOCCANO_CONFIG_ALT = DOCCANO_CONFIG_PRIMARY
LOCAL_CORPUS_DIR = SERVER_DIR / "corpus"
PIPELINE_ANNOTATIONS_DIR = SERVER_DIR / "outputs"
OUTPUT_DIR = SERVER_DIR / "outputs"
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

DEFAULT_EMAIL = os.environ.get("GLYCOVIR_ENTREZ_EMAIL", "")

PRESET_QUERIES = [
    "influenza virus hemagglutinin sialic acid glycan binding",
    "influenza A virus neuraminidase oseltamivir glycan",
    "N-glycosylation influenza hemagglutinin receptor specificity",
    "IAV H3N2 glycan receptor binding avian human",
    "influenza virus glycan shield immune evasion",
    "H5N1 hemagglutinin alpha2-3 alpha2-6 sialic acid receptor",
]

CORE_LABELS = [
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
]

LABEL_COLOURS: dict[str, tuple[str, str]] = {
    "MUTATION":           ("#E74C3C", "#ffffff"),
    "IAV_SUBTYPE":        ("#8E44AD", "#ffffff"),
    "IAV_PROTEIN":        ("#2980B9", "#ffffff"),
    "GLYCAN":             ("#27AE60", "#ffffff"),
    "GLYCAN_CHAIN":       ("#1ABC9C", "#ffffff"),
    "AMINO_ACID":         ("#F39C12", "#ffffff"),
    "HOST":               ("#D35400", "#ffffff"),
    "VIRUS":              ("#C0392B", "#ffffff"),
    "DRUG":               ("#7F8C8D", "#ffffff"),
    "RECEPTOR":           ("#16A085", "#ffffff"),
    "GLYCOSIDIC_LINKAGE": ("#F1C40F", "#000000"),
    "sialic acid":        ("#CE1E59", "#ffffff"),
    "_2,6":               ("#DE57A7", "#ffffff"),
    "_2,3":               ("#A66CE9", "#ffffff"),
    "Sia":                ("#69CB73", "#ffffff"),
    "H1":  ("#F15B8E", "#ffffff"), "H2":  ("#9C9188", "#ffffff"),
    "H3":  ("#9C5D72", "#ffffff"), "H4":  ("#B5F24A", "#000000"),
    "H5":  ("#229109", "#ffffff"), "H6":  ("#243C5E", "#ffffff"),
    "H7":  ("#CBB53A", "#ffffff"), "H8":  ("#97CBD4", "#ffffff"),
    "H9":  ("#232DA0", "#ffffff"), "H10": ("#4EFE38", "#000000"),
    "H11": ("#9496BE", "#ffffff"), "H12": ("#8B819C", "#ffffff"),
    "H13": ("#15761E", "#ffffff"), "H14": ("#F7DD82", "#000000"),
    "H15": ("#D3B35C", "#ffffff"), "H16": ("#DC2980", "#ffffff"),
    "H17": ("#5BCF2D", "#ffffff"), "H18": ("#086496", "#ffffff"),
    "binding site":       ("#715165", "#ffffff"),
    "substitution":       ("#7A17C6", "#ffffff"),
    "receptor":           ("#50BF0E", "#ffffff"),
}

DARK_TEXT_LABELS = {"H4", "H10", "H14", "GLYCOSIDIC_LINKAGE"}


def _clean_label_text(raw: str) -> str:
    text = raw.strip()
    if len(text) >= 2 and text[0] == '"' and text[-1] == '"':
        text = text[1:-1]
    return text


def load_doccano_profile(profile_path: Path | None = None) -> list[dict[str, Any]]:
    path = profile_path or DOCCANO_CONFIG_PRIMARY
    if not path.exists():
        return [
            {
                "id": idx + 1,
                "text": lbl,
                "backgroundColor": bg,
                "textColor": fg,
                "suffixKey": None,
                "isCore": lbl in CORE_LABELS,
            }
            for idx, (lbl, (bg, fg)) in enumerate(LABEL_COLOURS.items())
        ]
    raw_items = json.loads(path.read_text(encoding="utf-8"))
    labels: list[dict[str, Any]] = []
    for idx, item in enumerate(raw_items):
        text = _clean_label_text(item.get("text") or item.get("name") or "")
        if not text:
            continue
        bg = item.get("backgroundColor") or item.get("background_color") or "#BDC3C7"
        fg = item.get("textColor") or item.get("text_color") or "#ffffff"
        if text in DARK_TEXT_LABELS:
            fg = "#000000"
        labels.append({
            "id": item.get("id", idx + 1),
            "text": text,
            "backgroundColor": bg,
            "textColor": fg,
            "suffixKey": item.get("suffixKey") or item.get("suffix_key"),
            "isCore": text in CORE_LABELS,
        })
    return labels


def get_label_hex_map(custom_profile: list[dict[str, Any]] | None = None) -> dict[str, str]:
    hex_map = {k: v[0].lstrip("#") for k, v in LABEL_COLOURS.items()}
    if custom_profile:
        for item in custom_profile:
            bg = item.get("backgroundColor", "#BDC3C7").lstrip("#")
            if len(bg) == 6:
                hex_map[item["text"]] = bg
    return hex_map


def get_label_colours_map(custom_profile: list[dict[str, Any]] | None = None) -> dict[str, tuple[str, str]]:
    colours = dict(LABEL_COLOURS)
    if custom_profile:
        for item in custom_profile:
            bg = item.get("backgroundColor", "#BDC3C7")
            fg = item.get("textColor", "#ffffff")
            if not bg.startswith("#"):
                bg = "#" + bg
            if not fg.startswith("#"):
                fg = "#" + fg
            colours[item["text"]] = (bg, fg)
    return colours
