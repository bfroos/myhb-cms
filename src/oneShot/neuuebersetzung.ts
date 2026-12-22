/**
 * Einmalig: schlecht uebersetzte Behandlungsseiten auf tr und ar neu
 * uebersetzt (Freigabe Benjamin 22.12.2026).
 *
 * Jede Aenderung ersetzt genau ein Feld einer Komponente und nur, wenn dort
 * noch der erwartete alte Wert steht (Fingerabdruck). Gilt fuer Entwurf und
 * Live-Fassung. Nichts wird neu veroeffentlicht, Slugs, Bilder, Preise und
 * Verknuepfungen bleiben unberuehrt.
 *
 * Laeuft genau einmal (Marke im Core-Store), 30 s nach dem Start.
 */
import { createHash } from "crypto";
import { AENDERUNGEN } from "./neuuebersetzungDaten";

const STORE_KEY = "neuuebersetzung-tr-ar-2026-12-22";
const LOG = "[neuuebersetzung-tr-ar]";
const SEITE = "api::treatment-page.treatment-page";

const POPULATE = {
  hero: true,
  tableOfContents: true,
  about: true,
  benefits: { populate: { items: true } },
  suitability: { populate: { suitableFor: true, notSuitableFor: true } },
  treatmentDetails: true,
  treatmentPlan: { populate: { steps: true } },
  treatmentProcess: { populate: { steps: true } },
  blocks: true,
  seo: true,
};

/** JSON mit sortierten Schluesseln: Postgres (jsonb) aendert deren Reihenfolge. */
function kanonisch(v: any): string {
  if (Array.isArray(v)) return `[${v.map(kanonisch).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${kanonisch(v[k])}`).join(",")}}`;
  }
  return JSON.stringify(v ?? null);
}

export function fingerabdruck(v: unknown): string {
  return createHash("sha256").update(kanonisch(v)).digest("hex").slice(0, 24);
}

export async function neuuebersetzung(strapi: any, aenderungen = AENDERUNGEN) {
  const ergebnis = { ersetzt: 0, zeilen: 0, ohneTreffer: [] as string[] };
  const jeSeite = new Map<string, typeof aenderungen>();
  for (const a of aenderungen) {
    const key = `${a.documentId}|${a.locale}`;
    jeSeite.set(key, [...(jeSeite.get(key) ?? []), a]);
  }

  await strapi.db.transaction(async () => {
    for (const [key, liste] of jeSeite) {
      const [documentId, locale] = key.split("|");
      const seiten = await strapi.db.query(SEITE).findMany({ where: { documentId, locale }, populate: POPULATE });
      for (const seite of seiten) {
        ergebnis.zeilen++;
        const updates = new Map<string, { uid: string; id: number; data: Record<string, unknown> }>();
        for (const a of liste) {
          // Pfad ablaufen und die Komponente merken, zu der das Feld gehoert.
          let knoten: any = seite;
          let attribute: any = strapi.contentTypes[SEITE].attributes;
          let uid = "";
          for (const teil of a.pfad.slice(0, -1)) {
            knoten = knoten?.[teil];
            if (typeof teil === "string") uid = attribute?.[teil]?.component ?? "";
            if (knoten?.__component) uid = knoten.__component;
            attribute = uid ? strapi.components[uid].attributes : {};
          }
          const feld = String(a.pfad[a.pfad.length - 1]);
          if (!uid || !knoten?.id || !(feld in attribute) || fingerabdruck(knoten[feld]) !== a.alt) {
            ergebnis.ohneTreffer.push(`${locale} ${documentId}#${seite.id} ${a.pfad.join(".")}`);
            continue;
          }
          const u = updates.get(`${uid}#${knoten.id}`) ?? { uid, id: knoten.id, data: {} };
          u.data[feld] = a.nach;
          updates.set(`${uid}#${knoten.id}`, u);
          ergebnis.ersetzt++;
        }
        for (const u of updates.values()) {
          await strapi.db.query(u.uid).update({ where: { id: u.id }, data: u.data });
        }
      }
    }
  });
  return ergebnis;
}

export function scheduleNeuuebersetzung(strapi: any): void {
  setTimeout(async () => {
    const store = strapi.store({ type: "plugin", name: "myhb-oneshot" });
    try {
      if (await store.get({ key: STORE_KEY })) return;
      await store.set({ key: STORE_KEY, value: { status: "laeuft", start: new Date().toISOString() } });
      const r = await neuuebersetzung(strapi);
      await store.set({ key: STORE_KEY, value: { status: "fertig", ende: new Date().toISOString(), ...r } });
      strapi.log.info(`${LOG} fertig: ${JSON.stringify(r)}`);
    } catch (err) {
      strapi.log.error(`${LOG} abgebrochen: ${err}`);
    }
  }, 30_000);
}
