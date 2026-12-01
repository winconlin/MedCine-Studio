import React, {useState} from 'react';
import {
  Download,
  FlipHorizontal,
  Layers,
  RotateCw,
  ShieldCheck,
  Sliders,
  Trash2,
} from 'lucide-react';
import {
  BlackoutRect,
  ConversionOptions,
  DicomContentType,
  ExportProfile,
  ImageExportFormat,
  Locale,
  OverlayField,
  OverlayPosition,
  ParsedDicomFile,
  VideoExportFormat,
  WindowPreset,
} from '../types/dicom';
import {
  ORDERED_OVERLAY_FIELDS,
  OVERLAY_FIELD_LABELS,
  PHI_OVERLAY_FIELDS,
  getOverlayFieldValue,
} from '../utils/anonymizer';
import {resolveFrameWindowParams} from '../utils/imageProcessing';

interface InspectorPanelProps {
  dicom: ParsedDicomFile | null;
  options: ConversionOptions;
  itemBlackoutRects: BlackoutRect[];
  queueCount: number;
  isExportingSingle: boolean;
  isBatchRunning: boolean;
  locale: Locale;
  onChangeOptions: (updater: (prev: ConversionOptions) => ConversionOptions) => void;
  onSelectProfile: (profile: ExportProfile) => void;
  onRemoveBlackoutRect: (id: string) => void;
  onExportCurrent: () => void;
  onStartBatch: () => void;
}

type InspectorTab = 'anonymize' | 'image' | 'export';

const PROFILES: Array<{value: ExportProfile; de: string; en: string}> = [
  {value: ExportProfile.ANONYMIZED, de: 'Anonymisiert', en: 'Anonymized'},
  {value: ExportProfile.RESEARCH, de: 'Forschung', en: 'Research'},
  {value: ExportProfile.CLINIC_STANDARD, de: 'Klinik', en: 'Clinic'},
  {value: ExportProfile.CUSTOM, de: 'Eigene', en: 'Custom'},
];

const POSITIONS: Array<{value: OverlayPosition; de: string; en: string}> = [
  {value: 'top-left', de: 'Oben links', en: 'Top left'},
  {value: 'top-right', de: 'Oben rechts', en: 'Top right'},
  {value: 'bottom-left', de: 'Unten links', en: 'Bottom left'},
  {value: 'bottom-right', de: 'Unten rechts', en: 'Bottom right'},
];

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  dicom,
  options,
  itemBlackoutRects,
  queueCount,
  isExportingSingle,
  isBatchRunning,
  locale,
  onChangeOptions,
  onSelectProfile,
  onRemoveBlackoutRect,
  onExportCurrent,
  onStartBatch,
}) => {
  const [activeTab, setActiveTab] = useState<InspectorTab>('anonymize');

  const resolvedWindow = dicom ? resolveFrameWindowParams(dicom, options) : {center: 128, width: 255};
  const allMasks = [...options.blackoutRects, ...itemBlackoutRects];

  const toggleOverlayField = (field: OverlayField) => {
    onChangeOptions((prev) => {
      const exists = prev.overlayFields.includes(field);
      const nextFields = exists
        ? prev.overlayFields.filter((f) => f !== field)
        : [...prev.overlayFields, field];
      return {
        ...prev,
        exportProfile: ExportProfile.CUSTOM,
        overlayFields: nextFields,
      };
    });
  };

  const toggleImageFormat = (fmt: ImageExportFormat) => {
    onChangeOptions((prev) => {
      const exists = prev.imageFormats.includes(fmt);
      const next = exists ? prev.imageFormats.filter((f) => f !== fmt) : [...prev.imageFormats, fmt];
      if (next.length === 0) return prev;
      return {...prev, exportProfile: ExportProfile.CUSTOM, imageFormats: next};
    });
  };

  const toggleVideoFormat = (fmt: VideoExportFormat) => {
    onChangeOptions((prev) => {
      const exists = prev.videoFormats.includes(fmt);
      const next = exists ? prev.videoFormats.filter((f) => f !== fmt) : [...prev.videoFormats, fmt];
      if (next.length === 0) return prev;
      return {...prev, exportProfile: ExportProfile.CUSTOM, videoFormats: next};
    });
  };

  return (
    <aside className="w-full lg:w-[324px] shrink-0 flex flex-col border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D111A]">
      {/* Segmented Inspector Tabs */}
      <div
        className="grid grid-cols-3 gap-1 p-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090C12]"
        role="tablist"
        aria-label={locale === 'de' ? 'Bearbeitungsbereiche' : 'Inspector sections'}
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'anonymize'}
          onClick={() => setActiveTab('anonymize')}
          className={`flex items-center justify-center gap-1.5 px-2 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
            activeTab === 'anonymize'
              ? 'bg-white dark:bg-[#161D2C] text-slate-900 dark:text-white border border-slate-200 dark:border-slate-700'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
          <span>{locale === 'de' ? 'Anonym.' : 'Privacy'}</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'image'}
          onClick={() => setActiveTab('image')}
          className={`flex items-center justify-center gap-1.5 px-2 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
            activeTab === 'image'
              ? 'bg-white dark:bg-[#161D2C] text-slate-900 dark:text-white border border-slate-200 dark:border-slate-700'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          <Sliders className="w-3.5 h-3.5 shrink-0" />
          <span>{locale === 'de' ? 'Bild' : 'Image'}</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'export'}
          onClick={() => setActiveTab('export')}
          className={`flex items-center justify-center gap-1.5 px-2 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
            activeTab === 'export'
              ? 'bg-white dark:bg-[#161D2C] text-slate-900 dark:text-white border border-slate-200 dark:border-slate-700'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          <Layers className="w-3.5 h-3.5 shrink-0" />
          <span>{locale === 'de' ? 'Export' : 'Export'}</span>
        </button>
      </div>

      {/* Scrollable Inspector Body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {activeTab === 'anonymize' && (
          <>
            {/* Export Profile Switcher */}
            <div>
              <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                {locale === 'de' ? 'Export-Profil' : 'Export Profile'}
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                {PROFILES.map((p) => (
                  <button
                    key={p.value}
                    type="button"
                    onClick={() => onSelectProfile(p.value)}
                    className={`px-2.5 py-2 text-xs font-medium rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
                      options.exportProfile === p.value
                        ? 'border-cyan-500 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300'
                        : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    {p[locale]}
                  </button>
                ))}
              </div>
            </div>

            {/* Master Anonymization Switches */}
            <div className="space-y-2.5 pt-3 border-t border-slate-200 dark:border-slate-800">
              <label className="flex items-start justify-between gap-3 cursor-pointer">
                <div>
                  <span className="block text-xs font-medium text-slate-900 dark:text-slate-100">
                    {locale === 'de' ? 'Overlay-Patientendaten anonymisieren' : 'Anonymize overlay PHI'}
                  </span>
                  <span className="block text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {locale === 'de'
                      ? 'Name → Platzhalter, ID → ANON-Hash, Geb. → Alter'
                      : 'Name → placeholder, ID → ANON hash, DOB → Age'}
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={options.anonymizeOverlay}
                  onChange={(e) =>
                    onChangeOptions((prev) => ({
                      ...prev,
                      exportProfile: ExportProfile.CUSTOM,
                      anonymizeOverlay: e.target.checked,
                    }))
                  }
                  className="mt-0.5 h-4 w-4 rounded accent-cyan-500 cursor-pointer"
                />
              </label>

              <label className="flex items-start justify-between gap-3 cursor-pointer">
                <div>
                  <span className="block text-xs font-medium text-slate-900 dark:text-slate-100">
                    {locale === 'de' ? 'Sidecar-Dateien (.json / .csv) anonymisieren' : 'Anonymize sidecar files'}
                  </span>
                  <span className="block text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {locale === 'de'
                      ? 'Entfernt Klarnamen auch aus Metadaten-Exporten'
                      : 'Sanitizes patient fields inside metadata exports'}
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={options.anonymizeSidecars}
                  onChange={(e) =>
                    onChangeOptions((prev) => ({
                      ...prev,
                      exportProfile: ExportProfile.CUSTOM,
                      anonymizeSidecars: e.target.checked,
                    }))
                  }
                  className="mt-0.5 h-4 w-4 rounded accent-cyan-500 cursor-pointer"
                />
              </label>
            </div>

            {/* Selective DICOM Overlay Field Visibility */}
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  {locale === 'de' ? 'DICOM-Infos im Bild ein-/ausblenden' : 'Show / Hide DICOM Overlay Fields'}
                </span>
                <div className="flex items-center gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() =>
                      onChangeOptions((prev) => ({
                        ...prev,
                        exportProfile: ExportProfile.CUSTOM,
                        overlayFields: [...ORDERED_OVERLAY_FIELDS],
                      }))
                    }
                    className="text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer"
                  >
                    {locale === 'de' ? 'Alle' : 'All'}
                  </button>
                  <span className="text-slate-400">·</span>
                  <button
                    type="button"
                    onClick={() =>
                      onChangeOptions((prev) => ({
                        ...prev,
                        exportProfile: ExportProfile.CUSTOM,
                        overlayFields: [],
                      }))
                    }
                    className="text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 hover:underline cursor-pointer"
                  >
                    {locale === 'de' ? 'Keine' : 'None'}
                  </button>
                </div>
              </div>

              <div className="divide-y divide-slate-100 dark:divide-slate-800/70 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                {ORDERED_OVERLAY_FIELDS.map((field) => {
                  const checked = options.overlayFields.includes(field);
                  const previewVal = dicom
                    ? getOverlayFieldValue(dicom.metadata, field, options.anonymizeOverlay, locale)
                    : '';
                  const isPhi = PHI_OVERLAY_FIELDS.has(field);

                  return (
                    <label
                      key={field}
                      className="flex items-center justify-between gap-2 px-3 py-2 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleOverlayField(field)}
                          className="h-3.5 w-3.5 rounded accent-cyan-500 shrink-0 cursor-pointer"
                        />
                        <div className="min-w-0">
                          <span className="text-slate-800 dark:text-slate-200 font-medium">
                            {OVERLAY_FIELD_LABELS[field][locale]}
                          </span>
                          {isPhi && (
                            <span className="ml-1.5 text-[11px] text-amber-600 dark:text-amber-400 font-mono">
                              PHI
                            </span>
                          )}
                        </div>
                      </div>
                      <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[125px]">
                        {previewVal || '—'}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>

            {/* Overlay Placement & Size */}
            <div className="grid grid-cols-2 gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
              <div>
                <label
                  htmlFor="overlay-pos-select"
                  className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
                >
                  {locale === 'de' ? 'Position' : 'Position'}
                </label>
                <select
                  id="overlay-pos-select"
                  value={options.overlayPosition}
                  onChange={(e) =>
                    onChangeOptions((prev) => ({
                      ...prev,
                      overlayPosition: e.target.value as OverlayPosition,
                    }))
                  }
                  className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111622] text-slate-900 dark:text-slate-100"
                >
                  {POSITIONS.map((pos) => (
                    <option key={pos.value} value={pos.value}>
                      {pos[locale]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="overlay-font-range"
                  className="flex items-center justify-between text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
                >
                  <span>{locale === 'de' ? 'Schrift' : 'Font'}</span>
                  <span className="font-mono tabular-nums">{options.overlayFontSize}px</span>
                </label>
                <input
                  id="overlay-font-range"
                  type="range"
                  min={9}
                  max={18}
                  step={1}
                  value={options.overlayFontSize}
                  onChange={(e) =>
                    onChangeOptions((prev) => ({
                      ...prev,
                      overlayFontSize: Number(e.target.value),
                    }))
                  }
                  className="clinical-range w-full mt-2 bg-slate-200 dark:bg-slate-800"
                />
              </div>
            </div>

            {/* Pixel Blackout Regions List */}
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  {locale === 'de' ? 'Pixel-Schwärzungen (Eingebrannte Daten)' : 'Pixel Blackout Regions'}
                </span>
                <span className="font-mono tabular-nums text-xs text-slate-500">{allMasks.length}</span>
              </div>
              {allMasks.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  {locale === 'de'
                    ? 'Nutzen Sie „Kopfzeile schwärzen“ oder „Bereich schwärzen“ in der Bildleiste, um direkt im Pixelbild eingebrannte Namen (z. B. Ultraschall) zu verdecken.'
                    : 'Use "Mask Header" or "Draw Blackout" above the canvas to permanently redact burned-in ultrasound/X-ray text.'}
                </p>
              ) : (
                <ul className="space-y-1.5">
                  {allMasks.map((rect, idx) => (
                    <li
                      key={rect.id}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-800 text-xs"
                    >
                      <span className="truncate text-slate-700 dark:text-slate-300">
                        {idx + 1}. {rect.label} ·{' '}
                        <span className="font-mono tabular-nums text-slate-500">
                          {Math.round(rect.width * 100)}%×{Math.round(rect.height * 100)}%
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => onRemoveBlackoutRect(rect.id)}
                        aria-label={`Remove mask ${idx + 1}`}
                        className="p-1 text-slate-400 hover:text-rose-500 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}

        {activeTab === 'image' && (
          <>
            {/* Window Center / Width Sliders */}
            <div className="space-y-4">
              <div>
                <div className="flex items-center justify-between text-xs mb-1.5">
                  <label htmlFor="wl-slider" className="font-medium text-slate-700 dark:text-slate-300">
                    Window Center (WL)
                  </label>
                  <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {Math.round(resolvedWindow.center)}
                  </span>
                </div>
                <input
                  id="wl-slider"
                  type="range"
                  min={-1000}
                  max={2000}
                  step={5}
                  value={Math.round(resolvedWindow.center)}
                  onChange={(e) =>
                    onChangeOptions((prev) => ({
                      ...prev,
                      windowPreset: WindowPreset.CUSTOM,
                      windowCenterOverride: Number(e.target.value),
                      windowWidthOverride: prev.windowWidthOverride ?? resolvedWindow.width,
                    }))
                  }
                  className="clinical-range w-full bg-slate-200 dark:bg-slate-800"
                />
              </div>

              <div>
                <div className="flex items-center justify-between text-xs mb-1.5">
                  <label htmlFor="ww-slider" className="font-medium text-slate-700 dark:text-slate-300">
                    Window Width (WW)
                  </label>
                  <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {Math.round(resolvedWindow.width)}
                  </span>
                </div>
                <input
                  id="ww-slider"
                  type="range"
                  min={20}
                  max={3500}
                  step={10}
                  value={Math.round(resolvedWindow.width)}
                  onChange={(e) =>
                    onChangeOptions((prev) => ({
                      ...prev,
                      windowPreset: WindowPreset.CUSTOM,
                      windowCenterOverride: prev.windowCenterOverride ?? resolvedWindow.center,
                      windowWidthOverride: Number(e.target.value),
                    }))
                  }
                  className="clinical-range w-full bg-slate-200 dark:bg-slate-800"
                />
              </div>

              <div className="pt-3 border-t border-slate-200 dark:border-slate-800">
                <div className="flex items-center justify-between text-xs mb-1.5">
                  <label htmlFor="clip-slider" className="font-medium text-slate-700 dark:text-slate-300">
                    {locale === 'de' ? 'Kontrastverstärkung (Clip Limit)' : 'Local Contrast (Clip Limit)'}
                  </label>
                  <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {options.clipLimit.toFixed(2)}
                  </span>
                </div>
                <input
                  id="clip-slider"
                  type="range"
                  min={0.5}
                  max={3.5}
                  step={0.05}
                  value={options.clipLimit}
                  onChange={(e) =>
                    onChangeOptions((prev) => ({
                      ...prev,
                      clipLimit: Number(e.target.value),
                    }))
                  }
                  className="clinical-range w-full bg-slate-200 dark:bg-slate-800"
                />
              </div>

              <div>
                <div className="flex items-center justify-between text-xs mb-1.5">
                  <label htmlFor="gamma-slider" className="font-medium text-slate-700 dark:text-slate-300">
                    Gamma
                  </label>
                  <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {options.gamma.toFixed(2)}
                  </span>
                </div>
                <input
                  id="gamma-slider"
                  type="range"
                  min={0.5}
                  max={2.2}
                  step={0.05}
                  value={options.gamma}
                  onChange={(e) =>
                    onChangeOptions((prev) => ({
                      ...prev,
                      gamma: Number(e.target.value),
                    }))
                  }
                  className="clinical-range w-full bg-slate-200 dark:bg-slate-800"
                />
              </div>
            </div>

            {/* Geometry & Polarity */}
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
              <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                {locale === 'de' ? 'Ausrichtung & Polarität' : 'Orientation & Polarity'}
              </span>
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() =>
                    onChangeOptions((prev) => ({
                      ...prev,
                      rotation: ((prev.rotation + 90) % 360) as 0 | 90 | 180 | 270,
                    }))
                  }
                  className="flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-cyan-500/60 cursor-pointer"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                  <span>{options.rotation}°</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onChangeOptions((prev) => ({...prev, flipHorizontal: !prev.flipHorizontal}))
                  }
                  aria-pressed={options.flipHorizontal}
                  className={`flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-medium rounded-md border cursor-pointer ${
                    options.flipHorizontal
                      ? 'border-cyan-500 bg-cyan-500/15 text-cyan-600 dark:text-cyan-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                  }`}
                >
                  <FlipHorizontal className="w-3.5 h-3.5" />
                  <span>{locale === 'de' ? 'Spiegeln' : 'Flip'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onChangeOptions((prev) => ({...prev, invert: !prev.invert}))}
                  aria-pressed={options.invert}
                  className={`px-2.5 py-2 text-xs font-medium rounded-md border cursor-pointer ${
                    options.invert
                      ? 'border-cyan-500 bg-cyan-500/15 text-cyan-600 dark:text-cyan-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                  }`}
                >
                  {locale === 'de' ? 'Invert.' : 'Invert'}
                </button>
              </div>
            </div>

            {/* Cine FPS Override */}
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800">
              <div className="flex items-center justify-between text-xs mb-1.5">
                <label htmlFor="fps-override-input" className="font-medium text-slate-700 dark:text-slate-300">
                  {locale === 'de' ? 'FPS-Überschreibung (Bewegtbild)' : 'FPS Override (Cine Video)'}
                </label>
                {options.fpsOverride !== null && (
                  <button
                    type="button"
                    onClick={() => onChangeOptions((prev) => ({...prev, fpsOverride: null}))}
                    className="text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer"
                  >
                    Auto
                  </button>
                )}
              </div>
              <input
                id="fps-override-input"
                type="number"
                min={1}
                max={60}
                placeholder={dicom ? `Auto (${dicom.metadata.cineRate} FPS)` : 'Auto (15 FPS)'}
                value={options.fpsOverride ?? ''}
                onChange={(e) => {
                  const raw = e.target.value;
                  const num = Number(raw);
                  onChangeOptions((prev) => ({
                    ...prev,
                    fpsOverride: raw === '' || !Number.isFinite(num) || num <= 0 ? null : Math.min(60, num),
                  }));
                }}
                className="w-full px-3 py-1.5 text-xs font-mono tabular-nums rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111622] text-slate-900 dark:text-slate-100"
              />
            </div>
          </>
        )}

        {activeTab === 'export' && (
          <>
            {/* Video Export Formats */}
            <div>
              <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                {locale === 'de'
                  ? 'Bewegtbild-DICOM (Cine) → Zielformate'
                  : 'Moving-Image DICOM (Cine) → Formats'}
              </span>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    {id: 'mp4', label: 'MP4 (H.264)'},
                    {id: 'webm', label: 'WebM Video'},
                    {id: 'gif', label: 'Animiertes GIF'},
                    {id: 'png_zip', label: 'PNG-Frames (ZIP)'},
                  ] as Array<{id: VideoExportFormat; label: string}>
                ).map((item) => {
                  const checked = options.videoFormats.includes(item.id);
                  return (
                    <label
                      key={item.id}
                      className={`flex items-center gap-2 px-3 py-2 text-xs rounded-md border cursor-pointer transition-colors ${
                        checked
                          ? 'border-cyan-500 bg-cyan-500/10 text-slate-900 dark:text-slate-100'
                          : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleVideoFormat(item.id)}
                        className="h-3.5 w-3.5 accent-cyan-500 cursor-pointer"
                      />
                      <span className="truncate">{item.label}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            {/* Still Image Export Formats */}
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800">
              <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                {locale === 'de'
                  ? 'Einzelbild-DICOM → Zielformate'
                  : 'Single-Image DICOM → Formats'}
              </span>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    {id: 'png', label: 'PNG'},
                    {id: 'jpg', label: 'JPG'},
                    {id: 'webp', label: 'WebP'},
                  ] as Array<{id: ImageExportFormat; label: string}>
                ).map((item) => {
                  const checked = options.imageFormats.includes(item.id);
                  return (
                    <label
                      key={item.id}
                      className={`flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs rounded-md border cursor-pointer transition-colors ${
                        checked
                          ? 'border-cyan-500 bg-cyan-500/10 text-slate-900 dark:text-slate-100'
                          : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleImageFormat(item.id)}
                        className="h-3.5 w-3.5 accent-cyan-500 cursor-pointer"
                      />
                      <span>{item.label}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            {/* JPG / WebP Quality */}
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800">
              <div className="flex items-center justify-between text-xs mb-1.5">
                <label htmlFor="jpg-quality-slider" className="font-medium text-slate-700 dark:text-slate-300">
                  {locale === 'de' ? 'JPG / WebP Qualität' : 'JPG / WebP Quality'}
                </label>
                <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {Math.round(options.jpgQuality * 100)}%
                </span>
              </div>
              <input
                id="jpg-quality-slider"
                type="range"
                min={0.6}
                max={1.0}
                step={0.02}
                value={options.jpgQuality}
                onChange={(e) =>
                  onChangeOptions((prev) => ({...prev, jpgQuality: Number(e.target.value)}))
                }
                className="clinical-range w-full bg-slate-200 dark:bg-slate-800"
              />
            </div>

            {/* Sidecars */}
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800">
              <label className="flex items-start justify-between gap-3 cursor-pointer">
                <div>
                  <span className="block text-xs font-medium text-slate-900 dark:text-slate-100">
                    {locale === 'de'
                      ? 'Metadaten-Sidecars erzeugen (.json + .csv)'
                      : 'Generate metadata sidecars (.json + .csv)'}
                  </span>
                  <span className="block text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {locale === 'de'
                      ? 'Pro Datei nachvollziehbar dokumentiert'
                      : 'Full audit trail per source DICOM file'}
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={options.exportSidecars}
                  onChange={(e) =>
                    onChangeOptions((prev) => ({...prev, exportSidecars: e.target.checked}))
                  }
                  className="mt-0.5 h-4 w-4 accent-cyan-500 cursor-pointer"
                />
              </label>
            </div>
          </>
        )}
      </div>

      {/* Anchored Primary Export Actions */}
      <div className="p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090C12] space-y-2">
        <button
          type="button"
          disabled={!dicom || isExportingSingle || isBatchRunning}
          onClick={onExportCurrent}
          className="w-full flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 disabled:cursor-not-allowed text-white transition-colors whitespace-nowrap cursor-pointer"
        >
          <Download className="w-4 h-4 shrink-0" />
          <span>
            {isExportingSingle
              ? locale === 'de'
                ? 'Exportiere…'
                : 'Exporting…'
              : dicom?.contentType === DicomContentType.MOVING_IMAGE
                ? locale === 'de'
                  ? 'Aktuelles Video exportieren'
                  : 'Export Current Video'
                : locale === 'de'
                  ? 'Aktuelles Bild exportieren'
                  : 'Export Current Image'}
          </span>
        </button>

        <button
          type="button"
          disabled={queueCount === 0 || isBatchRunning}
          onClick={onStartBatch}
          className="w-full px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111622] text-slate-800 dark:text-slate-200 hover:border-cyan-500/60 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap cursor-pointer"
        >
          {locale === 'de'
            ? `Alle ${queueCount} Dateien im Batch konvertieren`
            : `Convert All ${queueCount} Files in Batch`}
        </button>
      </div>
    </aside>
  );
};
