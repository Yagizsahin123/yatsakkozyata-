# Yatsan Kozyatağı — Otomatik Video İçerik ve Reklam Paneli

Tek kullanıcılı panel. **Şu anki sürüm:**

- Kendi fotoğraf ve videolarınızı yüklersiniz.
- Açıklamayı yazarsınız veya isterseniz Claude yazar.
- **Onayla ve paylaş** dediğinizde Instagram ve Facebook'ta paylaşılır.
- İsterseniz aynı içerikten Meta reklamı hazırlarsınız. Bütçe her reklamda **%75 Instagram / %25 Facebook** olarak bölünür (Ayarlar'dan değiştirilebilir).

**Sonra açılacak:** Higgsfield ile 3 günde bir otomatik video üretimi. Kodu hazır, Ayarlar'dan açılır.

> **Güvenlik kuralları (kodda zorunlu):**
> - Onaylanmamış içerik hiçbir yerde yayınlanamaz.
> - Reklamlar Meta'da her zaman **DURAKLATILMIŞ** oluşturulur. Ancak onay kutusunu işaretleyip “Reklamı başlat”a bastığınızda harcama başlar.
> - Günlük, toplam ve süre limitleri sunucu tarafında kontrol edilir.

---

## Kurulum — adım adım

Her adımda yalnızca hesap açıp anahtarları kopyalayacaksınız. Anahtarları **asla** mesaj veya e-postayla paylaşmayın. Yalnızca bilgisayarınızdaki `.env.local` dosyasına yazın.

### Aşama 0 — Paneli kendi bilgisayarınızda çalıştırma

Panel yalnızca sizin bilgisayarınızda çalışır. Vercel gerekmez.

1. **Node.js** kurun: https://nodejs.org → **LTS** sürümünü indirip kurun. Kurulum sırasında hep "İleri" demeniz yeterli.
2. **Kodu indirin:**
   - GitHub'da depo sayfasını açın: https://github.com/Yagizsahin123/yatsakkozyata-
   - Yeşil **Code** düğmesi → **Download ZIP**.
   - ZIP'i bir klasöre çıkarın (örn. `Belgeler/yatsan-panel`).
3. **Supabase** (supabase.com) hesabı açın. Veritabanı ve video depolama burada durur; Instagram ve Higgsfield videolara buradan erişir.
   - **New project** ile proje oluşturun. Bölge olarak *Frankfurt* seçin.
   - Sol menü → **SQL Editor** → `supabase/migrations/0001_init.sql` dosyasını Not Defteri ile açın, tamamını yapıştırın → **Run**.
   - **Project Settings → API** bölümünden iki değeri alın:
     - `Project URL` → `SUPABASE_URL`
     - `service_role` anahtarı → `SUPABASE_SERVICE_ROLE_KEY` (gizli!)
4. **Ayar dosyasını hazırlayın:**
   - Klasördeki `.env.example` dosyasının bir kopyasını oluşturun ve adını `.env.local` yapın.
   - Not Defteri (Mac'te TextEdit) ile açıp şunları doldurun:
     - `ADMIN_PASSWORD`: panel şifreniz
     - `SESSION_SECRET` ve `CRON_SECRET`: her birine en az 32 karakterlik, rastgele harf ve rakamlardan oluşan bir metin
     - `SUPABASE_URL` ve `SUPABASE_SERVICE_ROLE_KEY`
   - `APP_URL=http://localhost:3000` olarak kalsın. `HF_WEBHOOK_SECRET` boş kalsın.
   - ⚠️ **Windows:** Dosyanın adı `.env.local.txt` olmamalı. Kaydederken "Kayıt türü: **Tüm dosyalar**" seçin.
5. **Başlatın:**
   - **Windows:** `baslat.bat` dosyasına çift tıklayın.
   - **Mac:** `baslat.command` dosyasına sağ tıklayın → **Aç**. İlk seferde güvenlik uyarısında da **Aç** deyin.
   - İlk açılış birkaç dakika sürer. Sonra tarayıcıda http://localhost:3000 açılır. Şifrenizle girip **Görseller** sayfasından görsel yükleyin.

> **Önemli:** Açılan siyah pencere açık kaldığı sürece panel çalışır.
> - Otomatik üretim (3 günde bir) ve video durum kontrolleri yalnızca bu sırada yapılır: saatte bir üretim kontrolü, 5 dakikada bir durum kontrolü.
> - Bilgisayar kapalıyken geçen sürede üretim yapılmaz. Panel tekrar açıldığında ilk kontrolde, aralık dolmuşsa yeni üretim başlar.
> - Telegram bildirimindeki bağlantı yalnızca bu bilgisayarda açılır.

### Aşama 1 — Paylaşım için Meta bağlantısı

Aşağıdaki "Aşama 4–5 — Meta" adımlarını yapın. Paylaşım ve reklam için gereken tek bağlantı budur.

İsteğe bağlı: `ANTHROPIC_API_KEY` eklerseniz Claude açıklama önerebilir (console.anthropic.com → API Keys).

### Aşama 2 — Video üretimi (sonra)

| Hesap | Nereden | Değişken |
|---|---|---|
| Anthropic (Claude) | console.anthropic.com → API Keys | `ANTHROPIC_API_KEY` |
| Higgsfield | console.higgsfield.ai → API keys (bakiye yükleyin) | `HF_API_KEY_ID`, `HF_API_KEY_SECRET` |

Sonra **Ayarlar → “Güncel fiyatları Higgsfield'dan getir”** ile her modelin video başı fiyatını görüp seçin. Varsayılan model: *Kling 2.5 Turbo Standard*.

### Aşama 3 — Telegram bildirimi

1. Telegram'da **@BotFather** → `/newbot` → bota bir ad verin. Verilen token → `TELEGRAM_BOT_TOKEN`
2. Botunuza bir mesaj yazın (örn. “merhaba”).
3. Tarayıcıda `https://api.telegram.org/bot<TOKEN>/getUpdates` adresini açın. `"chat":{"id":…}` içindeki sayı → `TELEGRAM_CHAT_ID`

### Aşama 4–5 — Meta (Instagram/Facebook paylaşım + reklam)

Ön koşullar:

- Instagram hesabınız **Profesyonel (İşletme)** hesap olmalı ve Facebook Sayfanıza bağlı olmalı.
- Sayfa ve reklam hesabı **Meta Business** (business.facebook.com) altında olmalı.

1. developers.facebook.com → **Uygulama oluştur** → tür: *Business*. Uygulamayı Business hesabınıza bağlayın.
2. business.facebook.com → **Ayarlar → Kullanıcılar → Sistem kullanıcıları**.
   - Bir *Admin* sistem kullanıcısı ekleyin.
   - Bu kullanıcıya Sayfanızı, Instagram hesabınızı ve reklam hesabınızı **tam yetkiyle** atayın.
3. Aynı ekrandan **Token oluştur** → uygulamanızı seçin.
   - Süresi: **hiç dolmasın**.
   - İzinler: `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `instagram_basic`, `instagram_content_publish`, `ads_management`, `business_management`
   - Oluşan token → `META_ACCESS_TOKEN`
4. Kimlik numaraları:
   - Sayfa kimliği → `META_PAGE_ID`
   - Instagram hesap kimliği → `META_IG_USER_ID` (Business ayarları → Instagram hesapları)
   - Reklam hesabı numarası → `META_AD_ACCOUNT_ID`
5. Reklam hesabında ödeme yöntemi tanımlı olmalı.
6. **Ayarlar** sayfasında mağazanızın enlem/boylamını (Google Haritalar'dan) girin.

### İleride: Vercel'e taşıma (isteğe bağlı)

Paneli telefondan veya her yerden açmak isterseniz Vercel'e taşınabilir; kod hazır.

1. vercel.com → GitHub deposunu **Import** edin.
2. `.env.local` içindeki değişkenleri Vercel'e girin. `APP_URL` olarak Vercel'in verdiği adresi yazın.
3. Higgsfield webhook sırrını (`HF_WEBHOOK_SECRET`) da ekleyin.

Bu durumda zamanlayıcı olarak `vercel.json` içindeki günlük cron kullanılır. Not: Vercel'in ücretsiz planı ticari kullanıma kapalıdır.

### Aşama 6 — Google Ads / YouTube (henüz yok)

Bu sürümde yok; ileride eklenecek. Google, Eylül 2026'da *developer token* sistemini kaldırdı; erişim artık Google Cloud projesine veriliyor. Google video reklamı için videonun önce YouTube'a yüklenmesi gerekir.

---

## Nasıl çalışır?

**Paylaşımlar (şu anki sürüm):**
```
Paylaşımlar → fotoğraf/video yükle (tarayıcıdan doğrudan Supabase'e, en fazla 50 MB)
  ├─ Fotoğraf: JPEG'e çevrilir, Instagram'ın 4:5 – 1.91:1 oranına getirilir (kırpmadan, bulanık kenarla)
  └─ Video: kapak karesi otomatik çıkarılır
Açıklama yaz (veya "Claude yazsın") → "Onayla ve paylaş" → Instagram (Reels/fotoğraf) + Facebook
Onaylı içerikte → "Reklamı hazırla" → Meta'da DURAKLATILMIŞ kampanya:
  ├─ Instagram reklam seti: günlük bütçenin %75'i
  └─ Facebook reklam seti:  günlük bütçenin %25'i
→ onay kutusu + "Reklamı başlat" → harcama başlar
```

**Otomatik video üretimi (sonra açılacak):**
```
Zamanlayıcı (panel açıkken saatte bir; Vercel'de günde bir)
  ├─ Takılı işleri kontrol et (webhook gelmediyse yedek)
  ├─ Bekleyen Instagram paylaşımlarını tamamla
  └─ Son üretimden bu yana ≥ N gün geçtiyse:
        görsel seç → Claude: video komutu + metinler → Higgsfield'a gönder
Higgsfield bitince webhook → video Supabase'e kopyalanır → "Onay bekliyor" → Telegram
Siz: Onayla → hedefleme önerileri (Claude, limitlere sıkıştırılmış)
     → "Şimdi paylaş" (IG/FB Reels)
     → "Reklamı hazırla" (Meta'da DURAKLATILMIŞ) → kutu + "Reklamı başlat"
```

- Görseller yüklenirken 1080×1920 dikey kopyası otomatik hazırlanır. Ürün kırpılmaz; arka plan bulanıklaştırılır.
- Higgsfield çıktıları 7 gün sonra silindiği için videolar hemen Supabase'e kopyalanır.
- Tüm adımlar **Özet → Son işlemler** listesine kaydedilir.

## Klasör yapısı

```
app/
  (panel)/            Özet, Paylaşımlar, Reklamlar, Ayarlar (+ video üretimi sayfaları, açılınca)
  api/cron/daily      Zamanlayıcının çağırdığı adres (CRON_SECRET ile korunur)
  api/webhooks/higgsfield  Video bitti bildirimi (imza doğrulamalı)
  api/images          Görsel yükleme
  actions.ts          Tüm panel işlemleri (her biri oturumu yeniden doğrular)
lib/
  pipeline.ts         Paylaşım, üretim → onay → yayın → reklam akışı
  guards.ts           "Onaysız yayın yok" ve bütçe limitleri
  higgsfield.ts       Video API + model listesi
  claude.ts           Metin ve hedefleme önerileri
  meta.ts             Instagram/Facebook Reels + Marketing API
  local-scheduler.ts  Bilgisayarınızda çalışan zamanlayıcı
  telegram.ts, storage.ts, supabase.ts, session.ts
instrumentation.ts    Panel açılınca zamanlayıcıyı başlatır
baslat.bat / baslat.command   Çift tıklayarak başlatma
supabase/migrations/  Veritabanı şeması
vercel.json           Cron tanımı
```

## Yerelde çalıştırma (geliştirici için)

```bash
cp .env.example .env.local   # doldurun
npm install
npm run dev
```
