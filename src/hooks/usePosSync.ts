"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { buildIndex, type BillLine } from "@/lib/pos";
import { errorMessage } from "@/lib/errors";
import { applySaleToCache, flushPending, loadCachedCatalog, pendingBills, syncCatalog, type Catalog, type DraftBill } from "@/services/pos";

const SYNC_EVERY_MS = 60_000;
const FLUSH_EVERY_MS = 20_000;

/**
 * Keeps the billing computer's item list fresh and sends offline bills.
 *  - Shows the saved list at once, then fetches only what changed (every minute).
 *  - Sends waiting bills every 20 s and the moment the internet comes back.
 */
export function usePosSync() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [online, setOnline] = useState(true);
  const [pending, setPending] = useState<DraftBill[]>([]);
  const [lastSent, setLastSent] = useState(0);
  const catRef = useRef<Catalog | null>(null);
  const busy = useRef(false);

  const sync = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setSyncing(true);
    try {
      const next = await syncCatalog(catRef.current, setProgress);
      catRef.current = next;
      setCatalog(next);
      setSyncError(null);
    } catch (e) {
      setSyncError(errorMessage(e, "Couldn't update items. Using the saved list."));
    } finally {
      busy.current = false;
      setSyncing(false);
      setLoading(false);
    }
  }, []);

  const flush = useCallback(async () => {
    const { sent, left } = await flushPending();
    setPending(left);
    if (sent) setLastSent((n) => n + sent);
  }, []);

  useEffect(() => {
    let alive = true;
    setOnline(navigator.onLine);
    void (async () => {
      const cached = await loadCachedCatalog();
      if (!alive) return;
      if (cached) {
        catRef.current = cached;
        setCatalog(cached);
        setLoading(false);
      }
      setPending(await pendingBills());
      await sync();
      await flush();
    })();
    const goOnline = () => {
      setOnline(true);
      void flush().then(sync);
    };
    const goOffline = () => setOnline(false);
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    const s = setInterval(() => document.visibilityState === "visible" && navigator.onLine && void sync(), SYNC_EVERY_MS);
    const f = setInterval(() => navigator.onLine && void flush(), FLUSH_EVERY_MS);
    return () => {
      alive = false;
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
      clearInterval(s);
      clearInterval(f);
    };
  }, [sync, flush]);

  const index = useMemo(() => buildIndex(catalog?.items ?? []), [catalog]);

  /** Lower stock on screen right after a sale. */
  const afterSale = useCallback(async (lines: BillLine[]) => {
    if (!catRef.current) return;
    const next = await applySaleToCache(catRef.current, lines);
    catRef.current = next;
    setCatalog(next);
  }, []);

  const refreshPending = useCallback(async () => setPending(await pendingBills()), []);

  return { catalog, index, loading, syncing, progress, syncError, online, pending, lastSent, sync, flush, afterSale, refreshPending };
}
