import {
  isTreatmentPageUid,
  syncDraftPathKeysForDocument,
  syncPathKeysForDocument,
  cascadeUpdateDescendants,
} from "./utils/treatmentPagePathUtils";
import { runAsInternalTreatmentPageOp } from "./utils/treatmentPageDeleteGuard";
import { scheduleNeuuebersetzung } from "./oneShot/neuuebersetzung";
import {
  hasDraftAndPublish,
  protokolliere,
  restoreIncoming,
  snapshotIncoming,
} from "./utils/unidirectionalRelink";

// ============================================================================
// Helper Functions
// ============================================================================

function isObject(value: unknown): value is Record<string, any> {
  return typeof value === "object" && value !== null;
}

// Temporary kill switch for pathKey workflow (for debugging / A-B tests).
const ENABLE_PATHKEY_WORKFLOW = true;

// ----------------------------------------------------------------------------
// Audit-Log Konfiguration
//
// Es werden nur die relevanten, risikobehafteten Content-Types protokolliert
// (bewusst NICHT alle, um Rauschen/Volumen zu vermeiden). find/search wird
// NICHT geloggt.
// ----------------------------------------------------------------------------
const AUDITED_UIDS = new Set<string>([
  "api::treatment-page.treatment-page",
  "api::treatment-ads-page.treatment-ads-page",
]);
const AUDITED_ACTIONS = new Set<string>([
  "create",
  "update",
  "delete",
  "publish",
  "unpublish",
]);
const AUDIT_LOG_UID = "api::audit-log.audit-log";

// ============================================================================
// Component Sanitization Functions
// ============================================================================

function sanitizeSharedButton(component: any) {
  if (!isObject(component)) return;

  const RELATION_KEYS = ["page", "treatment", "location", "product"] as const;
  // `target` was renamed to `method` in shared.button
  const method = component.method ?? component.target;
  const hasAnyRelation = RELATION_KEYS.some((k) => Boolean(component[k]));

  if (method === "action") {
    // Action: keep only `action`, clear all link-ish fields
    component.url = null;
    component.anchor = null;
    component.targetType = null;
    component.singleType = null;
    component.collection = null;
    for (const key of RELATION_KEYS) {
      component[key] = null;
    }
    // Keep booleans consistent (required fields in schema)
    component.openInNewWindow = false;
    component.noFollow = false;
    return;
  }

  if (method === "external-link") {
    // External: action must not be persisted
    component.action = null;
    // External: keep url/anchor, clear internal link fields/relations
    component.targetType = null;
    component.singleType = null;
    component.collection = null;
    for (const key of RELATION_KEYS) {
      component[key] = null;
    }
    return;
  }

  if (method === "internal-link") {
    // Internal: action must not be persisted
    component.action = null;
    // Internal: clear url, keep anchor (useful for in-page anchors), keep only selected relation
    component.url = null;

    let targetType =
      typeof component.targetType === "string"
        ? component.targetType
        : undefined;
    const singleType =
      typeof component.singleType === "string"
        ? component.singleType
        : undefined;
    const collection =
      typeof component.collection === "string"
        ? component.collection
        : undefined;

    // Backward-compatible inference for older records (before targetType existed)
    if (!targetType) {
      if (singleType) {
        targetType = "single-type";
      } else if (collection || hasAnyRelation) {
        targetType = "collection";
      } else {
        // Default aligns with schema default
        targetType = "collection";
      }
    }

    component.targetType = targetType;

    if (targetType === "single-type") {
      // Single type: keep only `singleType`, clear all relations + collection
      component.collection = null;
      for (const key of RELATION_KEYS) {
        component[key] = null;
      }
      return;
    }

    // Collection target: clear singleType and keep only selected relation
    component.singleType = null;
    for (const key of RELATION_KEYS) {
      if (collection !== key) {
        component[key] = null;
      }
    }
  }
}

function sanitizeHighlightsStrip(component: any) {
  if (!isObject(component)) return;

  const type = component.type;
  if (type === "numbers") {
    component.iconItems = [];
  } else if (type === "icons") {
    component.numberItems = [];
  } else {
    component.iconItems = [];
    component.numberItems = [];
  }
}

function sanitizeBlogImage(component: any) {
  if (!isObject(component)) return;

  if (!component.fixedImageAspectRatio) {
    component.imageJustify = null;
  }
}

function sanitizeMediaCard(component: any) {
  if (!isObject(component)) return;

  // captionTitle and captionDescription are only visible when mediaCaption === true
  if (!component.mediaCaption) {
    component.captionTitle = null;
    component.captionDescription = null;
  }

  // contentAlignment is only visible when fixedImageAspectRatio === true
  if (!component.fixedImageAspectRatio) {
    component.contentAlignment = null;
  }
}

function sanitizeTreatmentPlanStep(component: any) {
  if (!isObject(component)) return;

  const type = component.type;

  if (type === "step") {
    // Only step type shows: week, description, treatments
    component.followUpPlanText = null;
    component.endOfPlanText = null;
  } else if (type === "follow-up-plan") {
    // Only follow-up-plan shows: followUpPlanText
    component.week = null;
    component.description = null;
    component.treatments = null;
    component.endOfPlanText = null;
  } else if (type === "end-of-plan") {
    // Only end-of-plan shows: endOfPlanText
    component.week = null;
    component.description = null;
    component.treatments = null;
    component.followUpPlanText = null;
  } else {
    // Fallback: clear all conditional fields if type is invalid
    component.week = null;
    component.description = null;
    component.treatments = null;
    component.followUpPlanText = null;
    component.endOfPlanText = null;
  }
}

// ============================================================================
// Component Sanitization Registry
// ============================================================================

/**
 * Registry mapping component UIDs to their sanitization functions.
 * Add new sanitization functions here by adding an entry to this object.
 */
const COMPONENT_SANITIZERS: Record<string, (component: any) => void> = {
  "shared.button": sanitizeSharedButton,
  "blocks.highlights-strip": sanitizeHighlightsStrip,
  "blog.image": sanitizeBlogImage,
  "blocks.media-card": sanitizeMediaCard,
  "treatment-plan.treatment-plan-step": sanitizeTreatmentPlanStep,
  // Add more component sanitizers here as needed:
  // "blocks.my-component": sanitizeMyComponent,
};

// ============================================================================
// Sanitization Logic
// ============================================================================

/**
 * Sanitizes a component if a sanitizer exists for its UID.
 */
function sanitizeComponent(component: any, componentUid: string) {
  const sanitizer = COMPONENT_SANITIZERS[componentUid];
  if (sanitizer && isObject(component)) {
    sanitizer(component);
  }
}

/**
 * Recursively sanitizes all components in a data structure.
 * This function finds all components (including in dynamic zones) and sanitizes them.
 */
function sanitizeDataRecursive(data: any) {
  if (!isObject(data)) return;

  const sanitizeRecursive = (obj: any) => {
    if (!isObject(obj)) return;

    // Check if this is a component in a dynamic zone
    if (typeof obj.__component === "string") {
      sanitizeComponent(obj, obj.__component);
    }

    // Recursively check all properties
    for (const [key, value] of Object.entries(obj)) {
      if (key === "__component") continue;

      if (Array.isArray(value)) {
        value.forEach((item) => {
          if (isObject(item)) {
            sanitizeRecursive(item);
          }
        });
      } else if (isObject(value)) {
        sanitizeRecursive(value);
      }
    }
  };

  sanitizeRecursive(data);
}

// ============================================================================
// Audit-Log Helper
// ============================================================================

/**
 * Ermittelt den aktuellen Actor (Admin-User oder API-Token) aus dem
 * Request-Context. In der Document-Service-Middleware ist der User nicht
 * direkt verfuegbar, deshalb ueber strapi.requestContext.get().
 */
function resolveActor(strapi: any): {
  actorType: string;
  actorId: string;
  actorLabel: string;
} {
  try {
    const ctx = strapi?.requestContext?.get?.();
    const state = ctx?.state;
    const user = state?.user;
    const auth = state?.auth;

    if (user) {
      const label =
        [user.firstname, user.lastname].filter(Boolean).join(" ") ||
        user.email ||
        String(user.id ?? "");
      return {
        actorType: "admin-user",
        actorId: String(user.id ?? ""),
        actorLabel: label,
      };
    }

    if (auth?.credentials) {
      const strategy = auth?.strategy?.name ?? "token";
      return {
        actorType: strategy,
        actorId: String(auth.credentials.id ?? ""),
        actorLabel: String(auth.credentials.name ?? ""),
      };
    }
  } catch {
    // ignore – Actor-Ermittlung darf nie die eigentliche Operation stoeren
  }
  return { actorType: "unknown", actorId: "", actorLabel: "" };
}

// ============================================================================
// Strapi Lifecycle Hooks
// ============================================================================

export default {
  /**
   * An asynchronous register function that runs before
   * your application is initialized.
   *
   * This gives you an opportunity to extend code.
   */
  register({ strapi }: any) {
    if (strapi.documents && typeof strapi.documents.use === "function") {
      // -----------------------------------------------------------------------
      // Middleware 0: Audit-Log (AEUSSERSTE Middleware)
      //
      // Protokolliert schreibende Aktionen auf treatment-page &
      // treatment-ads-page in die audit-log-Collection. Bewusst als erste
      // (= aeusserste) Middleware registriert, damit auch vom Delete-Guard
      // (Middleware 3) BLOCKIERTE Loeschversuche erfasst werden
      // (outcome="blocked-or-error"). Logging ist best-effort und bricht die
      // eigentliche Operation niemals ab.
      // -----------------------------------------------------------------------
      strapi.documents.use(async (context: any, next: any) => {
        const { uid, action, params } = context;

        if (
          typeof uid !== "string" ||
          !AUDITED_UIDS.has(uid) ||
          !AUDITED_ACTIONS.has(action)
        ) {
          return next();
        }

        const actor = resolveActor(strapi);
        const documentId: string =
          params?.documentId ?? params?.data?.documentId ?? "";
        const entryLocale: string =
          typeof params?.locale === "string" ? params.locale : "";

        const baseEntry = {
          action,
          contentType: uid,
          entryDocumentId: String(documentId || ""),
          entryLocale,
          actorType: actor.actorType,
          actorId: actor.actorId,
          actorLabel: actor.actorLabel,
          occurredAt: new Date().toISOString(),
        };

        const writeAudit = (extra: Record<string, unknown>) => {
          // Fire-and-forget: ein Fehler beim Logging darf die Operation nie stoeren.
          try {
            void strapi
              .documents(AUDIT_LOG_UID)
              .create({ data: { ...baseEntry, ...extra } })
              .catch((err: any) => {
                strapi.log.error(
                  "[audit-log] Schreiben fehlgeschlagen: " + err
                );
              });
          } catch (err) {
            strapi.log.error("[audit-log] Schreiben fehlgeschlagen: " + err);
          }
        };

        try {
          const result = await next();
          writeAudit({ outcome: "ok" });
          return result;
        } catch (err: any) {
          writeAudit({
            outcome: "blocked-or-error",
            detail: String(err?.message ?? err).slice(0, 500),
          });
          throw err;
        }
      });

      // -----------------------------------------------------------------------
      // Middleware 0b: Einseitige Verweise beim Veroeffentlichen erhalten
      //
      // Wird X neu veroeffentlicht, entsteht eine neue Live-Zeile. Verweise
      // anderer Live-Eintraege auf X (Teaser, FAQ-Bloecke, Verwandte
      // Behandlungen, Arzt-Schwerpunkte ...) muessen auf die neue Zeile
      // umgehaengt werden. Auf Produktion verlor der Strapi-Kern sie
      // (18.12.2026: 202 von 202 Faellen). Hier: vorher merken, nachher jede
      // fehlende Zeile ergaenzen und protokollieren. Ergaenzt nur.
      // Greift bei publish und bei update mit status=published (REST-PUT).
      // Details: src/utils/unidirectionalRelink.ts
      // -----------------------------------------------------------------------
      strapi.documents.use(async (context: any, next: any) => {
        const { uid, action, params } = context;
        const istVeroeffentlichen =
          action === "publish" ||
          (action === "update" && params?.status === "published");
        const documentId: string | undefined = params?.documentId;
        if (
          !istVeroeffentlichen ||
          typeof uid !== "string" ||
          !documentId ||
          !hasDraftAndPublish(strapi, uid)
        ) {
          return next();
        }

        let snap: Awaited<ReturnType<typeof snapshotIncoming>> = null;
        try {
          snap = await snapshotIncoming(strapi, uid, documentId);
        } catch (err) {
          strapi.log.error(`[verweise] Vorher-Stand fehlgeschlagen ${uid} ${documentId}: ${err}`);
        }

        const result = await next();

        if (snap && snap.rows.length) {
          try {
            const r = await restoreIncoming(strapi, snap);
            const zeile = `${action} ${uid} ${documentId} locale=${params?.locale ?? "-"}: ` +
              `vorher ${r.vorher}, fehlend ${r.fehlend}, ergaenzt ${r.ergaenzt}, uebersprungen ${r.uebersprungen}`;
            if (r.fehlend) strapi.log.warn(`[verweise] ${zeile}`);
            else strapi.log.info(`[verweise] ${zeile}`);
            await protokolliere(strapi, {
              action,
              uid,
              documentId,
              locale: params?.locale ?? null,
              ...r,
            });
          } catch (err) {
            strapi.log.error(`[verweise] Nachziehen fehlgeschlagen ${uid} ${documentId}: ${err}`);
          }
        }
        return result;
      });

      // -----------------------------------------------------------------------
      // Middleware 1: Component sanitization on create / update
      // -----------------------------------------------------------------------
      strapi.documents.use(async (context: any, next: any) => {
        const { uid, action, params } = context;

        // Only process API content types for create/update operations
        if (
          typeof uid === "string" &&
          uid.startsWith("api::") &&
          (action === "create" || action === "update")
        ) {
          const data = params?.data;
          if (data) {
            sanitizeDataRecursive(data);
          }
        }

        return next();
      });

      // -----------------------------------------------------------------------
      // Middleware 2: pathKey / ancestorSlugs cascade on publish
      //
      // Re-entry guard: when we republish children during the cascade we must
      // not re-enter this middleware for those documents, otherwise we'd loop
      // infinitely.  We track document IDs that are currently being processed
      // in a module-level Set so it survives across middleware invocations.
      // -----------------------------------------------------------------------
      const pathKeySyncInProgress = new Set<string>();

      strapi.documents.use(async (context: any, next: any) => {
        if (!ENABLE_PATHKEY_WORKFLOW) {
          return next();
        }

        const { uid, action, params } = context;

        if (
          action !== "publish" ||
          typeof uid !== "string" ||
          !isTreatmentPageUid(uid)
        ) {
          return next();
        }

        const documentId: string | undefined = params?.documentId;
        if (!documentId) return next();
        const locale: string | undefined =
          typeof params?.locale === "string" ? params.locale : undefined;
        if (!locale) return next();

        // Skip if this publish was triggered by our own cascade
        if (pathKeySyncInProgress.has(documentId)) {
          return next();
        }

        // Snapshot published state for the currently edited locale before publish.
        const wasPublishedBefore = Boolean(
          await strapi.documents(uid).findOne({
            documentId,
            locale,
            status: "published",
            fields: ["documentId"],
          })
        );

        // First publish: write path fields to draft before Strapi publishes it.
        // This ensures the first published version already contains pathKey.
        if (!wasPublishedBefore) {
          await syncDraftPathKeysForDocument(documentId, uid, locale, strapi);
        }

        // Let Strapi publish the document first
        const result = await next();

        try {
          // 1. Update pathKey on the document that was just published
          pathKeySyncInProgress.add(documentId);
          await syncPathKeysForDocument(
            documentId,
            uid,
            locale,
            strapi,
            pathKeySyncInProgress,
            wasPublishedBefore
          );

          // 2. Cascade to all descendants
          await cascadeUpdateDescendants(
            documentId,
            uid,
            locale,
            strapi,
            pathKeySyncInProgress
          );
        } catch (err) {
          strapi.log.error(
            `[pathKey] Failed to sync pathKeys for documentId=${documentId}: ${err}`
          );
        } finally {
          pathKeySyncInProgress.delete(documentId);
        }

        return result;
      });

      // -----------------------------------------------------------------------
      // Middleware 3: Delete-Guard fuer Treatment-Pages (GEHAERTET 2026-07-12)
      //
      // Hintergrund: Am 10.07.2026 wurden zwei PUBLIZIERTE Haar-Seiten
      // (PRP-Haartherapie, Mesotherapie Haare) komplett geloescht, obwohl der
      // urspruengliche Guard nur das Loeschen *veroeffentlichter* Seiten
      // blockte. Zwei Luecken wurden ausgenutzt bzw. blieben offen:
      //   (a) Umgehung: erst "unpublish", dann den Entwurf loeschen -> beide
      //       Einzelschritte waren erlaubt.
      //   (b) Prueffehler: schlug die published-Pruefung (findOne) fehl, blieb
      //       publishedExists=false und das Loeschen wurde ERLAUBT (fail-open).
      //
      // Diese Fassung ist FAIL-CLOSED und blockt JEDES Loeschen einer
      // treatment-page (published, draft, unpublished, Locale-Delete sowie den
      // Zwei-Schritt unpublish->delete). Keine findOne-Pruefung mehr -> kein
      // fail-open moeglich.
      //
      // Bewusste Loeschung: NUR mit ALLOW_TREATMENT_PAGE_DELETE=1.
      // WICHTIG: dieses Flag ausschliesslich temporaer/lokal setzen und danach
      // wieder entfernen - NIE dauerhaft in Strapi Cloud hinterlegen.
      //
      // Grenze: greift nur auf dem Document-Service-Pfad (REST-API, Admin-UI,
      // MCP-Bridge). Direkter DB-/knex-Zugriff und `strapi transfer/import`
      // umgehen die Middleware weiterhin -> zusaetzlich die Delete-Berechtigung
      // des verwendeten API-Tokens entziehen und keine destruktiven Imports
      // gegen Prod fahren. ERGAENZUNG 2026-07-14: db-Lifecycle-Guard
      // (content-types/*/lifecycles.ts) faengt zusaetzlich Loeschpfade ab, die
      // RBAC + Document-Service umgehen (z.B. die KI-Uebersetzung).
      // -----------------------------------------------------------------------
      strapi.documents.use(async (context: any, next: any) => {
        const { uid, action, params } = context;

        if (
          action !== "delete" ||
          typeof uid !== "string" ||
          !isTreatmentPageUid(uid)
        ) {
          return next();
        }

        const documentId: string | undefined = params?.documentId;
        const locale: string | undefined =
          typeof params?.locale === "string" ? params.locale : undefined;
        const stamp =
          "uid=" +
          uid +
          " documentId=" +
          (documentId ?? "(ohne)") +
          (locale ? " locale=" + locale : "") +
          " ts=" +
          new Date().toISOString();

        // Bewusste Loeschung nur mit explizitem Freischalt-Flag.
        if (process.env.ALLOW_TREATMENT_PAGE_DELETE === "1") {
          strapi.log.warn(
            "[delete-guard] BEWUSSTE Loeschung ERLAUBT (ALLOW_TREATMENT_PAGE_DELETE=1): " +
              stamp
          );
          return next();
        }

        // Fail-closed: ohne Flag wird JEDES delete einer treatment-page
        // blockiert - unabhaengig vom Publish-Status oder der Locale.
        const msg =
          "Loeschen blockiert: treatment-page " +
          (documentId ?? "(ohne documentId)") +
          (locale ? " (Locale " + locale + ")" : "") +
          " darf nicht geloescht werden (Delete-Guard). Zum bewussten " +
          "Loeschen ALLOW_TREATMENT_PAGE_DELETE=1 nur temporaer/lokal setzen " +
          "(niemals dauerhaft in Strapi Cloud).";
        strapi.log.warn("[delete-guard] BLOCKIERT: " + msg + " " + stamp);
        throw new Error(msg);
      });

      // -----------------------------------------------------------------------
      // Middleware 4: Whitelist interner Schreib-Ops (create/update/publish/unpublish/discardDraft)
      //
      // Bei publish/unpublish/discardDraft loescht Strapi INTERN Versions-/
      // Locale-Zeilen der treatment-page. Diese internen Deletes muessen erlaubt
      // bleiben. Wir markieren solche Operationen via AsyncLocalStorage, damit
      // der db-Lifecycle-Delete-Guard (content-types/.../lifecycles.ts) sie
      // durchlaesst und alle ANDEREN (Bypass-)Deletes - z.B. die KI-Uebersetzung,
      // die RBAC + Document-Service umgeht - weiterhin blockiert.
      // -----------------------------------------------------------------------
      strapi.documents.use(async (context: any, next: any) => {
        const { uid, action } = context;
        // Alle SCHREIB-Aktionen ausser "delete" duerfen intern Versions-/
        // Locale-Zeilen loeschen (z.B. publish loescht die alte published-
        // Version; die Bridge publiziert via update+status=published in EINEM
        // "update"-Call). Nur "delete" wird NICHT gewhitelistet -> der
        // db-Guard blockt echte Loeschungen weiter. Der KI-Loeschpfad laeuft
        // NICHT ueber den Document-Service (kein Audit-Eintrag) -> bekommt
        // keine ALS-Freigabe und bleibt blockiert.
        const INTERNAL_DELETE_ALLOWING_ACTIONS = new Set([
          "create",
          "update",
          "publish",
          "unpublish",
          "discardDraft",
        ]);
        if (
          typeof uid === "string" &&
          isTreatmentPageUid(uid) &&
          INTERNAL_DELETE_ALLOWING_ACTIONS.has(action)
        ) {
          return runAsInternalTreatmentPageOp(() => next());
        }
        return next();
      });
    }
  },

  /**
   * An asynchronous bootstrap function that runs before
   * your application gets started.
   *
   * This gives you an opportunity to set up your data model,
   * run jobs, or perform some special logic.
   */
  bootstrap({ strapi }: any) {
    // Component sanitization is handled by Document Service Middleware in register()
    // Einmalig: tr/ar-Behandlungsseiten neu uebersetzt (22.12.2026)
    scheduleNeuuebersetzung(strapi);
  },
};
