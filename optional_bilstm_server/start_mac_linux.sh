#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
echo "Starting GlycoVir Local BiLSTM-CRF Server on http://127.0.0.1:8000 ..."
python3 app.py
