@echo off
setlocal
cd /d "%~dp0"
title Gelatin Ultra Water - local GPU review
echo This window keeps the local preview available. No screen sharing is used.
node scripts\review-water.mjs
if errorlevel 1 pause
endlocal
