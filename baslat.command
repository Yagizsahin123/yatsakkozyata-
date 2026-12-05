#!/bin/bash
cd "$(dirname "$0")"
if [ ! -f .env.local ]; then
  echo ".env.local dosyası bulunamadı. Önce .env.example dosyasını .env.local adıyla kopyalayıp doldurun."
  read -r -p "Kapatmak için Enter'a basın"; exit 1
fi
if [ ! -d node_modules ]; then
  echo "İlk kurulum yapılıyor, birkaç dakika sürebilir..."
  npm install || { read -r -p "Hata oluştu. Enter'a basın"; exit 1; }
fi
echo "Panel hazırlanıyor... Hazır olunca tarayıcıda http://localhost:3000 açılacak."
echo "Bu pencereyi KAPATMAYIN; kapatırsanız panel ve otomatik üretim durur."
(sleep 25 && open http://localhost:3000) &
npm run panel
