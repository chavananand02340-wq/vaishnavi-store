"use client";

import { useLiveCard } from "@/hooks/useLiveCard";
import Link from "next/link";
import { useState } from "react";
import { formatPaise } from "@/lib/money";
import { waLink } from "@/lib/catalog";
import { WhatsAppIcon } from "@/components/ui/WhatsAppIcon";
import { AddButton, ProductImage, HeartButton } from "@/components/store/ProductCard";
import { useCart } from "@/state/cart";
import { FreeDeliveryMeter } from "@/components/store/CartBar";
import { type CardProduct } from "@/types/catalog";
import { optionGroups, sizeOf } from "@/lib/options";

export type Photo = { src: string; variantId: string | null };

export function ProductDetail({ product: cached, images, description }: { product: CardProduct; images: Photo[]; description: string | null }) {
  const product = useLiveCard(cached);
  const { settings, count, subtotal } = useCart();
  const first = product.variants.find((v) => v.stock > 0) ?? product.variants[0];
  const [variantId, setVariantId] = useState(first.id);
  const [shown, setShown] = useState(0);
  const v = product.variants.find((x) => x.id === variantId) ?? first;
  // Flavour / shade row (part 41): sizes below show only the chosen one's packs.
  const groups = optionGroups(product);
  const chosen = groups?.values.find((g) => g.variants.some((x) => x.id === v.id));
  const sizes = chosen ? chosen.variants : product.variants;
  const pickOption = (value: string) => {
    const g = groups?.values.find((x) => x.value === value);
    if (!g) return;
    // Keep the same pack size if this flavour has it, else its first in stock.
    const same = g.variants.find((x) => sizeOf(x) === sizeOf(v));
    setVariantId((same ?? g.variants.find((x) => x.stock > 0) ?? g.variants[0]).id);
    setShown(0);
  };
  // Photos: the chosen flavour's own (this pack first), then the general ones.
  const mine = new Set((chosen?.variants ?? [v]).map((x) => x.id));
  const ownFirst = [...images.filter((i) => i.variantId === v.id), ...images.filter((i) => i.variantId && i.variantId !== v.id && mine.has(i.variantId))];
  const general = images.filter((i) => !i.variantId);
  const picked = [...ownFirst, ...general].map((i) => i.src);
  const gallery = picked.length ? picked : images.map((i) => i.src);
  const off = v.compare ? Math.round(((v.compare - v.price) / v.compare) * 100) : 0;
  const bulk = waLink(settings?.whatsapp_number, `Hello, I need a bigger quantity of ${product.name} (${v.label}). What would the price be?`);

  return (
    <div className="pb-32">
      <div className="grid gap-5 md:grid-cols-2">
        <div>
          <div className="relative aspect-[4/3] overflow-hidden rounded-[var(--radius-card)] bg-white ring-1 ring-line md:aspect-square">
            <ProductImage src={gallery[shown] ?? gallery[0] ?? null} alt={chosen ? `${product.name}, ${chosen.value}` : product.name} className="p-4" />
            {off >= 5 && <span className="absolute left-0 top-4 rounded-r-lg bg-kumkum-600 px-2.5 py-1 text-[14px] font-extrabold text-white">{off}% off</span>}
            <HeartButton productId={product.id} name={product.name} className="absolute right-3 top-3 size-10" />
          </div>
          {gallery.length > 1 && (
            <div className="no-scrollbar mt-2 flex gap-2 overflow-x-auto">
              {gallery.map((src, i) => (
                <button
                  key={src}
                  type="button"
                  onClick={() => setShown(i)}
                  className={`size-16 shrink-0 overflow-hidden rounded-xl bg-white ring-2 ${i === shown ? "ring-brand-700" : "ring-line"}`}
                  aria-label={`Photo ${i + 1}`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={src} alt="" loading="lazy" decoding="async" className="size-full object-contain p-1" />
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-5">
          <div>
            <h1 className="font-display text-[26px] font-bold leading-tight">{product.name}</h1>
            {product.nameLocal && <p className="text-[17px] text-muted">{product.nameLocal}</p>}
            <p className="mt-2 flex items-baseline gap-2">
              <span className="text-[26px] font-extrabold">{formatPaise(v.price)}</span>
              {v.compare && <span className="text-[16px] text-muted line-through">{formatPaise(v.compare)}</span>}
              {v.compare && <span className="text-[15px] font-bold text-kumkum-600">You save {formatPaise(v.compare - v.price)}</span>}
            </p>
            {v.stock > 0 && v.stock <= 5 && <p className="mt-1 text-[14px] font-bold text-amber-700">Hurry, only {v.stock} left</p>}
          </div>

          {groups && (
            <fieldset>
              <legend className="mb-2 text-[15px] font-bold">
                {groups.name}: <span className="font-semibold text-muted">{chosen?.value}</span>
              </legend>
              <div className="flex flex-wrap gap-2">
                {groups.values.map((g) => {
                  const on = g === chosen;
                  return (
                    <button
                      key={g.value}
                      type="button"
                      onClick={() => pickOption(g.value)}
                      aria-pressed={on}
                      className={`flex items-center gap-2 rounded-full border-[1.5px] py-1.5 pl-1.5 pr-3.5 text-[14.5px] font-bold ${on ? "border-brand-700 bg-brand-50 text-brand-800" : "border-line bg-white"} ${g.inStock ? "" : "opacity-55"}`}
                    >
                      {g.swatch ? (
                        <span className="size-6 shrink-0 rounded-full ring-2 ring-white" style={{ background: g.swatch, boxShadow: "0 0 0 1px rgba(0,0,0,.15)" }} aria-hidden />
                      ) : g.image ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={g.image} alt="" loading="lazy" className="size-7 shrink-0 rounded-full bg-white object-contain ring-1 ring-line" />
                      ) : (
                        <span className="w-1.5" aria-hidden />
                      )}
                      {g.value}
                      {!g.inStock && <span className="text-[12px] font-semibold text-muted">(out)</span>}
                    </button>
                  );
                })}
              </div>
            </fieldset>
          )}

          <fieldset>
            <legend className="mb-2 text-[15px] font-bold">Pack size</legend>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
              {sizes.map((x) => (
                <button
                  key={x.id}
                  type="button"
                  onClick={() => (setVariantId(x.id), setShown(0))}
                  aria-pressed={x.id === v.id}
                  className={`rounded-xl border-[1.5px] px-2 py-2.5 text-left ${x.id === v.id ? "border-brand-700 bg-brand-50" : "border-line bg-white"} ${x.stock <= 0 ? "opacity-55" : ""}`}
                >
                  <span className="block text-[15px] font-bold">{groups ? sizeOf(x) : x.label}</span>
                  <span className="block text-[13px] text-muted">{x.stock <= 0 ? "Out of stock" : formatPaise(x.price)}</span>
                </button>
              ))}
            </div>
          </fieldset>

          {bulk && (
            <a href={bulk} rel="noopener" className="flex items-center gap-3 rounded-xl bg-white p-3 text-[15px] ring-1 ring-line">
              <WhatsAppIcon tone="green" className="size-6" />
              <span className="flex-1">Need more than 20, or a loose quantity? <b className="text-brand-700">Ask on WhatsApp</b></span>
            </a>
          )}

          {description && (
            <section>
              <h2 className="mb-1 text-[15px] font-bold">About this product</h2>
              <p className="whitespace-pre-line text-[15px] leading-relaxed text-muted">{description}</p>
            </section>
          )}
        </div>
      </div>

      {/* Sticky add bar */}
      <div className="fixed inset-x-0 bottom-[calc(64px+env(safe-area-inset-bottom))] z-40 border-t border-line bg-white/95 px-4 pb-3 pt-3 backdrop-blur md:bottom-0 md:pb-[max(.75rem,env(safe-area-inset-bottom))]">
        <div className="mx-auto flex max-w-6xl items-center gap-3">
          <div className="min-w-0 flex-1">
            {count > 0 ? (
              <>
                <Link href="/cart" className="text-[15px] font-bold text-brand-700 underline">
                  View cart ({count}), {formatPaise(subtotal)}
                </Link>
                <FreeDeliveryMeter subtotal={subtotal} />
              </>
            ) : (
              <p className="text-[15px] font-semibold">
                {v.label}, {formatPaise(v.price)}
              </p>
            )}
          </div>
          <AddButton product={product} variantId={v.id} big />
        </div>
      </div>
    </div>
  );
}
