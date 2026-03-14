@echo off
echo ==============================
echo   Arian B's Wordle - Setup
echo ==============================
echo.

:: Check if .env exists
if not exist .env (
    echo [!] No .env file found. Please create one with your bot credentials.
    echo.
    pause
    exit /b 1
)

echo [1/2] Installing dependencies...
call npm install
echo.

echo [2/2] Launching tunnel + server...
echo       (Cloudflare tunnel starts FIRST, then server uses the new URL)
echo.
node launcher.js
pause
