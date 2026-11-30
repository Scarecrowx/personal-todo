@echo off
rem Assemble a portable Windows build without electron-builder's network downloads.
setlocal
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0pack-win.ps1"
