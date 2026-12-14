import assert from "node:assert/strict";
import { ptsReview } from "../lib/pts-sl";
for (const [source, good, bad] of [
  ["must not", "ne smete", "ni treba"],
  ["need not", "ni treba", "ne smete"],
  ["at least 5 mm", "najmanj 5 mm", "več kot 5 mm"],
  ["at most 5 mm", "največ 5 mm", "manj kot 5 mm"],
  ["only if", "samo če", "če"],
]) {
  assert.equal(ptsReview(source, good, "TECHNICAL", "en").length, 0);
  assert.equal(ptsReview(source, bad, "TECHNICAL", "auto").length, 1);
}
const long = "beseda ".repeat(21);
assert.equal(ptsReview("", long, "SAFETY", "en").length, 1);
assert.equal(ptsReview("", long, "TECHNICAL", "en").length, 0);
assert.equal(ptsReview("must not", "", "TECHNICAL", "en").length, 0);
assert.equal(ptsReview("must not", "ni treba", "TECHNICAL", "de").length, 0);

// Synthetic cases only. Keep customer documents outside the repository.
for (const [source, good, bad] of [
  ["A filter must be used.", "Uporabiti je treba filter.", "Filter izboljša kakovost."],
  ["A filter must be used.", "Uporaba filtra je obvezna.", "Priporočamo filter."],
  ["A min. gap of 7 mm", "Razmik je vsaj 7 mm.", "Razmik je 7 mm."],
  ["At least 7 mm", "Najmanjša razdalja je 7 mm.", "Razdalja je več kot 7 mm."],
]) {
  assert.deepEqual(ptsReview(source, good, "TECHNICAL", "en"), []);
  assert.equal(ptsReview(source, bad, "TECHNICAL", "en").length, 1);
}

for (const [source, good, bad] of [
  ["Not suitable", "Ni primerno", "Primerno"],
  ["Do not fold.", "Ne prepogibajte.", "Prepognite."],
  ["Never bend it.", "Nikoli ga ne upogibajte.", "Upognite ga."],
  ["Unless dry", "Razen če je suho", "Če je suho"],
  ["If necessary", "Po potrebi", "Vedno"],
  ["Only if dry", "Le če je suho", "Če je suho"],
  ["Except for glass", "Razen stekla", "Tudi steklo"],
  ["Without pressure", "Brez pritiska", "S pritiskom"],
  ["Clean the entire surface carefully. Leave the surface to dry completely.",
    "Temeljito očistite celotno površino. Pustite, da se popolnoma posuši.", "Temeljito očistite celotno površino."],
]) {
  assert.deepEqual(ptsReview(source, good, "TECHNICAL", "en"), [], source);
  assert.equal(ptsReview(source, bad, "TECHNICAL", "auto").length, 1, source);
}
const term = { mode: "preferred", source_term: "sensor", target_term: "tipalo", target_forms: ["tipala"] } as const;
const matches = [{ ...term, target_forms: [...term.target_forms] }];
assert.deepEqual(ptsReview("sensor", "Položaj tipala", "GENERAL", "en", matches), []);
assert.equal(ptsReview("sensor", "Senzor", "GENERAL", "en", [...matches, ...matches]).length, 1);
assert.deepEqual(ptsReview("Not only", "Tudi", "GENERAL", "en"), []);
assert.deepEqual(ptsReview("Not suitable", "Ni primerno", "TECHNICAL", "en"), []);

import { analyse, rankReport, score, type Unit } from "../lib/pts-report";
import { createTranslationContentRevision } from "../lib/translation-integrity";

const full = Array(7).fill("100");
assert.equal(score(full), 100);
assert.equal(score(Array(7).fill("0")), 0);
assert.equal(score(["0", ...full.slice(1)]), 70);
for (const value of ["", " ", "NaN", "101", "-1"]) assert.equal(score([value, ...full.slice(1)]), null);
assert.equal(score(full.slice(1)), null);

const unit: Unit = {
  segment_id: "a", page_number: 1, block_type: "paragraph", source_text: "Cover",
  source_text_origin: "native", status: "translated", translated_text: "Pokrov",
  edited_translation: "Pokrov", glossary_matches: [], current_qc: null,
};
const revision = createTranslationContentRevision(unit);
const ratings = new Map([["a", { revision, values: full }]]);
const blocked: Unit = { ...unit, current_qc: { content_revision: revision, rules_revision: "test",
  status: "blocked", findings: [{ severity: "blocking", code: "technical_integrity", message: "Test" }] } };
const example = analyse([
  { ...unit, segment_id: "b", source_text: "Never fold." }, blocked,
  { ...unit, status: "skipped" }, { ...unit, block_type: "table_cell", source_text: " " },
  { ...unit, segment_id: "c", status: "pending" },
], "TECHNICAL", "en");
const report = rankReport(example, ratings);
assert.equal(report.total, 3);
assert.equal(report.rated, 1);
assert.equal(report.mean, null);
assert.deepEqual(report.rows.map(r => r.rank), [0,1]);
assert.equal(report.rows[0].points, 100);
assert.equal(rankReport(analyse([unit], "GENERAL", "en"), ratings).mean, 100);
const changed = rankReport(analyse([{...blocked, edited_translation: "Pokrovček"}], "GENERAL", "en"), ratings);
assert.equal(changed.rated, 0);
assert.equal(changed.rows[0].hints.length, 0);
assert.equal(rankReport(analyse([], "GENERAL", "en"), ratings).mean, null);
