# GlycoVir — Glycan Literature Search & Annotation Studio

A zero-install web application for searching **PubMed** and **PubMed Central (PMC)** journal articles by keyword, annotating **glycan-related sentences** using the **GlycoVir** glycan annotation profile, and exporting formatted **5-sheet Excel (`.xlsx`) workbooks** directly in the browser.

Runs live on **GitHub Pages** *and* locally on any computer simply by downloading the package and opening `index.html`.

---

## Use Online (GitHub Pages) or Download & Open Locally

### Option 1: Visit Weblink Directly

https://Winnie-Hsiung.github.io/glycovir-app/

No installation, no Python, no backend required.

### Option 2: Download & Run Locally (Zero Install)
1. Download the repository ZIP from GitHub (**Code → Download ZIP**) and unzip it.
2. Double-click **`index.html`** — it opens directly in Chrome, Safari, Firefox, or Edge.
3. Enter keywords (e.g., `influenza virus hemagglutinin sialic acid glycan binding`), click **Search & Annotate → Export Excel**, and download the formatted `.xlsx` workbook!

---

<img width="1521" height="1053" alt="UI_User interface" src="https://github.com/user-attachments/assets/1ea6aff0-be18-44ff-b7bb-600e1de04693" />
User interface

---

<img width="1523" height="1054" alt="UI_Highlighted sentence" src="https://github.com/user-attachments/assets/6c62ff8b-f2a7-4232-848d-47ac3a99eb5b" />
Highlighted sentences

---

<img width="1527" height="1053" alt="UI_Perpaper breakdown" src="https://github.com/user-attachments/assets/2fe6fe5d-4554-4f2b-a1de-fb3b7dc9b736" />
Per-paper breakdown

---

## Use Online (GitHub Pages) or Download & Open Locally

### Option 1: Visit Weblink Directly

https://Winnie-Hsiung.github.io/glycovir-app/

No installation, no Python, no backend required.

### Option 2: Download & Run Locally (Zero Install)
1. Download the repository ZIP from GitHub (**Code → Download ZIP**) and unzip it.
2. Double-click **`index.html`** — it opens directly in Chrome, Safari, Firefox, or Edge.
3. Enter keywords (e.g., `influenza virus hemagglutinin sialic acid glycan binding`), click **Search & Annotate → Export Excel**, and download the formatted `.xlsx` workbook!

---

## What It Does

1. **Journal Article Search & Upload**
   - **PubMed Abstracts** — live keyword search via NCBI E-utilities with optional publication year range and multi-query deduplication.
   - **PubMed + PMC Open-Access Full Text** — automatically fetches full-text paragraphs for open-access PMC articles to capture glycan codes not listed in abstracts.
   - **Upload / Paste Text** — upload `.txt` or `.jsonl` files or paste text directly (processed 100% locally in your browser; files never leave your computer).
2. **GlycoVir Glycan Annotation Profile**
   - Ships with all **11 core NER entity categories**: `MUTATION`, `IAV_SUBTYPE`, `IAV_PROTEIN`, `GLYCAN`, `GLYCAN_CHAIN`, `AMINO_ACID`, `HOST`, `VIRUS`, `DRUG`, `RECEPTOR`, `GLYCOSIDIC_LINKAGE`.
   - Includes the **36-label Doccano annotation profile** (`config/doccano_label_profile.json`) with toggleable color-coded chips and support for uploading custom Doccano label JSON configs.
   - Built-in **Glycan-related sentences filter** so output spreadsheets stay focused on glycan, sialic acid, glycosylation, and receptor-binding sentences.
3. **Formatted 5-Sheet Excel Workbook (`.xlsx`) + Pipeline Exports**
   - **Sheet 1 — `Summary`**: Entity counts, `% of Total`, color-coded frequency bars, and paper list with clickable PubMed links.
   - **Sheet 2 — `All Annotations`**: One row per entity mention with color-coded labels and Excel autofilters.
   - **Sheet 3 — `Per-Paper Breakdown`**: Pivot matrix of entity counts per paper with pastel-tinted non-zero cells.
   - **Sheet 4 — `Entity Frequency`**: Ranked unique entity mentions with associated PMIDs.
   - **Sheet 5 — `Annotated Sentences`**: Full annotated sentences with detected labels and entity spans.
   - Also exports **Doccano `.jsonl`**, **Entity Table `.csv`**, **Highlighted `.html`**, and **Summary `.json`**.


---

## Optional: Local PyTorch BiLSTM-CRF Model Mode

The web app works 100% out-of-the-box in the browser without Python. For users who also want to run the trained PyTorch **BiLSTM-CRF** checkpoint (`optional_bilstm_server/model/best_bilstm_crf.pt`) locally:

```bash
cd optional_bilstm_server
pip install -r requirements.txt
./start_mac_linux.sh      # macOS / Linux (or double-click start_windows.bat on Windows)
```

Then open **http://127.0.0.1:8000** — the web interface will automatically detect the local BiLSTM-CRF server and unlock **Hybrid (BiLSTM-CRF + Glycan Profile)** and **BiLSTM-CRF Model Only** in the *Annotation Engine* dropdown.

---

## Package Structure

```
GlycoVir_Web_Release/
├── index.html                        # Entry point (GitHub Pages & local double-click)
├── styles.css                        # Responsive scientific UI theme
├── js/
│   ├── profile_data.js               # Embedded 36-label Doccano profile & defaults
│   ├── ner_engine.js                 # Browser GlycoVir glycan NER & sentence filter
│   ├── pubmed_client.js              # Direct NCBI E-utilities PubMed & PMC client
│   ├── excel_exporter.js             # Styled 5-sheet Excel (.xlsx) & JSONL/CSV/HTML writer
│   └── app.js                        # Interactive UI, Live Tester & browser history
├── vendor/
│   └── exceljs.min.js                # Bundled ExcelJS (works offline via file://)
├── config/
│   └── doccano_label_profile.json    # Doccano-importable 36-label config
├── sample_data/
│   └── sample_glycan_abstracts.txt   # Ready-to-test glycan literature sample
├── optional_bilstm_server/           # Optional local PyTorch BiLSTM-CRF backend
├── LICENSE
└── README.md
```

---

## Author & Copyright

Created by **Shih-Yi Winnie Hsiung**.

Copyright (c) 2026 Shih-Yi Winnie Hsiung. Released under the [MIT License](LICENSE).



