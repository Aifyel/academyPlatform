@echo off
"%~dp0..\program\runtime\node.exe" "%~dp0update-portable.js" %*
if errorlevel 1 pause
