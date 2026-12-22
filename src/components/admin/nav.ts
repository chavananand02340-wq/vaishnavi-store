import type { Hue } from "./AdminUI";

/** The owner panel has two sides: the website and the shop (counter) software. */
export type Side = "web" | "shop";
export type NavItem = { href: string; label: string; icon: string; hue: Hue; tab?: boolean; short?: string };

export const SIDES: Record<Side, { label: string; short: string; icon: string; home: string; items: NavItem[] }> = {
  web: {
    label: "Website",
    short: "Website",
    icon: "globe",
    home: "/admin/website",
    items: [
      { href: "/admin/website", label: "Website home", short: "Home", icon: "home", hue: "home", tab: true },
      { href: "/staff", label: "Live orders", icon: "bell", hue: "live", tab: true },
      { href: "/admin/products", label: "Products", icon: "box", hue: "products", tab: true },
      { href: "/admin/orders", label: "All orders", short: "Orders", icon: "orders", hue: "orders", tab: true },
      { href: "/admin/categories", label: "Categories", icon: "tag", hue: "categories" },
      { href: "/admin/coupons", label: "Coupons", icon: "percent", hue: "coupons" },
      { href: "/admin/points", label: "Reward points", icon: "gift", hue: "coupons" },
      { href: "/admin/banners", label: "Banners", icon: "star", hue: "banners" },
      { href: "/admin/pincodes", label: "PIN codes", icon: "pin", hue: "pincodes" },
    ],
  },
  shop: {
    label: "Shop software",
    short: "Software",
    icon: "monitor",
    home: "/admin/shop",
    items: [
      { href: "/admin/shop", label: "Software home", short: "Home", icon: "home", hue: "orders", tab: true },
      { href: "/pos", label: "Counter billing", short: "Billing", icon: "rupee", hue: "home", tab: true },
      { href: "/admin/items", label: "Items & stock", short: "Items", icon: "box", hue: "products", tab: true },
      { href: "/pos/udhaar", label: "Udhaar khata", short: "Udhaar", icon: "card", hue: "live", tab: true },
      { href: "/admin/purchase", label: "Purchase & challan", icon: "truck", hue: "products" },
      { href: "/admin/reports", label: "Reports & GST", icon: "doc", hue: "orders" },
    ],
  },
};

export const SETTINGS_ITEM: NavItem = { href: "/admin/settings", label: "Shop settings", icon: "settings", hue: "settings" };

export function isActive(path: string, href: string) {
  return path === href || path.startsWith(`${href}/`) || (href === "/admin/orders" && path === "/admin/order");
}

/** Which side a page belongs to; null for pages shared by both (home, settings). */
export function sideOf(path: string): Side | null {
  for (const side of ["shop", "web"] as Side[]) if (SIDES[side].items.some((n) => isActive(path, n.href))) return side;
  return null;
}

const KEY = "vs-admin-side";
export function lastSide(): Side {
  try {
    return localStorage.getItem(KEY) === "shop" ? "shop" : "web";
  } catch {
    return "web";
  }
}
export function rememberSide(side: Side) {
  try {
    localStorage.setItem(KEY, side);
  } catch {
    /* private mode */
  }
}
