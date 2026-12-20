"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/ui/Icon";

/** Chrome on Android (and some laptops) can read barcodes from the camera. */
type Detector = { detect: (src: CanvasImageSource) => Promise<{ rawValue: string }[]> };
type DetectorCtor = new (o?: { formats?: string[] }) => Detector;
const FORMATS = ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "itf", "qr_code"];

function detectorCtor(): DetectorCtor | null {
  if (typeof window === "undefined") return null;
  return ((window as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector ?? null) as DetectorCtor | null;
}

/** Only letters, digits and "-" are kept (what barcodes and item codes contain). */
export const cleanBarcode = (s: string) => s.replace(/[^A-Za-z0-9-]/g, "").slice(0, 40);

/** Full-screen camera that closes as soon as it reads a barcode. */
function CameraScanner({ onRead, onClose }: { onRead: (code: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const Ctor = detectorCtor();
    if (!Ctor) return;
    let stream: MediaStream | null = null;
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const detector = new Ctor({ formats: FORMATS });
    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
        if (stop || !video.current) return;
        video.current.srcObject = stream;
        await video.current.play();
        const tick = async () => {
          if (stop || !video.current) return;
          try {
            const found = await detector.detect(video.current);
            const code = found.map((f) => cleanBarcode(f.rawValue)).find((c) => c.length >= 3);
            if (code) {
              navigator.vibrate?.(60);
              onRead(code);
              return;
            }
          } catch {
            /* frame not ready yet */
          }
          timer = setTimeout(() => void tick(), 180);
        };
        void tick();
      } catch {
        setError("Camera not allowed. Allow camera for this site in the browser settings, or type the barcode.");
      }
    })();
    return () => {
      stop = true;
      if (timer) clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [onRead]);

  return (
    <div role="dialog" aria-modal="true" aria-label="Scan barcode" className="fixed inset-0 z-[70] flex flex-col bg-black">
      <div className="flex items-center justify-between p-3 text-white">
        <p className="font-bold">Point the camera at the barcode</p>
        <button type="button" onClick={onClose} className="flex size-11 items-center justify-center rounded-full bg-white/15" aria-label="Close camera">
          <Icon name="x" />
        </button>
      </div>
      <div className="relative flex-1">
        <video ref={video} playsInline muted className="absolute inset-0 size-full object-cover" />
        <div className="pointer-events-none absolute inset-x-8 top-1/2 h-36 -translate-y-1/2 rounded-2xl border-4 border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,.45)]" />
      </div>
      {error && <p className="bg-rose-700 p-4 text-center font-semibold text-white">{error}</p>}
    </div>
  );
}

/**
 * Barcode box: a USB / Bluetooth scanner types into it like a keyboard; on phones with
 * camera barcode support a camera button reads the code. Enter never submits the form
 * (scanners press Enter after the code).
 */
export function BarcodeInput({ id, value, onChange, placeholder = "Scan or type barcode" }: { id: string; value: string; onChange: (v: string) => void; placeholder?: string }) {
  const [camera, setCamera] = useState(false);
  const [canScan, setCanScan] = useState(false);
  useEffect(() => setCanScan(!!detectorCtor() && !!navigator.mediaDevices?.getUserMedia), []);

  return (
    <div className="flex gap-2">
      <input
        id={id}
        className="field min-w-0 flex-1"
        inputMode="numeric"
        autoComplete="off"
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(cleanBarcode(e.target.value))}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.preventDefault();
        }}
      />
      {canScan && (
        <button type="button" className="btn-plain shrink-0 px-3" onClick={() => setCamera(true)} aria-label="Scan barcode with camera">
          <Icon name="camera" /> <span className="hidden sm:inline">Scan</span>
        </button>
      )}
      {camera && (
        <CameraScanner
          onClose={() => setCamera(false)}
          onRead={(code) => {
            onChange(code);
            setCamera(false);
          }}
        />
      )}
    </div>
  );
}
