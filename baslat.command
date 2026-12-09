#!/bin/bash
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js kurulu değil. https://nodejs.org adresinden LTS sürümünü kurup tekrar çalıştırın."
  read -r -p "Kapatmak için Enter'a basın"; exit 1
fi
node scripts/env-setup.mjs
code=$?
if [ $code -eq 2 ]; then
  open -e .env.local
  read -r -p "Kaydettikten sonra bu pencereyi kapatıp baslat.command dosyasını tekrar çalıştırın. (Enter)"; exit 1
elif [ $code -ne 0 ]; then
  read -r -p "Hata oluştu. Enter'a basın"; exit 1
fi
if [ ! -d node_modules ]; then
  echo "İlk kurulum yapılıyor, birkaç dakika sürebilir..."
  npm install || { read -r -p "Hata oluştu. Enter'a basın"; exit 1; }
fi
echo "Panel hazırlanıyor... Hazır olunca tarayıcıda http://localhost:3000 açılacak."
echo "Bu pencereyi KAPATMAYIN; kapatırsanız panel ve otomatik işlemler durur."
(sleep 30 && open http://localhost:3000) &
npm run panel
