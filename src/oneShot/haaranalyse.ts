/**
 * Einmalig: Kostenlose Haaranalyse ohne "unsere Aerztinnen und Aerzte beurteilen"
 * (Abmahnung F 10 0023/26: keine kostenlose aerztliche Leistung bewerben,
 * Anweisung Benjamin 01.12.2026). Auf den Standortseiten Berlin, Duesseldorf,
 * Leipzig und Koeln steht "... Haaranalyse in X beurteilen [Link: unsere
 * Aerztinnen und Aerzte] Dein Haarbild ...". Der Link wird herausgeloest, der
 * Satz heisst danach "... beurteilen wir Dein Haarbild ...".
 * Nur Blocks-Felder, Entwurf und Live gleich, nichts veroeffentlicht, genau einmal.
 */
const STORE_KEY = "haaranalyse-ohne-aerzte-2026-12-01";
const LOG = "[haaranalyse-ohne-aerzte]";
const SEITE = 500;

let zaehler = 0;

export function fixChildren(children: any[]): any[] {
  const src = [...children];
  const out: any[] = [];
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    const next = src[i + 1];
    const linkText =
      next?.type === "link" && Array.isArray(next.children)
        ? next.children.map((x: any) => x?.text ?? "").join("")
        : "";
    if (
      c?.type === "text" &&
      typeof c.text === "string" &&
      /Haaranalyse[^.]*beurteilen $/.test(c.text) &&
      /^unsere Ärztinnen und Ärzte\s*$/.test(linkText)
    ) {
      out.push({ ...c, text: c.text + "wir" });
      const after = src[i + 2];
      if (after?.type === "text" && typeof after.text === "string" && !after.text.startsWith(" ")) {
        src[i + 2] = { ...after, text: " " + after.text };
      }
      i += 1; // Link ueberspringen
      zaehler += 1;
      continue;
    }
    out.push(Array.isArray(c?.children) ? { ...c, children: fixChildren(c.children) } : c);
  }
  return out;
}

export async function runHaaranalyse(strapi: any): Promise<void> {
  const store = strapi.store({ type: "plugin", name: "myhb-oneshot" });
  if (await store.get({ key: STORE_KEY })) return;
  await store.set({ key: STORE_KEY, value: { status: "laeuft" } });
  const result = { zeilen: 0, fehler: [] as string[] };
  const ziele: Array<{ uid: string; felder: string[] }> = [];
  const add = (uid: string, attrs: any) => {
    const felder = Object.entries<any>(attrs ?? {})
      .filter(([, a]) => a.type === "blocks")
      .map(([k]) => k);
    if (felder.length) ziele.push({ uid, felder });
  };
  for (const [uid, c] of Object.entries<any>(strapi.components ?? {})) add(uid, c.attributes);
  for (const [uid, c] of Object.entries<any>(strapi.contentTypes ?? {})) {
    if (uid.startsWith("api::") && uid !== "api::review.review") add(uid, c.attributes);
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
            if (!Array.isArray(alt) || !JSON.stringify(alt).includes("unsere Ärztinnen und Ärzte")) continue;
            const vorher = zaehler;
            const neu = fixChildren(alt);
            if (zaehler > vorher) data[f] = neu;
          }
          if (Object.keys(data).length) {
            await q.update({ where: { id: row.id }, data });
            result.zeilen += 1;
          }
        }
        if (rows.length < SEITE) break;
      }
    } catch (err) {
      result.fehler.push(`${uid}: ${err}`);
    }
  }
  await store.set({ key: STORE_KEY, value: { status: "fertig", treffer: zaehler, ...result } });
  strapi.log.info(`${LOG} fertig: ${JSON.stringify({ treffer: zaehler, ...result })}`);
}

export function scheduleHaaranalyse(strapi: any): void {
  setTimeout(() => {
    runHaaranalyse(strapi).catch((err) => strapi.log.error(`${LOG} abgebrochen: ${err}`));
  }, 30_000);
}
