import { useSyncExternalStore } from "react";
import { cn } from "@/lib/utils";

let version = 0;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

/** After a new logo is saved, shows it at once everywhere, including the browser tab. */
export function logoChanged() {
  version = Date.now();
  listeners.forEach(listener => listener());
  const icon = document.querySelector<HTMLLinkElement>("link[rel=icon]");
  if (icon) icon.href = `/brand/favicon.png?v=${version}`;
}

/** The shop's logo, chosen in Settings. */
export function BrandLogo({ className }: { className?: string }) {
  const current = useSyncExternalStore(subscribe, () => version);
  return <img src={"/brand/logo.png" + (current ? `?v=${current}` : "")} alt="Diallo & Frères" className={cn("bg-white object-contain", className)} />;
}
