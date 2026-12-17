/**
 * Einmalig: falsche Uebersetzungen auf der Botox-Produktseite (tr, ar)
 * korrigieren (Freigabe Benjamin 17.12.2026).
 *
 * Betrifft nur das Produkt Botox: Beschreibung sowie Bezeichnung und Text der
 * Preisvarianten. Slugs und Preise bleiben. Jede Stelle wird ueber ihren Pfad
 * gefunden und nur bei exakt gleichem alten Text ersetzt, in Entwurf und
 * Live-Fassung gleich. Nichts wird neu veroeffentlicht.
 *
 * Laeuft genau einmal (Marke im Core-Store), 30 s nach dem Start.
 */
import { KORREKTUREN, type Korrektur } from "./produktseiteTrArDaten";

const STORE_KEY = "produktseite-tr-ar-2026-12-17";
const LOG = "[produktseite-tr-ar]";
const PRODUKT = "wm0qjzyxs9bklngprvkvp851";

/** Setzt den Text an einem Pfad wie "description[3].children[0].text". */
function setze(ziel: any, k: Korrektur): boolean {
  const teile = k.pfad.match(/\w+/g) ?? [];
  const letzter = teile.pop();
  let o = ziel;
  for (const t of teile) o = o?.[t];
  if (!letzter || !o || o[letzter] !== k.von) return false;
  o[letzter] = k.nach;
  return true;
}

export async function produktseiteTrAr(strapi: any, documentId = PRODUKT, korrekturen = KORREKTUREN) {
  const ergebnis = { ersetzt: 0, ohneTreffer: [] as string[] };
  const locales = [...new Set(korrekturen.map((k) => k.locale))];
  await strapi.db.transaction(async () => {
    const zeilen = await strapi.db.query("api::product.product").findMany({
      where: { documentId, locale: { $in: locales } },
      populate: { variants: true },
    });
    for (const zeile of zeilen) {
      for (const k of korrekturen.filter((x) => x.locale === zeile.locale)) {
        if (setze(zeile, k)) ergebnis.ersetzt += 1;
        else ergebnis.ohneTreffer.push(`${zeile.locale}#${zeile.id} ${k.pfad}`);
      }
      await strapi.db
        .query("api::product.product")
        .update({ where: { id: zeile.id }, data: { description: zeile.description } });
      for (const v of zeile.variants ?? []) {
        await strapi.db
          .query("product.variant")
          .update({ where: { id: v.id }, data: { label: v.label, description: v.description } });
      }
    }
  });
  return ergebnis;
}

export function scheduleProduktseiteTrAr(strapi: any): void {
  setTimeout(async () => {
    const store = strapi.store({ type: "plugin", name: "myhb-oneshot" });
    try {
      if (await store.get({ key: STORE_KEY })) return;
      await store.set({ key: STORE_KEY, value: { status: "laeuft", start: new Date().toISOString() } });
      const r = await produktseiteTrAr(strapi);
      await store.set({ key: STORE_KEY, value: { status: "fertig", ende: new Date().toISOString(), ...r } });
      strapi.log.info(`${LOG} fertig: ${JSON.stringify(r)}`);
    } catch (err) {
      strapi.log.error(`${LOG} abgebrochen: ${err}`);
    }
  }, 30_000);
}
