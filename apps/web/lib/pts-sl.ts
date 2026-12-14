// Advisory checks only. The reviewer resolves meaning in context.
export const profiles = {
  TECHNICAL: ["Tehnični opis", 25], INSTRUCTION: ["Navodila", 20],
  SAFETY: ["Opozorila", 20], CATALOGUE: ["Katalog", 30],
  LEGAL: ["Pravno besedilo", 0], MARKETING: ["Oglas", 0],
  GENERAL: ["Splošno", 0], PROOFREAD: ["Lektura", 0],
} as const;
export type Profile = keyof typeof profiles;

export function ptsReview(source: string, target: string, profile: Profile, language: string) {
  const hints: string[] = [];
  if (!target.trim()) return hints;
  const sl = target.toLowerCase();
  const max = profiles[profile][1];
  if (max && sl.split(/[.!?]+(?=\s|$)/u).some(s => (s.match(/[\p{L}\d]+(?:[,-][\p{L}\d]+)*/gu)?.length ?? 0) > max))
    hints.push("Preverite dolžino povedi. Priporočena meja je " + max + " besed.");
  if (max && /izvesti preverjanje|opraviti preverjanje/u.test(sl))
    hints.push("Če pomen ostane enak, uporabite »preveriti«.");
  if (!/^(en(-.*)?|auto)$/i.test(language)) return hints;
  if (/\bmust\s+not\b/i.test(source) && !/\bne sme\w*|\bprepovedan|ni dovoljeno/u.test(sl))
    hints.push("Preverite prepoved (must not). Izraz »ni treba« pomeni, da dejanje ni obvezno.");
  if (/\bneed\s+not\b/i.test(source) && /\bne sme|\bprepovedan/u.test(sl))
    hints.push("Preverite, ali je neobveznost (need not) postala prepoved.");
  if (/\bmust\s+be\s+used\b/i.test(source)
    && !/(?<!\p{L})(?:mora(?:m|š|te|mo|ta|jo)?|treba|obvezn\p{L}*|zahtevan\p{L}*)(?!\p{L})/u.test(sl))
    hints.push("Preverite obveznost uporabe (must be used). Ali prevod jasno zahteva uporabo?");
  if (/\b(?:at least\s+|(?:min\.|minimum)\s+(?:gap|distance|height|clearance)\s+of\s+)\d/i.test(source)
    && !/(?<!\p{L})(?:vsaj|najmanj(?:š\p{L}*)?|minimaln\p{L}*)(?!\p{L})|≥|ne manj kot/u.test(sl))
    hints.push("Preverite spodnjo mejo. Mejna vrednost je vključena.");
  if (/\bat most\s+\d/i.test(source) && !/\bnajveč(?!\p{L})|≤|ne več kot/u.test(sl))
    hints.push("Preverite zgornjo mejo (at most). Mejna vrednost je vključena.");
  if (/\bonly if\b/i.test(source) && !/(samo|le|zgolj|izključno)\s+(takrat,?\s+)?če/u.test(sl))
    hints.push("Preverite, ali je ohranjena omejitev »samo če«.");
  return hints;
}
