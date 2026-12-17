/**
 * Einmalig: falsche Uebersetzungen in den Kacheltexten (teaser) von 16
 * Behandlungsseiten auf tr und ar korrigieren (Freigabe Benjamin 17.12.2026).
 *
 * Geaendert werden nur teaser.title, shortDescription und description, und nur
 * bei exakt gleichem alten Text, in Entwurf und Live-Fassung gleich. Nichts
 * wird neu veroeffentlicht.
 *
 * Laeuft genau einmal (Marke im Core-Store), 30 s nach dem Start.
 */
import { KORREKTUREN } from "./kachelnTrArDaten";

const STORE_KEY = "kacheln-tr-ar-2026-12-17";
const LOG = "[kacheln-tr-ar]";

export async function kachelnTrAr(strapi: any, korrekturen = KORREKTUREN) {
  const ergebnis = { ersetzt: 0, ohneTreffer: [] as string[] };
  await strapi.db.transaction(async () => {
    const seiten = await strapi.db.query("api::treatment-page.treatment-page").findMany({
      where: {
        documentId: { $in: [...new Set(korrekturen.map((k) => k.documentId))] },
        locale: { $in: [...new Set(korrekturen.map((k) => k.locale))] },
      },
      populate: { teaser: true },
    });
    for (const seite of seiten) {
      const data: Record<string, string> = {};
      for (const k of korrekturen) {
        if (k.documentId !== seite.documentId || k.locale !== seite.locale) continue;
        if (seite.teaser?.[k.feld] === k.von) data[k.feld] = k.nach;
        else ergebnis.ohneTreffer.push(`${k.locale} ${k.documentId}#${seite.id} ${k.feld}`);
      }
      const anzahl = Object.keys(data).length; // vor dem Speichern: Strapi ergaenzt data
      if (!anzahl) continue;
      await strapi.db.query("treatment-page.teaser").update({ where: { id: seite.teaser.id }, data });
      ergebnis.ersetzt += anzahl;
    }
  });
  return ergebnis;
}

export function scheduleKachelnTrAr(strapi: any): void {
  setTimeout(async () => {
    const store = strapi.store({ type: "plugin", name: "myhb-oneshot" });
    try {
      if (await store.get({ key: STORE_KEY })) return;
      await store.set({ key: STORE_KEY, value: { status: "laeuft", start: new Date().toISOString() } });
      const r = await kachelnTrAr(strapi);
      await store.set({ key: STORE_KEY, value: { status: "fertig", ende: new Date().toISOString(), ...r } });
      strapi.log.info(`${LOG} fertig: ${JSON.stringify(r)}`);
    } catch (err) {
      strapi.log.error(`${LOG} abgebrochen: ${err}`);
    }
  }, 30_000);
}
