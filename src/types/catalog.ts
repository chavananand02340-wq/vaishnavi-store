/** Catalogue shapes. Database rows keep snake_case; view models for the UI use camelCase. */

export type Variant = {
  id: string;
  label: string;
  price_paise: number;
  mrp_paise: number | null;
  sale_price_paise: number | null;
  sale_ends_at: string | null;
  stock_qty: number;
  is_active: boolean;
  sort_order: number;
  barcode?: string | null;
  archived_at?: string | null;
  /** Flavour / shade name when the product has options (part 41). */
  option_value?: string | null;
  /** Pack size shown in the second row ("52g"); falls back to label. */
  size_label?: string | null;
  /** Colour dot for shades, "#rrggbb". */
  swatch?: string | null;
};

export type ProductImage = { id?: string; storage_path: string; sort_order: number; variant_id?: string | null };

export type Product = {
  id: string;
  name: string;
  name_local?: string | null;
  description: string | null;
  search_keywords?: string | null;
  category_id: string;
  is_active: boolean;
  is_featured: boolean;
  /** What the options are called ("Flavour", "Shade"); null = only pack sizes. */
  option_name?: string | null;
  product_variants: Variant[];
  product_images: ProductImage[];
};

export type Category = {
  id: string;
  name: string;
  slug: string;
  sort_order: number;
  is_active: boolean;
  image_path: string | null;
};

/** Plain, serialisable product for client components (prices already worked out). */
export type CardVariant = {
  id: string;
  label: string;
  price: number;
  compare: number | null;
  stock: number;
  /** Flavour / shade (first row); size (second row); colour dot; photo of this option. */
  option?: string | null;
  size?: string | null;
  swatch?: string | null;
  image?: string | null;
};
export type CardProduct = {
  id: string;
  name: string;
  nameLocal: string | null;
  image: string | null;
  categoryId: string;
  featured: boolean;
  /** "Flavour", "Shade"… when the variants have options. */
  optionName?: string | null;
  variants: CardVariant[];
};

/** Sliding photo banner on the home page. */
export type Banner = { id: string; image: string; link: string | null; alt: string | null };
