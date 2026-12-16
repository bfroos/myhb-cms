/**
 * Einmalig: verlorene Verweise auf neu veroeffentlichte Behandlungsseiten
 * wiederherstellen (16.12.2026).
 *
 * Beim Veroeffentlichen per REST (PUT ?status=published) gingen die Verweise
 * anderer LIVE-Eintraege auf die alte Live-Fassung verloren ("Verwandte
 * Behandlungen", Standort-Sondertexte, Arzt-Schwerpunkte, Knoepfe). In den
 * Entwuerfen sind sie erhalten. Erneutes Veroeffentlichen hilft nicht, weil
 * die Seiten gegenseitig aufeinander verweisen.
 *
 * Der Schritt liest die Verweise der ENTWUERFE auf die Zielseiten, sucht die
 * passende Stelle in der Live-Fassung (gleicher Eintrag, gleiche Sprache,
 * gleicher Komponentenpfad) und traegt den Verweis dort nach, wenn er fehlt.
 * Es wird nur ergaenzt: nichts geloescht, kein Text geaendert, nichts
 * veroeffentlicht.
 *
 * Laeuft genau einmal (Marke im Core-Store), 30 s nach dem Start.
 */
const STORE_KEY = "verweise-reparieren-2026-12-16";
const LOG = "[verweise]";

export const ZIELE: { uid: string; documentIds: string[]; locales: string[] }[] = [
  {
    uid: "api::treatment-page.treatment-page",
    documentIds: [
      "muwjrj686rpwuw04ytk4nfq7", // Baby Botox
      "mufhjl9lqy4cplj2nxo2prk5", // Zornesfalte
      "mhcr3dazfpuwzml379ezagu1", // Erdbeerkinn
      "ssbxn7hebunhb3osgrxvcsgw", // Halsfalten (Platysma)
      "l3cpzzbiri6d7k3xrp7l5lzc", // Bunny Lines
      "mdcunstf3y45j5buynvvmhz0", // Stirnfalte
      "vttv8h45szrwzu3osqfuwdx6", // Migraene
      "h9yn39pqhrbc3ew9mfefoq25", // Gummy Smile
      "luv0l774733qoifhedj88x7i", // Hyperhidrose
    ],
    locales: ["de", "en"],
  },
  {
    uid: "api::product.product",
    documentIds: ["wm0qjzyxs9bklngprvkvp851"], // Botox
    locales: ["de", "en"],
  },
];

type Schritt = { table: string; entityCol: string; cmpCol: string; field: string; order: unknown; type: string };

/** Alle Tabellen, ueber die ein Eintrag oder eine Komponente Komponenten enthaelt. */
function elternTabellen(strapi: any) {
  const out = new Map<string, { uid: string; table: string; entityCol: string; cmpCol: string; istTyp: boolean }>();
  const modelle = [
    ...Object.values<any>(strapi.contentTypes).map((m) => ({ m, istTyp: true })),
    ...Object.values<any>(strapi.components).map((m) => ({ m, istTyp: false })),
  ];
  for (const { m, istTyp } of modelle) {
    const meta = strapi.db.metadata.get(m.uid);
    for (const [name, attr] of Object.entries<any>(m.attributes)) {
      if (attr.type !== "component" && attr.type !== "dynamiczone") continue;
      const jt = meta.attributes[name]?.joinTable;
      const cmpCol = jt?.inverseJoinColumn?.name ?? jt?.morphColumn?.idColumn?.name;
      if (!jt || !cmpCol) continue;
      out.set(jt.name, { uid: m.uid, table: jt.name, entityCol: jt.joinColumn.name, cmpCol, istTyp });
    }
  }
  return [...out.values()];
}

export async function verweiseReparieren(strapi: any, ziele = ZIELE) {
  const knex = strapi.db.connection;
  const eltern = elternTabellen(strapi);
  const ergebnis = { ergaenzt: [] as string[], vorhanden: 0, ohneLive: 0, uebersprungen: [] as string[], fehler: [] as string[] };

  /** Von einer Komponente des Entwurfs hoch bis zum Eintrag. */
  async function hoch(type: string, id: number, tiefe = 0): Promise<{ uid: string; id: number; pfad: Schritt[] } | null> {
    if (tiefe > 8) return null;
    for (const e of eltern) {
      const row = await knex(e.table).where({ [e.cmpCol]: id, component_type: type }).first();
      if (!row) continue;
      const schritt: Schritt = { table: e.table, entityCol: e.entityCol, cmpCol: e.cmpCol, field: row.field, order: row.order, type };
      if (e.istTyp) return { uid: e.uid, id: row[e.entityCol], pfad: [schritt] };
      const weiter = await hoch(e.uid, row[e.entityCol], tiefe + 1);
      return weiter ? { ...weiter, pfad: [...weiter.pfad, schritt] } : null;
    }
    return null;
  }

  async function liveZu(uid: string, entwurfId: number) {
    const entwurf = await strapi.db.query(uid).findOne({ where: { id: entwurfId } });
    if (!entwurf || entwurf.publishedAt) return null; // nur von Entwuerfen ausgehen
    const where: Record<string, unknown> = { documentId: entwurf.documentId, publishedAt: { $ne: null } };
    if (entwurf.locale) where.locale = entwurf.locale;
    const live = await strapi.db.query(uid).findOne({ where });
    return { entwurf, live };
  }

  for (const ziel of ziele) {
    const versionen = await strapi.db.query(ziel.uid).findMany({
      where: { documentId: { $in: ziel.documentIds }, locale: { $in: ziel.locales } },
    });
    const paare = new Map<number, number>(); // Entwurf-id -> Live-id
    for (const d of versionen.filter((v: any) => !v.publishedAt)) {
      const live = versionen.find((v: any) => v.publishedAt && v.documentId === d.documentId && v.locale === d.locale);
      if (live) paare.set(Number(d.id), Number(live.id));
    }
    if (!paare.size) continue;

    for (const model of [...Object.values<any>(strapi.contentTypes), ...Object.values<any>(strapi.components)]) {
      const istTyp = Boolean(strapi.contentTypes[model.uid]);
      if (istTyp && !model.options?.draftAndPublish) continue;
      for (const [name, attr] of Object.entries<any>(strapi.db.metadata.get(model.uid).attributes)) {
        if (attr.type !== "relation" || attr.target !== ziel.uid || attr.inversedBy || attr.mappedBy || !attr.joinTable?.inverseJoinColumn) continue;
        const { name: table } = attr.joinTable;
        const quelle = attr.joinTable.joinColumn.name;
        const zielCol = attr.joinTable.inverseJoinColumn.name;
        const zeilen = await knex(table).whereIn(zielCol, [...paare.keys()]);

        for (const zeile of zeilen) {
          const wo = `${model.uid}.${name}#${zeile[quelle]}`;
          try {
            const wurzel = istTyp
              ? { uid: model.uid as string, id: zeile[quelle] as number, pfad: [] as Schritt[] }
              : await hoch(model.uid, zeile[quelle]);
            if (!wurzel) { ergebnis.uebersprungen.push(`${wo}: kein Eintrag gefunden`); continue; }
            const v = await liveZu(wurzel.uid, wurzel.id);
            if (!v?.live) { ergebnis.ohneLive += 1; continue; }

            // Denselben Komponentenpfad in der Live-Fassung hinuntergehen.
            let id: number | null = Number(v.live.id);
            for (const s of wurzel.pfad) {
              const treffer: any = await knex(s.table)
                .where({ [s.entityCol]: id, field: s.field, component_type: s.type, order: s.order })
                .first();
              id = treffer ? Number(treffer[s.cmpCol]) : null;
              if (id === null) break;
            }
            if (id === null) { ergebnis.uebersprungen.push(`${wo}: Stelle live nicht vorhanden`); continue; }

            const liveZiel = paare.get(Number(zeile[zielCol]))!;
            const bestand = await knex(table).where({ [quelle]: id });
            if (bestand.some((b: any) => Number(b[zielCol]) === liveZiel)) { ergebnis.vorhanden += 1; continue; }
            // Einzelverweis zeigt live inzwischen bewusst woandershin: nicht anfassen.
            if (/ToOne$/.test(attr.relation) && bestand.length) { ergebnis.uebersprungen.push(`${wo}: live anders belegt`); continue; }

            const { id: _id, ...rest } = zeile;
            await knex(table).insert({ ...rest, [quelle]: id, [zielCol]: liveZiel });
            ergebnis.ergaenzt.push(`${wurzel.uid} ${v.entwurf.documentId} ${v.entwurf.locale ?? ""} ${name} -> ${liveZiel}`);
          } catch (err) {
            ergebnis.fehler.push(`${wo}: ${err}`);
          }
        }
      }
    }
  }
  return ergebnis;
}

export function scheduleVerweise(strapi: any): void {
  setTimeout(async () => {
    const store = strapi.store({ type: "plugin", name: "myhb-oneshot" });
    try {
      if (await store.get({ key: STORE_KEY })) return;
      await store.set({ key: STORE_KEY, value: { status: "laeuft", start: new Date().toISOString() } });
      const r = await verweiseReparieren(strapi);
      await store.set({ key: STORE_KEY, value: { status: "fertig", ende: new Date().toISOString(), ...r } });
      strapi.log.info(`${LOG} fertig: ${JSON.stringify(r)}`);
    } catch (err) {
      strapi.log.error(`${LOG} abgebrochen: ${err}`);
    }
  }, 30_000);
}
