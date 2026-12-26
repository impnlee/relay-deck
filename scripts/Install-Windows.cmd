@echo off
rem impnlee Relay Deck one-click installer for Windows 10/11 x64.
rem Double-click this file. It asks for Administrator rights once, then installs
rem Node.js (if needed), MediaMTX, FFmpeg, the NDI sender and firewall rules,
rem then starts impnlee Relay Deck with no console window. Re-run it to repair
rem or update. data\config.json is kept.
setlocal
title impnlee Relay Deck installer

net session >nul 2>&1
if not errorlevel 1 goto elevated

echo Requesting Administrator rights. Accept the Windows prompt.
set "SELF=%~f0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "Start-Process -FilePath $env:SELF -Verb RunAs"
if errorlevel 1 (
  echo.
  echo Could not get Administrator rights.
  echo Right-click this file and choose "Run as administrator".
  pause
)
exit /b 0

:elevated
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-windows.ps1" -NoPause %*
set "RC=%ERRORLEVEL%"
echo.
if "%RC%"=="0" (
  echo Install finished.
) else (
  echo Install failed with code %RC%.
)
pause
exit /b %RC%
