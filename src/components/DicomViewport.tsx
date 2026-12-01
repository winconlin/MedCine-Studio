import React, {useCallback, useEffect, useRef, useState} from 'react';
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Download,
  Eraser,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  SquareDashed,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  BlackoutRect,
  ConversionOptions,
  DicomContentType,
  Locale,
  ParsedDicomFile,
  WindowPreset,
} from '../types/dicom';
import {triggerBlobDownload} from '../utils/exporter';
import {
  drawDecodedFrameToCanvas,
  getDisplayMetadataSummary,
  resolveFrameWindowParams,
} from '../utils/imageProcessing';

interface DicomViewportProps {
  dicom: ParsedDicomFile | null;
  options: ConversionOptions;
  itemBlackoutRects: BlackoutRect[];
  locale: Locale;
  blackoutDrawMode: boolean;
  onToggleBlackoutDrawMode: () => void;
  onAddBlackoutRect: (rect: BlackoutRect) => void;
  onAddHeaderBlackout: () => void;
  onClearBlackoutRects: () => void;
  onSelectWindowPreset: (preset: WindowPreset) => void;
  onResetImageEdits: () => void;
  onLoadDemoStudies: () => void;
  onOpenFilePicker: () => void;
}

const WINDOW_PRESETS: Array<{value: WindowPreset; de: string; en: string}> = [
  {value: WindowPreset.AUTO, de: 'Auto', en: 'Auto'},
  {value: WindowPreset.CT_SOFT_TISSUE, de: 'Weichteil', en: 'Soft Tissue'},
  {value: WindowPreset.CT_LUNG, de: 'Lunge', en: 'Lung'},
  {value: WindowPreset.CT_BONE, de: 'Knochen', en: 'Bone'},
  {value: WindowPreset.MR_BRAIN, de: 'MR Hirn', en: 'MR Brain'},
  {value: WindowPreset.US_GENERAL, de: 'US', en: 'US'},
];

export const DicomViewport: React.FC<DicomViewportProps> = ({
  dicom,
  options,
  itemBlackoutRects,
  locale,
  blackoutDrawMode,
  onToggleBlackoutDrawMode,
  onAddBlackoutRect,
  onAddHeaderBlackout,
  onClearBlackoutRects,
  onSelectWindowPreset,
  onResetImageEdits,
  onLoadDemoStudies,
  onOpenFilePicker,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const scratchCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [frameIndex, setFrameIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(true);
  const [loopEnabled, setLoopEnabled] = useState(true);
  const [zoom, setZoom] = useState(1);

  // Interactive blackout rectangle drawing state
  const [dragStart, setDragStart] = useState<{x: number; y: number} | null>(null);
  const [dragCurrent, setDragCurrent] = useState<{x: number; y: number} | null>(null);

  const mergedBlackoutRects = React.useMemo(
    () => [...options.blackoutRects, ...itemBlackoutRects],
    [options.blackoutRects, itemBlackoutRects]
  );

  const totalFrames = dicom?.metadata.numberOfFrames ?? 0;
  const isMoving = dicom?.contentType === DicomContentType.MOVING_IMAGE;
  const effectiveFps = Math.max(1, options.fpsOverride ?? dicom?.metadata.cineRate ?? 15);

  // Reset frame index when switching DICOM file
  useEffect(() => {
    setFrameIndex(0);
    setIsPlaying(Boolean(dicom && dicom.contentType === DicomContentType.MOVING_IMAGE));
    setZoom(1);
  }, [dicom?.id]);

  // Cine playback timer
  useEffect(() => {
    if (!dicom || !isMoving || !isPlaying || totalFrames <= 1) return;

    const intervalMs = Math.max(16, Math.round(1000 / effectiveFps));
    const timer = window.setInterval(() => {
      setFrameIndex((prev) => {
        if (prev + 1 < totalFrames) return prev + 1;
        if (loopEnabled) return 0;
        setIsPlaying(false);
        return prev;
      });
    }, intervalMs);

    return () => window.clearInterval(timer);
  }, [dicom, isMoving, isPlaying, effectiveFps, totalFrames, loopEnabled]);

  // Draw active DICOM frame onto canvas (frame 0 renders synchronously via firstFrame, others lazy-decode)
  useEffect(() => {
    if (!dicom || !canvasRef.current) return;
    if (!scratchCanvasRef.current) {
      scratchCanvasRef.current = document.createElement('canvas');
    }

    if (frameIndex === 0) {
      drawDecodedFrameToCanvas(
        canvasRef.current,
        dicom,
        dicom.firstFrame,
        options,
        mergedBlackoutRects,
        locale,
        scratchCanvasRef.current
      );
      return;
    }

    let cancelled = false;
    void dicom
      .decodeFrame(frameIndex)
      .then((decoded) => {
        if (cancelled || !canvasRef.current) return;
        if (!scratchCanvasRef.current) {
          scratchCanvasRef.current = document.createElement('canvas');
        }
        drawDecodedFrameToCanvas(
          canvasRef.current,
          dicom,
          decoded,
          options,
          mergedBlackoutRects,
          locale,
          scratchCanvasRef.current
        );
      })
      .catch(() => {
        // Keep previous rendered frame if an individual frame fails to decode
      });

    return () => {
      cancelled = true;
    };
  }, [dicom, frameIndex, options, mergedBlackoutRects, locale]);

  const getNormalizedCoords = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    return {x, y};
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!blackoutDrawMode || !dicom) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getNormalizedCoords(e);
    if (pt) {
      setDragStart(pt);
      setDragCurrent(pt);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragStart) return;
    const pt = getNormalizedCoords(e);
    if (pt) setDragCurrent(pt);
  };

  const handlePointerUp = () => {
    if (!dragStart || !dragCurrent) {
      setDragStart(null);
      setDragCurrent(null);
      return;
    }

    const x = Math.min(dragStart.x, dragCurrent.x);
    const y = Math.min(dragStart.y, dragCurrent.y);
    const width = Math.abs(dragCurrent.x - dragStart.x);
    const height = Math.abs(dragCurrent.y - dragStart.y);

    if (width > 0.02 && height > 0.02) {
      onAddBlackoutRect({
        id: `mask-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        x: Number(x.toFixed(4)),
        y: Number(y.toFixed(4)),
        width: Number(width.toFixed(4)),
        height: Number(height.toFixed(4)),
        label: locale === 'de' ? 'Bereich geschwärzt' : 'Redacted region',
      });
    }

    setDragStart(null);
    setDragCurrent(null);
  };

  const handleSnapshotPng = () => {
    if (!canvasRef.current || !dicom) return;
    canvasRef.current.toBlob((blob) => {
      if (!blob) return;
      const base = dicom.fileName.replace(/\.(dcm|dicom|ima)$/i, '');
      const suffix = isMoving ? `_frame_${frameIndex + 1}` : '';
      triggerBlobDownload(blob, `${base}${suffix}.png`);
    }, 'image/png');
  };

  const handleDownloadSourceDicom = () => {
    if (!dicom?.rawBytes) return;
    const copy = new Uint8Array(dicom.rawBytes);
    const blob = new Blob([copy], {type: 'application/dicom'});
    triggerBlobDownload(blob, dicom.fileName);
  };

  const activeWindow = dicom ? resolveFrameWindowParams(dicom, options) : null;

  if (!dicom) {
    return (
      <section className="flex-1 flex flex-col items-center justify-center bg-slate-100/70 dark:bg-[#070A10] p-8 text-center">
        <div className="max-w-md space-y-4">
          <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
            {locale === 'de' ? 'Keine DICOM-Datei ausgewählt' : 'No DICOM file selected'}
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            {locale === 'de'
              ? 'Ziehen Sie DICOM-Dateien, ganze Ordner oder eine DICOMDIR in die Warteschlange — oder laden Sie die integrierten klinischen Demo-Studien.'
              : 'Drop DICOM files, folders, or a DICOMDIR into the queue — or load the built-in clinical demo studies.'}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={onOpenFilePicker}
              className="px-4 py-2 text-sm font-medium rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white transition-colors whitespace-nowrap cursor-pointer"
            >
              {locale === 'de' ? 'DICOM-Dateien wählen' : 'Select DICOM files'}
            </button>
            <button
              type="button"
              onClick={onLoadDemoStudies}
              className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-cyan-500/60 transition-colors whitespace-nowrap cursor-pointer"
            >
              {locale === 'de' ? 'Demo-Studien laden' : 'Load Demo Studies'}
            </button>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="order-first lg:order-none flex-1 flex flex-col min-w-0 bg-slate-100/60 dark:bg-[#070A10]">
      {/* Quick Windowing & Blackout Mask Toolbar */}
      <div className="flex flex-wrap xl:flex-nowrap items-center justify-between gap-2 px-3.5 py-2 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D111A]">
        <div className="flex items-center gap-1 overflow-x-auto" role="group" aria-label="Windowing Presets">
          {WINDOW_PRESETS.map((preset) => {
            const active =
              options.windowPreset === preset.value &&
              options.windowCenterOverride === null &&
              options.windowWidthOverride === null;
            return (
              <button
                key={preset.value}
                type="button"
                onClick={() => onSelectWindowPreset(preset.value)}
                className={`px-2 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-cyan-600 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {preset[locale]}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onToggleBlackoutDrawMode}
            aria-pressed={blackoutDrawMode}
            className={`flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              blackoutDrawMode
                ? 'border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-slate-400 dark:hover:border-slate-500'
            }`}
          >
            <SquareDashed className="w-3.5 h-3.5 shrink-0" />
            <span>{locale === 'de' ? 'Bereich schwärzen' : 'Draw Blackout'}</span>
          </button>

          <button
            type="button"
            onClick={onAddHeaderBlackout}
            className="px-2 py-1 text-[11px] font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-slate-400 dark:hover:border-slate-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {locale === 'de' ? 'Kopfzeile schwärzen' : 'Mask Header'}
          </button>

          {mergedBlackoutRects.length > 0 && (
            <button
              type="button"
              onClick={onClearBlackoutRects}
              aria-label={locale === 'de' ? 'Alle Schwärzungen entfernen' : 'Clear blackout masks'}
              className="flex items-center gap-1 px-2 py-1.5 text-xs font-medium rounded-md text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Eraser className="w-3.5 h-3.5 shrink-0" />
              <span>{mergedBlackoutRects.length}</span>
            </button>
          )}

          <button
            type="button"
            onClick={onResetImageEdits}
            aria-label={locale === 'de' ? 'Bildeinstellungen zurücksetzen' : 'Reset image edits'}
            title={locale === 'de' ? 'Bildeinstellungen zurücksetzen' : 'Reset image edits'}
            className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Metadata Sub-Strip (clean unboxed text with typographic separators) */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b border-slate-200/80 dark:border-slate-800/70 bg-slate-50 dark:bg-[#0A0E16] text-xs text-slate-600 dark:text-slate-400">
        <div className="flex items-center gap-2 min-w-0 truncate">
          <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
            {dicom.fileName}
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums whitespace-nowrap">
            {getDisplayMetadataSummary(dicom.metadata, locale)}
          </span>
          {activeWindow && (
            <>
              <span aria-hidden="true" className="hidden sm:inline">
                ·
              </span>
              <span className="hidden sm:inline font-mono tabular-nums whitespace-nowrap">
                WL {Math.round(activeWindow.center)} / WW {Math.round(activeWindow.width)}
              </span>
            </>
          )}
          <span aria-hidden="true" className="hidden xl:inline">
            ·
          </span>
          <span
            className="hidden xl:inline font-mono whitespace-nowrap truncate"
            title={dicom.metadata.transferSyntaxUid}
          >
            {dicom.metadata.transferSyntaxName}
          </span>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={handleSnapshotPng}
            className="flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-cyan-600 dark:hover:text-cyan-400 transition-colors whitespace-nowrap cursor-pointer"
          >
            <Camera className="w-3.5 h-3.5" />
            <span>{locale === 'de' ? 'Standbild (PNG)' : 'Snapshot PNG'}</span>
          </button>
          {dicom.rawBytes && (
            <button
              type="button"
              onClick={handleDownloadSourceDicom}
              className="flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-cyan-600 dark:hover:text-cyan-400 transition-colors whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>.dcm</span>
            </button>
          )}
        </div>
      </div>

      {/* Diagnostic Canvas Stage */}
      <div className="relative flex-1 flex items-center justify-center overflow-auto p-4 sm:p-6 bg-[#05070B]">
        {blackoutDrawMode && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 px-3 py-1.5 rounded-md bg-amber-950/90 border border-amber-500/50 text-xs text-amber-100 pointer-events-none whitespace-nowrap">
            {locale === 'de'
              ? 'Schwärzungs-Modus aktiv: Rechteck direkt über eingebrannte Patientendaten ziehen'
              : 'Blackout mode active: drag a rectangle directly over burned-in PHI'}
          </div>
        )}

        <div
          className="relative inline-block select-none"
          style={{
            transform: `scale(${zoom})`,
            transformOrigin: 'center center',
            transition: 'transform 150ms cubic-bezier(0.16, 1, 0.3, 1)',
          }}
        >
          <canvas
            ref={canvasRef}
            data-testid="dicom-canvas"
            data-frame={frameIndex}
            data-modality={dicom.metadata.modality}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            className={`h-[260px] sm:h-[420px] lg:h-[520px] max-h-[64vh] w-auto max-w-full block border border-slate-800 ${
              blackoutDrawMode ? 'cursor-crosshair touch-none' : 'cursor-default'
            }`}
          />

          {/* Live drag selection preview rectangle */}
          {dragStart && dragCurrent && (
            <div
              className="absolute border-2 border-amber-400 bg-amber-400/20 pointer-events-none"
              style={{
                left: `${Math.min(dragStart.x, dragCurrent.x) * 100}%`,
                top: `${Math.min(dragStart.y, dragCurrent.y) * 100}%`,
                width: `${Math.abs(dragCurrent.x - dragStart.x) * 100}%`,
                height: `${Math.abs(dragCurrent.y - dragStart.y) * 100}%`,
              }}
            />
          )}
        </div>
      </div>

      {/* Cine Transport & Zoom Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D111A]">
        {isMoving ? (
          <div className="flex items-center gap-2.5 flex-1 min-w-[240px]">
            <button
              type="button"
              onClick={() => setIsPlaying((p) => !p)}
              aria-label={isPlaying ? (locale === 'de' ? 'Pause' : 'Pause') : locale === 'de' ? 'Abspielen' : 'Play'}
              className="flex items-center justify-center w-9 h-9 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white transition-colors shrink-0 cursor-pointer"
            >
              {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={() => {
                setIsPlaying(false);
                setFrameIndex((f) => (f - 1 + totalFrames) % totalFrames);
              }}
              aria-label={locale === 'de' ? 'Vorheriger Frame' : 'Previous frame'}
              className="p-2 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => {
                setIsPlaying(false);
                setFrameIndex((f) => (f + 1) % totalFrames);
              }}
              aria-label={locale === 'de' ? 'Nächster Frame' : 'Next frame'}
              className="p-2 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>

            <div className="flex-1 flex items-center gap-3 min-w-[120px]">
              <label htmlFor="cine-scrubber" className="sr-only">
                {locale === 'de' ? 'Frame-Position' : 'Frame scrubber'}
              </label>
              <input
                id="cine-scrubber"
                type="range"
                min={0}
                max={Math.max(0, totalFrames - 1)}
                value={frameIndex}
                onChange={(e) => {
                  setIsPlaying(false);
                  setFrameIndex(Number(e.target.value));
                }}
                className="clinical-range flex-1 bg-slate-200 dark:bg-slate-800"
              />
              <span className="font-mono tabular-nums text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap shrink-0">
                {String(frameIndex + 1).padStart(2, '0')} / {String(totalFrames).padStart(2, '0')} ·{' '}
                {effectiveFps.toFixed(0)} FPS
              </span>
            </div>

            <button
              type="button"
              onClick={() => setLoopEnabled((l) => !l)}
              aria-pressed={loopEnabled}
              aria-label={locale === 'de' ? 'Endlosschleife umschalten' : 'Toggle loop'}
              className={`p-2 rounded-md border transition-colors cursor-pointer ${
                loopEnabled
                  ? 'border-cyan-500/60 text-cyan-600 dark:text-cyan-400 bg-cyan-500/10'
                  : 'border-slate-200 dark:border-slate-700 text-slate-500'
              }`}
            >
              <Repeat className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {locale === 'de'
              ? `Einzelbild-DICOM · ${dicom.metadata.bitsAllocated}-Bit · ${dicom.metadata.photometricInterpretation}`
              : `Single-frame DICOM · ${dicom.metadata.bitsAllocated}-bit · ${dicom.metadata.photometricInterpretation}`}
          </div>
        )}

        {/* Zoom Controls */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
            aria-label={locale === 'de' ? 'Verkleinern' : 'Zoom out'}
            className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setZoom(1)}
            className="px-2 py-1 text-xs font-mono tabular-nums text-slate-700 dark:text-slate-300 hover:text-cyan-500 cursor-pointer"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(2.5, Number((z + 0.25).toFixed(2))))}
            aria-label={locale === 'de' ? 'Vergrößern' : 'Zoom in'}
            className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </section>
  );
};
