@echo off
chcp 65001 >nul
where node >nul 2>nul || (echo Falta Node.js 20.11 o superior: https://nodejs.org & pause & exit /b 1)
node "%~dp0instalar.mjs" --steam %*
pause
