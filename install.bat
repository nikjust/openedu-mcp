@echo off
setlocal EnableExtensions
chcp 65001 >nul

where node >nul 2>&1
if errorlevel 1 (
  echo [FAIL] Node.js not found in PATH.
  echo        Install Node.js 18+ LTS from https://nodejs.org/ and run install.bat again.
  if not defined NO_PAUSE pause
  exit /b 1
)

node "%~dp0mcp-server\scripts\installer.js" %*
set "EXIT_CODE=%ERRORLEVEL%"

if not defined NO_PAUSE pause
exit /b %EXIT_CODE%
