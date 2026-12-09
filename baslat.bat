@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Yatsan Panel

rem ZIP icinden calistirilirsa Windows yalnizca bu dosyayi gecici klasore cikarir.
if not exist "scripts\env-setup.mjs" (
  echo.
  echo  HATA: Bu dosya ZIP'in icinden calistiriliyor.
  echo.
  echo  1^) ZIP dosyasina sag tiklayin ^> "Tumunu ayikla..."
  echo  2^) Ayiklanan yeni klasordeki baslat dosyasini calistirin.
  echo.
  pause
  exit /b 1
)

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js kurulu degil. https://nodejs.org adresinden LTS surumunu kurup bu dosyayi tekrar calistirin.
  pause
  exit /b 1
)

node scripts\env-setup.mjs
if errorlevel 2 (
  notepad ".env.local"
  echo.
  echo Kaydettiyseniz bu pencereyi kapatip baslat.bat dosyasini tekrar calistirin.
  pause
  exit /b 1
)
if errorlevel 1 (
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo Ilk kurulum yapiliyor, birkac dakika surebilir...
  call npm install || (pause & exit /b 1)
)
echo Panel hazirlaniyor... Hazir olunca tarayicida http://localhost:3000 acilacak.
echo Bu pencereyi KAPATMAYIN; kapatirsaniz panel ve otomatik islemler durur.
start "" cmd /c "timeout /t 30 >nul && start http://localhost:3000"
call npm run panel
pause
