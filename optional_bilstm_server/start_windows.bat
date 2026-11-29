@echo off
cd /d "%~dp0"
echo Starting GlycoVir Local BiLSTM-CRF Server on http://127.0.0.1:8000 ...
python app.py
pause
