import { language } from "@/lib/language";

const names: Record<string, [french: string, english: string]> = {
  piece: ["pièce", "piece"], unit: ["unité", "unit"], meter: ["mètre", "metre"], metre: ["mètre", "metre"], roll: ["rouleau", "roll"], box: ["boîte", "box"],
  carton: ["carton", "carton"], set: ["ensemble", "set"], bag: ["sac", "bag"], ton: ["tonne", "tonne"], tonne: ["tonne", "tonne"], bundle: ["botte", "bundle"],
  tube: ["tube", "tube"], bucket: ["seau", "bucket"], crate: ["caisse", "crate"], dozen: ["douzaine", "dozen"], pack: ["paquet", "pack"], kg: ["kg", "kg"], g: ["g", "g"], lb: ["lb", "lb"],
};

/** A unit as people read it, plural when a count is given. Units typed by the shop are shown as they were written. */
export const unitName = (unit?: string | null, french = language === "fr", count: number | string = 1) => {
  const key = (unit || "unit").toLowerCase(), name = names[key]?.[french ? 0 : 1];
  if (!name) return unit ?? "";
  const many = french ? Math.abs(Number(count)) >= 2 : Math.abs(Number(count)) !== 1;
  return !many || ["kg", "g", "lb"].includes(key) ? name : name + (/eau$/.test(name) ? "x" : /x$/.test(name) ? "es" : "s");
};

export const quantity = (value: number | string | null | undefined) => (Number(value) || 0).toLocaleString(language === "fr" ? "fr-SN" : "en-GB");

/** "80 pièces", "1 sac". */
export const amount = (value: number | string | null | undefined, unit?: string | null, french = language === "fr") => `${(Number(value) || 0).toLocaleString(french ? "fr-SN" : "en-GB")} ${unitName(unit, french, Number(value) || 0)}`;
