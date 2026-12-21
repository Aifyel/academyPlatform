@echo off
"%~dp0runtime\node.exe" "%~dp0scripts\update-portable.js" --install "%~dp0." %*
if errorlevel 1 pause
