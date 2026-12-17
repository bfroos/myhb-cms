/**
 * Einmalig: 28 falsch uebersetzte Warn- und Nachsorgehinweise auf den
 * Behandlungsseiten (tr, ar) korrigieren (Freigabe Benjamin 17.12.2026).
 * Auf tr stand z. B., Botox sei in der Schwangerschaft "ermutigend".
 *
 * Geaendert werden nur suitability.notSuitableFor.content und
 * treatmentDetails.aftercareSummary, nur bei exakt gleichem alten Text, in
 * Entwurf und Live-Fassung. Nichts wird neu veroeffentlicht.
 *
 * Laeuft genau einmal (Marke im Core-Store), 30 s nach dem Start.
 */
import { KORREKTUREN } from "./warnhinweiseDaten";

const STORE_KEY = "warnhinweise-tr-ar-2026-12-17";
const LOG = "[warnhinweise-tr-ar]";

function ersetze(knoten: any, map: Map<string, string>, treffer: Set<string>): any {
  if (Array.isArray(knoten)) return knoten.map((k) => ersetze(k, map, treffer));
  if (!knoten || typeof knoten !== "object") return knoten;
  const neu: any = {};
  for (const [k, v] of Object.entries(knoten)) {
    if (k === "text" && typeof v === "string" && map.has(v)) {
      treffer.add(v);
      neu[k] = map.get(v);
    } else neu[k] = ersetze(v, map, treffer);
  }
  return neu;
}

export async function warnhinweise(strapi: any, korrekturen = KORREKTUREN) {
  const ergebnis = { ersetzt: 0, ohneTreffer: [] as string[] };
  await strapi.db.transaction(async () => {
    const seiten = await strapi.db.query("api::treatment-page.treatment-page").findMany({
      where: {
        documentId: { $in: [...new Set(korrekturen.map((k) => k.documentId))] },
        locale: { $in: [...new Set(korrekturen.map((k) => k.locale))] },
      },
      populate: { suitability: { populate: { notSuitableFor: true } }, treatmentDetails: true },
    });
    for (const seite of seiten) {
      const meine = korrekturen.filter((k) => k.documentId === seite.documentId && k.locale === seite.locale);
      const treffer = new Set<string>();
      const map = new Map(meine.filter((k) => k.feld === "warnung").map((k) => [k.von, k.nach] as [string, string]));
      const warnung = seite.suitability?.notSuitableFor;
      if (map.size && warnung?.content) {
        const content = ersetze(warnung.content, map, treffer);
        if (treffer.size) {
          await strapi.db.query("shared.heading-content-item").update({ where: { id: warnung.id }, data: { content } });
        }
      }
      for (const k of meine.filter((m) => m.feld === "nachsorge")) {
        if (seite.treatmentDetails?.aftercareSummary !== k.von) continue;
        await strapi.db
          .query("treatment-page.treatment-details")
          .update({ where: { id: seite.treatmentDetails.id }, data: { aftercareSummary: k.nach } });
        treffer.add(k.von);
      }
      ergebnis.ersetzt += treffer.size;
      for (const k of meine) {
        if (!treffer.has(k.von)) ergebnis.ohneTreffer.push(`${k.locale} ${k.documentId}#${seite.id} ${k.von.slice(0, 30)}`);
      }
    }
  });
  return ergebnis;
}

export function scheduleWarnhinweise(strapi: any): void {
  setTimeout(async () => {
    const store = strapi.store({ type: "plugin", name: "myhb-oneshot" });
    try {
      if (await store.get({ key: STORE_KEY })) return;
      await store.set({ key: STORE_KEY, value: { status: "laeuft", start: new Date().toISOString() } });
      const r = await warnhinweise(strapi);
      await store.set({ key: STORE_KEY, value: { status: "fertig", ende: new Date().toISOString(), ...r } });
      strapi.log.info(`${LOG} fertig: ${JSON.stringify(r)}`);
    } catch (err) {
      strapi.log.error(`${LOG} abgebrochen: ${err}`);
    }
  }, 30_000);
}
