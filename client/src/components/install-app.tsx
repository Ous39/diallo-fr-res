import { useEffect, useState } from "react";
import { MonitorDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { language } from "@/lib/language";

type InstallPrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };
declare global { interface Window { installPrompt?: InstallPrompt } }

const tr = (french: string, english: string) => language === "fr" ? french : english;
const label = tr("Installer l’application", "Install the app");
const installed = () => matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
const apple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

const guide = [
  [tr("Téléphone Android", "Android phone"), tr("Dans Chrome : menu ⋮, puis « Installer l’application » ou « Ajouter à l’écran d’accueil ».", "In Chrome: menu ⋮, then “Install app” or “Add to Home screen”.")],
  ["iPhone, iPad", tr("Dans Safari : bouton Partager, puis « Sur l’écran d’accueil ».", "In Safari: Share button, then “Add to Home Screen”.")],
  [tr("Ordinateur", "Computer"), tr("Dans Chrome ou Edge : icône d’installation à droite de l’adresse.", "In Chrome or Edge: the install icon at the right of the address.")],
];

export function InstallGuide() {
  return <dl className="grid gap-3 text-sm">{guide.map(([device, steps]) => <div key={device}><dt className="font-medium">{device}</dt><dd className="text-muted-foreground">{steps}</dd></div>)}</dl>;
}

/** Installs directly where the browser allows it, otherwise shows the steps. Hidden inside the installed app. */
export function InstallApp({ className, always = false }: { className?: string; always?: boolean }) {
  const [ready, setReady] = useState(!!window.installPrompt), [done, setDone] = useState(installed), [open, setOpen] = useState(false);
  useEffect(() => {
    const allow = () => setReady(true), finish = () => { window.installPrompt = undefined; setDone(true); };
    addEventListener("install-ready", allow); addEventListener("appinstalled", finish);
    return () => { removeEventListener("install-ready", allow); removeEventListener("appinstalled", finish); };
  }, []);
  if (done || (!ready && !apple() && !always)) return null;
  const install = async () => {
    const prompt = window.installPrompt;
    if (!prompt) return setOpen(true);
    // A browser accepts each prompt once.
    window.installPrompt = undefined; setReady(false);
    await prompt.prompt();
    if ((await prompt.userChoice).outcome === "accepted") setDone(true);
  };
  return <>
    <Button type="button" variant="outline" className={className} onClick={install} data-testid="button-install-app"><MonitorDown className="h-4 w-4" aria-hidden />{label}</Button>
    <Dialog open={open} onOpenChange={setOpen}><DialogContent className="sm:max-w-sm">
      <DialogHeader><DialogTitle>{label}</DialogTitle><DialogDescription>{tr("L’icône D&F s’ajoute à l’écran, sans adresse à écrire.", "The D&F icon is added to the screen, with no address to type.")}</DialogDescription></DialogHeader>
      <InstallGuide />
    </DialogContent></Dialog>
  </>;
}
