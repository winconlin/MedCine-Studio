import React, {useState} from 'react';
import {Download, MonitorSmartphone, WifiOff, X} from 'lucide-react';
import {useOnlineStatus} from '../hooks/useOnlineStatus';
import {usePWAInstall} from '../hooks/usePWAInstall';
import {Locale} from '../types/dicom';

interface PWAInstallButtonProps {
  locale: Locale;
  compact?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({locale, compact = false}) => {
  const {isInstallable, isInstalled, isIOS, install} = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  const label = isInstallable
    ? locale === 'de'
      ? 'Als App installieren'
      : 'Install App'
    : isIOS
      ? locale === 'de'
        ? 'Auf iOS installieren'
        : 'Install on iOS'
      : locale === 'de'
        ? 'Offline-App einrichten'
        : 'Install Offline App';

  const handleClick = async () => {
    if (isInstallable) {
      await install();
    } else {
      setShowGuide(true);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className={`flex items-center justify-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 hover:border-cyan-500/60 hover:text-cyan-600 dark:hover:text-cyan-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          compact ? 'px-3 py-2 text-xs font-medium w-full' : 'px-4 py-2 text-sm font-medium'
        }`}
      >
        {isInstallable ? (
          <Download className="w-4 h-4 text-cyan-500 shrink-0" />
        ) : (
          <MonitorSmartphone className="w-4 h-4 text-cyan-500 shrink-0" />
        )}
        <span>{label}</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-guide-title"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] p-6 text-slate-900 dark:text-slate-100">
            <div className="flex items-start justify-between gap-4">
              <h3 id="pwa-guide-title" className="text-base font-semibold">
                {locale === 'de'
                  ? 'MedCine Studio als Offline-App installieren'
                  : 'Install MedCine Studio as an Offline App'}
              </h3>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label={locale === 'de' ? 'Dialog schließen' : 'Close dialog'}
                className="p-1 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              {isIOS ? (
                <>
                  <p>
                    {locale === 'de'
                      ? '1. Tippen Sie in Safari unten auf das Teilen-Symbol.'
                      : '1. Tap the Share button in the Safari toolbar.'}
                  </p>
                  <p>
                    {locale === 'de'
                      ? '2. Wählen Sie „Zum Home-Bildschirm“ und bestätigen Sie mit „Hinzufügen“.'
                      : '2. Scroll down and tap "Add to Home Screen", then confirm.'}
                  </p>
                </>
              ) : (
                <>
                  <p>
                    {locale === 'de'
                      ? 'Desktop (macOS, Windows, Linux): Klicken Sie in Chrome oder Edge rechts in der Adressleiste auf das Installations-Symbol, um MedCine Studio als eigenständiges Fenster ohne Browser-Leiste zu nutzen.'
                      : 'Desktop (macOS, Windows, Linux): Click the Install icon in the Chrome or Edge address bar to launch MedCine Studio as a standalone window.'}
                  </p>
                  <p>
                    {locale === 'de'
                      ? 'Mobil (iOS & Android): Öffnen Sie das Browser-Menü und wählen Sie „App installieren“ bzw. „Zum Home-Bildschirm“.'
                      : 'Mobile (iOS & Android): Open the browser menu and select "Install App" or "Add to Home Screen".'}
                  </p>
                </>
              )}
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {locale === 'de'
                  ? 'Nach der Installation funktioniert die gesamte DICOM-Verarbeitung vollständig offline auf Ihrem Gerät.'
                  : 'Once installed, all DICOM decoding, anonymization, and export runs 100% offline on your device.'}
              </p>
            </div>

            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="px-4 py-2 text-xs font-medium rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white transition-colors cursor-pointer"
              >
                {locale === 'de' ? 'Verstanden' : 'Got it'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export const OfflineIndicator: React.FC<{locale: Locale}> = ({locale}) => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed bottom-4 left-4 z-40 flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-950/95 px-3 py-2 text-xs font-medium text-amber-100"
    >
      <WifiOff className="w-3.5 h-3.5 text-amber-400 shrink-0" />
      <span>
        {locale === 'de'
          ? 'Offline-Modus aktiv — Verarbeitung läuft lokal im Cache'
          : 'Offline mode active — local processing ready'}
      </span>
    </div>
  );
};
