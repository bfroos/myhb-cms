/**
 * Einmalig: Heilversprechen entschaerfen (Abmahnung Wettbewerbszentrale
 * F 10 0023/26, Anweisung Benjamin 01.12.2026). 562 Saetze mit "effektiv",
 * "nachhaltig", "langfristig", "dauerhaft", "schmerzfrei" werden als exakte
 * Teilzeichenkette durch eine vorsichtige Fassung ersetzt (Liste in
 * heilversprechenDaten.ts). Kundenbewertungen sind ausgenommen.
 *
 * Gleicher Ablauf wie der Lauf vom 01.12. (kostenlose Beratung): alle Komponenten
 * und api::-Typen ausser Bewertungen/Audit-Log, Entwurf und Live gleich, nichts
 * veroeffentlicht, genau einmal (Marke im Core-Store), 30 s nach dem Start.
 */

const STORE_KEY = "abmahnung-heilversprechen-2026-12-01";
const LOG = "[abmahnung-heilversprechen]";

import { ERSETZUNGEN } from "./heilversprechenDaten";

const REGELN: Array<[string, string]> = ERSETZUNGEN.map((e) => [e.from, e.to]);

const AUSGENOMMEN = new Set(["api::review.review", "api::audit-log.audit-log"]);
const TEXTTYPEN = new Set(["string", "text", "richtext", "blocks"]);
const SEITE = 500;

function ersetzeText(s: string, zaehler: number[]): string {
  let out = s;
  REGELN.forEach(([re, to], i) => {
    const neu = out.split(re).join(to);
    if (neu !== out) {
      zaehler[i] += 1;
      out = neu;
    }
  });
  return out;
}

function ersetzeTief(v: any, zaehler: number[]): any {
  if (typeof v === "string") return ersetzeText(v, zaehler);
  if (Array.isArray(v)) return v.map((x) => ersetzeTief(x, zaehler));
  if (v && typeof v === "object") {
    const o: any = {};
    for (const [k, x] of Object.entries(v)) o[k] = k === "url" ? x : ersetzeTief(x, zaehler);
    return o;
  }
  return v;
}

export async function runHeilversprechen(strapi: any): Promise<void> {
  const store = strapi.store({ type: "plugin", name: "myhb-oneshot" });
  if (await store.get({ key: STORE_KEY })) {
    strapi.log.info(`${LOG} schon gelaufen, nichts zu tun`);
    return;
  }
  await store.set({ key: STORE_KEY, value: { status: "laeuft", start: new Date().toISOString() } });

  const zaehler = REGELN.map(() => 0);
  const result = { zeilen: 0, felder: {} as Record<string, number>, fehler: [] as string[] };

  const ziele: Array<{ uid: string; felder: string[] }> = [];
  for (const [uid, c] of Object.entries<any>(strapi.components ?? {})) {
    const felder = Object.entries<any>(c.attributes ?? {})
      .filter(([, a]) => TEXTTYPEN.has(a.type))
      .map(([k]) => k);
    if (felder.length) ziele.push({ uid, felder });
  }
  for (const [uid, c] of Object.entries<any>(strapi.contentTypes ?? {})) {
    if (!uid.startsWith("api::") || AUSGENOMMEN.has(uid) || uid.startsWith("api::gbp-reviews")) continue;
    const felder = Object.entries<any>(c.attributes ?? {})
      .filter(([, a]) => TEXTTYPEN.has(a.type))
      .map(([k]) => k);
    if (felder.length) ziele.push({ uid, felder });
  }

  for (const { uid, felder } of ziele) {
    try {
      const q = strapi.db.query(uid);
      for (let offset = 0; ; offset += SEITE) {
        const rows = await q.findMany({ select: ["id", ...felder], limit: SEITE, offset, orderBy: { id: "asc" } });
        if (!rows?.length) break;
        for (const row of rows) {
          const data: Record<string, unknown> = {};
          for (const f of felder) {
            const alt = row[f];
            if (alt == null) continue;
            const neu: any = ersetzeTief(alt, zaehler);
            if (JSON.stringify(neu) !== JSON.stringify(alt)) data[f] = neu;
          }
          if (Object.keys(data).length) {
            await q.update({ where: { id: row.id }, data });
            result.zeilen += 1;
            const key = `${uid}:${Object.keys(data).join(",")}`;
            result.felder[key] = (result.felder[key] ?? 0) + 1;
          }
        }
        if (rows.length < SEITE) break;
      }
    } catch (err) {
      result.fehler.push(`${uid}: ${err}`);
    }
  }

  const regeln = REGELN.map(([re], i) => ({ regel: String(re), treffer: zaehler[i] }));
  await store.set({
    key: STORE_KEY,
    value: { status: "fertig", ende: new Date().toISOString(), ...result, regeln },
  });
  strapi.log.info(`${LOG} fertig: ${JSON.stringify({ ...result, regeln })}`);
}

export function scheduleHeilversprechen(strapi: any): void {
  setTimeout(() => {
    runHeilversprechen(strapi).catch((err) => strapi.log.error(`${LOG} abgebrochen: ${err}`));
  }, 30_000);
}
