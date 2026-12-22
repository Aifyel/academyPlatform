@echo off
"%~dp0..\program\runtime\node.exe" "%~dp0check-installation.js" --full %*
if errorlevel 1 pause
