import { getSettings } from "@/services/catalog";
import { CartProvider } from "@/state/cart";
import { CartBar } from "@/components/store/CartBar";
import { BottomNav } from "@/components/store/BottomNav";
import { StoreFooter } from "@/components/store/StoreFooter";
import { ToastProvider } from "@/components/ui/Toast";

// Pages are kept for 7 days: Cloudflare's free page cache allows only 1,000 saves a day,
// and with 700+ product pages a shorter time (crawlers open every page) used them all up.
// Owner changes refresh pages at once (/api/revalidate); stock and price on cards are
// fetched live in the browser (hooks/useLiveCard), so a kept page never sells wrong.
export const revalidate = 604800;

export default async function StoreLayout({ children }: { children: React.ReactNode }) {
  const settings = await getSettings();
  return (
    <ToastProvider>
      <CartProvider settings={settings}>
        <div className="flex min-h-dvh flex-col pb-[calc(64px+env(safe-area-inset-bottom))] md:pb-0">
          {children}
          <StoreFooter />
        </div>
        <CartBar />
        <BottomNav />
      </CartProvider>
    </ToastProvider>
  );
}
