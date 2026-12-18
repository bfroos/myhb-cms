/**
 * Reparatur verlorener einseitiger Verweise (18.12.2026).
 *
 *   POST /api/cms-relink
 *     body: { dryRun?: boolean (Standard true), locales?: string[] (Standard ["de"]),
 *             uids?: string[], documentIds?: string[] }
 *     Startet den Lauf im Hintergrund (kann bei vielen Eintraegen dauern) und
 *     antwortet sofort. Ergebnis per GET abholen.
 *
 *   GET /api/cms-relink
 *     Stand des letzten Laufs und Protokoll der letzten Veroeffentlichungen
 *     (wie viele Verweise der Strapi-Kern verloren hat, wie viele ergaenzt wurden).
 *
 * Nur mit API-Token (Route-Auth); die oeffentliche Rolle hat keinen Zugriff.
 * Der Lauf ergaenzt nur Verknuepfungszeilen in der Live-Fassung. Er aendert
 * keinen Text, loescht nichts und veroeffentlicht nichts. Logik:
 * src/utils/unidirectionalRelink.ts (relinkFromDrafts).
 */
import type { Context } from "koa";
import { leseProtokoll, relinkFromDrafts } from "../../../utils/unidirectionalRelink";

const STORE = { type: "plugin", name: "myhb-relink" } as const;
const LAUF_KEY = "lauf";
let laeuft = false;

const istTextListe = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((x) => typeof x === "string" && x.length > 0 && x.length < 200);

export default {
  async start(ctx: Context) {
    const body = ((ctx.request as any).body ?? {}) as Record<string, unknown>;
    const { dryRun, locales, uids, documentIds } = body;
    if (dryRun !== undefined && typeof dryRun !== "boolean") return ctx.badRequest("dryRun muss true/false sein");
    for (const [k, v] of Object.entries({ locales, uids, documentIds })) {
      if (v !== undefined && !istTextListe(v)) return ctx.badRequest(`${k} muss eine Liste von Texten sein`);
    }
    if (laeuft) return ctx.conflict("Ein Lauf ist schon aktiv");

    const opts = {
      dryRun: dryRun !== false,
      locales: locales as string[] | undefined,
      uids: uids as string[] | undefined,
      documentIds: documentIds as string[] | undefined,
    };
    const store = strapi.store(STORE);
    const start = new Date().toISOString();
    laeuft = true;
    await store.set({ key: LAUF_KEY, value: { status: "laeuft", start, opts } });

    void (async () => {
      try {
        const r = await relinkFromDrafts(strapi, opts);
        await store.set({ key: LAUF_KEY, value: { status: "fertig", start, ende: new Date().toISOString(), opts, ...r } });
        strapi.log.info(
          `[verweise] Reparatur ${r.dryRun ? "(Probelauf) " : ""}fertig: ergaenzt ${r.ergaenzt}, vorhanden ${r.vorhanden}, ` +
            `nichtVerloren ${r.nichtVerloren}, uebersprungen ${r.uebersprungen}, fehler ${r.fehler}`
        );
      } catch (err: any) {
        await store.set({ key: LAUF_KEY, value: { status: "abgebrochen", start, opts, fehler: String(err?.message ?? err) } });
        strapi.log.error(`[verweise] Reparatur abgebrochen: ${err}`);
      } finally {
        laeuft = false;
      }
    })();

    ctx.status = 202;
    return { ok: true, gestartet: start, opts, abholen: "GET /api/cms-relink" };
  },

  async status(ctx: Context) {
    const lauf = await strapi.store(STORE).get({ key: LAUF_KEY });
    const protokoll = await leseProtokoll(strapi);
    return { ok: true, laeuft, lauf: lauf ?? null, protokoll };
  },
};
