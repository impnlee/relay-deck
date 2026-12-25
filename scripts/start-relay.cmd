@echo off
rem impnlee Relay Deck launcher for Windows.
rem Use "run hidden" or "run visible". "run hidden" starts the server with no console window.
setlocal
cd /d "%~dp0.."
if /i "%~1"=="run" if /i "%~2"=="visible" goto visible
echo Starting impnlee Relay Deck in the background...
start "" /min wscript.exe //B //Nologo "%~dp0start-hidden.vbs"
timeout /t 3 /nobreak >nul
echo Open http://localhost:5555 in your browser.
echo To see if it is running: node cli.js status
exit /b 0
:visible
echo Starting impnlee Relay Deck. Press Ctrl+C to stop.
node server\index.js
