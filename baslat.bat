@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Yatsan Panel
if not exist ".env.local" (
  echo .env.local dosyasi bulunamadi. Once .env.example dosyasini .env.local adiyla kopyalayip doldurun.
  pause
  exit /b 1
)
if not exist "node_modules" (
  echo Ilk kurulum yapiliyor, birkac dakika surebilir...
  call npm install || (pause & exit /b 1)
)
echo Panel hazirlaniyor... Hazir olunca tarayicida http://localhost:3000 adresini acin.
echo Bu pencereyi KAPATMAYIN; kapatirsaniz panel ve otomatik uretim durur.
start "" cmd /c "timeout /t 25 >nul && start http://localhost:3000"
call npm run panel
pause
