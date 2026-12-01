/**
 * Einmalig: Texte nach der Abmahnung der Wettbewerbszentrale (F 10 0023/26,
 * 01.12.2026, Anweisung Benjamin).
 *
 * 1. Nirgends mehr "kostenlose aerztliche Beratung": die kostenlose Beratung
 *    steht ohne "durch Arzt" oder "durch Kundenberater" da.
 * 2. "Keine Medikation notwendig" ist bei Botox falsch (verschreibungspflichtiges
 *    Arzneimittel): das Feld treatmentDetails.medication bekommt einen neutralen Satz.
 *
 * Geht ueber alle Komponenten und alle api::-Inhaltstypen (ausser Bewertungen und
 * Audit-Log), alle Text-, Richtext- und Blocks-Felder, Entwurf und Live-Fassung
 * gleichermassen. Ersetzt wird nur, wo eine der Regeln greift. Nichts wird
 * veroeffentlicht. Laeuft genau einmal (Marke im Core-Store), 30 s nach dem
 * Start, im Hintergrund. Log: [abmahnung-texte].
 */

const STORE_KEY = "abmahnung-texte-2026-12-01";
const LOG = "[abmahnung-texte]";

const REGELN: Array<[RegExp, string]> = [
  [/Die ärztliche Beratung vor der Behandlung ist kostenlos/g, "Die Beratung vor der Behandlung ist kostenlos"],
  [/Die ärztliche Beratung ist kostenlos/g, "Die Beratung ist kostenlos"],
  [/([Kk])ostenlose ärztliche Beratung/g, "$1ostenlose Beratung"],
  [/([Kk])ostenlosen ärztlichen Beratung/g, "$1ostenlosen Beratung"],
  [/Ärztliche Analyse und kostenlose Beratung/g, "Analyse und kostenlose Beratung"],
  [/([Kk])ostenlose Beratung durch (?:einen Arzt|eine Ärztin|unsere Kundenberater(?:innen)?)/g, "$1ostenlose Beratung"],
  [/([Kk])ostenlosen Beratung (?:mit|durch) (?:einem Arzt|einer Ärztin|unseren Kundenberatern|unsere Kundenberater)/g, "$1ostenlosen Beratung"],
  [/Ein Arzt prüft die Verfügbarkeit und führt eine kostenlose Beratung durch/g, "Wir prüfen die Verfügbarkeit, und du bekommst eine kostenlose Beratung"],
  [/zeigen Dir unsere Ärztinnen und Ärzte im Rahmen eines kostenlosen Beratungsgesprächs/g, "zeigen wir Dir im Rahmen eines kostenlosen Beratungsgesprächs"],
  [/nehmen sich erfahrene Ärzte Zeit/g, "nehmen wir uns Zeit"],
  [/beurteilen unsere Ärztinnen und Ärzte/g, "beurteilen wir"],
  [/beurteilen unsere Ärzte/g, "beurteilen wir"],
  [/unverbindliche ärztliche Ersteinschätzung/g, "unverbindliche Ersteinschätzung"],
  [/: ärztliche Ersteinschätzung bei/g, ": Ersteinschätzung bei"],
  [/Haarbild und Kopfhaut ärztlich einschätzen lassen/g, "Haarbild und Kopfhaut einschätzen lassen"],
  [/ärztliche Untersuchung, individuelle Planung und kostenlose Beratung/g, "kostenlose Beratung, individuelle Planung und ärztliche Behandlung"],
];

const MEDIKATION_UID = "treatment-page.treatment-details";
const MEDIKATION_FELD = "medication";
const MEDIKATION_NEU =
  "Ob vor oder nach der Behandlung etwas zu beachten ist, bespricht der Arzt mit Dir im Aufklärungsgespräch.";

const AUSGENOMMEN = new Set(["api::review.review", "api::audit-log.audit-log"]);
const TEXTTYPEN = new Set(["string", "text", "richtext", "blocks"]);
const SEITE = 500;

function ersetzeText(s: string, zaehler: number[]): string {
  let out = s;
  REGELN.forEach(([re, to], i) => {
    const neu = out.replace(re, to);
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

export async function runAbmahnungTexte(strapi: any): Promise<void> {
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
            if (uid === MEDIKATION_UID && f === MEDIKATION_FELD && typeof alt === "string" && /keine Medikation/i.test(alt)) {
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

export function scheduleAbmahnungTexte(strapi: any): void {
  setTimeout(() => {
    runAbmahnungTexte(strapi).catch((err) => strapi.log.error(`${LOG} abgebrochen: ${err}`));
  }, 30_000);
}
