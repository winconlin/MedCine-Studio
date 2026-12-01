import React, {useState} from 'react';
import {Check, Copy, FileCode2, ShieldCheck, X} from 'lucide-react';
import {DicomDiagnosticReport, Locale} from '../types/dicom';
import {formatDiagnosticForClipboard} from '../utils/dicomDiagnostics';
import {formatFileSize} from '../utils/queueHelpers';

interface DicomInspectorModalProps {
  report: DicomDiagnosticReport;
  locale: Locale;
  onClose: () => void;
}

type InspectorTab = 'structure' | 'hex';
type HexRegion = 'header' | 'pixel';

export const DicomInspectorModal: React.FC<DicomInspectorModalProps> = ({
  report,
  locale,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<InspectorTab>('structure');
  const [hexRegion, setHexRegion] = useState<HexRegion>(report.pixelHex ? 'pixel' : 'header');
  const [copied, setCopied] = useState(false);

  const activeHexBlock =
    hexRegion === 'pixel' && report.pixelHex ? report.pixelHex : report.headerHex;

  const classificationLabel = (() => {
    if (report.classification === 'video') return locale === 'de' ? 'Bewegtbild (Cine)' : 'Cine Video';
    if (report.classification === 'image') return locale === 'de' ? 'Einzelbild' : 'Still Image';
    if (report.classification === 'non_image_dicom') {
      return locale === 'de' ? 'Kein Bild-DICOM (übersprungen)' : 'Non-image DICOM (skipped)';
    }
    return locale === 'de' ? 'Fehlerhaft / Nicht decodierbar' : 'Invalid / Unreadable';
  })();

  const classificationTone =
    report.classification === 'invalid'
      ? 'text-rose-600 dark:text-rose-400'
      : report.classification === 'non_image_dicom'
        ? 'text-amber-600 dark:text-amber-400'
        : 'text-emerald-600 dark:text-emerald-400';

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(formatDiagnosticForClipboard(report));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2400);
    } catch {
      // Clipboard unavailable
    }
  };

  const rows: Array<{label: string; value: string; mono?: boolean}> = [
    {
      label: locale === 'de' ? 'DICM-Präambel (Offset 0x80)' : 'DICM Preamble (Offset 0x80)',
      value: report.hasDicmPreamble
        ? locale === 'de'
          ? 'Vorhanden (Standard Part-10)'
          : 'Present (Standard Part-10)'
        : locale === 'de'
          ? 'Fehlt (Headerless / Rohformat)'
          : 'Missing (Headerless / Raw)',
    },
    {
      label: 'Transfer Syntax',
      value: report.transferSyntaxUid
        ? `${report.transferSyntaxName ?? 'Unbekannt'} (${report.transferSyntaxUid})`
        : '—',
      mono: true,
    },
    {
      label: 'SOP Class UID',
      value: report.sopClassUid ?? '—',
      mono: true,
    },
    {
      label: locale === 'de' ? 'Modalität' : 'Modality',
      value: report.modality ?? '—',
      mono: true,
    },
    {
      label: locale === 'de' ? 'Dimensionen & Frames' : 'Dimensions & Frames',
      value:
        report.columns && report.rows
          ? `${report.columns} × ${report.rows} px · ${report.numberOfFrames ?? 1} Frame(s)`
          : `${report.numberOfFrames ?? 1} Frame(s)`,
      mono: true,
    },
    {
      label: locale === 'de' ? 'Farbmodell & Bittiefe' : 'Photometric & Bit Depth',
      value: `${report.photometricInterpretation ?? '—'} · ${report.bitsAllocated ?? '—'} Bit · SPP ${report.samplesPerPixel ?? '—'}`,
      mono: true,
    },
    {
      label: 'PixelData (7FE0,0010)',
      value: !report.hasPixelData
        ? locale === 'de'
          ? 'Nicht vorhanden'
          : 'Missing'
        : report.encapsulatedPixelData
          ? `${locale === 'de' ? 'Gekapselt' : 'Encapsulated'} · ${report.fragmentCount} Fragmente · BOT ${report.basicOffsetTableLength}`
          : `${locale === 'de' ? 'Unkomprimiert' : 'Uncompressed'} · ${formatFileSize(report.pixelDataLength ?? 0)}`,
      mono: true,
    },
    {
      label: locale === 'de' ? 'Erkannte Header-Signatur' : 'Detected Header Signature',
      value: report.headerHex.detectedSignature ?? (locale === 'de' ? 'Unbekannt' : 'Unknown'),
      mono: true,
    },
    {
      label: locale === 'de' ? 'Erkannte Pixel-Signatur' : 'Detected Pixel Signature',
      value: report.pixelHex?.detectedSignature ?? '—',
      mono: true,
    },
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={locale === 'de' ? 'DICOM-Header- und Codec-Inspektor' : 'DICOM Header & Codec Inspector'}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-[2px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-4xl max-h-[88vh] flex flex-col rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D111A] shadow-2xl overflow-hidden">
        {/* Modal Header */}
        <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <FileCode2 className="w-4 h-4 text-cyan-500 shrink-0" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate font-mono">
                {report.fileName}
              </h2>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 font-mono tabular-nums">
              {formatFileSize(report.fileSize)} ·{' '}
              <span className={`font-sans font-medium ${classificationTone}`}>
                {classificationLabel}
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={locale === 'de' ? 'Inspektor schließen' : 'Close inspector'}
            className="p-1.5 rounded-md text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Underline Tabs */}
        <div className="flex items-center gap-6 px-5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0A0E16]">
          <button
            type="button"
            onClick={() => setActiveTab('structure')}
            className={`py-2.5 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
              activeTab === 'structure'
                ? 'border-cyan-500 text-slate-900 dark:text-white'
                : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            {locale === 'de' ? 'Struktur & Codec' : 'Structure & Codec'}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('hex')}
            className={`py-2.5 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
              activeTab === 'hex'
                ? 'border-cyan-500 text-slate-900 dark:text-white'
                : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            {locale === 'de' ? 'Hex-Vorschau (PHI-frei)' : 'Hex Preview (PHI-free)'}
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {activeTab === 'structure' && (
            <>
              {(report.errorDetail || report.nonImageReasonDe) && (
                <div
                  className={`rounded-lg border p-3.5 text-xs leading-relaxed ${
                    report.classification === 'non_image_dicom'
                      ? 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-200'
                      : 'border-rose-500/30 bg-rose-500/10 text-rose-800 dark:text-rose-200'
                  }`}
                >
                  <p className="font-semibold">
                    {report.classification === 'non_image_dicom'
                      ? locale === 'de'
                        ? 'Hinweis zur Klassifikation'
                        : 'Classification Note'
                      : locale === 'de'
                        ? 'Technische Fehlerursache'
                        : 'Technical Error Detail'}
                  </p>
                  <p className="mt-1 break-words select-text">
                    {report.errorDetail ||
                      (locale === 'de' ? report.nonImageReasonDe : report.nonImageReasonEn)}
                  </p>
                </div>
              )}

              <div className="rounded-lg border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800/80 overflow-hidden">
                {rows.map((row) => (
                  <div
                    key={row.label}
                    className="grid grid-cols-1 sm:grid-cols-[220px_1fr] gap-1 sm:gap-4 px-4 py-2.5 text-xs bg-white dark:bg-[#0D111A]"
                  >
                    <span className="text-slate-500 dark:text-slate-400 font-medium">{row.label}</span>
                    <span
                      className={`text-slate-900 dark:text-slate-100 break-all select-text ${
                        row.mono ? 'font-mono tabular-nums' : ''
                      }`}
                    >
                      {row.value}
                    </span>
                  </div>
                ))}
              </div>
            </>
          )}

          {activeTab === 'hex' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setHexRegion('header')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors cursor-pointer ${
                      hexRegion === 'header'
                        ? 'border-cyan-500 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {locale === 'de' ? 'Dateiheader (512 B)' : 'File Header (512 B)'}
                  </button>
                  {report.pixelHex && (
                    <button
                      type="button"
                      onClick={() => setHexRegion('pixel')}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors cursor-pointer ${
                        hexRegion === 'pixel'
                          ? 'border-cyan-500 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {locale === 'de' ? 'PixelData-Start (256 B)' : 'PixelData Start (256 B)'}
                    </button>
                  )}
                </div>

                {activeHexBlock.detectedSignature && (
                  <span className="text-xs font-mono text-cyan-600 dark:text-cyan-400">
                    {activeHexBlock.detectedSignature}
                  </span>
                )}
              </div>

              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#070A10] p-3 overflow-x-auto">
                <div className="font-mono text-[11px] leading-5 min-w-[640px] select-text">
                  <div className="grid grid-cols-[78px_1fr_140px] gap-3 pb-1.5 mb-1.5 border-b border-slate-200 dark:border-slate-800 text-slate-400">
                    <span>OFFSET</span>
                    <span>00 01 02 03 04 05 06 07  08 09 0A 0B 0C 0D 0E 0F</span>
                    <span>ASCII</span>
                  </div>
                  {activeHexBlock.rows.map((row) => (
                    <div
                      key={row.offsetHex}
                      className="grid grid-cols-[78px_1fr_140px] gap-3 text-slate-700 dark:text-slate-300"
                    >
                      <span className="text-slate-400 tabular-nums">{row.offsetHex}</span>
                      <span className="tabular-nums whitespace-pre">
                        {row.hexCells.map((cell, idx) => (
                          <React.Fragment key={idx}>
                            <span
                              className={
                                cell === '••'
                                  ? 'text-amber-600 dark:text-amber-400 font-semibold'
                                  : undefined
                              }
                            >
                              {cell}
                            </span>
                            {idx === 7 ? '  ' : idx < row.hexCells.length - 1 ? ' ' : ''}
                          </React.Fragment>
                        ))}
                      </span>
                      <span className="text-slate-500 dark:text-slate-400 whitespace-pre">
                        {row.asciiText}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0A0E16]">
          <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
            <span>
              {locale === 'de'
                ? 'Patientendaten (Gruppe 0010, Institution, Arzt) sind in Anzeige und Kopie automatisch mit •• maskiert.'
                : 'Patient tags (group 0010, institution, physician) are automatically masked with •• in display and copy.'}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white transition-colors cursor-pointer whitespace-nowrap"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>
                {copied
                  ? locale === 'de'
                    ? 'Diagnose kopiert'
                    : 'Diagnostics copied'
                  : locale === 'de'
                    ? 'Diagnose kopieren'
                    : 'Copy Diagnostics'}
              </span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              {locale === 'de' ? 'Schließen' : 'Close'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
