"use client";

import { useMemo, useState } from "react";
import { analyse, criteria, levels, order, rankReport, type Rating } from "../lib/pts-report";
import { checkRate, frequencies } from "../lib/pts-checks";
import { ratingKey, readRatings, saveRatings } from "../lib/pts-storage";
import { profiles, type Profile } from "../lib/pts-sl";
import type { TranslationJob } from "../lib/translation-types";

export function PtsReport({ job, profile, onProfile, onOpen }: {
  job: TranslationJob; profile: Profile; onProfile: (value: Profile) => void; onOpen: (id: string) => void;
}) {
  const [ratings, setRatings] = useState(new Map<string, Rating>());
  const [issuesOnly, setIssuesOnly] = useState(false);
  const [selected, setSelected] = useState("");
  const [expanded, setExpanded] = useState(false);
  const data = useMemo(() => analyse(expanded ? job.segments : [], profile, job.source_language, job),
    [expanded, job, profile]);
  const report = useMemo(() => rankReport(data, ratings), [data, ratings]);
  const visible = report.rows.filter(r => !issuesOnly || r.hints.length || (r.points !== null && r.points < 90));
  const active = visible.find(r => r.segment.segment_id === selected) ?? visible[0];

  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const common = useMemo(() => frequencies(report.rows), [report]);
  const rate = checkRate(report.rows.reduce((n,r) => n + r.checks.passed, 0),
    report.rows.reduce((n,r) => n + r.checks.total, 0));
  const display = (result: typeof rate) => result.percent === null ? "ni ustreznih preverjanj" :
    result.passed + "/" + result.total + " (" + result.percent.toLocaleString("sl-SI") + " %)";
  async function persist(save: boolean) {
    setBusy(true);
    try {
      const key = await ratingKey(job.document_identity?.sha256 ?? "", job.created_at, job.source_language);
      if (save) {
        const count = await saveRatings(window.localStorage, key, report.rows);
        setNotice("Lokalno shranjeni odseki z vnosom ocen · " + count);
      } else {
        const found = await readRatings(window.localStorage, key, report.rows);
        setRatings(previous => {
          const merged = new Map(found);
          for (const [id, r] of previous) if (found.get(id)?.revision === r.revision || !found.has(id)) merged.set(id, r);
          return merged;
        });
        setNotice("Ujemajoči se shranjeni odseki · " + found.size + ". Trenutni vnosi imajo prednost.");
      }
    } catch {
      setNotice("Lokalna shramba ali identiteta PDF ni na voljo. Izvozi poročilo JSON.");
    } finally { setBusy(false); }
  }

  function download() {
    const snapshot = { version: "PTS-SL 1.2", profile, criteria, rate, common, total: report.total, rated: report.rated,
      mean: report.mean, analysed: report.rows.length,
      rows: report.rows.map(({ segment, points, values, hints, checks, before }) => ({
        id: segment.segment_id, page: segment.page_number, status: segment.status, points, values, hints, checks, before,
      })) };
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([JSON.stringify(snapshot, null, 2)], { type: "application/json" }));
    link.download = "PTS-SL-1.2.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  return <details className="pts-report" onToggle={e => setExpanded(e.currentTarget.open)}>
    <summary>PTS-SL 1.2 · Poročilo in ročno ocenjevanje</summary>
    {expanded && <>
      <label>Profil dokumenta{" "}
        <select value={profile} onChange={e => onProfile(e.target.value as Profile)}>
          {Object.entries(profiles).map(([id, [label]]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
      <p>Analizirani prevodi {report.rows.length}/{report.total} · Ročno ocenjeni {report.rated}/{report.total}
        {" "}· Povprečje {report.mean === null ? "—" : report.mean.toLocaleString("sl-SI", { maximumFractionDigits: 2 }) + "/100"}</p>
      <p>Izpuščeni odseki in prazne strukturne celice so izvzeti. Ocena je poskusna in ne potrdi prevoda.
        Samodejni delež meri uspešnost preverjanj tehničnih podatkov in prednostnih izrazov. Pomen presodi ročno.</p>
      <p><strong>Uspešna preverjanja · {display(rate)}</strong> · Spremenjeni prevodi {report.rows.filter(r => r.before).length}</p>
      {common.length > 0 && <details><summary>Pogosta opozorila po številu odsekov</summary>
        <ol>{common.map(([label, count]) => <li key={label}>{count} × {label}</li>)}</ol>
      </details>}
      <p>Shranitev nadomesti prejšnje ocene tega opravila v tem brskalniku. Za obnovitev odpri isto opravilo JSON in naloži ocene.</p>
      <div className="pts-line">
        <button type="button" className="button secondary" disabled={busy || !report.rows.some(r => r.values.length)}
          onClick={() => void persist(true)}>Shrani ocene lokalno</button>
        <button type="button" className="button secondary" disabled={busy} onClick={() => void persist(false)}>Naloži ocene</button>
        <span role="status">{notice}</span>
      </div>
      <div className="pts-line">{order.map(level => <strong key={level} style={{color:levels[level][1]}}>
        {levels[level][0]} · {report.rows.filter(r => r.hints.some(h => h.priority === level)).length}
      </strong>)}</div>
      <div className="pts-line">
        <label><input type="checkbox" checked={issuesOnly} onChange={e => setIssuesOnly(e.target.checked)} /> Samo z opozorili ali oceno pod 90</label>
        <button type="button" className="button secondary" onClick={download}>Izvozi poročilo JSON</button>
      </div>
      {active ? <>
        <select aria-label="Odseki po prednosti" value={active.segment.segment_id} onChange={e => setSelected(e.target.value)}>
          {visible.map(r => <option key={r.segment.segment_id} value={r.segment.segment_id}>
            Str. {r.segment.page_number} · {r.hints.length ? levels[r.hints[0].priority][0] : "Brez opozoril"} · {r.points ?? "—"} · {r.segment.edited_translation.slice(0,75)}
          </option>)}
        </select>
        <p>Izvirnik · {active.segment.source_text}</p>
        {active.before && <p>Prvotni prevod · {display(active.before)}<br />{active.segment.translated_text}</p>}
        <p>Trenutni prevod · {display(active.checks)}</p>
        <p><strong>{active.segment.edited_translation}</strong></p>
        {active.hints.map((h,i) => <p key={i} style={{color:levels[h.priority][1]}}><strong>{levels[h.priority][0]}</strong> · {h.message}</p>)}
        <button type="button" className="button secondary" onClick={() => onOpen(active.segment.segment_id)}>Odpri v urejevalniku</button>
        <fieldset disabled={busy}><legend>Ročna ocena odseka · {active.points ?? "—"} / 100</legend>
          <div className="pts-line">{criteria.map(([name, weight], i) => <label key={name}>{name} ({weight} %)
            <input type="number" min={0} max={100} step="any" placeholder="0–100" value={active.values[i] ?? ""}
              onChange={e => {
                const values = criteria.map((_, j) => i === j ? e.target.value : active.values[j] ?? "");
                setNotice("Neshranjene spremembe ocen.");
                setSelected(active.segment.segment_id);
                if (!active.hints.length) setIssuesOnly(false);
                setRatings(new Map(ratings).set(active.segment.segment_id, { revision: active.revision, values }));
              }} />
          </label>)}</div>
        </fieldset>
      </> : <p>Za ta prikaz ni ustreznih prevodov.</p>}
    </>}
  </details>;
}
