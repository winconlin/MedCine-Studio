import React, {useState} from 'react';
import {X} from 'lucide-react';
import {DicomDirSeries, Locale} from '../types/dicom';

interface DicomDirModalProps {
  seriesList: DicomDirSeries[];
  locale: Locale;
  onConfirm: (selectedSeriesIds: string[]) => void;
  onClose: () => void;
}

export const DicomDirModal: React.FC<DicomDirModalProps> = ({
  seriesList,
  locale,
  onConfirm,
  onClose,
}) => {
  const [selectedIds, setSelectedIds] = useState<string[]>(() => seriesList.map((s) => s.id));

  const toggleSeries = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="dicomdir-title"
    >
      <div className="w-full max-w-xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] text-slate-900 dark:text-slate-100 overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 id="dicomdir-title" className="text-base font-semibold">
              {locale === 'de' ? 'DICOMDIR — Serien auswählen' : 'DICOMDIR — Select Series'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {locale === 'de'
                ? `${seriesList.length} Serien im DICOMDIR-Verzeichnis erkannt.`
                : `${seriesList.length} series detected inside DICOMDIR.`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={locale === 'de' ? 'Schließen' : 'Close'}
            className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
          {seriesList.map((series) => {
            const checked = selectedIds.includes(series.id);
            return (
              <label
                key={series.id}
                className="flex items-start gap-3 px-5 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggleSeries(series.id)}
                  className="mt-1 h-4 w-4 accent-cyan-500 cursor-pointer"
                />
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {series.studyDescription} · {series.seriesDescription}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                    {series.modality} · {series.filePaths.length}{' '}
                    {locale === 'de' ? 'Dateien' : 'files'}
                  </p>
                </div>
              </label>
            );
          })}
        </div>

        <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090C12]">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 cursor-pointer"
          >
            {locale === 'de' ? 'Abbrechen' : 'Cancel'}
          </button>
          <button
            type="button"
            disabled={selectedIds.length === 0}
            onClick={() => onConfirm(selectedIds)}
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white cursor-pointer"
          >
            {locale === 'de'
              ? `${selectedIds.length} Serie(n) importieren`
              : `Import ${selectedIds.length} Series`}
          </button>
        </div>
      </div>
    </div>
  );
};
