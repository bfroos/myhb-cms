/**
 * Einmalig: Nachlauf zu #82 (Abmahnung F 10 0023/26, fremdsprachige Fassungen,
 * Anweisung Benjamin 04.12.2026).
 *
 * #82 ersetzte exakte Teilzeichenketten. Wo im gespeicherten Text der
 * Platzhalter "{{ cityPhrase }}" mitten im Satz steht (auf der Website
 * unsichtbar), griff die Ersetzung nicht. Dieser Lauf erlaubt den Platzhalter
 * zwischen zwei Wörtern und setzt ihn in der neuen Fassung hinter dasselbe Wort
 * wieder ein (fehlt das Wort dort, steht er am Satzanfang hinter dem ersten
 * Wort). Nur Texte mit "{{" werden angefasst.
 *
 * Ablauf wie #82: alle Komponenten und api::-Typen ausser Bewertungen/Audit-Log,
 * Entwurf und Live gleich, nichts veröffentlicht, genau einmal, 30 s nach Start.
 */

import { ERSETZUNGEN } from "./abmahnungFremdsprachenDaten";

const STORE_KEY = "abmahnung-platzhalter-2026-12-04";
const LOG = "[abmahnung-platzhalter]";
const PH = "{{ cityPhrase }}";

const AUSGENOMMEN = new Set(["api::review.review", "api::audit-log.audit-log"]);
const TEXTTYPEN = new Set(["string", "text", "richtext", "blocks"]);
const SEITE = 500;

function esc(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

type Regel = { re: RegExp; woerter: string[]; to: string };

const REGELN: Regel[] = ERSETZUNGEN.map(({ from, to }) => {
  const woerter = from.split(" ");
  const muster = woerter.map(esc).join("( \\{\\{\\s*cityPhrase\\s*\\}\\})? ");
  return { re: new RegExp(muster, "g"), woerter, to };
});

function setzePlatzhalter(to: string, wort: string): string {
  const i = to.indexOf(wort + " ");
  if (i >= 0) return to.slice(0, i + wort.length) + " " + PH + to.slice(i + wort.length);
  const j = to.indexOf(" ");
  return j > 0 ? to.slice(0, j) + " " + PH + to.slice(j) : to;
}

function ersetzeText(s: string, zaehler: number[]): string {
  if (!s.includes("{{")) return s;
  let out = s;
  REGELN.forEach((r, i) => {
    const neu = out.replace(r.re, (...m: any[]) => {
      const gruppen = m.slice(1, r.woerter.length);
      const k = gruppen.findIndex((g) => g !== undefined);
      if (k < 0) return r.to;
      return setzePlatzhalter(r.to, r.woerter[k]);
    });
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

export async function runAbmahnungPlatzhalter(strapi: any): Promise<void> {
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

  const treffer = REGELN.map((r, i) => ({ von: ERSETZUNGEN[i].from, treffer: zaehler[i] })).filter((x) => x.treffer);
  await store.set({ key: STORE_KEY, value: { status: "fertig", ende: new Date().toISOString(), ...result, treffer } });
  strapi.log.info(`${LOG} fertig: ${JSON.stringify({ ...result, treffer })}`);
}

export function scheduleAbmahnungPlatzhalter(strapi: any): void {
  setTimeout(() => {
    runAbmahnungPlatzhalter(strapi).catch((err) => strapi.log.error(`${LOG} abgebrochen: ${err}`));
  }, 30_000);
}
