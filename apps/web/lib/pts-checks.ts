import type { ReviewedUnitContext } from "./si-measurements";
import { containsPreferredTerm } from "./glossary";
import { validateTranslationTechnicalIntegrity } from "./translation-integrity";
import type { Unit } from "./pts-report";
import type { Hint, Profile } from "./pts-sl";

export function checkRate(passed: number, total: number) {
  return { passed, total, percent: total ? Math.round(10000 * passed / total) / 100 : null };
}

// One check for the complete ordered technical signature, one per distinct preferred entry.
export function checkText(unit: Unit, target: string, context?: ReviewedUnitContext) {
  const technical = validateTranslationTechnicalIntegrity(unit.source_text, target, context);
  const applicable = technical.expected.length > 0 || technical.detected.length > 0 || !technical.valid;
  const terms = new Map(unit.glossary_matches.filter(m => m.mode === "preferred" && m.target_term.trim())
    .map(m => [m.glossary_id, m]));
  const matched = [...terms.values()].filter(m => containsPreferredTerm(target, m.target_term, m.target_forms)).length;
  return { ...checkRate(matched + Number(applicable && technical.valid), terms.size + Number(applicable)),
    technical: applicable ? technical.valid : null, terms: terms.size, matched };
}

export function frequencies(rows: { hints: Hint[] }[]) {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const labels = new Set(row.hints.map(h => h.priority === "term" ? "Odstopanje od prednostnega izraza" : h.message));
    for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return [...counts].sort((a,b) => b[1] - a[1]);
}

// Provider boundary only. No transport, model or automatic approval.
export type LocalReviewRequest = {
  source: string; translation: string; profile: Profile; language: string;
};
export type LocalReviewer = (input: LocalReviewRequest, signal: AbortSignal) => Promise<readonly Hint[]>;
export function localReviewInput(unit: Unit, profile: Profile, language: string): LocalReviewRequest {
  return { source: unit.source_text, translation: unit.edited_translation, profile, language };
}
