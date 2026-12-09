-- Yatsan Kozyatağı İçerik Paneli — veritabanı şeması
-- Supabase > SQL Editor'e yapıştırıp "Run" deyin (bir kez).
--
-- Güvenlik: Tüm tablolarda RLS açık ve HİÇBİR politika yok. Bu, tarayıcıdan
-- (anon anahtarıyla) hiçbir verinin okunamayacağı/yazılamayacağı anlamına gelir.
-- Panel, veritabanına yalnızca sunucu tarafında service_role anahtarıyla erişir.

create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------------------
-- Ayarlar (tek satır, id = 1)
-- ---------------------------------------------------------------------------
create table if not exists settings (
  id                        int primary key default 1 check (id = 1),
  -- Üretim
  auto_generation_enabled   boolean not null default false,  -- video üretimi sonra açılacak
  generation_interval_days  int     not null default 3 check (generation_interval_days between 1 and 60),
  max_pending_approvals     int     not null default 2 check (max_pending_approvals between 1 and 10),
  max_regenerations         int     not null default 3 check (max_regenerations between 0 and 10),
  higgsfield_model          text    not null default 'kling-video/v2.5-turbo/standard/image-to-video',
  video_duration            int     not null default 5 check (video_duration between 2 and 15),
  video_audio               boolean not null default false,
  -- Marka
  brand_name                text    not null default 'Yatsan Kozyatağı',
  brand_description         text    not null default 'Yatak, baza, yastık ve uyku ürünleri satan Yatsan mağazası (Kozyatağı, İstanbul).',
  brand_tone                text    not null default 'Samimi, güven veren, sade ve kaliteli. Abartılı vaatler yok.',
  store_address             text    not null default 'Kozyatağı, Kadıköy, İstanbul',
  store_lat                 double precision not null default 40.9769,
  store_lng                 double precision not null default 29.0947,
  store_phone               text    not null default '',
  website_url               text    not null default '',
  fixed_cta                 text    not null default 'Mağazamıza bekleriz!',
  fixed_hashtags            text    not null default '#yatsan #kozyatağı',
  -- Yayın
  publish_instagram         boolean not null default true,
  publish_facebook          boolean not null default true,
  label_ai_generated        boolean not null default true,
  -- Reklam güvenlik limitleri (TL)
  max_daily_budget_try      int     not null default 300  check (max_daily_budget_try > 0),
  max_campaign_total_try    int     not null default 3000 check (max_campaign_total_try > 0),
  max_campaign_days         int     not null default 14   check (max_campaign_days between 1 and 90),
  -- Reklam bütçesinin yüzde kaçı Instagram'a gider (kalanı Facebook'a)
  instagram_budget_share    int     not null default 75   check (instagram_budget_share between 0 and 100),
  instagram_username        text    not null default '',  -- profil ziyareti reklamları için (örn. yatsankozyatagi)
  frequency_cap_default     int     not null default 3    check (frequency_cap_default between 1 and 20),
  updated_at                timestamptz not null default now()
);
insert into settings (id) values (1) on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Görsel kütüphanesi
-- ---------------------------------------------------------------------------
create table if not exists images (
  id              uuid primary key default gen_random_uuid(),
  original_name   text not null default '',
  storage_path    text not null,          -- orijinal (küçültülmüş) görsel
  public_url      text not null,
  vertical_path   text not null,          -- 1080x1920 dikey (video için)
  vertical_url    text not null,
  tags            text[] not null default '{}',
  notes           text not null default '',
  active          boolean not null default true,
  use_count       int not null default 0,
  last_used_at    timestamptz,
  created_at      timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Üretimler (video + metinler)
-- status: preparing | video_generating | processing_video | pending_approval
--         | approved | rejected | failed | superseded
-- ---------------------------------------------------------------------------
create table if not exists generations (
  id                  uuid primary key default gen_random_uuid(),
  image_id            uuid references images(id) on delete set null,
  parent_id           uuid references generations(id) on delete set null,
  trigger             text not null check (trigger in ('auto', 'manual', 'regenerate')),
  status              text not null default 'preparing',
  regeneration_count  int  not null default 0,
  user_note           text not null default '',
  model               text not null,
  params              jsonb not null default '{}',
  video_prompt        text not null default '',
  hf_request_id       text unique,
  estimated_cost_usd  numeric,
  video_path          text,
  video_url           text,
  caption             text not null default '',
  hashtags            text[] not null default '{}',
  ad_primary_text     text not null default '',
  ad_headline         text not null default '',
  ad_description      text not null default '',
  error               text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  approved_at         timestamptz,
  rejected_at         timestamptz
);
create index if not exists generations_status_idx on generations (status);
create index if not exists generations_created_idx on generations (created_at desc);

-- ---------------------------------------------------------------------------
-- Meta'da oluşturulan özel kitleler (etkileşimde bulunanlar, benzer kitleler)
-- kind: engagers (Instagram + Facebook etkileşimi) | lookalike (benzer kitle)
-- ---------------------------------------------------------------------------
create table if not exists meta_custom_audiences (
  id               uuid primary key default gen_random_uuid(),
  kind             text not null check (kind in ('engagers', 'lookalike')),
  name             text not null,
  meta_id          text not null unique,
  source_meta_id   text,                     -- benzer kitlenin kaynağı
  retention_days   int,
  ratio            numeric,                  -- benzer kitle oranı (0.01 = %1)
  approx_count     bigint,
  created_at       timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Kitle kütüphanesi: kaydedilmiş hedeflemeler (bölge, yaş, ilgi alanı, özel kitle)
-- spec yapısı lib/audiences.ts içindeki AudienceSpec tipindedir.
-- ---------------------------------------------------------------------------
create table if not exists audiences (
  id             uuid primary key default gen_random_uuid(),
  name           text not null,
  description    text not null default '',
  preset         text,                       -- hazır strateji anahtarı (varsa)
  spec           jsonb not null,
  est_lower      bigint,                     -- Meta tahmini kitle büyüklüğü
  est_upper      bigint,
  est_at         timestamptz,
  active         boolean not null default true,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Organik paylaşımlar
-- status: processing | published | error
-- ---------------------------------------------------------------------------
create table if not exists publications (
  id             uuid primary key default gen_random_uuid(),
  generation_id  uuid not null references generations(id) on delete cascade,
  platform       text not null check (platform in ('instagram', 'facebook')),
  status         text not null default 'processing',
  container_id   text,
  external_id    text,
  permalink      text,
  error          text,
  created_at     timestamptz not null default now(),
  published_at   timestamptz,
  unique (generation_id, platform)
);

-- ---------------------------------------------------------------------------
-- Kendi yüklediğiniz fotoğraf/videolar (doğrudan paylaşım için)
-- status: draft (taslak) | approved (onaylandı, paylaşılıyor/paylaşıldı)
-- ---------------------------------------------------------------------------
create table if not exists posts (
  id             uuid primary key default gen_random_uuid(),
  media_type     text not null check (media_type in ('image', 'video')),
  storage_path   text not null,
  media_url      text not null,
  thumbnail_url  text,                      -- videolar için kapak görseli (tarayıcıda çıkarılır)
  original_name  text not null default '',
  size_bytes     bigint not null default 0,
  width          int,
  height         int,
  caption        text not null default '',
  note           text not null default '',   -- Claude'a ipucu (isteğe bağlı)
  status         text not null default 'draft' check (status in ('draft', 'approved')),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  approved_at    timestamptz
);
create index if not exists posts_created_idx on posts (created_at desc);

-- ---------------------------------------------------------------------------
-- Meta reklam kampanyaları
-- status: creating | paused_ready | active | paused | error
-- ---------------------------------------------------------------------------
create table if not exists ad_campaigns (
  id                   uuid primary key default gen_random_uuid(),
  -- Reklamın kaynağı: üretilen video (generation) VEYA yüklediğiniz paylaşım (post)
  generation_id        uuid references generations(id) on delete cascade,
  post_id              uuid references posts(id) on delete cascade,
  status               text not null default 'creating',
  -- reach: erişim · profile: profil/sayfa ziyareti · video_views: video izlenme · traffic: web sitesi
  goal                 text not null check (goal in ('reach', 'profile', 'video_views', 'traffic')),
  audience_ids         uuid[] not null,      -- seçilen kitleler (her biri ayrı reklam seti)
  audience_names       text[] not null default '{}',
  daily_budget_try     int not null,          -- toplam günlük bütçe (iki platform birlikte)
  duration_days        int not null,
  instagram_share      int not null default 75,
  frequency_cap        int,                   -- erişimde: 7 günde en fazla kaç gösterim
  currency             text,
  meta_video_id        text,
  -- Meta tarafındaki yapı: { instagram: {campaign_id, creative_id, adsets:[{audience_id, adset_id, ad_id}]}, facebook: {...} }
  structure            jsonb not null default '{}',
  end_time             timestamptz,
  last_spend           numeric,
  last_insights        jsonb,                 -- reklam seti ve yaş/cinsiyet kırılımları
  insights_at          timestamptz,
  recommendations      text,                  -- Claude'un sonuç yorumu
  error                text,
  created_at           timestamptz not null default now(),
  activated_at         timestamptz,
  paused_at            timestamptz,
  check ((generation_id is null) <> (post_id is null)),
  check (cardinality(audience_ids) between 1 and 5)
);

-- status: processing | published | error
create table if not exists post_publications (
  id             uuid primary key default gen_random_uuid(),
  post_id        uuid not null references posts(id) on delete cascade,
  platform       text not null check (platform in ('instagram', 'facebook')),
  status         text not null default 'processing',
  container_id   text,
  external_id    text,
  permalink      text,
  error          text,
  created_at     timestamptz not null default now(),
  published_at   timestamptz,
  unique (post_id, platform)
);

-- ---------------------------------------------------------------------------
-- Webhook tekrarlarını engelleme
-- ---------------------------------------------------------------------------
create table if not exists webhook_events (
  webhook_id   text primary key,
  received_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- İşlem kaydı (her önemli adım buraya yazılır)
-- ---------------------------------------------------------------------------
create table if not exists audit_log (
  id             bigserial primary key,
  at             timestamptz not null default now(),
  actor          text not null,          -- 'admin' | 'cron' | 'system' | 'webhook'
  action         text not null,
  generation_id  uuid,
  details        jsonb not null default '{}'
);
create index if not exists audit_log_at_idx on audit_log (at desc);

-- ---------------------------------------------------------------------------
-- RLS: açık, politika yok → tarayıcıdan erişim tamamen kapalı
-- ---------------------------------------------------------------------------
alter table settings          enable row level security;
alter table images            enable row level security;
alter table generations       enable row level security;
alter table audiences         enable row level security;
alter table meta_custom_audiences enable row level security;
alter table publications      enable row level security;
alter table ad_campaigns      enable row level security;
alter table webhook_events    enable row level security;
alter table posts             enable row level security;
alter table post_publications enable row level security;
alter table audit_log         enable row level security;

-- ---------------------------------------------------------------------------
-- Erişim izni: yalnızca sunucunun kullandığı service_role (gizli anahtar).
-- Yeni Supabase projeleri tablolara izni otomatik vermediği için açıkça veriliyor.
-- anon / authenticated rollerine (tarayıcı) hiçbir izin verilmez.
-- ---------------------------------------------------------------------------
grant usage on schema public to service_role;
grant all privileges on all tables in schema public to service_role;
grant all privileges on all sequences in schema public to service_role;
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on sequences to service_role;

-- ---------------------------------------------------------------------------
-- Depolama: "media" adında herkese açık bucket (Meta'nın videoya erişebilmesi için)
-- Yalnızca okuma herkese açıktır. Yükleme, sunucunun verdiği tek kullanımlık imzalı
-- bağlantıyla yapılır; silme yalnızca sunucudan (service_role).
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('media', 'media', true, 52428800, array['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/quicktime'])
on conflict (id) do nothing;
