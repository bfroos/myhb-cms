/**
 * Reparatur verlorener einseitiger Verweise. Nur mit API-Token.
 * Siehe controllers/cms-relink.ts.
 */
export default {
  routes: [
    {
      method: "POST",
      path: "/cms-relink",
      handler: "api::treatment-page.cms-relink.start",
      config: { policies: [], middlewares: [] },
    },
    {
      method: "GET",
      path: "/cms-relink",
      handler: "api::treatment-page.cms-relink.status",
      config: { policies: [], middlewares: [] },
    },
  ],
};
