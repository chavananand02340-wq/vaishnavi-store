import type { Metadata } from "next";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";
import { getCategories, getProduct, getProductRedirect } from "@/services/catalog";
import { toCard, imageUrl } from "@/lib/catalog";
import { StoreHeader } from "@/components/store/StoreHeader";
import { ProductDetail } from "@/components/store/ProductDetail";
import { Icon } from "@/components/ui/Icon";

type Props = { params: Promise<{ id: string }> };

// Built on first visit, then served from the CDN.
export async function generateStaticParams() {
  return [];
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const p = await getProduct(id);
  if (!p) return { title: "Product" };
  const card = toCard(p);
  return {
    title: p.name,
    description: p.description ?? `Order ${p.name} from Vaishnavi Store for home delivery.`,
    openGraph: card?.image ? { images: [card.image] } : undefined,
  };
}

export default async function ProductPage({ params }: Props) {
  const { id } = await params;
  const [p, categories] = await Promise.all([getProduct(id), getCategories()]);
  if (!p) {
    // Joined into another product (flavours/shades): old links and favourites go there.
    const to = await getProductRedirect(id);
    if (to && to !== id) permanentRedirect(`/p/${to}`);
    notFound();
  }
  const cat = categories.find((c) => c.id === p.category_id);
  const card = toCard(p);
  if (!cat || !card) notFound();

  // Option photos come first only when that option is chosen (ProductDetail); general ones here.
  // Each photo may belong to one flavour/shade (part 41); ProductDetail shows the chosen one's.
  const images = [...p.product_images]
    .sort((a, b) => a.sort_order - b.sort_order)
    .map((i) => ({ src: imageUrl(i.storage_path), variantId: i.variant_id ?? null }))
    .filter((x): x is { src: string; variantId: string | null } => Boolean(x.src));

  return (
    <>
      <StoreHeader compact />
      <main className="mx-auto w-full max-w-6xl px-4 pt-3">
        <Link href={`/c/${cat.slug}`} className="mb-3 inline-flex items-center gap-1 text-[15px] font-semibold text-brand-700">
          <Icon name="left" className="size-4" strokeWidth={2.6} /> {cat.name}
        </Link>
        <ProductDetail product={card} images={images} description={p.description} />
      </main>
    </>
  );
}
