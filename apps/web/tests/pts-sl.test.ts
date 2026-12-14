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
