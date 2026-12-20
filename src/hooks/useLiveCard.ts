"use client";

import { useEffect, useReducer } from "react";
import { fetchLiveVariants } from "@/services/live";
import type { CardProduct } from "@/types/catalog";
import { applyLive, toLiveMap, type LiveRow } from "@/lib/live-variants";

/**
 * Live stock and price for the cards on screen. All cards on a page share one request
 * (asked together a moment after they appear), and answers are reused for a minute.
 */
const live = new Map<string, LiveRow | null>();
const fetchedAt = new Map<string, number>();
const listeners = new Set<() => void>();
let queue = new Set<string>();
let timer: ReturnType<typeof setTimeout> | null = null;
const FRESH_MS = 60_000;

async function flush() {
  timer = null;
  const ids = [...queue];
  queue = new Set();
  for (let i = 0; i < ids.length; i += 150) {
    const part = ids.slice(i, i + 150);
    try {
      const rows = await fetchLiveVariants(part);
      if (!rows) continue; // keep showing the cached page
      const now = Date.now();
      for (const [id, row] of toLiveMap(part, rows)) {
        live.set(id, row);
        fetchedAt.set(id, now);
      }
    } catch {
      /* offline: keep the cached values */
    }
  }
  listeners.forEach((l) => l());
}

function ask(ids: string[]) {
  const now = Date.now();
  for (const id of ids) if (now - (fetchedAt.get(id) ?? 0) > FRESH_MS) queue.add(id);
  if (queue.size && !timer) timer = setTimeout(() => void flush(), 60);
}

export function useLiveCard(p: CardProduct): CardProduct {
  const [, bump] = useReducer((x: number) => x + 1, 0);
  const key = p.variants.map((v) => v.id).join(",");
  useEffect(() => {
    listeners.add(bump);
    ask(key.split(","));
    return () => {
      listeners.delete(bump);
    };
  }, [key]);
  return applyLive(p, live);
}
