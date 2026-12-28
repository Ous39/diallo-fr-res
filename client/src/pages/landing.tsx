import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import logo from "@/assets/diallo-logo.png";
export default function LandingPage() {
 return <main className="min-h-screen bg-background flex items-center justify-center p-6"><section className="w-full max-w-xl text-center space-y-6"><img src={logo} alt="Diallo & Frères" className="w-28 mx-auto rounded-2xl"/><div><h1 className="text-4xl font-bold text-primary">Diallo &amp; Frères</h1><p className="text-lg text-muted-foreground mt-2">Quincaillerie générale · Sangalkam, Sénégal</p></div><p>Gestion commerciale, ventes, stocks, clients et facturation.</p><Link href="/login"><Button size="lg">Accéder à la caisse</Button></Link><p className="text-sm text-muted-foreground">Développé par OceanBrown</p></section></main>;
}
