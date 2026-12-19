@echo off
setlocal
pushd "%~dp0" || exit /b 1
set "product=UltraWater"
if exist "%~dp0UltraWaterRealism.exe" set "product=UltraWaterRealism"
if exist "%~dp0UltraWaterPhoto.exe" set "product=UltraWaterPhoto"
:report
set "report=%product%-DX12-%RANDOM%-%RANDOM%.json"
if exist "%report%" goto report
if "%product%"=="UltraWaterPhoto" (
  echo Ultra Water Photo  -  offscreen DirectX 12
) else if "%product%"=="UltraWaterRealism" (
  echo Ultra Water Realism  -  offscreen DirectX 12
) else (
  echo Ultra Water  -  15 scenes at 1920 x 1080, offscreen DirectX 12
)
echo Close other GPU-intensive applications for a cleaner measurement.
start "" /wait "%~dp0%product%.exe" --benchmark --out "%report%"
set "status=%errorlevel%"
if "%status%"=="0" (
  echo Results saved to "%~dp0%report%"
) else (
  echo Measurement failed with code %status%.
)
popd
pause
exit /b %status%
