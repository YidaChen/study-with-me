@echo off
cd /d "%~dp0"
start "" http://localhost:5173
python -X utf8 serve.py 5173
