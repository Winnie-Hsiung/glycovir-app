"""
optional_bilstm_server/app.py
Optional local FastAPI server that serves the GlycoVir web UI AND unlocks
the trained PyTorch BiLSTM-CRF model (model/best_bilstm_crf.pt) locally.
"""

from __future__ import annotations

from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from config import CORE_LABELS, PACKAGE_ROOT, get_label_colours_map, load_doccano_profile
from ner_engine import annotate_sentence, get_model_bundle, get_model_status

app = FastAPI(title="GlycoVir Optional Local BiLSTM-CRF Server", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


class QuickAnnotateRequest(BaseModel):
    text: str
    mode: str = "hybrid"
    filter_model_noise: bool = True
    include_doccano_keywords: bool = False
    active_labels: list[str] | None = None
    custom_profile: list[dict] | None = None


@app.get("/api/config")
def api_config():
    profile = load_doccano_profile()
    return {
        "model_status": get_model_status(),
        "doccano_profile": profile,
        "core_labels": CORE_LABELS,
        "label_colours": get_label_colours_map(profile),
    }


@app.post("/api/quick-annotate")
def api_quick_annotate(req: QuickAnnotateRequest):
    if not req.text.strip():
        return {"text": "", "spans": []}
    bundle = None
    if req.mode in ("hybrid", "bilstm_crf"):
        try:
            bundle = get_model_bundle()
        except FileNotFoundError as exc:
            raise HTTPException(status_code=500, detail=str(exc))
    active = set(req.active_labels) if req.active_labels else None
    out_text, spans = annotate_sentence(
        req.text.strip(),
        mode=req.mode,
        bundle=bundle,
        active_labels=active,
        filter_model_noise=req.filter_model_noise,
        include_doccano_keywords=req.include_doccano_keywords,
        doccano_profile=req.custom_profile,
    )
    return {"text": out_text, "spans": spans}


# Serve the static web app from the parent release folder
@app.get("/")
def root():
    return FileResponse(str(PACKAGE_ROOT / "index.html"))


app.mount("/", StaticFiles(directory=str(PACKAGE_ROOT)), name="web")


if __name__ == "__main__":
    import uvicorn

    print("=" * 64)
    print("  GlycoVir Local BiLSTM-CRF Server")
    print("  Open in browser: http://127.0.0.1:8000")
    print("=" * 64)
    uvicorn.run(app, host="127.0.0.1", port=8000)
