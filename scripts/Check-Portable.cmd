@echo off
"%~dp0runtime\node.exe" "%~dp0scripts\check-installation.js" --full
if errorlevel 1 pause
