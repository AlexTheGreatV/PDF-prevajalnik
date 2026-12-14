"use client";

import { useMemo, useState } from "react";
import { analyse, criteria, levels, order, rankReport, type Rating } from "../lib/pts-report";
import { profiles, type Profile } from "../lib/pts-sl";
import type { TranslationJob } from "../lib/translation-types";

export function PtsReport({ job, profile, onProfile, onOpen }: {
  job: TranslationJob; profile: Profile; onProfile: (value: Profile) => void; onOpen: (id: string) => void;
}) {
  const [ratings, setRatings] = useState(new Map<string, Rating>());
  const [issuesOnly, setIssuesOnly] = useState(false);
  const [selected, setSelected] = useState("");
  const [expanded, setExpanded] = useState(false);
  const data = useMemo(() => analyse(expanded ? job.segments : [], profile, job.source_language),
    [expanded, job.segments, profile, job.source_language]);
  const report = useMemo(() => rankReport(data, ratings), [data, ratings]);
  const visible = report.rows.filter(r => !issuesOnly || r.hints.length || (r.points !== null && r.points < 90));
  const active = visible.find(r => r.segment.segment_id === selected) ?? visible[0];

  function download() {
    const snapshot = { version: "PTS-SL 1.1", profile, criteria, total: report.total, rated: report.rated,
      mean: report.mean, analysed: report.rows.length,
      rows: report.rows.map(({ segment, points, values, hints }) => ({
        id: segment.segment_id, page: segment.page_number, status: segment.status, points, values, hints,
      })) };
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([JSON.stringify(snapshot, null, 2)], { type: "application/json" }));
    link.download = "PTS-SL-1.1.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  return <details className="pts-report" onToggle={e => setExpanded(e.currentTarget.open)}>
    <summary>PTS-SL 1.1 · Poročilo in ročno ocenjevanje</summary>
    {expanded && <>
      <label>Profil dokumenta{" "}
        <select value={profile} onChange={e => onProfile(e.target.value as Profile)}>
          {Object.entries(profiles).map(([id, [label]]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
      <p>Analizirani prevodi {report.rows.length}/{report.total} · Ročno ocenjeni {report.rated}/{report.total}
        {" "}· Povprečje {report.mean === null ? "—" : report.mean.toLocaleString("sl-SI", { maximumFractionDigits: 2 }) + "/100"}</p>
      <p>Izpuščeni odseki in prazne strukturne celice so izvzeti. Ocena je poskusna in ne potrdi prevoda.
        Ocene veljajo za trenutno besedilo v tej seji. Pred zaprtjem jih izvozi.</p>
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
        <p>{active.segment.source_text}</p>
        <p><strong>{active.segment.edited_translation}</strong></p>
        {active.hints.map((h,i) => <p key={i} style={{color:levels[h.priority][1]}}><strong>{levels[h.priority][0]}</strong> · {h.message}</p>)}
        <button type="button" className="button secondary" onClick={() => onOpen(active.segment.segment_id)}>Odpri v urejevalniku</button>
        <fieldset><legend>Ročna ocena odseka · {active.points ?? "—"} / 100</legend>
          <div className="pts-line">{criteria.map(([name, weight], i) => <label key={name}>{name} ({weight} %)
            <input type="number" min={0} max={100} step="any" placeholder="0–100" value={active.values[i] ?? ""}
              onChange={e => {
                const values = criteria.map((_, j) => i === j ? e.target.value : active.values[j] ?? "");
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
