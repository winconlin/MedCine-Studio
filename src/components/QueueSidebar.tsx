import React, {useState} from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpToLine,
  FileCode2,
  FolderOpen,
  RefreshCw,
  Shield,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import {DicomContentType, Locale, QueueItem} from '../types/dicom';
import {extractFilesFromDataTransfer} from '../utils/folderDrop';
import {formatFileSize} from '../utils/queueHelpers';
import {PWAInstallButton} from './PWAInstallButton';

interface QueueSidebarProps {
  items: QueueItem[];
  selectedId: string | null;
  locale: Locale;
  onSelect: (id: string) => void;
  onImportFiles: (files: FileList | File[]) => void;
  onOpenFilePicker: () => void;
  onOpenFolderPicker: () => void;
  onLoadDemoStudies: () => void;
  onMoveItem: (id: string, dir: 'up' | 'down') => void;
  onPrioritizeItem: (id: string) => void;
  onRemoveItem: (id: string) => void;
  onReloadFailed: () => void;
  onClearQueue: () => void;
  onOpenInspector: (id: string) => void;
}

const STATUS_LABELS: Record<QueueItem['status'], {de: string; en: string; cls: string}> = {
  queued: {de: 'Bereit', en: 'Ready', cls: 'text-slate-500 dark:text-slate-400'},
  processing: {de: 'Konvertiert…', en: 'Converting…', cls: 'text-cyan-600 dark:text-cyan-400'},
  done: {de: 'Exportiert', en: 'Exported', cls: 'text-emerald-600 dark:text-emerald-400'},
  failed: {de: 'Fehler', en: 'Failed', cls: 'text-rose-600 dark:text-rose-400'},
  cancelled: {de: 'Abgebrochen', en: 'Cancelled', cls: 'text-amber-600 dark:text-amber-400'},
  skipped: {de: 'Übersprungen', en: 'Skipped', cls: 'text-amber-600 dark:text-amber-400'},
};

export const QueueSidebar: React.FC<QueueSidebarProps> = ({
  items,
  selectedId,
  locale,
  onSelect,
  onImportFiles,
  onOpenFilePicker,
  onOpenFolderPicker,
  onLoadDemoStudies,
  onMoveItem,
  onPrioritizeItem,
  onRemoveItem,
  onReloadFailed,
  onClearQueue,
  onOpenInspector,
}) => {
  const [isDragging, setIsDragging] = useState(false);

  const failedCount = items.filter((i) => i.status === 'failed' || i.status === 'cancelled').length;

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const dropped = await extractFilesFromDataTransfer(e.dataTransfer);
    if (dropped.length > 0) {
      onImportFiles(dropped);
    }
  };

  return (
    <aside className="w-full lg:w-[276px] shrink-0 flex flex-col border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D111A]">
      {/* Drag & Drop Import Zone */}
      <div className="p-3.5 border-b border-slate-200 dark:border-slate-800">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          className={`rounded-lg border border-dashed p-3.5 text-center transition-colors ${
            isDragging
              ? 'border-cyan-500 bg-cyan-500/10'
              : 'border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-[#090C12]'
          }`}
        >
          <p className="text-xs font-medium text-slate-800 dark:text-slate-200">
            {locale === 'de' ? 'DICOM, Ordner oder DICOMDIR ablegen' : 'Drop DICOM, folder, or DICOMDIR'}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            {locale === 'de' ? 'Inkl. Dateien ohne Endung · 100% lokal' : 'Includes extensionless files · 100% local'}
          </p>
          <div className="grid grid-cols-2 gap-1.5 mt-3">
            <button
              type="button"
              onClick={onOpenFilePicker}
              className="flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#141A27] text-slate-800 dark:text-slate-200 hover:border-cyan-500/60 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5 shrink-0" />
              <span>{locale === 'de' ? 'Dateien' : 'Files'}</span>
            </button>
            <button
              type="button"
              onClick={onOpenFolderPicker}
              className="flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#141A27] text-slate-800 dark:text-slate-200 hover:border-cyan-500/60 transition-colors cursor-pointer whitespace-nowrap"
            >
              <FolderOpen className="w-3.5 h-3.5 shrink-0" />
              <span>{locale === 'de' ? 'Ordner' : 'Folder'}</span>
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between mt-2.5">
          <button
            type="button"
            onClick={onLoadDemoStudies}
            className="flex items-center gap-1.5 text-xs font-medium text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            <span>{locale === 'de' ? 'Demo-Studien laden' : 'Load demo studies'}</span>
          </button>

          {items.length > 0 && (
            <button
              type="button"
              onClick={onClearQueue}
              className="text-xs text-slate-500 hover:text-rose-500 transition-colors cursor-pointer"
            >
              {locale === 'de' ? 'Leeren' : 'Clear'}
            </button>
          )}
        </div>
      </div>

      {/* Queue Header */}
      <div className="flex items-center justify-between px-3.5 py-2 border-b border-slate-200/80 dark:border-slate-800/70 bg-slate-50/70 dark:bg-[#0A0E16]">
        <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
          {locale === 'de' ? 'Warteschlange' : 'Queue'} ·{' '}
          <span className="font-mono tabular-nums">{items.length}</span>
        </span>
        {failedCount > 0 && (
          <button
            type="button"
            onClick={onReloadFailed}
            className="flex items-center gap-1 text-xs font-medium text-amber-600 dark:text-amber-400 hover:underline cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" />
            <span>{locale === 'de' ? 'Fehler neu laden' : 'Reload failed'}</span>
          </button>
        )}
      </div>

      {/* Queue List */}
      <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70 max-h-[260px] lg:max-h-none">
        {items.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
            {locale === 'de' ? 'Noch keine Dateien in der Warteschlange.' : 'No files in queue yet.'}
          </div>
        ) : (
          items.map((item, idx) => {
            const isSelected = item.id === selectedId;
            const statusInfo = STATUS_LABELS[item.status];
            const isMoving = item.parsed?.contentType === DicomContentType.MOVING_IMAGE;
            const modality = item.parsed?.metadata.modality || 'DCM';
            const frameCount = item.parsed?.metadata.numberOfFrames ?? 0;

            return (
              <div
                key={item.id}
                className={`px-3.5 py-2.5 transition-colors ${
                  isSelected
                    ? 'bg-cyan-500/10 dark:bg-cyan-500/12'
                    : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onSelect(item.id)}
                    className="text-left flex-1 min-w-0 cursor-pointer"
                  >
                    <p
                      className={`text-xs font-semibold truncate ${
                        isSelected
                          ? 'text-cyan-700 dark:text-cyan-300'
                          : 'text-slate-900 dark:text-slate-100'
                      }`}
                    >
                      {item.fileName}
                    </p>
                  </button>

                  {/* Queue Order, Inspector & Remove Controls */}
                  <div className="flex items-center gap-0.5 shrink-0">
                    {(item.diagnostic || item.parsed?.diagnostic) && (
                      <button
                        type="button"
                        onClick={() => onOpenInspector(item.id)}
                        aria-label={`Inspect ${item.fileName}`}
                        title={locale === 'de' ? 'Header- & Codec-Inspektor öffnen' : 'Open Header & Codec Inspector'}
                        className="p-1 rounded text-slate-400 hover:text-cyan-500 cursor-pointer"
                      >
                        <FileCode2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => onMoveItem(item.id, 'up')}
                      aria-label={`Move ${item.fileName} up`}
                      className="p-1 rounded text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === items.length - 1}
                      onClick={() => onMoveItem(item.id, 'down')}
                      aria-label={`Move ${item.fileName} down`}
                      className="p-1 rounded text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    {idx > 0 && (
                      <button
                        type="button"
                        onClick={() => onPrioritizeItem(item.id)}
                        aria-label={`Prioritize ${item.fileName}`}
                        title={locale === 'de' ? 'Nach oben priorisieren' : 'Prioritize to top'}
                        className="p-1 rounded text-slate-400 hover:text-cyan-500 cursor-pointer"
                      >
                        <ArrowUpToLine className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onRemoveItem(item.id)}
                      aria-label={`Remove ${item.fileName}`}
                      className="p-1 rounded text-slate-400 hover:text-rose-500 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    if (!item.parsed && item.diagnostic) {
                      onOpenInspector(item.id);
                    } else {
                      onSelect(item.id);
                    }
                  }}
                  className="w-full text-left cursor-pointer mt-0.5"
                >
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate">
                    {modality} ·{' '}
                    {item.parsed
                      ? isMoving
                        ? `${frameCount}F ${locale === 'de' ? 'Bewegtbild' : 'Cine'}`
                        : locale === 'de'
                          ? 'Einzelbild'
                          : 'Still'
                      : formatFileSize(item.fileSize)}{' '}
                    · <span className={statusInfo.cls}>{statusInfo[locale]}</span>
                  </p>
                  {item.errorMessage && (
                    <p
                      className={`text-[11px] mt-1 line-clamp-2 ${
                        item.status === 'skipped'
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-rose-500'
                      }`}
                    >
                      {item.errorMessage}
                    </p>
                  )}
                </button>

                {item.status === 'processing' && (
                  <div className="mt-2 h-1 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-cyan-500 transition-all duration-150"
                      style={{width: `${item.progress}%`}}
                    />
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Sidebar Footer: Local Privacy & PWA Install */}
      <div className="p-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090C12] space-y-2.5">
        <div className="flex items-start gap-2 text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
          <Shield className="w-3.5 h-3.5 text-cyan-500 shrink-0 mt-0.5" />
          <span>
            {locale === 'de'
              ? 'Zero-Upload: Alle DICOM-Daten werden ausschließlich lokal auf Ihrem Gerät verarbeitet.'
              : 'Zero-Upload: All DICOM files are processed locally on your device.'}
          </span>
        </div>
        <PWAInstallButton locale={locale} compact />
      </div>
    </aside>
  );
};
