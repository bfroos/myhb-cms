/**
 * Einmalig: abweichende Preise auf en, fr und nl an die deutschen angleichen
 * (Freigabe Benjamin 18.12.2026): Haartransplantation 2.900 statt 2.499,
 * Augenringe 399,99 statt 299,99, Haende 379,99 statt 149,99.
 *
 * Geaendert wird nur bei exakt gleichem alten Wert, in Entwurf und
 * Live-Fassung. Nichts wird neu veroeffentlicht.
 *
 * Laeuft genau einmal (Marke im Core-Store), 30 s nach dem Start.
 */
import { HAENDE, KORREKTUREN } from "./preiseEnFrNlDaten";

const STORE_KEY = "preise-en-fr-nl-2026-12-18";
const LOG = "[preise-en-fr-nl]";
const SEITE = "api::treatment-page.treatment-page";
const BEHANDLUNG = "api::treatment.treatment";

function ersetze(knoten: any, von: string, nach: string): { wert: any; treffer: number } {
  let treffer = 0;
  const lauf = (k: any): any => {
    if (Array.isArray(k)) return k.map(lauf);
    if (!k || typeof k !== "object") return k;
    return Object.fromEntries(
      Object.entries(k).map(([s, v]) => {
        if (s === "text" && v === von) {
          treffer++;
          return [s, nach];
        }
        return [s, lauf(v)];
      }),
    );
  };
  return { wert: lauf(knoten), treffer };
}

export async function preiseEnFrNl(strapi: any, korrekturen = KORREKTUREN, haende = HAENDE) {
  const ergebnis = { texte: 0, preisfelder: 0, ohneTreffer: [] as string[] };
  await strapi.db.transaction(async () => {
    for (const k of korrekturen) {
      if (k.feld === "faq.answer") {
        const faqs = await strapi.db.query("api::faq.faq").findMany({ where: { documentId: k.documentId, locale: k.locale } });
        for (const faq of faqs) {
          const { wert, treffer } = ersetze(faq.answer, k.von, k.nach);
          if (treffer === 1) {
            await strapi.db.query("api::faq.faq").update({ where: { id: faq.id }, data: { answer: wert } });
            ergebnis.texte++;
          }
        }
        continue;
      }
      const [teil, feld] = k.feld.split(".");
      const uid = strapi.contentTypes[SEITE].attributes[teil].component;
      const seiten = await strapi.db.query(SEITE).findMany({
        where: { documentId: k.documentId, locale: k.locale },
        populate: { [teil]: true },
      });
      for (const seite of seiten) {
        const alt = seite[teil]?.[feld];
        const { wert, treffer } =
          typeof alt === "string"
            ? { wert: k.nach, treffer: alt === k.von ? 1 : 0 }
            : ersetze(alt, k.von, k.nach);
        if (treffer !== 1) {
          ergebnis.ohneTreffer.push(`${k.locale} ${k.documentId}#${seite.id} ${k.feld} (${treffer})`);
          continue;
        }
        await strapi.db.query(uid).update({ where: { id: seite[teil].id }, data: { [feld]: wert } });
        ergebnis.texte++;
      }
    }
    const { count } = await strapi.db.query(BEHANDLUNG).updateMany({
      where: { documentId: haende.documentId, locale: { $in: haende.locales }, priceInEuroCent: haende.von },
      data: { priceInEuroCent: haende.nach },
    });
    ergebnis.preisfelder = count;
  });
  return ergebnis;
}

export function schedulePreiseEnFrNl(strapi: any): void {
  setTimeout(async () => {
    const store = strapi.store({ type: "plugin", name: "myhb-oneshot" });
    try {
      if (await store.get({ key: STORE_KEY })) return;
      await store.set({ key: STORE_KEY, value: { status: "laeuft", start: new Date().toISOString() } });
      const r = await preiseEnFrNl(strapi);
      await store.set({ key: STORE_KEY, value: { status: "fertig", ende: new Date().toISOString(), ...r } });
      strapi.log.info(`${LOG} fertig: ${JSON.stringify(r)}`);
    } catch (err) {
      strapi.log.error(`${LOG} abgebrochen: ${err}`);
    }
  }, 30_000);
}
