@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js ist nicht installiert.
  echo Lade es von https://nodejs.org herunter, installiere es und starte diese Datei erneut.
  pause
  exit /b 1
)
node server.js
if errorlevel 1 pause
