@echo off
setlocal
cd /d "%~dp0"

echo Building the AFilm Viewer Windows installer and portable launcher...
call npm.cmd install
if errorlevel 1 goto failed

call npm.cmd run dist:win
if errorlevel 1 goto failed

echo.
echo Build complete. Both Windows apps are in the dist folder:
dir /b "dist\*.exe"
echo.
echo The Setup file installs AFilm Viewer. The Portable file can be copied to another Windows PC and launched directly.
pause
exit /b 0

:failed
echo.
echo Build failed. Check the messages above.
pause
exit /b 1
