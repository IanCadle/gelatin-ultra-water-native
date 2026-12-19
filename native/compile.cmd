@echo off
setlocal
if not defined VSCMD_VER call "%ProgramFiles(x86)%\Microsoft Visual Studio\2022\BuildTools\Common7\Tools\VsDevCmd.bat" -arch=x64 -host_arch=x64 -no_logo
if errorlevel 1 exit /b 1
cd /d "%~dp0.."
cmake -S native -B .vite/native-build/cpp -G Ninja -DCMAKE_BUILD_TYPE=Release -DCMAKE_TRY_COMPILE_CONFIGURATION=Release "-DDawn_DIR=%~1/lib/cmake/Dawn" "-DNODE_ROOT=%~2"
if errorlevel 1 exit /b 1
cmake --build .vite/native-build/cpp --parallel 4
exit /b %errorlevel%
