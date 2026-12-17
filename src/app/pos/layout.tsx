import type { Metadata } from "next";
import { TeamProvider } from "@/state/team";
import { ToastProvider } from "@/components/ui/Toast";

export const metadata: Metadata = { title: "Counter billing", robots: { index: false, follow: false } };

/** Full-screen billing for the counter computer (owner and counter staff). */
export default function PosLayout({ children }: { children: React.ReactNode }) {
  return (
    <ToastProvider>
      <TeamProvider need="any">{children}</TeamProvider>
    </ToastProvider>
  );
}
