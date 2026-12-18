/** Korrekturen fuer preiseEnFrNl.ts: je Feld exakt "von" -> "nach". */
export type Korrektur = { documentId: string; locale: string; feld: string; von: string; nach: string };

export const KORREKTUREN: Korrektur[] = [
  {"documentId": "zrse0bkkq2uf7opjaqu6bm7h", "locale": "en", "feld": "about.content", "von": " ab 2.499 €", "nach": " from €2,900"},
  {"documentId": "zrse0bkkq2uf7opjaqu6bm7h", "locale": "fr", "feld": "about.content", "von": " ab 2.499 €", "nach": " à partir de 2 900 €"},
  {"documentId": "zrse0bkkq2uf7opjaqu6bm7h", "locale": "nl", "feld": "about.content", "von": " ab 2.499 €", "nach": " vanaf € 2.900"},
  {"documentId": "qllk0hwil0g9yxp80ripcgks", "locale": "en", "feld": "seo.metaTitle", "von": "Younger-looking hands with Hyaluron ✨ Treatment from €149.99", "nach": "Younger-looking hands with Hyaluron ✨ Treatment from €379.99"},
  {"documentId": "qllk0hwil0g9yxp80ripcgks", "locale": "en", "feld": "seo.metaDescription", "von": "🙌💖 Wrinkles on your hands? Hyaluron gently plumps & moisturizes. Experience smooth, youthful skin from €149.99! Book your appointment now! 💉", "nach": "🙌💖 Wrinkles on your hands? Hyaluron gently plumps & moisturizes. Experience smooth, youthful skin from €379.99! Book your appointment now! 💉"},
  {"documentId": "qllk0hwil0g9yxp80ripcgks", "locale": "fr", "feld": "seo.metaTitle", "von": "Mains rajeunies : acide hyaluronique ✨ à partir de 149,99 €", "nach": "Mains rajeunies : acide hyaluronique ✨ à partir de 379,99 €"},
  {"documentId": "qllk0hwil0g9yxp80ripcgks", "locale": "fr", "feld": "seo.metaDescription", "von": "🙌💖 Rides sur les mains ? L'acide hyaluronique comble et hydrate en douceur. Une peau lisse à partir de 149,99 € ! Prenez rendez-vous ! 💉", "nach": "🙌💖 Rides sur les mains ? L'acide hyaluronique comble et hydrate en douceur. Une peau lisse à partir de 379,99 € ! Prenez rendez-vous ! 💉"},
  {"documentId": "qllk0hwil0g9yxp80ripcgks", "locale": "nl", "feld": "seo.metaTitle", "von": "Jonger ogende handen met hyaluronzuur ✨ vanaf € 149,99", "nach": "Jonger ogende handen met hyaluronzuur ✨ vanaf € 379,99"},
  {"documentId": "qllk0hwil0g9yxp80ripcgks", "locale": "nl", "feld": "seo.metaDescription", "von": "🙌💖 Rimpels op je handen? Hyaluronzuur vult zacht op en geeft vocht. Ervaar een gladde, jeugdige huid vanaf € 149,99! Boek nu je afspraak! 💉", "nach": "🙌💖 Rimpels op je handen? Hyaluronzuur vult zacht op en geeft vocht. Ervaar een gladde, jeugdige huid vanaf € 379,99! Boek nu je afspraak! 💉"},
  {"documentId": "yrk6e2dhslrq1pixzo9c5gzy", "locale": "en", "feld": "faq.answer", "von": "€299.99", "nach": "€399.99"},
];

/** Hyaluron Haende: Preisfeld gilt fuer alle Sprachen, en/fr/nl hingen auf dem alten Wert. */
export const HAENDE = { documentId: "xa4bqkfnhbbc8p26offi75ji", locales: ["en", "fr", "nl"], von: 14999, nach: 37999 };
