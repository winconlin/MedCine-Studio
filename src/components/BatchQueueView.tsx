import React, {useState} from 'react';
import {
  Archive,
  ArrowDown,
  ArrowUp,
  ArrowUpToLine,
  Check,
  Copy,
  Download,
  FileCode2,
  FileJson,
  Pause,
  Play,
  RefreshCw,
  Square,
  Trash2,
} from 'lucide-react';
import {ConversionReport, DicomContentType, Locale, QueueItem} from '../types/dicom';
import {formatDiagnosticForClipboard} from '../utils/dicomDiagnostics';
import {triggerBlobDownload} from '../utils/exporter';
import {formatFileSize} from '../utils/queueHelpers';

interface BatchQueueViewProps {
  items: QueueItem[];
  isRunning: boolean;
  isPaused: boolean;
  overallProgress: number;
  lastReport: ConversionReport | null;
  lastReportFileName: string;
  batchZipBlob: Blob | null;
  locale: Locale;
  onStartBatch: () => void;
  onTogglePause: () => void;
  onCancelBatch: () => void;
  onReloadFailed: () => void;
  onMoveItem: (id: string, dir: 'up' | 'down') => void;
  onPrioritizeItem: (id: string) => void;
  onRemoveItem: (id: string) => void;
  onInspectItem: (id: string) => void;
  onOpenInspector: (id: string) => void;
}

export const BatchQueueView: React.FC<BatchQueueViewProps> = ({
  items,
  isRunning,
  isPaused,
  overallProgress,
  lastReport,
  lastReportFileName,
  batchZipBlob,
  locale,
  onStartBatch,
  onTogglePause,
  onCancelBatch,
  onReloadFailed,
  onMoveItem,
  onPrioritizeItem,
  onRemoveItem,
  onInspectItem,
  onOpenInspector,
}) => {
  const [copiedDiag, setCopiedDiag] = useState(false);
  const doneCount = items.filter((i) => i.status === 'done').length;
  const failedItems = items.filter((i) => i.status === 'failed' || i.status === 'cancelled');
  const failedCount = failedItems.length;
  const movingCount = items.filter(
    (i) => i.parsed?.contentType === DicomContentType.MOVING_IMAGE
  ).length;
  const stillCount = items.filter(
    (i) => i.parsed?.contentType === DicomContentType.SINGLE_IMAGE
  ).length;

  const handleCopyDiagnostics = async () => {
    const blocks = failedItems.slice(0, 10).map((item) => {
      const report = item.diagnostic ?? item.parsed?.diagnostic;
      if (report) return formatDiagnosticForClipboard(report);
      return `${item.fileName} (${formatFileSize(item.fileSize)}): ${item.errorMessage || 'Unbekannter Fehler'}`;
    });
    const text = `MedCine Studio — PHI-freie Diagnose (${failedCount} fehlerhafte Datei(en)):\n\n${blocks.join('\n\n---\n\n')}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedDiag(true);
      setTimeout(() => setCopiedDiag(false), 2500);
    } catch {
      // Clipboard API unavailable
    }
  };

  const handleDownloadReport = () => {
    if (!lastReport) return;
    const blob = new Blob([JSON.stringify(lastReport, null, 2)], {type: 'application/json'});
    triggerBlobDownload(blob, lastReportFileName || 'conversion-report.json');
  };

  const handleDownloadZip = () => {
    if (!batchZipBlob) return;
    const zipName = lastReportFileName
      ? lastReportFileName.replace('conversion-report-', 'medcine-batch-').replace('.json', '.zip')
      : 'medcine-batch-export.zip';
    triggerBlobDownload(batchZipBlob, zipName);
  };

  return (
    <main className="flex-1 overflow-y-auto bg-slate-50 dark:bg-[#090C12] p-4 sm:p-6">
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Top Action Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
              {locale === 'de' ? 'Batch-Verarbeitung & Export-Warteschlange' : 'Batch Processing & Export Queue'}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {locale === 'de'
                ? 'Unkomprimiert, JPEG, JPEG-LS, JPEG-Lossless, J2K, RLE, H.264 & MPEG-2 · Einzel-/Bewegtbild-Erkennung, Sidecars (.json/.csv) & ZIP.'
                : 'Uncompressed, JPEG, JPEG-LS, JPEG-Lossless, J2K, RLE, H.264 & MPEG-2 · Still/cine detection, sidecars (.json/.csv) & ZIP.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!isRunning ? (
              <button
                type="button"
                disabled={items.length === 0}
                onClick={onStartBatch}
                className="flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white transition-colors whitespace-nowrap cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                <span>{locale === 'de' ? 'Batch starten' : 'Start Batch'}</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onTogglePause}
                  className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-amber-500/60 bg-amber-500/10 text-amber-700 dark:text-amber-300 whitespace-nowrap cursor-pointer"
                >
                  {isPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                  <span>
                    {isPaused
                      ? locale === 'de'
                        ? 'Fortsetzen'
                        : 'Resume'
                      : locale === 'de'
                        ? 'Pausieren'
                        : 'Pause'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={onCancelBatch}
                  className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-rose-500/60 bg-rose-500/10 text-rose-700 dark:text-rose-300 whitespace-nowrap cursor-pointer"
                >
                  <Square className="w-3.5 h-3.5" />
                  <span>{locale === 'de' ? 'Abbrechen' : 'Cancel'}</span>
                </button>
              </>
            )}

            {failedCount > 0 && !isRunning && (
              <>
                <button
                  type="button"
                  onClick={onReloadFailed}
                  className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-amber-500/60 whitespace-nowrap cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>{locale === 'de' ? 'Fehlgeschlagene neu laden' : 'Load Failed'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopyDiagnostics()}
                  className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300 hover:bg-rose-500/20 whitespace-nowrap cursor-pointer"
                >
                  {copiedDiag ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>
                    {copiedDiag
                      ? locale === 'de'
                        ? 'Diagnose kopiert'
                        : 'Diagnostics copied'
                      : locale === 'de'
                        ? 'Diagnose kopieren'
                        : 'Copy Diagnostics'}
                  </span>
                </button>
              </>
            )}

            {batchZipBlob && (
              <button
                type="button"
                onClick={handleDownloadZip}
                className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 whitespace-nowrap cursor-pointer"
              >
                <Archive className="w-3.5 h-3.5" />
                <span>{locale === 'de' ? 'Alle als ZIP laden' : 'Download All ZIP'}</span>
              </button>
            )}

            {lastReport && (
              <button
                type="button"
                onClick={handleDownloadReport}
                className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-cyan-500/60 whitespace-nowrap cursor-pointer"
              >
                <FileJson className="w-3.5 h-3.5" />
                <span>{locale === 'de' ? 'Report (.json)' : 'Report (.json)'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Summary KPI Row */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          {[
            {label: locale === 'de' ? 'Warteschlange' : 'Total Files', value: items.length},
            {label: locale === 'de' ? 'Bewegtbilder' : 'Cine Videos', value: movingCount},
            {label: locale === 'de' ? 'Einzelbilder' : 'Still Images', value: stillCount},
            {label: locale === 'de' ? 'Exportiert' : 'Completed', value: doneCount},
            {label: locale === 'de' ? 'Fehlgeschlagen' : 'Failed', value: failedCount},
          ].map((stat) => (
            <div
              key={stat.label}
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D111A] p-3.5"
            >
              <span className="block text-xs text-slate-500 dark:text-slate-400">{stat.label}</span>
              <span className="block text-2xl font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100 mt-1">
                {stat.value}
              </span>
            </div>
          ))}
        </div>

        {/* Progress Bar */}
        {(isRunning || overallProgress > 0) && (
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D111A] p-4">
            <div className="flex items-center justify-between text-xs mb-2">
              <span className="font-medium text-slate-700 dark:text-slate-300">
                {isRunning
                  ? isPaused
                    ? locale === 'de'
                      ? 'Batch pausiert'
                      : 'Batch paused'
                    : locale === 'de'
                      ? 'Konvertierung läuft lokal im Browser…'
                      : 'Converting locally in browser…'
                  : locale === 'de'
                    ? 'Batch-Durchlauf abgeschlossen'
                    : 'Batch run completed'}
              </span>
              <span className="font-mono tabular-nums font-semibold text-cyan-600 dark:text-cyan-400">
                {overallProgress}%
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-cyan-500 transition-all duration-200"
                style={{width: `${overallProgress}%`}}
              />
            </div>
          </div>
        )}

        {/* Queue Table */}
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D111A] overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#111622] text-slate-500 dark:text-slate-400">
                <th className="py-2.5 px-4 font-medium">#</th>
                <th className="py-2.5 px-4 font-medium">{locale === 'de' ? 'Datei' : 'File'}</th>
                <th className="py-2.5 px-4 font-medium">{locale === 'de' ? 'Inhalt' : 'Content'}</th>
                <th className="py-2.5 px-4 font-medium">{locale === 'de' ? 'Status' : 'Status'}</th>
                <th className="py-2.5 px-4 font-medium">{locale === 'de' ? 'Erzeugte Dateien' : 'Outputs'}</th>
                <th className="py-2.5 px-4 font-medium text-right">{locale === 'de' ? 'Aktionen' : 'Actions'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {items.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-500 dark:text-slate-400">
                    {locale === 'de'
                      ? 'Die Batch-Warteschlange ist leer.'
                      : 'The batch queue is empty.'}
                  </td>
                </tr>
              ) : (
                items.map((item, idx) => {
                  const isMoving = item.parsed?.contentType === DicomContentType.MOVING_IMAGE;
                  return (
                    <tr
                      key={item.id}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/30 transition-colors"
                    >
                      <td className="py-3 px-4 font-mono tabular-nums text-slate-500">{idx + 1}</td>
                      <td className="py-3 px-4">
                        <button
                          type="button"
                          onClick={() => {
                            if (!item.parsed && item.diagnostic) {
                              onOpenInspector(item.id);
                            } else {
                              onInspectItem(item.id);
                            }
                          }}
                          className="font-medium text-slate-900 dark:text-slate-100 hover:text-cyan-600 dark:hover:text-cyan-400 text-left cursor-pointer"
                        >
                          {item.fileName}
                        </button>
                        <div className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
                          {formatFileSize(item.fileSize)}
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {item.parsed ? (
                          <div>
                            <div>
                              {item.parsed.metadata.modality} ·{' '}
                              {isMoving
                                ? `${item.parsed.metadata.numberOfFrames}F ${
                                    locale === 'de' ? 'Bewegtbild' : 'Cine'
                                  }`
                                : locale === 'de'
                                  ? 'Einzelbild'
                                  : 'Still'}
                            </div>
                            <div className="text-[11px] text-slate-400 font-sans">
                              {item.parsed.metadata.transferSyntaxName}
                            </div>
                          </div>
                        ) : item.diagnostic?.modality ? (
                          <span className="text-slate-500">{item.diagnostic.modality}</span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className={`font-medium ${
                            item.status === 'done'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : item.status === 'failed'
                                ? 'text-rose-600 dark:text-rose-400'
                                : item.status === 'skipped'
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : item.status === 'processing'
                                    ? 'text-cyan-600 dark:text-cyan-400'
                                    : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {item.status === 'processing'
                            ? `${item.progress}%`
                            : item.status === 'done'
                              ? locale === 'de'
                                ? 'Abgeschlossen'
                                : 'Done'
                              : item.status === 'failed'
                                ? locale === 'de'
                                  ? 'Fehlgeschlagen'
                                  : 'Failed'
                                : item.status === 'skipped'
                                  ? locale === 'de'
                                    ? 'Übersprungen'
                                    : 'Skipped'
                                  : item.status === 'cancelled'
                                    ? locale === 'de'
                                      ? 'Abgebrochen'
                                      : 'Cancelled'
                                    : locale === 'de'
                                      ? 'Wartend'
                                      : 'Queued'}
                        </span>
                        {item.errorMessage && (
                          <div
                            className={`text-[11px] mt-1 max-w-[360px] whitespace-normal break-words leading-snug select-text ${
                              item.status === 'skipped'
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-rose-500'
                            }`}
                          >
                            {item.errorMessage}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        {item.artifacts.length === 0 ? (
                          <span className="text-slate-400">—</span>
                        ) : (
                          <div className="flex flex-wrap gap-2">
                            {item.artifacts.map((art) => (
                              <button
                                key={art.fileName}
                                type="button"
                                onClick={() => triggerBlobDownload(art.blob, art.fileName)}
                                className="inline-flex items-center gap-1 text-cyan-600 dark:text-cyan-400 hover:underline font-mono text-[11px] cursor-pointer"
                              >
                                <Download className="w-3 h-3 shrink-0" />
                                <span>{art.fileName}</span>
                              </button>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {(item.diagnostic || item.parsed?.diagnostic) && (
                            <button
                              type="button"
                              onClick={() => onOpenInspector(item.id)}
                              aria-label={`Inspect header of ${item.fileName}`}
                              title={locale === 'de' ? 'Header- & Codec-Inspektor' : 'Header & Codec Inspector'}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium text-cyan-600 dark:text-cyan-400 hover:bg-cyan-500/10 cursor-pointer"
                            >
                              <FileCode2 className="w-3.5 h-3.5" />
                              <span>{locale === 'de' ? 'Inspektor' : 'Inspect'}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={idx === 0 || isRunning}
                            onClick={() => onMoveItem(item.id, 'up')}
                            aria-label={`Move ${item.fileName} up`}
                            className="p-1 text-slate-400 hover:text-slate-900 dark:hover:text-white disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === items.length - 1 || isRunning}
                            onClick={() => onMoveItem(item.id, 'down')}
                            aria-label={`Move ${item.fileName} down`}
                            className="p-1 text-slate-400 hover:text-slate-900 dark:hover:text-white disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === 0 || isRunning}
                            onClick={() => onPrioritizeItem(item.id)}
                            aria-label={`Prioritize ${item.fileName}`}
                            className="p-1 text-slate-400 hover:text-cyan-500 disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowUpToLine className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={isRunning}
                            onClick={() => onRemoveItem(item.id)}
                            aria-label={`Remove ${item.fileName}`}
                            className="p-1 text-slate-400 hover:text-rose-500 disabled:opacity-30 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Last Queue Report Preview */}
        {lastReport && (
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D111A] p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                {locale === 'de' ? 'Letzter Queue-Report' : 'Latest Queue Report'} ·{' '}
                <span className="font-mono text-slate-500">{lastReportFileName}</span>
              </span>
              <button
                type="button"
                onClick={handleDownloadReport}
                className="text-xs font-medium text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer"
              >
                {locale === 'de' ? 'JSON herunterladen' : 'Download JSON'}
              </button>
            </div>
            <pre className="text-[11px] font-mono text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-[#070A10] p-3 rounded-md overflow-x-auto max-h-52 border border-slate-200 dark:border-slate-800">
              {JSON.stringify(lastReport, null, 2)}
            </pre>
          </div>
        )}
      </div>
    </main>
  );
};
