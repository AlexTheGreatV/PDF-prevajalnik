"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { apiBaseUrl, verifyImportedOcrSources } from "../lib/pdf-client";
import type { ReviewedUnitCorrection } from "../lib/si-measurements";
import type { OcrReviewItem } from "../lib/ocr-review";
import { nativeSourceReviewWarning, sourceAwareQcLabel } from "../lib/ocr-review";
import type { PdfAnalysis } from "../lib/pdf-types";
import { createDefaultGlossary } from "../lib/default-glossary";
import { PdfExportPanel, type PdfExportUiState } from "./pdf-export-panel";
import {
  recoverTranslationJobForAnalysis,
  restoreVerifiedOcrItems,
  hasUnresolvedOcrSources,
  createTranslationJob,
  previewTranslationMemoryRefresh,
  applyTranslationMemoryRefresh,
  previewMeasurementNormalization,
  applyMeasurementNormalization,
  editTranslation,
  exportTranslationJob,
  importTranslationJob,
  invalidateStaleOcrApprovals,
  resetTranslation,
  retryFailedTranslation,
  reviewTranslation,
  updateTranslationJobSegment,
} from "../lib/translation-job";
import type { GlossaryEntry, TranslationJob, TranslationSegment, TranslationStatus } from "../lib/translation-types";
import { useLocalTranslation } from "./use-local-translation";
import { TranslationProfileSummary } from "./translation-profile-summary";
import { refreshTranslationProfileMetadata, updateTerminologySources } from "../lib/translation-profile-evaluation";
import { GlossaryManager, type GlossaryProposal } from "./glossary-manager";
import {
  createReviewedCorrectionDraft,
  isGlossarySnapshotStale,
  recordGlossaryUsage,
  resolveGlossarySnapshot,
  type PersistentGlossaryLoadState,
} from "../lib/persistent-glossary";
import {
  canInitializeTranslationJob,
  createTranslationMemoryDraft,
  isTranslationMemorySnapshotStale,
  recordTranslationMemoryUsage,
  translationMemoryDomainScopeLabel,
  type TranslationMemoryLoadState,
} from "../lib/translation-memory";
import { TranslationMemoryManager, type TranslationMemoryProposal } from "./translation-memory-manager";
import { isTranslationUnitSegment } from "../lib/translation-units";
import { determineGuidedStep, type WorkspaceMode } from "../lib/guided-workflow";
import { PtsReport } from "./pts-report";
import type { Profile } from "../lib/pts-sl";
import { GuidedTranslationReview } from "./guided-translation-review";
import type { PdfPreviewState } from "../lib/pdf-preview";

type TranslationFilter = "all" | Exclude<TranslationStatus, "translating">;
const FILTERS: TranslationFilter[] = ["all", "pending", "translated", "reviewed", "failed", "skipped"];
const FILTER_LABELS: Record<(typeof FILTERS)[number], string> = {
  all: "Vsi", pending: "Čakajo", translated: "Prevedeni", reviewed: "Potrjeni", failed: "Napake", skipped: "Preskočeni",
};

export function TranslationWorkspace({ analysis, ocrItems, sourceFile, mode, missingTextPages, onRestoreOcrItems, onPreviewChange }: {
  analysis: PdfAnalysis;
  ocrItems: OcrReviewItem[];
  sourceFile: File;
  mode: WorkspaceMode;
  missingTextPages: number;
  onRestoreOcrItems: (items: OcrReviewItem[]) => void;
  onPreviewChange: (state: PdfPreviewState | null) => void;
}) {
  const importGeneration = useRef(0);
  useLayoutEffect(() => { importGeneration.current += 1; return () => { importGeneration.current += 1; }; }, [analysis, ocrItems, sourceFile]);
  const importRef = useRef<HTMLInputElement | null>(null);
  const recordedGlossaryUsage = useRef(new Map<string, Set<string>>());
  const recordedTranslationMemoryUsage = useRef(new Map<string, Set<string>>());
  const [sourceLanguage, setSourceLanguage] = useState("auto");
  const [targetLanguage, setTargetLanguage] = useState("sl");
  const [translationDomain, setTranslationDomain] = useState("");
  const [customDomain, setCustomDomain] = useState(false);
  const [documentGlossary, setDocumentGlossary] = useState<GlossaryEntry[]>([]);
  const [persistentGlossary, setPersistentGlossary] = useState<PersistentGlossaryLoadState>({ status: "loading" });
  const [glossaryReloadRequest, setGlossaryReloadRequest] = useState(0);
  const [glossaryProposal, setGlossaryProposal] = useState<GlossaryProposal | null>(null);
  const [translationMemory, setTranslationMemory] = useState<TranslationMemoryLoadState>({ status: "loading" });
  const [translationMemoryReloadRequest, setTranslationMemoryReloadRequest] = useState(0);
  const [translationMemoryProposal, setTranslationMemoryProposal] = useState<TranslationMemoryProposal | null>(null);
  const [job, setJob] = useState<TranslationJob | null>(null);
  const [message, setMessage] = useState("Pripravite segmente za lokalni prevod ali ročni pregled.");
  const unitCorrection = useRef<ReviewedUnitCorrection | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void fetch(`${apiBaseUrl}/api/environment`, { signal: controller.signal, cache: "no-store" }).then(async response => {
      if (!response.ok) throw new Error("Strežniškega dokazila merskega popravka ni mogoče preveriti.");
      const data = await response.json();
      if (controller.signal.aborted) return;
      unitCorrection.current = data.reviewed_unit_correction ?? null;
      setJob(current => current ? refreshTranslationProfileMetadata({ ...current, reviewed_unit_correction: unitCorrection.current }) : current);
    }).catch(error => { if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : "Dokazilo merskega popravka ni na voljo."); });
    return () => controller.abort();
  }, []);
  const [filter, setFilter] = useState<TranslationFilter>("all");
  const [ptsProfile, setPtsProfile] = useState<Profile>("TECHNICAL");
  const [guidedReviewIndex, setGuidedReviewIndex] = useState(0);
  const [qcFocusId, setQcFocusId] = useState<string | null>(null);
  useEffect(() => {
    if (qcFocusId) document.getElementById(`translation-${qcFocusId}`)?.focus();
  }, [qcFocusId, filter, mode]);
  const [exportState, setExportState] = useState<PdfExportUiState>({ plan: null, downloadCompleted: false, appliedReplacements: 0 });
  const local = useLocalTranslation(job, setJob);
  const glossary = useMemo(
    () => resolveGlossarySnapshot(documentGlossary, persistentGlossary, createDefaultGlossary()),
    [documentGlossary, persistentGlossary],
  );
  const persistentGlossaryHash = persistentGlossary.status === "ready" ? persistentGlossary.active_set_hash : "";
  const glossaryReady = glossary !== null;
  const translationMemoryReady = canInitializeTranslationJob(true, persistentGlossary.status, translationMemory.status);
  const translationMemoryHash = translationMemory.status === "ready" ? translationMemory.active_set_hash : "";
  const memoryRefreshPreview = useMemo(() => {
    if (!job || local.running || translationMemory.status !== "ready") return null;
    const options = { source_language: sourceLanguage, domain: translationDomain,
      entries: translationMemory.entries, active_set_hash: translationMemory.active_set_hash };
    try {
      return { options, preview: previewTranslationMemoryRefresh(job, options), error: null };
    } catch (error) {
      return { options, preview: null, error: error instanceof Error ? error.message : "Pregled sprememb TM ni uspel." };
    }
  }, [job, local.running, translationMemory, sourceLanguage, translationDomain]);
  const measurementPreview = useMemo(() => job ? previewMeasurementNormalization(job) : null, [job]);

  useEffect(() => {
    // OCR acceptance is external review state; synchronize it before any export can reuse an old approval.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setJob((current) => current ? invalidateStaleOcrApprovals(current, ocrItems) : current);
  }, [ocrItems]);

  useEffect(() => {
    if (!job) return;
    const persistentEntryIds = new Set(job.glossary.filter((entry) => entry.scope === "persistent_user").map((entry) => entry.id));
    const used = job.glossary_usage
      .filter((item) => persistentEntryIds.has(item.glossary_id) && item.outcome === "applied")
      .map((item) => item.glossary_id);
    const jobKey = `${job.created_at}:${job.document_identity?.sha256 ?? job.source_filename}`;
    const recorded = recordedGlossaryUsage.current.get(jobKey) ?? new Set<string>();
    const pending = used.filter((entryId) => !recorded.has(entryId));
    if (pending.length === 0) return;
    pending.forEach((entryId) => recorded.add(entryId));
    recordedGlossaryUsage.current.set(jobKey, recorded);
    void recordGlossaryUsage(pending).catch(() => {
      pending.forEach((entryId) => recorded.delete(entryId));
    });
  }, [job]);

  useEffect(() => {
    if (!job) return;
    const jobKey = `${job.created_at}:${job.document_identity?.sha256 ?? job.source_filename}`;
    const recorded = recordedTranslationMemoryUsage.current.get(jobKey) ?? new Set<string>();
    const pending = job.translation_memory_usage.map((usage) => usage.entry_id).filter((entryId) => !recorded.has(entryId));
    if (!pending.length) return;
    pending.forEach((entryId) => recorded.add(entryId));
    recordedTranslationMemoryUsage.current.set(jobKey, recorded);
    void recordTranslationMemoryUsage(pending).catch(() => pending.forEach((entryId) => recorded.delete(entryId)));
  }, [job]);

  const visibleSegments = useMemo(
    () => job?.segments.filter((segment) =>
      isTranslationUnitSegment(segment) && (filter === "all" || segment.status === filter),
    ) ?? [],
    [job, filter],
  );
  const completed = job?.segments.filter((segment) => isTranslationUnitSegment(segment) && segment.status === "reviewed").length ?? 0;
  const actionable = job?.segments.filter((segment) => isTranslationUnitSegment(segment) && segment.status !== "skipped").length ?? 0;
  const reviewableSegments = job?.segments.filter((segment) =>
    isTranslationUnitSegment(segment) && segment.status === "translated" && Boolean(segment.edited_translation.trim()),
  ) ?? [];
  const guidedSegment = reviewableSegments.length ? reviewableSegments[guidedReviewIndex % reviewableSegments.length] : null;
  const guidedState = determineGuidedStep({
    hasFile: true,
    analysisReady: true,
    missingTextPages,
    ocrItems,
    glossaryStatus: persistentGlossary.status,
    translationMemoryStatus: translationMemory.status,
    translatorAvailable: Boolean(local.status?.available),
    translationRunning: local.running,
    job,
    exportPlan: exportState.plan,
    exportDownloaded: exportState.downloadCompleted,
  });

  function createPreparedJob(): TranslationJob | null {
    if (!glossaryReady || !translationMemoryReady) return null;
    return refreshTranslationProfileMetadata({ ...createTranslationJob(analysis, ocrItems, {
      source_language: sourceLanguage,
      target_language: targetLanguage,
      glossary: glossary!,
      glossary_set_hash: persistentGlossaryHash || null,
      translation_memory: translationMemory.status === "ready" ? translationMemory.entries : [],
      translation_memory_set_hash: translationMemory.status === "ready" ? translationMemory.active_set_hash : null,
      domain: translationDomain,
    }), reviewed_unit_correction: unitCorrection.current });
  }

  function prepare() {
    const prepared = createPreparedJob();
    if (!prepared) return;
    local.cancel();
    setExportState({ plan: null, downloadCompleted: false, appliedReplacements: 0 });
    setJob(prepared);
    setMessage(persistentGlossary.status === "explicitly_skipped"
      ? "Segmenti so pripravljeni brez trajnega glosarja. Prevod zahteva posebej pozoren pregled."
      : "Segmenti so pripravljeni. Prevod lahko vnesete ročno.");
  }

  async function prepareAndTranslate() {
    const prepared = createPreparedJob();
    if (!prepared) return;
    local.cancel();
    setExportState({ plan: null, downloadCompleted: false, appliedReplacements: 0 });
    setJob(prepared);
    setMessage("Segmenti so pripravljeni iz preverjenih lokalnih virov.");
    if (local.status?.available) await local.translate(prepared);
  }

  function refreshMemoryContext() {
    if (!job || local.running || !memoryRefreshPreview?.preview) return;
    try {
      const refreshed = applyTranslationMemoryRefresh(job, memoryRefreshPreview.options, memoryRefreshPreview.preview);
      importGeneration.current += 1;
      setJob(current => current === job ? refreshed.job : current);
      setTranslationDomain(refreshed.job.domain);
      setCustomDomain(false);
      setExportState({ plan: null, downloadCompleted: false, appliedReplacements: 0 });
      setMessage(`Posodobljenih TM-predlogov: ${refreshed.changed_segment_ids.length}. Potrjeni in ročno urejeni prevodi so ohranjeni. Model ni bil ponovno zagnan; drugi prevodi niso ponovno prevedeni.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Osvežitev TM ni uspela.");
    }
  }

  function updateSegment(segmentId: string, update: (segment: TranslationSegment) => TranslationSegment) {
    setJob((current) => current ? updateTranslationJobSegment(current, segmentId, update) : current);
  }

  function changeDocumentGlossary(next: GlossaryEntry[]) {
    setDocumentGlossary(next.map((entry) => ({ ...entry, scope: "document" as const })));
    if (job) setMessage("Navodila dokumenta so spremenjena. Obstoječi prevodi ostajajo nespremenjeni; za nov posnetek izrecno znova pripravite prevod.");
  }

  function addGlossaryEntry() {
    changeDocumentGlossary([...documentGlossary, {
      id: `glossary-${Date.now()}`,
      source_term: "",
      target_term: "",
      case_sensitive: true,
      mode: "exact_segment",
      enabled: true,
      origin: "user",
      scope: "document",
      status: "approved",
      source: "manual",
    }]);
  }

  function updatePersistentGlossary(state: PersistentGlossaryLoadState) {
    setPersistentGlossary(state);
  }

  function exportJob() {
    if (!job) return;
    const url = URL.createObjectURL(new Blob([exportTranslationJob(job)], { type: "application/json" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${analysis.filename.replace(/\.pdf$/i, "")}-translation.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  async function importJob(file: File | null) {
    if (!file) return;
    const generation = ++importGeneration.current;
    try {
      const imported = importTranslationJob(await file.text());
      if (generation !== importGeneration.current) return;
      const options = {
        source_language: imported.source_language,
        target_language: imported.target_language,
        glossary: imported.glossary,
        translation_memory: imported.translation_memory_snapshot,
        translation_memory_set_hash: imported.translation_memory_set_hash,
        domain: imported.domain,
        created_at: imported.created_at,
      };
      const expected = createTranslationJob(analysis, ocrItems, options);
      recoverTranslationJobForAnalysis(imported, expected, ocrItems);
      const verified = await verifyImportedOcrSources(sourceFile, imported);
      if (generation !== importGeneration.current) return;
      const restoredItems = restoreVerifiedOcrItems(imported, expected, ocrItems, verified);
      const compatible = recoverTranslationJobForAnalysis(imported, createTranslationJob(analysis, restoredItems, options), restoredItems);
      if (restoredItems.some((item, index) => item !== ocrItems[index])) onRestoreOcrItems(restoredItems);
      setJob(refreshTranslationProfileMetadata({ ...compatible, reviewed_unit_correction: unitCorrection.current }));
      setDocumentGlossary(compatible.glossary.filter((entry) => entry.scope === "document"));
      setSourceLanguage(imported.source_language);
      setTargetLanguage(imported.target_language);
      setTranslationDomain(imported.domain);
      setCustomDomain(false);
      setMessage(hasUnresolvedOcrSources(compatible)
        ? "Opravilo je obnovljeno. Zastareli OCR zahteva ponovni pregled izreza in potrditev; drugi prevodi so ohranjeni."
        : "Prevajalsko opravilo je bilo uspešno uvoženo.");
    } catch (error) {
      if (generation === importGeneration.current) setMessage(error instanceof Error ? error.message : "Uvoz prevajalskega opravila ni uspel.");
    } finally {
      if (generation === importGeneration.current && importRef.current) importRef.current.value = "";
    }
  }

  const updateTranslationMemory = useCallback((state: TranslationMemoryLoadState) => setTranslationMemory(state), []);

  return (
    <section className={`translation-workspace ${mode === "simple" ? "simple-translation-workspace" : "advanced-translation-workspace"}`}>
      <div className={`translation-header${mode === "simple" ? " advanced-only" : ""}`}>
        <div>
          <span>Prevajalski pregled</span>
          <h2>Pregled prevodov</h2>
          <p>{message}</p>
        </div>
        <div className="translation-languages">
          <label>Izvorni jezik
            <select value={sourceLanguage} onChange={(event) => setSourceLanguage(event.target.value)} disabled={local.running}>
              <option value="auto">Samodejno</option><option value="en">English</option><option value="de">Deutsch</option><option value="sl">Slovenščina</option>
            </select>
          </label>
          <label>Ciljni jezik
            <select value={targetLanguage} onChange={(event) => setTargetLanguage(event.target.value)} disabled={Boolean(job)}>
              <option value="sl">Slovenščina</option><option value="en">English</option><option value="de">Deutsch</option>
            </select>
          </label>
          <label>Področje (neobvezno)
            <select value={customDomain || (translationDomain !== "" && translationDomain !== "technical_datasheets") ? "custom" : translationDomain}
              onChange={event => { const value = event.target.value; setCustomDomain(value === "custom"); setTranslationDomain(value === "custom" ? "" : value); }}
              disabled={local.running} aria-describedby="translation-memory-domain-scope">
              <option value="">Splošno — brez področja</option>
              <option value="technical_datasheets">Tehnični listi</option>
              <option value="custom">Drugo področje …</option>
            </select>
            {(customDomain || (translationDomain !== "" && translationDomain !== "technical_datasheets")) &&
              <input aria-label="Drugo področje" value={translationDomain} onChange={event => setTranslationDomain(event.target.value)} disabled={local.running} placeholder="npr. construction_adhesives" />}
          </label>
        </div>
      </div>

      <p id="translation-memory-domain-scope" className="translation-memory-domain-scope" role="status">
        {translationMemoryDomainScopeLabel(job?.domain ?? translationDomain)}
      </p>
      {job && <div className="advanced-only">
        {measurementPreview && measurementPreview.changes.length > 0 && <details>
          <summary>Predlogi slovenskega merskega zapisa: {measurementPreview.changes.length}</summary>
          <p>Pred uporabo preglejte celotno besedilo. Sprememba potrjenega prevoda razveljavi njegovo potrditev. Izvor in enote se ne popravljajo z ugibanjem.</p>
          <table><thead><tr><th>Enota in izvor</th><th>Pred uporabo</th><th>Po uporabi</th></tr></thead>
            <tbody>{measurementPreview.changes.map(change => <tr key={change.segment_id}>
              <td>{change.segment_id}<p>{change.source}</p>{change.reviewed && <strong>Potrditev bo razveljavljena</strong>}</td>
              <td style={{ whiteSpace: "pre-wrap" }}>{change.before}</td><td style={{ whiteSpace: "pre-wrap" }}>{change.after}</td>
            </tr>)}</tbody></table>
          {measurementPreview.changes.some(change => change.reviewed_correction) && <p>
            Popravek izvorne enote je omejen na ta dokument in segment, z ločenim pripetim strežniškim dokazilom. To ni splošna zamenjava enot.
          </p>}
          <button className="button secondary" disabled={local.running} onClick={() => {
            if (!job) return;
            try {
              const next = applyMeasurementNormalization(job, measurementPreview);
              importGeneration.current += 1;
              setJob(current => current === job ? next : current);
              setExportState({ plan: null, downloadCompleted: false, appliedReplacements: 0 });
              setMessage("Merski zapis je posodobljen. Spremenjeni prevodi zahtevajo ponovni pregled; izvor ostaja nespremenjen.");
            } catch (error) { setMessage(error instanceof Error ? error.message : "Merskega zapisa ni mogoče posodobiti."); }
          }}>Uporabi prikazane spremembe merskega zapisa</button>
        </details>}
        {(sourceLanguage !== job.source_language || translationDomain.trim() !== job.domain) && <p role="status">
          Spremembi jezika in področja še nista uporabljeni v opravilu. Obstoječi prevodi niso ponovno prevedeni.
        </p>}
        {memoryRefreshPreview?.error && <p role="alert">{memoryRefreshPreview.error}</p>}
        {memoryRefreshPreview?.preview && <div aria-label="Predvidene spremembe TM">
          <h3>Predvidene spremembe TM: {memoryRefreshPreview.preview.changes.length}</h3>
          <p>Spodaj so celotni predlogi pred uporabo. Sprememba področja sama ne spremeni prevodov.</p>
          {memoryRefreshPreview.preview.changes.length > 0 ? <table>
            <thead><tr><th>Enota in izvor</th><th>Sedanji prevod</th><th>Predlagani prevod TM</th></tr></thead>
            <tbody>{memoryRefreshPreview.preview.changes.map(change => <tr key={change.segment_id}>
              <td>{change.segment_id} · stran {change.page_number}<p>{change.source}</p></td>
              <td style={{ whiteSpace: "pre-wrap" }}>{change.before || "Brez prevoda"}</td>
              <td style={{ whiteSpace: "pre-wrap" }}>{change.after}</td>
            </tr>)}</tbody>
          </table> : <p>Ni dodatnih besedilnih sprememb. Uporabi se samo izbrani kontekst in ponovno izračuna aktualni QC.</p>}
        </div>}
        <button className="button secondary" disabled={local.running || !memoryRefreshPreview?.preview} onClick={refreshMemoryContext}>
          Uporabi področje in osveži TM-predloge
        </button>
        <p>Osveži samo natančne TM-zadetke pri nepotrjenih, ročno nespremenjenih predlogih. Potrditve, ročni popravki in drugi prevodi ostanejo ohranjeni. Model se ne zažene.</p>
      </div>}

      <div className="advanced-only">
        <GlossaryManager proposal={glossaryProposal} reloadRequest={glossaryReloadRequest} onProposalConsumed={() => setGlossaryProposal(null)} onApprovedEntriesChange={updatePersistentGlossary} />
      </div>

      <div className="advanced-only">
        <TranslationMemoryManager proposal={translationMemoryProposal} reloadRequest={translationMemoryReloadRequest} onProposalConsumed={() => setTranslationMemoryProposal(null)} onApprovedEntriesChange={updateTranslationMemory} />
      </div>

      <div className="advanced-only"><GlossaryEditor entries={documentGlossary} onChange={changeDocumentGlossary} onAdd={addGlossaryEntry} /></div>

      <div className={`translation-provider-status ${local.status?.available ? "available" : "unavailable"}`}>
        <strong>{local.status?.available ? "Lokalni prevajalnik je pripravljen" : "Lokalni prevajalnik ni nameščen"}</strong>
        {local.status && <span>Aktivni profil: {local.status.profile_id} · {local.status.model_id} · {local.status.device}/{local.status.compute_type}</span>}
        <span>{local.statusError ?? local.status?.message ?? (!local.status ? "Preverjam stanje lokalnega prevajalnika …" : "Model je naložen samo lokalno.")}</span>
      </div>

      <div className="translation-actions advanced-only">
        <button className="button" disabled={!glossaryReady || !translationMemoryReady} onClick={prepare}>{job ? "Znova pripravi prevod" : "Pripravi prevod"}</button>
        <button className="button secondary" disabled={!job || !local.status?.available || local.running} onClick={() => void local.translate()}>Prevedi čakajoče</button>
        <button className="button secondary" disabled={!local.running} onClick={local.cancel}>Prekliči</button>
        <button className="button secondary" disabled={!job} onClick={exportJob}>Izvozi JSON</button>
        <button className="button secondary" onClick={() => importRef.current?.click()}>Uvozi JSON</button>
        <input ref={importRef} className="visually-hidden" type="file" accept="application/json,.json" onChange={(event) => void importJob(event.target.files?.[0] ?? null)} />
      </div>
      {persistentGlossary.status === "loading" && <p className="translation-provider-message">Nalaganje trajnega glosarja …</p>}
      {persistentGlossary.status === "error" && <div className="translation-error">
        <p>{persistentGlossary.message} Prevajalsko opravilo ni bilo pripravljeno brez trajnega glosarja.</p>
        <button className="button secondary" onClick={() => setGlossaryReloadRequest((value) => value + 1)}>Poskusi znova</button>
        <button className="button secondary" onClick={() => setPersistentGlossary({ status: "explicitly_skipped" })}>Nadaljuj brez trajnega glosarja</button>
      </div>}
      {persistentGlossary.status === "explicitly_skipped" && <p className="translation-warning">Nadaljujete brez trajnega glosarja. Uporabljena bodo samo dokumentna navodila in vgrajeni izrazi.</p>}
      {translationMemory.status === "loading" && <p className="translation-provider-message">Nalaganje prevajalskega spomina …</p>}
      {translationMemory.status === "error" && <div className="translation-error">
        <p>{translationMemory.message} Prevajalsko opravilo še ni pripravljeno s preverjenim posnetkom TM.</p>
        <button className="button secondary" onClick={() => setTranslationMemoryReloadRequest((value) => value + 1)}>Poskusi znova</button>
        <button className="button secondary" onClick={() => setTranslationMemory({ status: "explicitly_skipped" })}>Nadaljuj brez prevajalskega spomina</button>
      </div>}
      {translationMemory.status === "explicitly_skipped" && <p className="translation-warning">Nadaljujete brez lokalnega prevajalskega spomina.</p>}

      {mode === "simple" && !["review_translations", "prepare_pdf", "download_pdf", "complete"].includes(guidedState.step) && (
        <section className="guided-next-step" aria-live="polite">
          <span>Naslednji korak</span>
          <h2>{guidedState.label}</h2>
          <p>{guidedState.explanation}</p>
          {guidedState.step === "prepare_translation" && <button className="button" disabled={guidedState.blocked || !local.status?.available} onClick={() => void prepareAndTranslate()}>Pripravi in prevedi</button>}
          {guidedState.step === "translate" && <button className="button" disabled={guidedState.blocked} onClick={() => void local.translate()}>{guidedState.label}</button>}
          {guidedState.step === "review_text_issues" && <a className="button" href="#ocr-review">Preglej OCR območja</a>}
        </section>
      )}

      {job && (
        <>
          {local.message && <p className="translation-provider-message">{local.message}</p>}
          {local.running && <div className="translation-progress"><span>{local.progress.completed} od {local.progress.total} segmentov</span><progress value={local.progress.completed} max={local.progress.total || 1} /></div>}
          <div className="translation-progress">
            <span>{completed} od {actionable} prevodov potrjenih</span>
            <progress value={completed} max={actionable || 1} />
          </div>
          <div className="advanced-only"><TranslationProfileSummary
              job={job}
              onTerminologySourcesChange={(sources) => setJob((current) => current ? updateTerminologySources(current, sources) : current)}
            /></div>
          {isGlossarySnapshotStale(job, persistentGlossaryHash) && <p className="translation-warning">Glosar je bil po prevodu spremenjen. Obstoječi prevodi ostajajo nespremenjeni; za uporabo novega nabora izrecno znova pripravite prevod.</p>}
          {isTranslationMemorySnapshotStale(job, translationMemoryHash) && <p className="translation-warning">Prevajalski spomin je bil po pripravi opravila spremenjen. Odprti prevodi ostajajo nespremenjeni; nov posnetek se uporabi šele ob izrecni ponovni pripravi.</p>}
          {job.target_language === "sl" && <PtsReport
            key={job.created_at + (job.document_identity?.sha256 ?? job.source_filename)}
            job={job} profile={ptsProfile} onProfile={setPtsProfile}
            onOpen={id => {
              setFilter("all");
              setQcFocusId(id);
              document.getElementById("translation-" + id)?.focus();
            }}
          />}
          {mode === "simple" && guidedSegment && <GuidedTranslationReview
            profile={ptsProfile} setProfile={setPtsProfile}
            segment={guidedSegment}
            sourceLanguage={job.source_language}
            targetLanguage={job.target_language}
            sourceWarning={nativeSourceReviewWarning(guidedSegment, ocrItems)}
            position={guidedReviewIndex % reviewableSegments.length + 1}
            total={reviewableSegments.length}
            onEdit={(text) => updateSegment(guidedSegment.segment_id, (current) => editTranslation(current, text))}
            onReview={() => updateSegment(guidedSegment.segment_id, reviewTranslation)}
            onNext={() => setGuidedReviewIndex((value) => value + 1)}
          />}
          {(mode === "advanced" || (["prepare_pdf", "download_pdf", "complete"].includes(guidedState.step) && !guidedSegment)) && <PdfExportPanel
            sourceFile={sourceFile}
            job={job}
            analysis={analysis}
            ocrItems={ocrItems}
            simpleMode={mode === "simple"}
            onStateChange={setExportState}
            onPreviewChange={onPreviewChange}
            onSettingsChange={(settings) => setJob(current => current ? { ...current, export_settings: settings } : current)}
            onNavigateSegment={(id) => { setFilter("all"); setQcFocusId(id); document.getElementById(`translation-${id}`)?.focus(); }}
          />}
          {mode === "simple" && qcFocusId && job.segments.filter((segment) => segment.segment_id === qcFocusId).map((segment) => <TranslationSegmentRow
              key={segment.segment_id} segment={segment} sourceWarning={nativeSourceReviewWarning(segment, ocrItems)}
            onEdit={(text) => updateSegment(segment.segment_id, (current) => editTranslation(current, text))}
            onReview={() => updateSegment(segment.segment_id, reviewTranslation)}
            onReset={() => updateSegment(segment.segment_id, resetTranslation)}
            onRetry={() => updateSegment(segment.segment_id, retryFailedTranslation)}
            onPropose={() => setGlossaryProposal({ key: segment.segment_id, ...createReviewedCorrectionDraft(segment) })}
            onProposeMemory={() => setTranslationMemoryProposal({ key: segment.segment_id, ...createTranslationMemoryDraft(segment, job) })}
          />)}
          <div className="translation-filters advanced-only" aria-label="Filtri prevodov">
            {FILTERS.map((value) => <button key={value} className={filter === value ? "active" : ""} onClick={() => setFilter(value)}>{FILTER_LABELS[value]}</button>)}
          </div>
          <div className="translation-segments advanced-only">
            {visibleSegments.map((segment) => (
                <TranslationSegmentRow key={segment.segment_id} segment={segment} sourceWarning={nativeSourceReviewWarning(segment, ocrItems)}
                onEdit={(text) => updateSegment(segment.segment_id, (current) => editTranslation(current, text))}
                onReview={() => updateSegment(segment.segment_id, reviewTranslation)}
                onReset={() => updateSegment(segment.segment_id, resetTranslation)}
                onRetry={() => updateSegment(segment.segment_id, retryFailedTranslation)}
                onPropose={() => setGlossaryProposal({ key: `${segment.segment_id}-${Date.now()}`, ...createReviewedCorrectionDraft(segment) })}
                onProposeMemory={() => job && setTranslationMemoryProposal({ key: `${segment.segment_id}-${Date.now()}`, ...createTranslationMemoryDraft(segment, job) })} />
            ))}
            {visibleSegments.length === 0 && <p>V tem filtru ni segmentov.</p>}
          </div>
        </>
      )}
    </section>
  );
}

function TranslationSegmentRow({ segment, sourceWarning, onEdit, onReview, onReset, onRetry, onPropose, onProposeMemory }: {
  sourceWarning?: string | null;
  segment: TranslationSegment; onEdit: (text: string) => void; onReview: () => void; onReset: () => void; onRetry: () => void; onPropose: () => void; onProposeMemory: () => void;
}) {
  return (
    <article id={`translation-${segment.segment_id}`} tabIndex={-1} className={`translation-segment translation-${segment.status}`}>
      <header>
        <strong>Stran {segment.page_number} · {segment.block_type}</strong>
        <span>{segment.status} · besedilo: {segment.source_text_origin === "accepted_ocr" ? (segment.accepted_ocr_source?.revision_id ? "potrjeni OCR" : "OCR čaka ponovno potrditev") : "native"} · prevod: {segment.translation_origin === "mixed" ? "mešano (TM + lokalni model)" : segment.translation_origin ?? "še ni"}</span>
      </header>
      <div className="translation-state-grid" aria-label="Stanje pregleda in kakovosti">
        <span><strong>Uporabniški pregled</strong>{reviewStateLabel(segment)}</span>
        <span><strong>Avtomatski QC</strong>{sourceAwareQcLabel(segment, sourceWarning)}</span>
      </div>
      <div className="translation-columns">
        <div><h3>Izvorno</h3><pre>{segment.source_text || "Ni izvornega besedila."}</pre></div>
        {segment.skip_reason
          ? <div><h3>Prevod</h3><p className="translation-skip">Preskočeno: {segment.skip_reason}</p></div>
          : <label><span>Prevod</span><textarea value={segment.edited_translation} onChange={(event) => onEdit(event.target.value)} placeholder="Vnesite slovenski prevod" /></label>}
      </div>
      {segment.glossary_matches.length > 0 && <div className="glossary-matches">Slovar: {segment.glossary_matches.map((match) => `${match.matched_text} → ${match.mode === "do_not_translate" ? "ne prevajaj" : match.target_term} (${match.mode})`).join(", ")}</div>}
      {segment.glossary_entry_id && <div className="translation-origin">Uporabljen slovarski vnos: {segment.glossary_entry_id}</div>}
      {segment.translation_memory_entry_id && <div className="translation-origin">Prevajalski spomin: {segment.translation_memory_entry_id} · rev. {segment.translation_memory_revision} · exact</div>}
      {segment.model_id && <div className="translation-origin">Model: {segment.model_id}</div>}
      {segment.needs_review && <p className="translation-warning">Potreben je ročni pregled.</p>}
      {sourceWarning && <p className="translation-warning" role="note">{sourceWarning} <a href="#ocr-review">Preglej OCR območje</a></p>}
      {segment.source_text_origin === "accepted_ocr" && !segment.accepted_ocr_source?.revision_id && <p className="translation-warning">Prevod je shranjen, vendar OCR-povezava ni potrjena. <a href="#ocr-review-list">Preglej izvorni izrez in ponovno potrdi OCR</a>. Nato ločeno potrdi prevod te različice.</p>}
      {segment.current_qc?.findings.map((finding, index) => <p className={finding.severity === "blocking" ? "translation-error" : "translation-warning"} key={`${finding.code}-${finding.glossary_entry_id ?? index}`}>{finding.message}</p>)}
      {(segment.warnings.length > 0 || segment.placeholder_attempts.length > 0 || (segment.terminology_attempts?.length ?? 0) > 0) && <details className="translation-history">
        <summary>Zgodovina prevajanja in ponovnih poskusov</summary>
        {segment.warnings.length > 0 && <p>Pretekla opozorila: {segment.warnings.join(", ")}</p>}
        {segment.placeholder_attempts.length > 0 && <p>Poskusi placeholderjev: {segment.placeholder_attempts.length}</p>}
        {segment.terminology_attempts?.map((attempt, index) => <div key={index}>
          <p>Ponovni prevod celotnega segmenta s terminološkim kontekstom · {attempt.reason}</p>
          <p>Predlog pred poskusom: {attempt.before}</p>
          {attempt.candidates.map((candidate, candidateIndex) => <p key={candidateIndex}>Modelni kandidat: {candidate}</p>)}
          <p>{attempt.selected === null ? "Obstoječi predlog je ohranjen; kandidat zahteva pregled." : "Izbran preverjeni osnutek; uporabniška potrditev je še potrebna."}</p>
        </div>)}
      </details>}
      {segment.chunks.length > 1 && <details className="translation-chunks">
        <summary>Zgodovinski modelni deli: {segment.chunks.filter((chunk) => chunk.status === "translated").length}/{segment.chunks.length}</summary>
        {segment.translation_origin === "manual" && <p>Ti deli pripadajo prejšnjemu prevajanju. Aktualni QC preverja celoten ročno urejeni segment.</p>}
        {segment.chunks.map((chunk) => <div key={chunk.chunk_id} className={`translation-chunk ${chunk.status}`}>
          <strong>{chunk.chunk_id} · {chunk.status} · {chunk.translation_origin === "translation_memory" ? "natančen zadetek TM" : chunk.translation_origin === "provider" ? "lokalni model" : "brez izvora"}</strong>
          <p>{chunk.source_text}</p>
          {chunk.translated_text && <p>{chunk.translated_text}</p>}
          {chunk.translation_memory_entry_id && <small>TM exact za celotno prevajalsko enoto: {chunk.translation_memory_entry_id} · rev. {chunk.translation_memory_revision} · {chunk.translation_memory_domain || "splošno"}</small>}
          {chunk.decoding && <small>{chunk.source_token_count} vhodnih tokenov · {chunk.decoding.output_token_count}/{chunk.decoding.max_decoding_length} izhodnih</small>}
          {chunk.warnings.length > 0 && <small>Opozorila: {chunk.warnings.join(", ")}</small>}
        </div>)}
      </details>}
      {segment.error && <p className="translation-error">{segment.error}</p>}
      {!segment.skip_reason && <div className="translation-row-actions">
        <button className="button secondary" disabled={!segment.edited_translation.trim() || (segment.source_text_origin === "accepted_ocr" && !segment.accepted_ocr_source?.revision_id)} onClick={onReview}>Potrdi prevod</button>
        <button className="button secondary" onClick={onReset}>Ponastavi</button>
        {segment.status === "reviewed" && segment.translation_origin === "manual" && <button className="button secondary" onClick={onPropose}>Predlagaj za glosar</button>}
        {segment.status === "reviewed" && segment.translation_origin === "manual" && <button className="button secondary" onClick={onProposeMemory}>Predlagaj za prevajalski spomin</button>}
        {segment.status === "failed" && <button className="button secondary" onClick={onRetry}>Poskusi znova</button>}
      </div>}
    </article>
  );
}

function reviewStateLabel(segment: TranslationSegment): string {
  if (segment.status !== "reviewed" || !segment.review_state) return "Ni potrjeno";
  return segment.review_state.origin === "local_user_action"
    ? "Uporabniško potrjeno za trenutno besedilo"
    : "Potrjeno v starejšem ali uvoženem opravilu; izvor potrditve ni znan";
}


function GlossaryEditor({ entries, onChange, onAdd }: { entries: GlossaryEntry[]; onChange: (entries: GlossaryEntry[]) => void; onAdd: () => void }) {
  function update(id: string, value: Partial<GlossaryEntry>) { onChange(entries.map((entry) => entry.id === id ? { ...entry, ...value } : entry)); }
  return <div className="glossary-editor">
    <div className="translation-subhead"><div><h3>Navodila trenutnega dokumenta</h3><p>Ti vnosi imajo najvišjo prednost in se shranijo samo v izvoženo opravilo.</p></div><button className="button secondary" onClick={onAdd}>Dodaj navodilo</button></div>
    {entries.length === 0 && <p>Dokument nima posebnih terminoloških navodil.</p>}
    {entries.map((entry) => <div className="glossary-row" key={entry.id}>
      <span className="glossary-origin user">Dokument</span>
      <label><input type="checkbox" checked={entry.enabled} onChange={(event) => update(entry.id, { enabled: event.target.checked })} /> Vključeno</label>
      <input aria-label="Izvorni izraz" placeholder="Izvorni izraz" value={entry.source_term} onChange={(event) => update(entry.id, { source_term: event.target.value })} />
      <input aria-label="Ciljni izraz" placeholder="Ciljni izraz" value={entry.target_term} disabled={entry.mode === "do_not_translate"} onChange={(event) => update(entry.id, { target_term: event.target.value })} />
      <select aria-label="Način slovarja" value={entry.mode} onChange={(event) => update(entry.id, { mode: event.target.value as GlossaryEntry["mode"] })}>
        <option value="exact_segment">Celoten segment</option>
        <option value="do_not_translate">Ne prevajaj</option>
        <option value="preferred">Priporočilo</option>
        <option value="locked_inline">Zaklenjeno v povedi</option>
      </select>
      <label><input type="checkbox" checked={entry.case_sensitive} onChange={(event) => update(entry.id, { case_sensitive: event.target.checked })} /> Razlikuj črke</label>
      <button className="button secondary" onClick={() => onChange(entries.filter((item) => item.id !== entry.id))}>Odstrani</button>
    </div>)}
  </div>;
}
