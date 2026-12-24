@echo off
cd /d "%~dp0"
"%ProgramFiles%\nodejs\node.exe" --env-file-if-exists=.env server.js
pause
