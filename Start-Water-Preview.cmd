@echo off
setlocal
cd /d "%~dp0"
title Gelatin Ultra Water - Local preview
echo Keep this window open while reviewing Ultra Water.
echo Live     http://127.0.0.1:5188/WaterReview/Live.html
if exist "preview\WaterReview\Review.html" echo Review   http://127.0.0.1:5188/WaterReview/Review.html#cave
echo Demo     http://127.0.0.1:5188/Ultra-Water.html?view=Sea+cave
echo Press Ctrl+C to stop the preview.
if not exist "node_modules\vite\bin\vite.js" (
  echo Run npm install in this folder first.
  pause
  exit /b 1
)
if not exist "preview\Ultra-Water.html" goto build
if exist "preview\WaterReview\Live.html" goto serve
:build
node scripts\standalone.mjs --inspect
if errorlevel 1 (
  pause
  exit /b 1
)
:serve
node "node_modules\vite\bin\vite.js" preview --host 127.0.0.1 --port 5188 --strictPort --outDir preview
if errorlevel 1 pause
endlocal
