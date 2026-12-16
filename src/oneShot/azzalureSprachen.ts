/**
 * Einmalig: Azzalure neben Vistabel/Allergan in fr, nl, tr und ar nennen
 * (Freigabe Benjamin 16.12.2026). de und en sind schon umgestellt.
 *
 * Ersetzt wird ein Textstueck NUR, wenn es vollstaendig mit dem alten Text
 * uebereinstimmt, in Entwurf und Live-Fassung gleichermassen. Nichts wird neu
 * veroeffentlicht: Beim Veroeffentlichen gingen am 16.12. Verweise anderer
 * Seiten verloren (siehe #86), und fremde Entwuerfe bleiben so unberuehrt.
 *
 * Laeuft genau einmal (Marke im Core-Store), 30 s nach dem Start.
 */
import { ERSETZUNGEN, type Ersetzung } from "./azzalureSprachenDaten";

const STORE_KEY = "azzalure-sprachen-2026-12-16";
const LOG = "[azzalure-sprachen]";
const FELD: Record<string, string> = {
  "shared.heading-content-item": "content",
  "shared.icon-heading-content": "content",
  "api::product.product": "description",
};
const SEITE = 500;

function ersetze(v: any, regeln: Map<string, string>): any {
  if (Array.isArray(v)) return v.map((x) => ersetze(x, regeln));
  if (v && typeof v === "object") {
    const o: any = {};
    for (const [k, x] of Object.entries(v)) {
      o[k] = k === "text" && typeof x === "string" ? (regeln.get(x) ?? x) : ersetze(x, regeln);
    }
    return o;
  }
  return v;
}

export async function azzalureSprachen(strapi: any, ersetzungen: Ersetzung[] = ERSETZUNGEN) {
  const ergebnis = { zeilen: {} as Record<string, number>, fehler: [] as string[] };
  for (const [uid, feld] of Object.entries(FELD)) {
    const q = strapi.db.query(uid);
    const istTyp = uid.startsWith("api::");
    // Komponenten haben keine Sprache; dort ist der volle Satz eindeutig genug.
    const regelnFuer = (locale?: string) =>
      new Map(
        ersetzungen.filter((e) => e.uid === uid && (!istTyp || e.locale === locale)).map((e) => [e.von, e.nach] as const)
      );
    const alle = regelnFuer();
    for (let offset = 0; ; offset += SEITE) {
      const rows = await q.findMany({
        select: ["id", feld, ...(istTyp ? ["locale"] : [])],
        limit: SEITE,
        offset,
        orderBy: { id: "asc" },
      });
      for (const row of rows) {
        if (row[feld] == null) continue;
        const neu = ersetze(row[feld], istTyp ? regelnFuer(row.locale) : alle);
        if (JSON.stringify(neu) === JSON.stringify(row[feld])) continue;
        try {
          await q.update({ where: { id: row.id }, data: { [feld]: neu } });
          ergebnis.zeilen[uid] = (ergebnis.zeilen[uid] ?? 0) + 1;
        } catch (err) {
          ergebnis.fehler.push(`${uid}#${row.id}: ${err}`);
        }
      }
      if (rows.length < SEITE) break;
    }
  }
  return ergebnis;
}

export function scheduleAzzalureSprachen(strapi: any): void {
  setTimeout(async () => {
    const store = strapi.store({ type: "plugin", name: "myhb-oneshot" });
    try {
      if (await store.get({ key: STORE_KEY })) return;
      await store.set({ key: STORE_KEY, value: { status: "laeuft", start: new Date().toISOString() } });
      const r = await azzalureSprachen(strapi);
      await store.set({ key: STORE_KEY, value: { status: "fertig", ende: new Date().toISOString(), ...r } });
      strapi.log.info(`${LOG} fertig: ${JSON.stringify(r)}`);
    } catch (err) {
      strapi.log.error(`${LOG} abgebrochen: ${err}`);
    }
  }, 30_000);
}
