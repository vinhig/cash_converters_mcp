import type { StoreInfo } from "./types.js";

/**
 * Fallback list of physical stores. The live list is parsed from the site's
 * facet links; this is used if that page cannot be read. Values are the exact
 * strings the store uses in its `q=Magasin-<value>` facet (note the literal
 * backslashes before some hyphens).
 */
const RAW: Array<{ value: string; label: string }> = [
  { value: "ANTWERPEN", label: "Anvers" },
  { value: "ARLON", label: "Arlon" },
  { value: "ATH", label: "Ath" },
  { value: "AYWAILLE", label: "Aywaille" },
  { value: "BERCHEM STE\\-AGATHE", label: "Berchem-Sainte-Agathe" },
  { value: "BINCHE", label: "Binche" },
  { value: "BOUGE (NAMUR)", label: "Bouge (Namur)" },
  { value: "BRAINE l'ALLEUD", label: "Braine l'Alleud" },
  { value: "BRUXELLES", label: "Bruxelles" },
  { value: "CORA Anderlecht", label: "CORA Anderlecht" },
  { value: "COUILLET", label: "Couillet" },
  { value: "DROGENBOS", label: "Drogenbos" },
  { value: "ETTERBEEK", label: "Etterbeek" },
  { value: "EVERE", label: "Woluwe-Saint-Lambert (Evere)" },
  { value: "FLERON", label: "Fléron" },
  { value: "FROYENNES", label: "Tournai (Froyennes)" },
  { value: "GOSSELIES", label: "Gosselies" },
  { value: "GRIVEGNEE", label: "Grivegnée" },
  { value: "HERSTAL", label: "Herstal" },
  { value: "HUY", label: "Huy" },
  { value: "IXELLES", label: "Ixelles" },
  { value: "JAMBES", label: "Jambes" },
  { value: "JETTE", label: "Jette" },
  { value: "LA LOUVIERE", label: "La Louvière" },
  { value: "LIEGE CENTRE", label: "Liège centre" },
  { value: "MARCHE", label: "Marche-en-Famenne" },
  { value: "MONS", label: "Mons" },
  { value: "MOUSCRON", label: "Mouscron" },
  { value: "QUAREGNON", label: "Quaregnon" },
  { value: "ANS\\-ROCOURT", label: "Rocourt" },
  { value: "SAINT\\-JOSSE", label: "Saint Josse" },
  { value: "SAINT\\-GILLES", label: "Saint-Gilles" },
  { value: "SAMBREVILLE", label: "Sambreville" },
  { value: "SERAING", label: "Seraing" },
  { value: "SINT\\-AMANDSBERG", label: "Sint-Amandsberg" },
  { value: "TUBIZE", label: "Tubize" },
  { value: "VERVIERS", label: "Verviers" },
  { value: "WAVRE", label: "Wavre" },
];

export const FALLBACK_STORES: StoreInfo[] = RAW.map(({ value, label }) => ({
  value,
  label,
  slug: value
    .replace(/\\/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, ""),
}));
