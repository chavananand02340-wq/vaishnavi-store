import { waLink } from "@/lib/catalog";
import { formatTime } from "@/lib/time";
import { Icon } from "@/components/ui/Icon";
import { WhatsAppIcon } from "@/components/ui/WhatsAppIcon";
import type { PublicSettings } from "@/types/settings";

/**
 * Search found nothing on the website. Most of the shop's items are only at the counter,
 * so tell the customer to call or WhatsApp: the shop can keep it ready or send it.
 */
export function InStoreCard({ term, settings }: { term: string; settings: PublicSettings | null }) {
  const phone = settings?.phone_primary ?? settings?.whatsapp_number ?? null;
  const wa = waLink(settings?.whatsapp_number ?? settings?.phone_primary, `Hello ${settings?.store_name ?? ""}, do you have "${term}" in the shop?`);
  return (
    <section className="overflow-hidden rounded-[var(--radius-card)] bg-white ring-1 ring-line" aria-labelledby="instore-title">
      <div className="flex items-start gap-3 bg-haldi-100 p-4 sm:p-5">
        <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-white text-brand-700 ring-1 ring-haldi-300">
          <Icon name="store" className="size-7" />
        </span>
        <div className="min-w-0">
          <h2 id="instore-title" className="font-display text-[19px] font-extrabold leading-tight sm:text-[21px]">
            “{term}” is not on the website yet, but it may be in our shop
          </h2>
          <p className="mt-1 text-[15px] text-ink/80">
            Our shop has many more items than the website. Call or WhatsApp us: we&apos;ll check, keep it ready for you, or send it with your order.
          </p>
        </div>
      </div>
      <div className="grid gap-2 p-4 sm:grid-cols-2 sm:p-5">
        {phone && (
          <a href={`tel:+91${phone}`} className="btn-brand min-h-13 text-[17px]">
            <Icon name="phone" /> Call {phone}
          </a>
        )}
        {wa && (
          <a href={wa} rel="noopener" className="btn-plain min-h-13 text-[17px] text-emerald-800 ring-emerald-300">
            <WhatsAppIcon tone="green" className="size-6" /> Ask on WhatsApp
          </a>
        )}
        {(settings?.address || settings?.open_time) && (
          <p className="text-[14px] text-muted sm:col-span-2">
            {settings?.address}
            {settings?.open_time && settings?.close_time && ` · Open ${formatTime(settings.open_time)} – ${formatTime(settings.close_time)}`}
            {settings?.maps_url && (
              <>
                {" · "}
                <a href={settings.maps_url} rel="noopener" target="_blank" className="font-semibold text-brand-700 underline">
                  Directions
                </a>
              </>
            )}
          </p>
        )}
        {!phone && !wa && <p className="text-[15px] text-muted sm:col-span-2">Please visit the shop or try another word, like “rice” or “oil”.</p>}
      </div>
    </section>
  );
}
