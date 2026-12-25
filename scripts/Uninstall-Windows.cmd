@echo off
rem impnlee Relay Deck uninstall script for Windows 10/11 x64.
rem Double-click this file. It asks for Administrator rights once, then removes
rem the Windows service, the firewall rules and the service wrapper files.
rem Your settings (data\config.json) and binaries (bin\) are kept.
setlocal
title impnlee Relay Deck uninstall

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
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0uninstall-windows.ps1" -NoPause %*
set "RC=%ERRORLEVEL%"
echo.
if "%RC%"=="0" (
  echo Uninstall finished.
) else (
  echo Uninstall failed with code %RC%.
)
pause
exit /b %RC%
