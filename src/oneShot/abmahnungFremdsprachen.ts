/**
 * Einmalig: Abmahnung der Wettbewerbszentrale (F 10 0023/26) in den
 * fremdsprachigen Fassungen nachziehen (Anweisung Benjamin 04.12.2026).
 *
 * Am 01.12. wurden nur die deutschen Texte angepasst. Dieser Lauf macht dasselbe
 * auf Englisch (Behandlungsseiten, Blogs, Arztprofile) und auf den Startseiten in
 * Französisch, Niederländisch, Türkisch und Arabisch:
 * - kostenlose Beratung ohne "mit einem Arzt" / "ärztlich",
 * - Heilversprechen entschärft (effective, lasting, permanent, painless ...),
 * - Medikationsfeld neutral.
 * Ersetzt wird je Eintrag eine exakte Teilzeichenkette (Liste in
 * abmahnungFremdsprachenDaten.ts). Kundenbewertungen sind ausgenommen.
 *
 * Gleicher Ablauf wie die Läufe vom 01.12.: alle Komponenten und api::-Typen
 * ausser Bewertungen/Audit-Log, Entwurf und Live gleich, nichts veröffentlicht,
 * genau einmal (Marke im Core-Store), 30 s nach dem Start.
 */

const STORE_KEY = "abmahnung-fremdsprachen-2026-12-04";
const LOG = "[abmahnung-fremdsprachen]";

import { ERSETZUNGEN } from "./abmahnungFremdsprachenDaten";

const REGELN: Array<[string, string]> = ERSETZUNGEN.map((e) => [e.from, e.to]);

// Englisches Medikationsfeld wie am 01.12. im Deutschen: neutraler Satz statt
// "No medication necessary" (bei Botox falsch). Greift nur auf englischen Text.
const MEDIKATION_UID = "treatment-page.treatment-details";
const MEDIKATION_FELD = "medication";
const MEDIKATION_ALT = /\bno medication\b|^\s*not (necessary|required)\s*\.?\s*$/i;
const MEDIKATION_NEU =
  "Whether anything needs to be considered before or after the treatment will be discussed with you by the doctor in the informed consent consultation.";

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

export async function runAbmahnungFremdsprachen(strapi: any): Promise<void> {
  const store = strapi.store({ type: "plugin", name: "myhb-oneshot" });
  if (await store.get({ key: STORE_KEY })) {
    strapi.log.info(`${LOG} schon gelaufen, nichts zu tun`);
    return;
  }
  await store.set({ key: STORE_KEY, value: { status: "laeuft", start: new Date().toISOString() } });

  const zaehler = REGELN.map(() => 0);
  const result = { zeilen: 0, medikation: 0, felder: {} as Record<string, number>, fehler: [] as string[] };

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
            let neu: any;
            if (uid === MEDIKATION_UID && f === MEDIKATION_FELD && typeof alt === "string" && MEDIKATION_ALT.test(alt)) {
              neu = MEDIKATION_NEU;
              result.medikation += 1;
            } else {
              neu = ersetzeTief(alt, zaehler);
            }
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

export function scheduleAbmahnungFremdsprachen(strapi: any): void {
  setTimeout(() => {
    runAbmahnungFremdsprachen(strapi).catch((err) => strapi.log.error(`${LOG} abgebrochen: ${err}`));
  }, 30_000);
}
