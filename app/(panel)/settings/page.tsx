import { saveSettings } from "@/app/actions";
import { Card } from "@/components/Card";
import { Flash } from "@/components/Flash";
import { ModelPrices } from "@/components/ModelPrices";
import { SubmitButton } from "@/components/SubmitButton";
import { getSettings } from "@/lib/data";
import { integrationStatus } from "@/lib/env";
import { MODELS } from "@/lib/higgsfield";

export const maxDuration = 60;

const input = "mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm";

export default async function SettingsPage({ searchParams }: PageProps<"/settings">) {
  const sp = await searchParams;
  const s = await getSettings();
  const integ = integrationStatus();

  const rows: [string, boolean, string][] = [
    ["Supabase (veritabanı + depolama)", integ.supabase, "SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY"],
    ["Claude (açıklama önerisi, isteğe bağlı)", integ.anthropic, "ANTHROPIC_API_KEY"],
    ["Higgsfield (video üretimi — sonra)", integ.higgsfield, "HF_API_KEY_ID, HF_API_KEY_SECRET"],
    ["Higgsfield webhook (yalnızca Vercel'de)", integ.higgsfieldWebhook, "HF_WEBHOOK_SECRET — bilgisayarınızda gerekmez"],
    ["Telegram bildirimi", integ.telegram, "TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID"],
    ["Meta – Facebook Sayfası", integ.metaPublish, "META_ACCESS_TOKEN, META_PAGE_ID"],
    ["Meta – Instagram", integ.metaInstagram, "META_IG_USER_ID"],
    ["Meta – Reklam hesabı", integ.metaAds, "META_AD_ACCOUNT_ID"],
    ["Zamanlayıcı (cron)", integ.cron, "CRON_SECRET"],
    ["Panel adresi", integ.appUrl, "APP_URL"],
  ];

  return (
    <div className="space-y-5">
      <Flash msg={sp.msg} err={sp.err} />

      <Card title="Bağlantılar">
        <ul className="grid gap-1 text-sm sm:grid-cols-2">
          {rows.map(([label, ok, vars]) => (
            <li key={label} className="flex items-start gap-2">
              <span className={ok ? "text-emerald-600" : "text-gray-400"}>{ok ? "●" : "○"}</span>
              <span>
                {label}
                {!ok && <span className="block text-xs text-gray-500">{vars}</span>}
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-xs text-gray-500">Anahtarlar güvenlik için yalnızca Vercel ortam değişkenlerinden / .env dosyasından okunur.</p>
      </Card>

      <form action={saveSettings} className="space-y-5">
        <Card title="Video üretimi (Higgsfield — sonra açılacak)">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="flex items-center gap-2 text-sm sm:col-span-2 lg:col-span-4">
              <input type="checkbox" name="auto_generation_enabled" defaultChecked={s.auto_generation_enabled} /> Otomatik video üretimi açık (açınca menüde üretim sayfaları da görünür)
            </label>
            <Num name="generation_interval_days" label="Üretim aralığı (gün)" value={s.generation_interval_days} min={1} max={60} />
            <Num name="max_pending_approvals" label="En fazla bekleyen onay" value={s.max_pending_approvals} min={1} max={10} />
            <Num name="max_regenerations" label="En fazla yeniden üretim" value={s.max_regenerations} min={0} max={10} />
            <Num name="video_duration" label="Video süresi (sn)" value={s.video_duration} min={2} max={15} />
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="block text-sm">
              <span className="text-gray-700">Video modeli</span>
              <select name="higgsfield_model" defaultValue={s.higgsfield_model} className={input}>
                {MODELS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label} — {m.note}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2 self-end pb-2 text-sm">
              <input type="checkbox" name="video_audio" defaultChecked={s.video_audio} /> Destekleyen modellerde doğal ses üret
            </label>
          </div>
        </Card>

        <Card title="Marka">
          <div className="grid gap-3 sm:grid-cols-2">
            <Text name="brand_name" label="Marka adı" value={s.brand_name} />
            <Text name="store_phone" label="Telefon" value={s.store_phone} />
            <Area name="brand_description" label="Mağaza / ürün tanımı" value={s.brand_description} />
            <Area name="brand_tone" label="Yazım tonu" value={s.brand_tone} />
            <Text name="fixed_cta" label="Sabit çağrı cümlesi" value={s.fixed_cta} />
            <Text name="fixed_hashtags" label="Sabit hashtag'ler" value={s.fixed_hashtags} />
            <Text name="website_url" label="Web sitesi (https://…, isteğe bağlı)" value={s.website_url} />
            <Text name="instagram_username" label="Instagram kullanıcı adı (profil ziyareti reklamları için)" value={s.instagram_username} />
            <Text name="store_address" label="Mağaza adresi" value={s.store_address} />
            <Num name="store_lat" label="Enlem (Google Haritalar'dan)" value={s.store_lat} step="0.000001" />
            <Num name="store_lng" label="Boylam" value={s.store_lng} step="0.000001" />
          </div>
          <p className="mt-2 text-xs text-gray-500">
            Enlem/boylam: Google Haritalar&apos;da mağazanıza sağ tıklayın, çıkan ilk satırdaki iki sayıyı kopyalayın. Reklam
            yarıçapı bu noktanın çevresine uygulanır.
          </p>
        </Card>

        <Card title="Yayın">
          <div className="flex flex-wrap gap-6 text-sm">
            <label className="flex items-center gap-2">
              <input type="checkbox" name="publish_instagram" defaultChecked={s.publish_instagram} /> Varsayılan: Instagram
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" name="publish_facebook" defaultChecked={s.publish_facebook} /> Varsayılan: Facebook
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" name="label_ai_generated" defaultChecked={s.label_ai_generated} /> Instagram&apos;da &quot;Yapay zeka
              ile oluşturuldu&quot; etiketi
            </label>
          </div>
        </Card>

        <Card title="Reklam güvenlik limitleri">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Num name="max_daily_budget_try" label="En fazla günlük bütçe (TL)" value={s.max_daily_budget_try} min={1} />
            <Num name="max_campaign_total_try" label="Kampanya başı en fazla toplam (TL)" value={s.max_campaign_total_try} min={1} />
            <Num name="max_campaign_days" label="En uzun kampanya (gün)" value={s.max_campaign_days} min={1} max={90} />
            <Num name="instagram_budget_share" label="Bütçenin Instagram payı (%) — kalanı Facebook" value={s.instagram_budget_share} min={0} max={100} />
            <Num name="frequency_cap_default" label="Varsayılan sıklık sınırı (7 günde gösterim)" value={s.frequency_cap_default} min={1} max={20} />
          </div>
          <p className="mt-2 text-xs text-gray-500">
            Bu limitler sunucu tarafında zorunludur; aşan reklam oluşturulamaz ve başlatılamaz. Her reklamda Instagram ve Facebook için
            ayrı reklam setleri kurulur ve günlük bütçe bu orana göre bölünür.
          </p>
        </Card>

        <SubmitButton pendingText="Kaydediliyor…">Ayarları kaydet</SubmitButton>
      </form>

      <Card title="Video modelleri ve fiyatları">
        <ModelPrices models={MODELS.map(({ id, label, note }) => ({ id, label, note }))} />
      </Card>
    </div>
  );
}

function Num(p: { name: string; label: string; value: number; min?: number; max?: number; step?: string }) {
  return (
    <label className="block text-sm">
      <span className="text-gray-700">{p.label}</span>
      <input name={p.name} type="number" defaultValue={p.value} min={p.min} max={p.max} step={p.step ?? "1"} required className={input} />
    </label>
  );
}
function Text(p: { name: string; label: string; value: string }) {
  return (
    <label className="block text-sm">
      <span className="text-gray-700">{p.label}</span>
      <input name={p.name} defaultValue={p.value} className={input} />
    </label>
  );
}
function Area(p: { name: string; label: string; value: string }) {
  return (
    <label className="block text-sm">
      <span className="text-gray-700">{p.label}</span>
      <textarea name={p.name} defaultValue={p.value} rows={3} className={input} />
    </label>
  );
}
