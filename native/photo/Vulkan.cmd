@echo off
setlocal
pushd "%~dp0" || exit /b 1
start "" "%~dp0UltraWaterPhoto.exe" --backend vulkan
set "status=%errorlevel%"
popd
exit /b %status%
