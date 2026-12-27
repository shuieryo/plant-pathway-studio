@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在启动 AtGeneAtlas 拟南芥基因速查网站 (http://127.0.0.1:8765)...
start "" "http://127.0.0.1:8765"
python -m uvicorn app:app --host 127.0.0.1 --port 8765
pause
