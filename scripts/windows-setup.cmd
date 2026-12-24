@echo off
rem impnlee Relay Deck one-click setup for Windows 10/11 x64.
rem Download this file from the latest GitHub release and double-click it.
rem It downloads the latest impnlee Relay Deck release, unpacks it to
rem "%ProgramFiles%\impnlee Relay Deck" and starts the installer.
setlocal
title impnlee Relay Deck setup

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
set "ZIP=%TEMP%\impnlee-relay-deck-windows.zip"
set "UNPACK=%TEMP%\impnlee-relay-deck-unpack"
set "TARGET=%ProgramFiles%\impnlee Relay Deck"
set "URL=https://github.com/impnlee/relay-deck/releases/latest/download/impnlee-relay-deck-windows.zip"

echo.
echo impnlee Relay Deck setup
echo.
echo Downloading impnlee Relay Deck...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'; [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; Invoke-WebRequest -Uri '%URL%' -OutFile '%ZIP%' -UseBasicParsing"
if errorlevel 1 (
  echo.
  echo Download failed. Check the internet connection and run this file again.
  pause
  exit /b 1
)

echo Unpacking to "%TARGET%"...
if exist "%UNPACK%" rmdir /s /q "%UNPACK%"
mkdir "%UNPACK%"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop'; Expand-Archive -LiteralPath '%ZIP%' -DestinationPath '%UNPACK%' -Force"
if errorlevel 1 (
  echo.
  echo Could not unpack the download.
  pause
  exit /b 1
)
set "SRC="
for /d %%D in ("%UNPACK%\*") do if exist "%%D\scripts\install-windows.ps1" set "SRC=%%D"
if not defined SRC (
  echo.
  echo The download does not look like an impnlee Relay Deck release.
  pause
  exit /b 1
)
if not exist "%TARGET%" mkdir "%TARGET%"
rem Copy all files. Keep an existing data\config.json so updates keep settings.
robocopy "%SRC%" "%TARGET%" /E /XF config.json /NFL /NDL /NJH /NJS /NP >nul
if errorlevel 8 (
  echo.
  echo Could not copy the files to "%TARGET%". Is impnlee Relay Deck running from another folder?
  pause
  exit /b 1
)
rmdir /s /q "%UNPACK%" >nul 2>&1
del /f /q "%ZIP%" >nul 2>&1

call "%TARGET%\scripts\Install-Windows.cmd"
exit /b %ERRORLEVEL%
