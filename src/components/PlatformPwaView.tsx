import React from 'react';
import {Globe, Laptop, Moon, RotateCcw, ShieldCheck, Smartphone, Sun} from 'lucide-react';
import {useOnlineStatus} from '../hooks/useOnlineStatus';
import {Locale} from '../types/dicom';
import {PWAInstallButton} from './PWAInstallButton';

interface PlatformPwaViewProps {
  locale: Locale;
  theme: 'dark' | 'light';
  onChangeLocale: (locale: Locale) => void;
  onChangeTheme: (theme: 'dark' | 'light') => void;
  onResetSettings: () => void;
}

export const PlatformPwaView: React.FC<PlatformPwaViewProps> = ({
  locale,
  theme,
  onChangeLocale,
  onChangeTheme,
  onResetSettings,
}) => {
  const isOnline = useOnlineStatus();

  const platforms = [
    {
      name: 'macOS, Windows & Linux',
      detail:
        locale === 'de'
          ? 'Direkt im Browser oder per 1-Klick als eigenständige Desktop-PWA installieren — keine unsignierten Installer oder Python/OpenCV-Abhängigkeiten nötig.'
          : 'Run in any desktop browser or install as a standalone PWA window — no unsigned installers or Python/OpenCV setup required.',
      icon: Laptop,
    },
    {
      name: 'iOS (iPhone & iPad) & Android',
      detail:
        locale === 'de'
          ? 'Touch-optimierter Arbeitsbereich mit Offline-Service-Worker. Über „Zum Home-Bildschirm“ bzw. „App installieren“ direkt neben nativen Apps nutzbar.'
          : 'Touch-friendly interface with offline Service Worker. Add to Home Screen on iOS Safari or install via Chrome on Android.',
      icon: Smartphone,
    },
    {
      name: 'Web & Offline (Zero-Upload)',
      detail:
        locale === 'de'
          ? 'Sämtliches DICOM-Parsing, Windowing, Pixel-Schwärzen und Video-Encoding (MP4/WebM/GIF/PNG) läuft 100% lokal im Arbeitsspeicher des Endgeräts.'
          : 'All DICOM parsing, windowing, pixel redaction, and media encoding runs 100% locally in device memory with zero server upload.',
      icon: ShieldCheck,
    },
  ];

  const comparisonRows = [
    {
      feature: locale === 'de' ? 'Zielplattformen' : 'Target Platforms',
      legacy: 'Windows, macOS (unsigniert), Linux (PyInstaller)',
      modern: 'Web, macOS, Windows, Linux, iOS, Android (PWA)',
    },
    {
      feature: locale === 'de' ? 'Installation & Updates' : 'Install & Updates',
      legacy: 'ZIP/TAR-Download pro OS, manuelle Updates',
      modern: locale === 'de' ? 'Sofort im Browser + Offline-PWA mit Auto-Update' : 'Instant web + offline PWA auto-update',
    },
    {
      feature: locale === 'de' ? 'Exportformate ohne Viewer' : 'Viewer-Free Exports',
      legacy: 'MP4, AVI, PNG, JPG + JSON/CSV Sidecars',
      modern: 'MP4, WebM, Animiertes GIF, PNG-Sequenz (ZIP), PNG, JPG, WebP + JSON/CSV + Batch-ZIP',
    },
    {
      feature: locale === 'de' ? 'Anonymisierung' : 'Anonymization',
      legacy: 'Overlay-Platzhalter (Name/ID/Alter)',
      modern:
        locale === 'de'
          ? 'Selektives Tag-Overlay + deterministische PHI-Ersetzung + interaktive Pixel-Schwärzung direkt im Bild'
          : 'Selective tag overlay + deterministic PHI replacement + interactive pixel blackout masking',
    },
    {
      feature: locale === 'de' ? 'Batch-Workflow' : 'Batch Workflow',
      legacy: 'Queue mit Pause/Resume/Cancel, Priorisierung, DICOMDIR, Report',
      modern:
        locale === 'de'
          ? 'Vollständige Parität: Pause/Resume/Cancel, Priorisierung, DICOMDIR, Load Failed, JSON-Report & ZIP'
          : 'Full parity: Pause/Resume/Cancel, prioritization, DICOMDIR, Load Failed, JSON report & ZIP',
    },
  ];

  return (
    <main className="flex-1 overflow-y-auto bg-slate-50 dark:bg-[#090C12] p-4 sm:p-6">
      <div className="max-w-5xl mx-auto space-y-6">
        {/* Header + Install CTA */}
        <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
          <div className="max-w-2xl">
            <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
              {locale === 'de'
                ? 'Plattformübergreifende PWA & Einstellungen'
                : 'Cross-Platform PWA & Settings'}
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
              {locale === 'de'
                ? 'Neuarchitektur von Dicom-Video-Extractor als lokale Progressive Web App für Desktop, Tablet und Smartphone.'
                : 'Ground-up re-architecture of Dicom-Video-Extractor as a local-first Progressive Web App for desktop and mobile.'}
            </p>
          </div>
          <PWAInstallButton locale={locale} />
        </div>

        {/* Platform Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {platforms.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.name}
                className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D111A] p-4 space-y-2"
              >
                <div className="flex items-center gap-2 text-slate-900 dark:text-slate-100 font-semibold text-sm">
                  <Icon className="w-4 h-4 text-cyan-500 shrink-0" />
                  <span>{item.name}</span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">{item.detail}</p>
              </div>
            );
          })}
        </div>

        {/* Preferences Section */}
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D111A] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {locale === 'de' ? 'Gespeicherte App-Einstellungen' : 'Persisted App Preferences'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {locale === 'de'
                  ? `Status: ${isOnline ? 'Online (Service Worker einsatzbereit)' : 'Offline (Lokal im Cache aktiv)'} · Alle Profile, Overlay-Felder und Export-Optionen werden automatisch lokal gespeichert.`
                  : `Status: ${isOnline ? 'Online (Service Worker ready)' : 'Offline (Running from local cache)'} · Profiles, overlays, and export options persist automatically.`}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div>
              <span className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-2">
                {locale === 'de' ? 'Sprache / Language' : 'Language / Sprache'}
              </span>
              <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-[#090C12]">
                <button
                  type="button"
                  onClick={() => onChangeLocale('de')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                    locale === 'de'
                      ? 'bg-cyan-600 text-white'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <Globe className="w-3.5 h-3.5" />
                  <span>Deutsch</span>
                </button>
                <button
                  type="button"
                  onClick={() => onChangeLocale('en')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                    locale === 'en'
                      ? 'bg-cyan-600 text-white'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  English
                </button>
              </div>
            </div>

            <div>
              <span className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-2">
                {locale === 'de' ? 'Darstellung' : 'Appearance'}
              </span>
              <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-[#090C12]">
                <button
                  type="button"
                  onClick={() => onChangeTheme('dark')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                    theme === 'dark'
                      ? 'bg-cyan-600 text-white'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <Moon className="w-3.5 h-3.5" />
                  <span>{locale === 'de' ? 'Radiologie Dunkel' : 'Radiology Dark'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onChangeTheme('light')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                    theme === 'light'
                      ? 'bg-cyan-600 text-white'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <Sun className="w-3.5 h-3.5" />
                  <span>{locale === 'de' ? 'Klinik Hell' : 'Clinical Light'}</span>
                </button>
              </div>
            </div>

            <div className="flex items-end">
              <button
                type="button"
                onClick={onResetSettings}
                className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-rose-500/60 hover:text-rose-500 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{locale === 'de' ? 'Standardwerte wiederherstellen' : 'Reset defaults'}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Repository Analysis & Architecture Comparison */}
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D111A] overflow-x-auto">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {locale === 'de'
                ? 'Architekturvergleich: Dicom-Video-Extractor (Python) → MedCine Studio (Universal PWA)'
                : 'Architecture Comparison: Dicom-Video-Extractor (Python) → MedCine Studio (Universal PWA)'}
            </h2>
          </div>
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#111622] text-slate-500 dark:text-slate-400">
                <th className="py-2.5 px-4 font-medium">{locale === 'de' ? 'Bereich' : 'Area'}</th>
                <th className="py-2.5 px-4 font-medium">Dicom-Video-Extractor (v0.3.0)</th>
                <th className="py-2.5 px-4 font-medium text-cyan-600 dark:text-cyan-400">MedCine Studio</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {comparisonRows.map((row) => (
                <tr key={row.feature}>
                  <td className="py-3 px-4 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                    {row.feature}
                  </td>
                  <td className="py-3 px-4 text-slate-600 dark:text-slate-400">{row.legacy}</td>
                  <td className="py-3 px-4 text-slate-800 dark:text-slate-200 font-medium">{row.modern}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </main>
  );
};
