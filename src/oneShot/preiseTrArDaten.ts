/** Korrekturen fuer preiseTrAr.ts: je Feld exakt "von" -> "nach". */
export type Korrektur = { documentId: string; locale: string; feld: string; von: string; nach: string };

export const KORREKTUREN: Korrektur[] = [
  {"documentId": "zrse0bkkq2uf7opjaqu6bm7h", "locale": "tr", "feld": "about.content", "von": " ab 2.499 €", "nach": " 2.900 €’dan başlayan fiyatlarla"},
  {"documentId": "zrse0bkkq2uf7opjaqu6bm7h", "locale": "ar", "feld": "seo.metaTitle", "von": "✅ عملية زراعة الشعر الخاصة بك – للحصول على شعر كثيف ابتداءً من 2,499 يورو ✅", "nach": "✅ عملية زراعة الشعر الخاصة بك – للحصول على شعر كثيف ابتداءً من 2,900 يورو ✅"},
  {"documentId": "zrse0bkkq2uf7opjaqu6bm7h", "locale": "ar", "feld": "hero.subline", "von": "للشعر الكثيف ابتداءً من 2,499 يورو ", "nach": "للشعر الكثيف ابتداءً من 2,900 يورو "},
  {"documentId": "zrse0bkkq2uf7opjaqu6bm7h", "locale": "ar", "feld": "about.content", "von": " ابتداءً من 2,499 يورو", "nach": " ابتداءً من 2,900 يورو"},
  {"documentId": "zixl5ve5bu1u39rbisg7zpak", "locale": "ar", "feld": "seo.metaTitle", "von": "✨ تخلصي من الهالات السوداء حول العينين باستخدام الهيالورون، من أجل مظهرك – ابتداءً من 299,99 يورو", "nach": "✨ تخلصي من الهالات السوداء حول العينين باستخدام الهيالورون، من أجل مظهرك – ابتداءً من 399,99 يورو"},
  {"documentId": "qllk0hwil0g9yxp80ripcgks", "locale": "ar", "feld": "seo.metaTitle", "von": "أيدي تبدو أصغر سناً بالهيالورونيك ✨ علاج يبدأ من 149.99€", "nach": "أيدي تبدو أصغر سناً بالهيالورونيك ✨ علاج يبدأ من 379.99€"},
  {"documentId": "zixl5ve5bu1u39rbisg7zpak", "locale": "ar", "feld": "seo.metaDescription", "von": "💖 هل تعانين من الهالات السوداء تحت العينين؟ يعمل الهيالورونيك على ملء المنطقة بلطف ويمنحك نظرة مشرقة. احجزي العلاج الآن ابتداءً من 299,99 يورو في MY واستمتعي بإشراقة وجهك! ✨", "nach": "💖 هل تعانين من الهالات السوداء تحت العينين؟ يعمل الهيالورونيك على ملء المنطقة بلطف ويمنحك نظرة مشرقة. احجزي العلاج الآن ابتداءً من 399,99 يورو في MY واستمتعي بإشراقة وجهك! ✨"},
  {"documentId": "qllk0hwil0g9yxp80ripcgks", "locale": "ar", "feld": "seo.metaDescription", "von": "🙌💖 تجاعيد على يديك؟ الهيالورونيك يملأ بلطف ويرطب. جرب بشرة ناعمة وشابة ابتداءً من 149.99€! احجز موعدك الآن! 💉", "nach": "🙌💖 تجاعيد على يديك؟ الهيالورونيك يملأ بلطف ويرطب. جرب بشرة ناعمة وشابة ابتداءً من 379.99€! احجز موعدك الآن! 💉"},
  {"documentId": "zixl5ve5bu1u39rbisg7zpak", "locale": "ar", "feld": "tableOfContents.content", "von": "299,99 يورو.", "nach": "399,99 يورو."},
];

/** Hyaluron Haende: Preisfeld gilt fuer alle Sprachen, tr/ar hingen auf dem alten Wert. */
export const HAENDE = { documentId: "xa4bqkfnhbbc8p26offi75ji", locales: ["tr", "ar"], von: 14999, nach: 37999 };
