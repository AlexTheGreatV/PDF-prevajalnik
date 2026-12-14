import { checkText } from "./pts-checks";
import { ptsHints, type Profile, type Priority } from "./pts-sl";
import { createTranslationContentRevision } from "./translation-integrity";
import { hasVisibleTranslationText, isTranslationUnitSegment } from "./translation-units";
import type { TranslationJob, TranslationSegment } from "./translation-types";

export const criteria = [
  ["Pomen", 30], ["Tehnični podatki", 25], ["Izrazi", 15], ["Slovnica", 10],
  ["Pravopis", 10], ["Jasnost", 5], ["Slog", 5],
] as const;
export const levels = {
  blocking: ["Blokada", "#991b1b"], meaning: ["Pomen", "#984000"],
  term: ["Izraz", "#745300"], style: ["Slog", "#185894"],
} as const;
export const order: Priority[] = ["blocking", "meaning", "term", "style"];

export function score(values: readonly string[]) {
  if (values.length !== criteria.length || criteria.some((_, i) =>
    !values[i]?.trim() || !Number.isFinite(+values[i]) || +values[i] < 0 || +values[i] > 100)) return null;
  return Math.round(criteria.reduce((sum, [, w], i) => sum + w * Number(values[i]), 0)) / 100;
}

export type Unit = Pick<TranslationSegment, "segment_id" | "page_number" | "block_type" | "source_text" |
  "edited_translation" | "translated_text" | "source_text_origin" | "accepted_ocr_source" | "status" |
  "glossary_matches" | "current_qc"> & Partial<Pick<TranslationSegment, "source_bbox">>;

export function analyse(segments: Unit[], profile: Profile, language: string,
  document?: Pick<TranslationJob, "document_identity" | "reviewed_unit_correction">) {
  const units = segments.filter(s => isTranslationUnitSegment(s) && s.status !== "skipped");
  const rows = units.flatMap(s => {
    if (!["translated", "reviewed"].includes(s.status) || !hasVisibleTranslationText(s.edited_translation)) return [];
    const revision = createTranslationContentRevision(s);
    const hints = ptsHints(s.source_text, s.edited_translation, profile, language, s.glossary_matches);
    const qc = s.current_qc;
    if (qc?.content_revision === revision) {
      for (const f of qc.findings) {
        if (f.severity !== "blocking" && f.code === "preferred_term_missing" && hints.some(h => h.priority === "term")) continue;
        hints.push({ priority: f.severity === "blocking" ? "blocking" :
          f.code === "preferred_term_missing" ? "term" : "meaning", message: f.message });
      }
      if (qc.status === "blocked" && !hints.some(h => h.priority === "blocking"))
        hints.push({ priority: "blocking", message: "Tehnični pregled je blokiral odsek." });
    }
    const context = {
      document_sha256: document?.document_identity?.sha256 ?? "", record: document?.reviewed_unit_correction,
      segment_id: s.segment_id, page_number: s.page_number, source_bbox: s.source_bbox, source_kind: s.source_text_origin,
    };
    const checks = checkText(s, s.edited_translation, context);
    const changed = hasVisibleTranslationText(s.translated_text) && s.translated_text !== s.edited_translation;
    const before = changed ? checkText(s, s.translated_text, context) : null;
    if (checks.technical === false && !hints.some(h => h.priority === "blocking"))
      hints.push({ priority: "meaning", message: "Preverite razliko v tehničnih podatkih glede na izvirnik." });
    hints.sort((a,b) => order.indexOf(a.priority) - order.indexOf(b.priority));
    return [{ segment: s, revision, hints, checks, before }];
  });
  return { total: units.length, rows };
}

export type Rating = { revision: string; values: string[] };
export function rankReport(data: ReturnType<typeof analyse>, ratings: Map<string, Rating>) {
  const rows = data.rows.map(row => {
    const rating = ratings.get(row.segment.segment_id);
    const values = rating?.revision === row.revision ? rating.values : [];
    const points = score(values);
    const first = row.hints[0]?.priority;
    const rank = first === "blocking" ? 0 : first === "meaning" ? 1 :
      points !== null && points < 90 ? 2 : first === "term" ? 3 : first === "style" ? 4 : 5;
    return { ...row, values, points, rank };
  }).sort((a,b) => a.rank - b.rank || (a.points ?? 101) - (b.points ?? 101) || b.hints.length - a.hints.length);
  const scores = rows.flatMap(r => r.points === null ? [] : [r.points]);
  return { rows, total: data.total, rated: scores.length,
    mean: scores.length && scores.length === data.total ? scores.reduce((a,b) => a+b,0) / scores.length : null };
}
