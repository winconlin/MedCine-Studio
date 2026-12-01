import React, {useMemo, useState} from 'react';
import {Search} from 'lucide-react';
import {
  ConversionOptions,
  ExportProfile,
  Locale,
  OverlayField,
  ParsedDicomFile,
} from '../types/dicom';
import {getOverlayFieldValue} from '../utils/anonymizer';

interface DicomTagsViewProps {
  dicom: ParsedDicomFile | null;
  options: ConversionOptions;
  locale: Locale;
  onToggleOverlayField: (field: OverlayField) => void;
  onToggleAnonymize: (enabled: boolean) => void;
}

export const DicomTagsView: React.FC<DicomTagsViewProps> = ({
  dicom,
  options,
  locale,
  onToggleOverlayField,
  onToggleAnonymize,
}) => {
  const [query, setQuery] = useState('');
  const [phiOnly, setPhiOnly] = useState(false);

  const filteredTags = useMemo(() => {
    if (!dicom) return [];
    const q = query.trim().toLowerCase();
    return dicom.tags.filter((tag) => {
      if (phiOnly && !tag.isPhi) return false;
      if (!q) return true;
      return (
        tag.tag.toLowerCase().includes(q) ||
        tag.name.toLowerCase().includes(q) ||
        tag.value.toLowerCase().includes(q)
      );
    });
  }, [dicom, query, phiOnly]);

  if (!dicom) {
    return (
      <main className="flex-1 flex items-center justify-center bg-slate-50 dark:bg-[#090C12] p-8 text-sm text-slate-500">
        {locale === 'de'
          ? 'Bitte wählen Sie zuerst eine DICOM-Datei im Arbeitsbereich aus.'
          : 'Please select a DICOM file in the workspace first.'}
      </main>
    );
  }

  return (
    <main className="flex-1 overflow-y-auto bg-slate-50 dark:bg-[#090C12] p-4 sm:p-6">
      <div className="max-w-6xl mx-auto space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
              {locale === 'de' ? 'DICOM-Header & Tag-Inspektor' : 'DICOM Header & Tag Inspector'}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 font-mono tabular-nums">
              {dicom.fileName} · {dicom.tags.length} Tags · Transfer Syntax {dicom.metadata.transferSyntaxUid}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={options.anonymizeOverlay}
                onChange={(e) => onToggleAnonymize(e.target.checked)}
                className="h-3.5 w-3.5 accent-cyan-500 cursor-pointer"
              />
              <span>{locale === 'de' ? 'Anonymisierung aktiv' : 'Anonymization active'}</span>
            </label>

            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={phiOnly}
                onChange={(e) => setPhiOnly(e.target.checked)}
                className="h-3.5 w-3.5 accent-amber-500 cursor-pointer"
              />
              <span>{locale === 'de' ? 'Nur PHI-Tags' : 'PHI tags only'}</span>
            </label>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label={locale === 'de' ? 'DICOM-Tags durchsuchen' : 'Search DICOM tags'}
                placeholder={locale === 'de' ? 'Tag, Name oder Wert suchen…' : 'Search tag, name, or value…'}
                className="pl-8 pr-3 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111622] text-slate-900 dark:text-slate-100 w-56"
              />
            </div>
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D111A] overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#111622] text-slate-500 dark:text-slate-400">
                <th className="py-2.5 px-4 font-medium">Tag</th>
                <th className="py-2.5 px-3 font-medium">VR</th>
                <th className="py-2.5 px-4 font-medium">{locale === 'de' ? 'Attribut' : 'Attribute'}</th>
                <th className="py-2.5 px-4 font-medium">{locale === 'de' ? 'Originalwert' : 'Original Value'}</th>
                <th className="py-2.5 px-4 font-medium">
                  {locale === 'de' ? 'Export / Anonymisiert' : 'Export / Anonymized'}
                </th>
                <th className="py-2.5 px-4 font-medium text-right">
                  {locale === 'de' ? 'Im Bild-Overlay' : 'In Overlay'}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {filteredTags.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-500">
                    {locale === 'de' ? 'Keine passenden DICOM-Tags gefunden.' : 'No matching DICOM tags found.'}
                  </td>
                </tr>
              ) : (
                filteredTags.map((entry) => {
                  const overlayField = entry.overlayField;
                  const isShownInOverlay = overlayField
                    ? options.overlayFields.includes(overlayField)
                    : false;
                  const anonPreview = overlayField
                    ? getOverlayFieldValue(dicom.metadata, overlayField, true, locale)
                    : entry.isPhi
                      ? '[Redacted]'
                      : entry.value;

                  return (
                    <tr
                      key={entry.tag}
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
                    >
                      <td className="py-2.5 px-4 font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {entry.tag}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-500 whitespace-nowrap">{entry.vr}</td>
                      <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-slate-100">
                        {entry.name}
                        {entry.isPhi && (
                          <span className="ml-2 text-[11px] font-mono text-amber-600 dark:text-amber-400">
                            PHI
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-600 dark:text-slate-300 max-w-[240px] truncate">
                        {entry.value}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-cyan-700 dark:text-cyan-300 max-w-[240px] truncate">
                        {options.anonymizeOverlay ? anonPreview || '—' : entry.value}
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        {overlayField ? (
                          <button
                            type="button"
                            onClick={() => onToggleOverlayField(overlayField)}
                            className={`px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors cursor-pointer ${
                              isShownInOverlay
                                ? 'border-cyan-500 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300'
                                : 'border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
                            }`}
                          >
                            {isShownInOverlay
                              ? locale === 'de'
                                ? 'Eingeblendet'
                                : 'Visible'
                              : locale === 'de'
                                ? 'Ausgeblendet'
                                : 'Hidden'}
                          </button>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </main>
  );
};
