import { containsPreferredTerm } from "./glossary";
import type { GlossaryMatch } from "./translation-types";

// Advisory checks only. The reviewer resolves meaning in context.
export const profiles = {
  TECHNICAL: ["Tehnični opis", 25], INSTRUCTION: ["Navodila", 20],
  SAFETY: ["Opozorila", 20], CATALOGUE: ["Katalog", 30],
  LEGAL: ["Pravno besedilo", 0], MARKETING: ["Oglas", 0],
  GENERAL: ["Splošno", 0], PROOFREAD: ["Lektura", 0],
} as const;
export type Profile = keyof typeof profiles;

export type Priority = "blocking" | "meaning" | "term" | "style";
export type Hint = { priority: Priority; message: string };

export function ptsReview(...args: Parameters<typeof ptsHints>) {
  return ptsHints(...args).map(hint => hint.message);
}

export function ptsHints(source: string, target: string, profile: Profile, language: string,
  matches: readonly Pick<GlossaryMatch, "mode" | "source_term" | "target_term" | "target_forms">[] = []) {
  const hints: Hint[] = [];
  const add = (message: string, priority: Priority = "meaning") => hints.push({ message, priority });
  if (!target.trim()) return hints;
  const sl = target.toLowerCase();
  const max = profiles[profile][1];
  if (max && sl.split(/[.!?]+(?=\s|$)/u).some(s => (s.match(/[\p{L}\d]+(?:[,-][\p{L}\d]+)*/gu)?.length ?? 0) > max))
    add("Preverite dolžino povedi. Priporočena meja je " + max + " besed.", "style");
  if (max && /izvesti preverjanje|opraviti preverjanje/u.test(sl))
    add("Če pomen ostane enak, uporabite »preveriti«.", "style");
  // Use only terms already selected for this segment, including registered inflections.
  const seen = new Set<string>();
  for (const match of matches) {
    if (match.mode !== "preferred" || !match.target_term.trim()) continue;
    const label = "Preverite izraz »" + match.source_term + "«. Prednostni prevod je »" + match.target_term + "«.";
    if (!seen.has(label) && !containsPreferredTerm(target, match.target_term, match.target_forms)) {
      seen.add(label);
      add(label, "term");
    }
  }
  if (!/^(en(-.*)?|auto)$/i.test(language)) return hints;
  const en = source.replace(/\s+/g, " ").trim();
  const negative = /(?<!\p{L})(?:ne|ni|niso|nima\p{L}*|nikoli|brez|prepovedan\p{L}*|nedovoljen\p{L}*|neprimer\p{L}*)(?!\p{L})/u;
  if (/\b(?:(?:do|does|is|are|should|can) not(?! only)|cannot|never|not (?:suitable|permitted|allowed|recommended|compatible|required))\b/i.test(en) && !negative.test(sl))
    add("Preverite, ali je v prevodu ohranjeno zanikanje.");
  if (/\bunless\b/i.test(en) && !/(?:razen|izjem\p{L}*)[,]?\s+(?:če|kadar)|če[^.!?]*?(?<!\p{L})(?:ne|ni|niso)(?!\p{L})/u.test(sl))
    add("Preverite izjemo (unless). Ali je ohranjen pomen »razen če«?");
  if (/\bif\b/i.test(en) && !/\bonly if\b/i.test(en)
    && !/(?<!\p{L})(?:če|kadar|kolikor|ob|pri)(?!\p{L})|v primeru|po potrebi/u.test(sl))
    add("Preverite, ali je pogoj (if) ostal v prevodu.");
  if (/\b(?:except(?: for)?|with the exception of)\b/i.test(en)
    && !/(?<!\p{L})(?:razen|izjem\p{L}*|izvzet\p{L}*|izključ\p{L}*)(?!\p{L})/u.test(sl))
    add("Preverite, ali je v prevodu navedena izjema.");
  if (/\bwithout\b/i.test(en) && !negative.test(sl))
    add("Preverite morebitni izpust omejitve (without).");
  const sentences = (text: string) => text.split(/[.!?]+\s+/u)
    .filter(part => (part.match(/\p{L}+/gu)?.length ?? 0) >= 3).length;
  if (en.length >= 60 && sl.length < en.length * 0.6 && sentences(en) > sentences(sl))
    add("Prevod je občutno krajši in ima manj povedi. Preverite morebitni izpust.");
  if (/\bmust\s+not\b/i.test(source) && !/\bne sme\w*|\bprepovedan|ni dovoljeno/u.test(sl))
    add("Preverite prepoved (must not). Izraz »ni treba« pomeni, da dejanje ni obvezno.");
  if (/\bneed\s+not\b/i.test(source) && /\bne sme|\bprepovedan/u.test(sl))
    add("Preverite, ali je neobveznost (need not) postala prepoved.");
  if (/\bmust\s+be\s+used\b/i.test(source)
    && !/(?<!\p{L})(?:mora(?:m|š|te|mo|ta|jo)?|treba|obvezn\p{L}*|zahtevan\p{L}*)(?!\p{L})/u.test(sl))
    add("Preverite obveznost uporabe (must be used). Ali prevod jasno zahteva uporabo?");
  if (/\b(?:at least\s+|(?:min\.|minimum)\s+(?:gap|distance|height|clearance)\s+of\s+)\d/i.test(source)
    && !/(?<!\p{L})(?:vsaj|najmanj(?:š\p{L}*)?|minimaln\p{L}*)(?!\p{L})|≥|ne manj kot/u.test(sl))
    add("Preverite spodnjo mejo. Mejna vrednost je vključena.");
  if (/\bat most\s+\d/i.test(source) && !/\bnajveč(?!\p{L})|≤|ne več kot/u.test(sl))
    add("Preverite zgornjo mejo (at most). Mejna vrednost je vključena.");
  if (/\bonly if\b/i.test(en) && !/(?<!\p{L})(samo|le|zgolj|izključno)\s+(takrat,?\s+|v primeru,\s+)?(če|kadar)/u.test(sl))
    add("Preverite, ali je ohranjena omejitev »samo če«.");
  return hints;
}
