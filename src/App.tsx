import React, {useCallback, useEffect, useRef, useState} from 'react';
import {BatchQueueView} from './components/BatchQueueView';
import {DicomDirModal} from './components/DicomDirModal';
import {DicomInspectorModal} from './components/DicomInspectorModal';
import {DicomTagsView} from './components/DicomTagsView';
import {DicomViewport} from './components/DicomViewport';
import {InspectorPanel} from './components/InspectorPanel';
import {OfflineIndicator} from './components/PWAInstallButton';
import {PlatformPwaView} from './components/PlatformPwaView';
import {QueueSidebar} from './components/QueueSidebar';
import {usePWAUpdate} from './hooks/usePWAUpdate';
import {usePersistedSettings} from './hooks/usePersistedSettings';
import {
  BlackoutRect,
  ConversionArtifact,
  ConversionReport,
  ConversionReportEntry,
  DicomContentType,
  DicomDirSeries,
  ExportProfile,
  OverlayField,
  QueueItem,
  WindowPreset,
} from './types/dicom';
import {applyExportProfile} from './utils/anonymizer';
import {
  DicomParseError,
  isDicomDirBuffer,
  parseDicomBuffer,
  parseDicomDirBuffer,
} from './utils/dicomParser';
import {exportSingleDicom, packageBatchZip, triggerBlobDownload} from './utils/exporter';
import {
  buildConversionReport,
  buildReportFileName,
  moveQueueItem,
  prioritizeQueueItem,
  resetFailedQueueItems,
} from './utils/queueHelpers';
import {createDemoDicomFiles} from './utils/syntheticDicom';

type ActiveSection = 'workspace' | 'batch' | 'tags' | 'platform';

interface PendingDicomDirImport {
  series: DicomDirSeries[];
  fileMap: Map<string, File>;
}

export default function App() {
  const {options, locale, theme, setOptions, setLocale, setTheme, resetAllSettings} =
    usePersistedSettings();
  const {updateAvailable, applyUpdate, dismissUpdate} = usePWAUpdate();

  const [activeSection, setActiveSection] = useState<ActiveSection>('workspace');
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [inspectedItemId, setInspectedItemId] = useState<string | null>(null);
  const [blackoutDrawMode, setBlackoutDrawMode] = useState(false);

  // Export & Batch Runner State
  const [isExportingSingle, setIsExportingSingle] = useState(false);
  const [isBatchRunning, setIsBatchRunning] = useState(false);
  const [isBatchPaused, setIsBatchPaused] = useState(false);
  const [overallProgress, setOverallProgress] = useState(0);
  const [lastReport, setLastReport] = useState<ConversionReport | null>(null);
  const [lastReportFileName, setLastReportFileName] = useState('');
  const [batchZipBlob, setBatchZipBlob] = useState<Blob | null>(null);
  const [notice, setNotice] = useState<{text: string; tone: 'info' | 'success' | 'error'} | null>(
    null
  );
  const [pendingDicomDir, setPendingDicomDir] = useState<PendingDicomDirImport | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const pausedRef = useRef(false);
  const cancelledRef = useRef(false);

  const showNotice = useCallback((text: string, tone: 'info' | 'success' | 'error' = 'info') => {
    setNotice({text, tone});
  }, []);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 5000);
    return () => window.clearTimeout(t);
  }, [notice]);

  const loadDemoStudies = useCallback(async () => {
    const demos = createDemoDicomFiles();
    const parsedItems: QueueItem[] = [];

    for (const demo of demos) {
      const id = `demo-${demo.fileName}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      try {
        const parsed = await parseDicomBuffer(demo.bytes, demo.fileName, demo.fileName, id, true);
        parsedItems.push({
          id,
          fileName: demo.fileName,
          fileSize: demo.bytes.byteLength,
          status: 'queued',
          progress: 0,
          parsed,
          diagnostic: parsed.diagnostic,
          artifacts: [],
          blackoutRects: [],
        });
      } catch (err) {
        parsedItems.push({
          id,
          fileName: demo.fileName,
          fileSize: demo.bytes.byteLength,
          status: err instanceof DicomParseError && err.isNonImage ? 'skipped' : 'failed',
          progress: 0,
          errorMessage: err instanceof Error ? err.message : String(err),
          diagnostic: err instanceof DicomParseError ? err.diagnostic : undefined,
          artifacts: [],
          blackoutRects: [],
        });
      }
    }

    setQueue(parsedItems);
    setSelectedId(parsedItems[0]?.id ?? null);
    setLastReport(null);
    setBatchZipBlob(null);
    setOverallProgress(0);
  }, []);

  // Load realistic demo studies automatically on initial mount so the viewport is immediately live
  useEffect(() => {
    void loadDemoStudies();
  }, [loadDemoStudies]);

  const ingestFileList = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;

      // Check if folder/selection contains a DICOMDIR index file
      const dicomDirFile = files.find((f) => f.name.toUpperCase() === 'DICOMDIR');
      if (dicomDirFile && files.length > 1) {
        try {
          const dirBytes = new Uint8Array(await dicomDirFile.arrayBuffer());
          if (isDicomDirBuffer(dirBytes)) {
            const series = parseDicomDirBuffer(dirBytes);
            if (series.length > 0) {
              const fileMap = new Map<string, File>();
              for (const f of files) {
                const rel = (f as File & {webkitRelativePath?: string}).webkitRelativePath || f.name;
                const normalized = rel.replace(/\\/g, '/').toUpperCase();
                fileMap.set(normalized, f);
                fileMap.set(f.name.toUpperCase(), f);
              }
              setPendingDicomDir({series, fileMap});
              return;
            }
          }
        } catch {
          // Fall through to normal file import
        }
      }

      const newItems: QueueItem[] = [];
      let loadedCount = 0;
      let skippedCount = 0;
      let failedCount = 0;

      let processedIdx = 0;
      for (const file of files) {
        if (file.name.startsWith('.') || file.name.toUpperCase() === 'DICOMDIR') continue;
        const id = `file-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        try {
          const bytes = new Uint8Array(await file.arrayBuffer());
          const relPath =
            (file as File & {webkitRelativePath?: string}).webkitRelativePath || file.name;
          const parsed = await parseDicomBuffer(bytes, file.name, relPath, id);
          newItems.push({
            id,
            fileName: file.name,
            fileSize: file.size,
            status: 'queued',
            progress: 0,
            parsed,
            sourceFile: file,
            diagnostic: parsed.diagnostic,
            artifacts: [],
            blackoutRects: [],
          });
          loadedCount++;
        } catch (err) {
          const isNonImage = err instanceof DicomParseError && err.isNonImage;
          if (isNonImage) skippedCount++;
          else failedCount++;
          newItems.push({
            id,
            fileName: file.name,
            fileSize: file.size,
            status: isNonImage ? 'skipped' : 'failed',
            progress: 0,
            sourceFile: file,
            diagnostic: err instanceof DicomParseError ? err.diagnostic : undefined,
            errorMessage: err instanceof Error ? err.message : String(err),
            artifacts: [],
            blackoutRects: [],
          });
        }
        processedIdx++;
        if (processedIdx % 4 === 0) {
          await new Promise((r) => setTimeout(r, 0));
        }
      }

      if (newItems.length > 0) {
        setQueue((prev) => [...prev, ...newItems]);
        const firstValid = newItems.find((i) => i.parsed) ?? newItems[0];
        if (firstValid) setSelectedId(firstValid.id);
        const detailDe = [
          skippedCount > 0 ? `${skippedCount} übersprungen` : '',
          failedCount > 0 ? `${failedCount} fehlerhaft` : '',
        ]
          .filter(Boolean)
          .join(', ');
        const detailEn = [
          skippedCount > 0 ? `${skippedCount} skipped` : '',
          failedCount > 0 ? `${failedCount} failed` : '',
        ]
          .filter(Boolean)
          .join(', ');
        showNotice(
          locale === 'de'
            ? `${loadedCount} DICOM-Datei(en) importiert${detailDe ? ` (${detailDe})` : ''}.`
            : `Imported ${loadedCount} DICOM file(s)${detailEn ? ` (${detailEn})` : ''}.`,
          loadedCount > 0 ? 'success' : failedCount > 0 ? 'error' : 'info'
        );
      }
    },
    [locale, showNotice]
  );

  const handleConfirmDicomDirSeries = async (selectedSeriesIds: string[]) => {
    if (!pendingDicomDir) return;
    const {series, fileMap} = pendingDicomDir;
    setPendingDicomDir(null);

    const chosen = series.filter((s) => selectedSeriesIds.includes(s.id));
    const matchedFiles: File[] = [];
    for (const s of chosen) {
      for (const p of s.filePaths) {
        const upper = p.toUpperCase();
        const baseName = upper.split('/').pop() || upper;
        let match: File | undefined = fileMap.get(baseName);
        if (!match) {
          for (const [key, candidate] of fileMap.entries()) {
            if (key.endsWith(upper)) {
              match = candidate;
              break;
            }
          }
        }
        if (match && !matchedFiles.includes(match)) {
          matchedFiles.push(match);
        }
      }
    }

    if (matchedFiles.length > 0) {
      await ingestFileList(matchedFiles);
    } else {
      showNotice(
        locale === 'de'
          ? 'Keine passenden Bilddateien für die gewählten DICOMDIR-Serien gefunden.'
          : 'No matching image files found for the selected DICOMDIR series.',
        'error'
      );
    }
  };

  const selectedItem = queue.find((item) => item.id === selectedId) ?? queue[0] ?? null;
  const activeDicom = selectedItem?.parsed ?? null;

  const handleAddBlackoutRect = (rect: BlackoutRect) => {
    if (!selectedItem) return;
    setQueue((prev) =>
      prev.map((item) =>
        item.id === selectedItem.id
          ? {...item, blackoutRects: [...item.blackoutRects, rect]}
          : item
      )
    );
  };

  const handleAddHeaderBlackout = () => {
    if (!selectedItem) return;
    const headerRect: BlackoutRect = {
      id: `header-mask-${Date.now()}`,
      x: 0,
      y: 0,
      width: 1,
      height: 0.115,
      label: locale === 'de' ? 'Kopfzeile (Top 11.5%)' : 'Header strip (Top 11.5%)',
    };
    handleAddBlackoutRect(headerRect);
    showNotice(
      locale === 'de'
        ? 'Kopfzeile geschwärzt — gilt für Vorschau und Export.'
        : 'Header redacted — applied to preview and export.',
      'info'
    );
  };

  const handleRemoveBlackoutRect = (rectId: string) => {
    setOptions((prev) => ({
      ...prev,
      blackoutRects: prev.blackoutRects.filter((r) => r.id !== rectId),
    }));
    setQueue((prev) =>
      prev.map((item) => ({
        ...item,
        blackoutRects: item.blackoutRects.filter((r) => r.id !== rectId),
      }))
    );
  };

  const handleClearBlackoutRects = () => {
    if (!selectedItem) return;
    setOptions((prev) => ({...prev, blackoutRects: []}));
    setQueue((prev) =>
      prev.map((item) =>
        item.id === selectedItem.id ? {...item, blackoutRects: []} : item
      )
    );
  };

  const handleSelectWindowPreset = (preset: WindowPreset) => {
    setOptions((prev) => ({
      ...prev,
      windowPreset: preset,
      windowCenterOverride: null,
      windowWidthOverride: null,
    }));
  };

  const handleResetImageEdits = () => {
    setOptions((prev) => ({
      ...prev,
      windowPreset: WindowPreset.AUTO,
      windowCenterOverride: null,
      windowWidthOverride: null,
      clipLimit: 1.2,
      gamma: 1.0,
      invert: false,
      rotation: 0,
      flipHorizontal: false,
      fpsOverride: null,
    }));
  };

  const handleSelectProfile = (profile: ExportProfile) => {
    setOptions((prev) => applyExportProfile(profile, prev));
  };

  const handleToggleOverlayField = (field: OverlayField) => {
    setOptions((prev) => {
      const exists = prev.overlayFields.includes(field);
      return {
        ...prev,
        exportProfile: ExportProfile.CUSTOM,
        overlayFields: exists
          ? prev.overlayFields.filter((f) => f !== field)
          : [...prev.overlayFields, field],
      };
    });
  };

  const handleExportCurrent = async () => {
    if (!selectedItem?.parsed) return;
    setIsExportingSingle(true);
    try {
      const artifacts = await exportSingleDicom(
        selectedItem.parsed,
        options,
        selectedItem.blackoutRects,
        locale
      );
      setQueue((prev) =>
        prev.map((item) =>
          item.id === selectedItem.id
            ? {...item, status: 'done', progress: 100, artifacts}
            : item
        )
      );
      // Download primary artifact immediately (or ZIP if multiple)
      if (artifacts.length === 1) {
        triggerBlobDownload(artifacts[0].blob, artifacts[0].fileName);
      } else if (artifacts.length > 1) {
        const singleReport = buildConversionReport(
          [
            {
              sourceFile: selectedItem.fileName,
              contentType: selectedItem.parsed.contentType,
              modality: selectedItem.parsed.metadata.modality,
              frameCount: selectedItem.parsed.metadata.numberOfFrames,
              fps:
                selectedItem.parsed.contentType === DicomContentType.MOVING_IMAGE
                  ? options.fpsOverride ?? selectedItem.parsed.metadata.cineRate
                  : null,
              outputs: artifacts.map((a) => a.fileName),
              anonymized: options.anonymizeOverlay || options.anonymizeSidecars,
              blackoutRegionCount: options.blackoutRects.length + selectedItem.blackoutRects.length,
            },
          ],
          [],
          options
        );
        const repName = buildReportFileName();
        const zipBlob = await packageBatchZip(artifacts, singleReport, repName);
        triggerBlobDownload(
          zipBlob,
          `${selectedItem.fileName.replace(/\.(dcm|dicom)$/i, '')}_export.zip`
        );
      }

      showNotice(
        locale === 'de'
          ? `${selectedItem.fileName} erfolgreich exportiert (${artifacts.length} Dateien).`
          : `Exported ${selectedItem.fileName} (${artifacts.length} files).`,
        'success'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showNotice(msg, 'error');
    } finally {
      setIsExportingSingle(false);
    }
  };

  const handleStartBatch = async () => {
    if (queue.length === 0 || isBatchRunning) return;
    setActiveSection('batch');
    setIsBatchRunning(true);
    setIsBatchPaused(false);
    pausedRef.current = false;
    cancelledRef.current = false;
    setOverallProgress(0);
    setBatchZipBlob(null);

    const snapshot = [...queue];
    const results: ConversionReportEntry[] = [];
    const failures: Array<{sourceFile: string; message: string}> = [];
    const allArtifacts: ConversionArtifact[] = [];

    for (let i = 0; i < snapshot.length; i++) {
      // Wait while paused
      while (pausedRef.current && !cancelledRef.current) {
        await new Promise((r) => setTimeout(r, 150));
      }

      const item = snapshot[i];
      if (cancelledRef.current) {
        setQueue((prev) =>
          prev.map((q) => (q.id === item.id && q.status !== 'done' ? {...q, status: 'cancelled'} : q))
        );
        continue;
      }

      if (item.status === 'skipped') {
        setOverallProgress(Math.round(((i + 1) / snapshot.length) * 100));
        continue;
      }

      if (!item.parsed) {
        const msg = item.errorMessage || 'Datei konnte nicht als DICOM gelesen werden.';
        failures.push({sourceFile: item.fileName, message: msg});
        setQueue((prev) =>
          prev.map((q) => (q.id === item.id ? {...q, status: 'failed', errorMessage: msg} : q))
        );
        setOverallProgress(Math.round(((i + 1) / snapshot.length) * 100));
        continue;
      }

      setQueue((prev) =>
        prev.map((q) => (q.id === item.id ? {...q, status: 'processing', progress: 5} : q))
      );

      try {
        const artifacts = await exportSingleDicom(
          item.parsed,
          options,
          item.blackoutRects,
          locale,
          (pct) => {
            setQueue((prev) => prev.map((q) => (q.id === item.id ? {...q, progress: pct} : q)));
            const combined = ((i + pct / 100) / snapshot.length) * 100;
            setOverallProgress(Math.min(99, Math.round(combined)));
          }
        );

        allArtifacts.push(...artifacts);
        results.push({
          sourceFile: item.fileName,
          contentType: item.parsed.contentType,
          modality: item.parsed.metadata.modality,
          frameCount: item.parsed.metadata.numberOfFrames,
          fps:
            item.parsed.contentType === DicomContentType.MOVING_IMAGE
              ? options.fpsOverride ?? item.parsed.metadata.cineRate
              : null,
          outputs: artifacts.map((a) => a.fileName),
          anonymized: options.anonymizeOverlay || options.anonymizeSidecars,
          blackoutRegionCount: options.blackoutRects.length + item.blackoutRects.length,
        });

        setQueue((prev) =>
          prev.map((q) =>
            q.id === item.id ? {...q, status: 'done', progress: 100, artifacts} : q
          )
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        failures.push({sourceFile: item.fileName, message: msg});
        setQueue((prev) =>
          prev.map((q) =>
            q.id === item.id ? {...q, status: 'failed', progress: 0, errorMessage: msg} : q
          )
        );
      }
    }

    const report = buildConversionReport(results, failures, options);
    const reportName = buildReportFileName();
    setLastReport(report);
    setLastReportFileName(reportName);

    if (allArtifacts.length > 0) {
      const zip = await packageBatchZip(allArtifacts, report, reportName);
      setBatchZipBlob(zip);
    }

    setOverallProgress(100);
    setIsBatchRunning(false);
    setIsBatchPaused(false);
    showNotice(
      cancelledRef.current
        ? locale === 'de'
          ? 'Batch-Durchlauf abgebrochen.'
          : 'Batch run cancelled.'
        : locale === 'de'
          ? `Batch abgeschlossen: ${results.length} erfolgreich, ${failures.length} fehlgeschlagen.`
          : `Batch finished: ${results.length} succeeded, ${failures.length} failed.`,
      failures.length > 0 ? 'error' : 'success'
    );
  };

  const handleTogglePause = () => {
    pausedRef.current = !pausedRef.current;
    setIsBatchPaused(pausedRef.current);
  };

  const handleCancelBatch = () => {
    cancelledRef.current = true;
    pausedRef.current = false;
    setIsBatchPaused(false);
  };

  const handleReloadFailed = useCallback(async () => {
    const current = [...queue];
    const updated: QueueItem[] = [];
    for (const item of current) {
      if (item.status !== 'failed' && item.status !== 'cancelled') {
        updated.push(item);
        continue;
      }
      if (!item.parsed && item.sourceFile) {
        try {
          const bytes = new Uint8Array(await item.sourceFile.arrayBuffer());
          const relPath =
            (item.sourceFile as File & {webkitRelativePath?: string}).webkitRelativePath ||
            item.fileName;
          const parsed = await parseDicomBuffer(bytes, item.fileName, relPath, item.id);
          updated.push({
            ...item,
            status: 'queued',
            progress: 0,
            parsed,
            diagnostic: parsed.diagnostic,
            errorMessage: undefined,
          });
        } catch (err) {
          const isNonImage = err instanceof DicomParseError && err.isNonImage;
          updated.push({
            ...item,
            status: isNonImage ? 'skipped' : 'failed',
            progress: 0,
            diagnostic: err instanceof DicomParseError ? err.diagnostic : item.diagnostic,
            errorMessage: err instanceof Error ? err.message : String(err),
          });
        }
      } else {
        updated.push(...resetFailedQueueItems([item]));
      }
    }
    setQueue(updated);
  }, [queue]);

  const inspectedItem = inspectedItemId ? queue.find((i) => i.id === inspectedItemId) ?? null : null;
  const inspectedReport = inspectedItem?.diagnostic ?? inspectedItem?.parsed?.diagnostic ?? null;

  const navItems: Array<{id: ActiveSection; de: string; en: string}> = [
    {id: 'workspace', de: 'Arbeitsbereich', en: 'Workspace'},
    {id: 'batch', de: 'Batch-Queue', en: 'Batch Queue'},
    {id: 'tags', de: 'DICOM-Tags', en: 'DICOM Tags'},
    {id: 'platform', de: 'Plattform & PWA', en: 'Platform & PWA'},
  ];

  return (
    <div className="min-h-screen h-screen flex flex-col bg-slate-50 dark:bg-[#090C12] text-slate-900 dark:text-slate-100 overflow-hidden">
      {/* Hidden native pickers supporting .dcm, extensionless files, and recursive folders */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files) void ingestFileList(Array.from(e.target.files));
          e.target.value = '';
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        webkitdirectory=""
        className="hidden"
        onChange={(e) => {
          if (e.target.files) void ingestFileList(Array.from(e.target.files));
          e.target.value = '';
        }}
      />

      {/* Strict 3-Zone Top Bar Contract: Brand — 4 Single-Line Nav Links — 1 Primary Action */}
      <header className="h-14 shrink-0 flex items-center justify-between gap-8 px-4 sm:px-6 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D111A]">
        <a
          href="#workspace"
          onClick={(e) => {
            e.preventDefault();
            setActiveSection('workspace');
          }}
          className="text-base font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0"
        >
          MedCine Studio
        </a>

        <nav
          aria-label="Hauptnavigation"
          className="hidden md:flex items-center gap-6 text-sm font-medium"
        >
          {navItems.map((nav) => {
            const active = activeSection === nav.id;
            return (
              <button
                key={nav.id}
                type="button"
                onClick={() => setActiveSection(nav.id)}
                className={`py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer border-b-2 ${
                  active
                    ? 'border-cyan-500 text-slate-900 dark:text-white'
                    : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {nav[locale]}
              </button>
            );
          })}
        </nav>

        <div className="shrink-0">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {locale === 'de' ? 'DICOM importieren' : 'Import DICOM'}
          </button>
        </div>
      </header>

      {/* Mobile Compact Navigation Bar (only on < md screens, total sticky <= 11% viewport height) */}
      <nav
        aria-label="Mobile Navigation"
        className="md:hidden shrink-0 grid grid-cols-4 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D111A]"
      >
        {navItems.map((nav) => {
          const active = activeSection === nav.id;
          return (
            <button
              key={nav.id}
              type="button"
              onClick={() => setActiveSection(nav.id)}
              className={`py-2.5 px-1 text-[11px] font-medium truncate border-b-2 cursor-pointer ${
                active
                  ? 'border-cyan-500 text-cyan-600 dark:text-cyan-400'
                  : 'border-transparent text-slate-500 dark:text-slate-400'
              }`}
            >
              {nav[locale]}
            </button>
          );
        })}
      </nav>

      {/* PWA Update Available Banner */}
      {updateAvailable && (
        <div
          role="status"
          className="shrink-0 px-4 py-2 text-xs font-medium border-b bg-cyan-500/10 border-cyan-500/30 text-cyan-800 dark:text-cyan-200 flex items-center justify-between gap-4"
        >
          <span>
            {locale === 'de'
              ? 'Eine neue Version von MedCine Studio ist verfügbar.'
              : 'A new version of MedCine Studio is available.'}
          </span>
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={applyUpdate}
              className="px-2.5 py-1 rounded bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold cursor-pointer"
            >
              {locale === 'de' ? 'Jetzt aktualisieren' : 'Update now'}
            </button>
            <button
              type="button"
              onClick={dismissUpdate}
              className="text-xs underline opacity-80 hover:opacity-100 cursor-pointer"
            >
              {locale === 'de' ? 'Später' : 'Later'}
            </button>
          </div>
        </div>
      )}

      {/* Transient Feedback Banner */}
      {notice && (
        <div
          role="status"
          className={`shrink-0 px-4 py-2 text-xs font-medium border-b flex items-center justify-between ${
            notice.tone === 'error'
              ? 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300'
              : notice.tone === 'success'
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                : 'bg-cyan-500/10 border-cyan-500/30 text-cyan-800 dark:text-cyan-200'
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="ml-4 text-xs underline opacity-80 hover:opacity-100 cursor-pointer"
          >
            OK
          </button>
        </div>
      )}

      {/* Main Content Area */}
      {activeSection === 'workspace' && (
        <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-y-auto lg:overflow-hidden">
          <QueueSidebar
            items={queue}
            selectedId={selectedItem?.id ?? null}
            locale={locale}
            onSelect={(id) => setSelectedId(id)}
            onImportFiles={(list) => void ingestFileList(Array.from(list))}
            onOpenFilePicker={() => fileInputRef.current?.click()}
            onOpenFolderPicker={() => folderInputRef.current?.click()}
            onLoadDemoStudies={() => void loadDemoStudies()}
            onMoveItem={(id, dir) => setQueue((prev) => moveQueueItem(prev, id, dir))}
            onPrioritizeItem={(id) => setQueue((prev) => prioritizeQueueItem(prev, id))}
            onRemoveItem={(id) => {
              setQueue((prev) => {
                const next = prev.filter((item) => item.id !== id);
                if (selectedId === id) setSelectedId(next[0]?.id ?? null);
                return next;
              });
            }}
            onReloadFailed={() => void handleReloadFailed()}
            onClearQueue={() => {
              setQueue([]);
              setSelectedId(null);
            }}
            onOpenInspector={(id) => setInspectedItemId(id)}
          />

          <DicomViewport
            dicom={activeDicom}
            options={options}
            itemBlackoutRects={selectedItem?.blackoutRects ?? []}
            locale={locale}
            blackoutDrawMode={blackoutDrawMode}
            onToggleBlackoutDrawMode={() => setBlackoutDrawMode((m) => !m)}
            onAddBlackoutRect={handleAddBlackoutRect}
            onAddHeaderBlackout={handleAddHeaderBlackout}
            onClearBlackoutRects={handleClearBlackoutRects}
            onSelectWindowPreset={handleSelectWindowPreset}
            onResetImageEdits={handleResetImageEdits}
            onLoadDemoStudies={() => void loadDemoStudies()}
            onOpenFilePicker={() => fileInputRef.current?.click()}
          />

          <InspectorPanel
            dicom={activeDicom}
            options={options}
            itemBlackoutRects={selectedItem?.blackoutRects ?? []}
            queueCount={queue.length}
            isExportingSingle={isExportingSingle}
            isBatchRunning={isBatchRunning}
            locale={locale}
            onChangeOptions={setOptions}
            onSelectProfile={handleSelectProfile}
            onRemoveBlackoutRect={handleRemoveBlackoutRect}
            onExportCurrent={() => void handleExportCurrent()}
            onStartBatch={() => void handleStartBatch()}
          />
        </div>
      )}

      {activeSection === 'batch' && (
        <BatchQueueView
          items={queue}
          isRunning={isBatchRunning}
          isPaused={isBatchPaused}
          overallProgress={overallProgress}
          lastReport={lastReport}
          lastReportFileName={lastReportFileName}
          batchZipBlob={batchZipBlob}
          locale={locale}
          onStartBatch={() => void handleStartBatch()}
          onTogglePause={handleTogglePause}
          onCancelBatch={handleCancelBatch}
          onReloadFailed={() => void handleReloadFailed()}
          onMoveItem={(id, dir) => setQueue((prev) => moveQueueItem(prev, id, dir))}
          onPrioritizeItem={(id) => setQueue((prev) => prioritizeQueueItem(prev, id))}
          onRemoveItem={(id) => {
            setQueue((prev) => prev.filter((item) => item.id !== id));
          }}
          onInspectItem={(id) => {
            setSelectedId(id);
            setActiveSection('workspace');
          }}
          onOpenInspector={(id) => setInspectedItemId(id)}
        />
      )}

      {activeSection === 'tags' && (
        <DicomTagsView
          dicom={activeDicom}
          options={options}
          locale={locale}
          onToggleOverlayField={handleToggleOverlayField}
          onToggleAnonymize={(enabled) =>
            setOptions((prev) => ({
              ...prev,
              exportProfile: ExportProfile.CUSTOM,
              anonymizeOverlay: enabled,
            }))
          }
        />
      )}

      {activeSection === 'platform' && (
        <PlatformPwaView
          locale={locale}
          theme={theme}
          onChangeLocale={setLocale}
          onChangeTheme={setTheme}
          onResetSettings={resetAllSettings}
        />
      )}

      {pendingDicomDir && (
        <DicomDirModal
          seriesList={pendingDicomDir.series}
          locale={locale}
          onConfirm={(ids) => void handleConfirmDicomDirSeries(ids)}
          onClose={() => setPendingDicomDir(null)}
        />
      )}

      {inspectedReport && (
        <DicomInspectorModal
          report={inspectedReport}
          locale={locale}
          onClose={() => setInspectedItemId(null)}
        />
      )}

      <OfflineIndicator locale={locale} />
    </div>
  );
}
