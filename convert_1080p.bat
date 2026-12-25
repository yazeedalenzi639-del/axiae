@echo off
setlocal DisableDelayedExpansion
title 1080p Video Converter (NVENC / libx264)

set "SCRIPT=%~dp0convert_1080p.ps1"

if not exist "%SCRIPT%" (
    echo [ERROR] Missing sibling script:
    echo   "%SCRIPT%"
    echo.
    echo Keep convert_1080p.bat and convert_1080p.ps1 in the same folder.
    echo.
    pause
    exit /b 1
)

where powershell.exe >nul 2>nul
if errorlevel 1 (
    echo [ERROR] powershell.exe was not found on this system.
    echo.
    pause
    exit /b 1
)

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%SCRIPT%" %*
set "EXITCODE=%ERRORLEVEL%"

exit /b %EXITCODE%
