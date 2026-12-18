/**
 * Einseitige Verweise beim Veroeffentlichen erhalten (18.12.2026).
 *
 * Problem: Wird ein Eintrag X neu veroeffentlicht, loescht Strapi die alte
 * Live-Zeile von X und legt eine neue an. Verweise ANDERER Live-Eintraege auf
 * X, die nur in eine Richtung gehen (Teaser, FAQ-Bloecke, "Verwandte
 * Behandlungen", Arzt-Schwerpunkte ...), haengen an der alten Zeile. Der
 * Strapi-Kern soll sie umhaengen (unidirectional-relations load/sync), auf
 * Produktion gingen sie aber verloren: 202 von 202 Faellen am 18.12.2026.
 * Lokal (SQLite und Postgres, frische Datenbank) laesst sich der Verlust nicht
 * nachstellen; die Ursache liegt also im Zustand der Produktion.
 *
 * Darum zwei Werkzeuge, unabhaengig von der Ursache:
 *
 * 1. snapshotIncoming / restoreIncoming: Die Middleware in src/index.ts merkt
 *    sich VOR dem Veroeffentlichen alle Verknuepfungszeilen, die auf die
 *    Live-Zeilen von X zeigen, und haengt NACH dem Veroeffentlichen jede
 *    fehlende Zeile an die neue Live-Zeile. Sie ergaenzt nur. Jeder Lauf wird
 *    protokolliert (fehlend = so viele hat der Kern verloren).
 *
 * 2. relinkFromDrafts: Reparatur fuer Verweise, die schon verloren sind. Liest
 *    die Verweise der ENTWUERFE, sucht dieselbe Stelle in der Live-Fassung und
 *    traegt den Verweis dort nach. Nur wenn X NACH der Live-Fassung der Quelle
 *    veroeffentlicht wurde (genau das Verlustmuster) und die Live-Stelle zum
 *    Entwurf passt. Ergaenzt nur, veroeffentlicht nichts.
 */

const LOG = "[verweise]";
const STORE = { type: "plugin", name: "myhb-relink" } as const;
const PROTOKOLL_KEY = "protokoll";
const PROTOKOLL_MAX = 200;

export type IncomingRel = {
  sourceUid: string;
  isComponent: boolean;
  attr: string;
  relation: string;
  table: string;
  sourceCol: string;
  targetCol: string;
  sourceTable: string;
};

const relCache = new Map<string, IncomingRel[]>();

/** Alle einseitigen Relationen (Join-Tabelle), die auf `targetUid` zeigen. */
export function incomingRelations(strapi: any, targetUid: string): IncomingRel[] {
  const hit = relCache.get(targetUid);
  if (hit) return hit;
  const out: IncomingRel[] = [];
  const models = [
    ...Object.values<any>(strapi.contentTypes),
    ...Object.values<any>(strapi.components),
  ];
  for (const model of models) {
    const meta = strapi.db.metadata.get(model.uid);
    if (!meta) continue;
    for (const [name, attr] of Object.entries<any>(meta.attributes)) {
      if (attr.type !== "relation" || attr.target !== targetUid) continue;
      if (attr.inversedBy || attr.mappedBy) continue; // zweiseitig: macht der Kern richtig
      const jt = attr.joinTable;
      if (!jt?.joinColumn?.name || !jt?.inverseJoinColumn?.name) continue;
      out.push({
        sourceUid: model.uid,
        isComponent: !strapi.contentTypes[model.uid],
        attr: name,
        relation: String(attr.relation ?? ""),
        table: jt.name,
        sourceCol: jt.joinColumn.name,
        targetCol: jt.inverseJoinColumn.name,
        sourceTable: meta.tableName,
      });
    }
  }
  relCache.set(targetUid, out);
  return out;
}

export function hasDraftAndPublish(strapi: any, uid: string): boolean {
  return Boolean(strapi.contentTypes?.[uid]?.options?.draftAndPublish);
}

const isToOne = (rel: IncomingRel) => /ToOne$/.test(rel.relation);

/** Query-Builder mit Schema (wie im Strapi-Kern) und laufender Transaktion. */
function q(strapi: any, trx: any, table: string) {
  const b = strapi.db.getConnection(table);
  return trx ? b.transacting(trx) : b;
}

// ---------------------------------------------------------------------------
// 1. Schutz beim Veroeffentlichen
// ---------------------------------------------------------------------------

export type Snapshot = {
  uid: string;
  documentId: string;
  pubs: { id: number; locale: string }[];
  rows: { rel: IncomingRel; row: Record<string, any> }[];
};

export async function snapshotIncoming(
  strapi: any,
  uid: string,
  documentId: string
): Promise<Snapshot | null> {
  if (!hasDraftAndPublish(strapi, uid)) return null;
  const rels = incomingRelations(strapi, uid);
  if (!rels.length) return null;

  const pubs = (
    await strapi.db.query(uid).findMany({
      where: { documentId, publishedAt: { $ne: null } },
      select: ["id", "locale"],
    })
  ).map((p: any) => ({ id: Number(p.id), locale: String(p.locale ?? "") }));
  if (!pubs.length) return null;

  const ids = pubs.map((p: any) => p.id);
  const rows: Snapshot["rows"] = [];
  await strapi.db.transaction(async ({ trx }: any) => {
    for (const rel of rels) {
      const found = await q(strapi, trx, rel.table).select("*").whereIn(rel.targetCol, ids);
      for (const row of found) rows.push({ rel, row });
    }
  });
  return { uid, documentId, pubs, rows };
}

export type RestoreResult = {
  vorher: number;
  fehlend: number;
  ergaenzt: number;
  uebersprungen: number;
};

export async function restoreIncoming(strapi: any, snap: Snapshot): Promise<RestoreResult> {
  const res: RestoreResult = { vorher: snap.rows.length, fehlend: 0, ergaenzt: 0, uebersprungen: 0 };
  if (!snap.rows.length) return res;

  const after = await strapi.db.query(snap.uid).findMany({
    where: { documentId: snap.documentId, publishedAt: { $ne: null } },
    select: ["id", "locale"],
  });
  const newByLocale = new Map<string, number>(
    after.map((p: any) => [String(p.locale ?? ""), Number(p.id)])
  );
  const oldLocale = new Map<number, string>(snap.pubs.map((p) => [p.id, p.locale]));

  await strapi.db.transaction(async ({ trx }: any) => {
    for (const { rel, row } of snap.rows) {
      const oldId = Number(row[rel.targetCol]);
      const newId = newByLocale.get(oldLocale.get(oldId) ?? "");
      if (!newId || newId === oldId) continue; // nicht neu veroeffentlicht / zurueckgezogen
      const sourceId = row[rel.sourceCol];

      const exists = await q(strapi, trx, rel.table)
        .where({ [rel.sourceCol]: sourceId, [rel.targetCol]: newId })
        .first();
      if (exists) continue;
      res.fehlend += 1;

      // Quelle muss noch existieren (sonst gibt es nichts umzuhaengen).
      const src = await q(strapi, trx, rel.sourceTable).where({ id: sourceId }).first("id");
      if (!src) {
        res.uebersprungen += 1;
        continue;
      }
      // Einzelverweis inzwischen anders belegt: nicht anfassen.
      if (isToOne(rel)) {
        const other = await q(strapi, trx, rel.table).where({ [rel.sourceCol]: sourceId }).first();
        if (other) {
          res.uebersprungen += 1;
          continue;
        }
      }
      const { id: _id, ...rest } = row;
      await q(strapi, trx, rel.table).insert({ ...rest, [rel.targetCol]: newId });
      res.ergaenzt += 1;
    }
  });
  return res;
}

/** Protokoll der letzten Veroeffentlichungen (fuer GET /api/cms-relink). */
export async function protokolliere(strapi: any, eintrag: Record<string, unknown>) {
  try {
    const store = strapi.store(STORE);
    const alt = ((await store.get({ key: PROTOKOLL_KEY })) as any[]) ?? [];
    const neu = [{ ts: new Date().toISOString(), ...eintrag }, ...alt].slice(0, PROTOKOLL_MAX);
    await store.set({ key: PROTOKOLL_KEY, value: neu });
  } catch (err) {
    strapi.log.error(`${LOG} Protokoll nicht geschrieben: ${err}`);
  }
}

export async function leseProtokoll(strapi: any) {
  return ((await strapi.store(STORE).get({ key: PROTOKOLL_KEY })) as any[]) ?? [];
}

// ---------------------------------------------------------------------------
// 2. Reparatur aus den Entwuerfen
// ---------------------------------------------------------------------------

type Eltern = { uid: string; table: string; entityCol: string; cmpCol: string; istTyp: boolean };
type Schritt = { table: string; entityCol: string; cmpCol: string; field: string; order: unknown; type: string };

/** Je Komponenten-uid: die Tabellen, in denen sie als Komponente haengen kann. */
function elternJeKomponente(strapi: any): Map<string, Eltern[]> {
  const out = new Map<string, Eltern[]>();
  const models = [
    ...Object.values<any>(strapi.contentTypes).map((m) => ({ m, istTyp: true })),
    ...Object.values<any>(strapi.components).map((m) => ({ m, istTyp: false })),
  ];
  for (const { m, istTyp } of models) {
    const meta = strapi.db.metadata.get(m.uid);
    for (const [name, attr] of Object.entries<any>(m.attributes ?? {})) {
      let kinder: string[] = [];
      if (attr.type === "component") kinder = [attr.component];
      else if (attr.type === "dynamiczone") kinder = attr.components ?? [];
      else continue;
      const jt = meta?.attributes?.[name]?.joinTable;
      const cmpCol = jt?.inverseJoinColumn?.name ?? jt?.morphColumn?.idColumn?.name;
      if (!jt || !cmpCol) continue;
      const e: Eltern = { uid: m.uid, table: jt.name, entityCol: jt.joinColumn.name, cmpCol, istTyp };
      for (const k of kinder) {
        const list = out.get(k) ?? [];
        if (!list.some((x) => x.table === e.table)) list.push(e);
        out.set(k, list);
      }
    }
  }
  return out;
}

export type RelinkOptions = {
  dryRun?: boolean;
  locales?: string[];
  uids?: string[];
  documentIds?: string[];
};

export type RelinkResult = {
  dryRun: boolean;
  locales: string[];
  ergaenzt: number;
  vorhanden: number;
  nichtVerloren: number;
  ohneLive: number;
  uebersprungen: number;
  verwaist: number;
  fehler: number;
  liste: string[];
  hinweise: string[];
};

export async function relinkFromDrafts(strapi: any, opts: RelinkOptions = {}): Promise<RelinkResult> {
  const dryRun = opts.dryRun !== false;
  const locales = opts.locales?.length ? opts.locales : ["de"];
  const r: RelinkResult = {
    dryRun,
    locales,
    ergaenzt: 0,
    vorhanden: 0,
    nichtVerloren: 0,
    ohneLive: 0,
    uebersprungen: 0,
    verwaist: 0,
    fehler: 0,
    liste: [],
    hinweise: [],
  };
  const notiere = (arr: string[], s: string) => {
    if (arr.length < 3000) arr.push(s);
  };
  const eltern = elternJeKomponente(strapi);

  const existCache = new Map<string, boolean>();
  /** Gibt es die Zeile (Eintrag oder Komponente) noch? */
  async function existiert(uid: string, id: number): Promise<boolean> {
    const key = `${uid}#${id}`;
    if (existCache.has(key)) return existCache.get(key)!;
    const table = strapi.db.metadata.get(uid)?.tableName;
    const ja = table ? Boolean(await q(strapi, null, table).where({ id }).first("id")) : false;
    existCache.set(key, ja);
    return ja;
  }

  const hochCache = new Map<string, { uid: string; id: number; pfad: Schritt[] } | null>();
  async function hoch(type: string, id: number, tiefe = 0): Promise<{ uid: string; id: number; pfad: Schritt[] } | null> {
    const key = `${type}#${id}`;
    if (hochCache.has(key)) return hochCache.get(key)!;
    let erg: { uid: string; id: number; pfad: Schritt[] } | null = null;
    if (tiefe <= 8) {
      // Alle Eltern-Zeilen pruefen: Auf Produktion liegen verwaiste Zeilen
      // (Eltern geloescht, Zeile geblieben). Nur ein existierender Elternteil zaehlt.
      suche: for (const e of eltern.get(type) ?? []) {
        const rows = await q(strapi, null, e.table).where({ [e.cmpCol]: id, component_type: type });
        for (const row of rows) {
          const parentId = Number(row[e.entityCol]);
          const s: Schritt = { table: e.table, entityCol: e.entityCol, cmpCol: e.cmpCol, field: row.field, order: row.order, type };
          if (e.istTyp) {
            if (!(await existiert(e.uid, parentId))) continue;
            erg = { uid: e.uid, id: parentId, pfad: [s] };
            break suche;
          }
          if (!(await existiert(e.uid, parentId))) continue;
          const w = await hoch(e.uid, parentId, tiefe + 1);
          if (w) {
            erg = { ...w, pfad: [...w.pfad, s] };
            break suche;
          }
        }
      }
    }
    hochCache.set(key, erg);
    return erg;
  }

  const wurzelCache = new Map<string, { entwurf: any; live: any } | null>();
  async function wurzel(uid: string, id: number) {
    const key = `${uid}#${id}`;
    if (wurzelCache.has(key)) return wurzelCache.get(key)!;
    let erg: { entwurf: any; live: any } | null = null;
    const entwurf = await strapi.db.query(uid).findOne({
      where: { id },
      select: ["id", "documentId", "locale", "publishedAt"],
    });
    if (entwurf && !entwurf.publishedAt && hasDraftAndPublish(strapi, uid)) {
      const where: Record<string, unknown> = { documentId: entwurf.documentId, publishedAt: { $ne: null } };
      if (entwurf.locale) where.locale = entwurf.locale;
      const live = await strapi.db.query(uid).findOne({ where, select: ["id", "documentId", "locale", "publishedAt"] });
      erg = { entwurf, live };
    }
    wurzelCache.set(key, erg);
    return erg;
  }

  const ziele = Object.values<any>(strapi.contentTypes)
    .map((ct) => ct.uid as string)
    .filter((uid) => hasDraftAndPublish(strapi, uid))
    .filter((uid) => !opts.uids?.length || opts.uids.includes(uid));

  for (const zielUid of ziele) {
    const rels = incomingRelations(strapi, zielUid);
    if (!rels.length) continue;

    const where: Record<string, unknown> = { locale: { $in: locales } };
    if (opts.documentIds?.length) where.documentId = { $in: opts.documentIds };
    const versionen = await strapi.db.query(zielUid).findMany({
      where,
      select: ["id", "documentId", "locale", "publishedAt"],
    });
    const liveVon = new Map<string, any>();
    for (const v of versionen) if (v.publishedAt) liveVon.set(`${v.documentId}|${v.locale}`, v);
    // Entwurf-id des Ziels -> Live-Fassung des Ziels
    const paare = new Map<number, any>();
    for (const d of versionen) {
      if (d.publishedAt) continue;
      const live = liveVon.get(`${d.documentId}|${d.locale}`);
      if (live) paare.set(Number(d.id), live);
    }
    if (!paare.size) continue;
    const entwurfIds = [...paare.keys()];

    for (const rel of rels) {
      const zeilen: any[] = [];
      for (let i = 0; i < entwurfIds.length; i += 500) {
        zeilen.push(...(await q(strapi, null, rel.table).select("*").whereIn(rel.targetCol, entwurfIds.slice(i, i + 500))));
      }
      for (const zeile of zeilen) {
        const zielLive = paare.get(Number(zeile[rel.targetCol]));
        const wo = `${rel.sourceUid}.${rel.attr}#${zeile[rel.sourceCol]} -> ${zielUid} ${zielLive?.documentId}`;
        try {
          const w = rel.isComponent
            ? await hoch(rel.sourceUid, Number(zeile[rel.sourceCol]))
            : { uid: rel.sourceUid, id: Number(zeile[rel.sourceCol]), pfad: [] as Schritt[] };
          if (!w) {
            r.uebersprungen += 1;
            notiere(r.hinweise, `${wo}: kein Eintrag gefunden`);
            continue;
          }
          const v = await wurzel(w.uid, w.id);
          if (!v) continue; // Quelle ist keine Entwurfsfassung mit Entwurf/Live (z.B. ohne D&P)
          if (!locales.includes(String(v.entwurf.locale ?? ""))) continue;
          if (!v.live) {
            r.ohneLive += 1;
            continue;
          }
          // Verlustmuster: Ziel wurde NACH der Live-Fassung der Quelle veroeffentlicht.
          // Sonst ist der Verweis eine noch nicht veroeffentlichte Entwurfsaenderung.
          if (new Date(zielLive.publishedAt).getTime() <= new Date(v.live.publishedAt).getTime()) {
            r.nichtVerloren += 1;
            continue;
          }

          // Dieselbe Stelle in der Live-Fassung suchen.
          let liveId: number | null = Number(v.live.id);
          for (const s of w.pfad) {
            const t = await q(strapi, null, s.table)
              .where({ [s.entityCol]: liveId, field: s.field, component_type: s.type, order: s.order })
              .first();
            liveId = t ? Number(t[s.cmpCol]) : null;
            if (liveId === null) break;
          }
          if (liveId === null) {
            r.uebersprungen += 1;
            notiere(r.hinweise, `${wo}: Stelle live nicht vorhanden`);
            continue;
          }

          const liveZeilen = await q(strapi, null, rel.table).where({ [rel.sourceCol]: liveId });
          if (liveZeilen.some((b: any) => Number(b[rel.targetCol]) === Number(zielLive.id))) {
            r.vorhanden += 1;
            continue;
          }
          let belegt = false;
          for (const b of liveZeilen) if (await existiert(zielUid, Number(b[rel.targetCol]))) belegt = true;
          if (isToOne(rel) && belegt) {
            r.uebersprungen += 1;
            notiere(r.hinweise, `${wo}: Einzelverweis live anders belegt`);
            continue;
          }
          // Passt die Live-Stelle zum Entwurf? Alles, was live schon verlinkt ist,
          // muss auch im Entwurf an dieser Stelle stehen. Sonst ist es eine andere Stelle.
          const entwurfZeilen = await q(strapi, null, rel.table).where({ [rel.sourceCol]: zeile[rel.sourceCol] });
          const erwartet = new Set<number>();
          for (const e of entwurfZeilen) {
            const t = Number(e[rel.targetCol]);
            erwartet.add(t);
            const p = paare.get(t);
            if (p) erwartet.add(Number(p.id));
          }
          // Verwaiste Live-Zeilen (Ziel existiert nicht mehr) zaehlen nicht.
          const fremd: any[] = [];
          for (const b of liveZeilen) {
            const t = Number(b[rel.targetCol]);
            if (erwartet.has(t)) continue;
            if (!(await existiert(zielUid, t))) {
              r.verwaist += 1;
              continue;
            }
            fremd.push(b);
          }
          if (fremd.length) {
            r.uebersprungen += 1;
            notiere(r.hinweise, `${wo}: Live-Stelle passt nicht zum Entwurf`);
            continue;
          }

          const ziel = `${w.uid} ${v.entwurf.documentId} ${v.entwurf.locale ?? ""} ${rel.attr}${w.pfad.length ? " (" + w.pfad.map((s) => s.type + "#" + s.order).join(" > ") + ")" : ""} -> ${zielUid} ${zielLive.documentId}`;
          if (!dryRun) {
            const { id: _id, ...rest } = zeile;
            await q(strapi, null, rel.table).insert({ ...rest, [rel.sourceCol]: liveId, [rel.targetCol]: Number(zielLive.id) });
          }
          r.ergaenzt += 1;
          notiere(r.liste, ziel);
        } catch (err) {
          r.fehler += 1;
          notiere(r.hinweise, `${wo}: Fehler ${err}`);
        }
      }
    }
  }
  return r;
}
