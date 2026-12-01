import {useCallback, useEffect, useRef, useState} from 'react';

interface PWAUpdateState {
  updateAvailable: boolean;
  applyUpdate: () => void;
  dismissUpdate: () => void;
}

/**
 * Monitors Service Worker lifecycle so users on GitHub Pages or installed PWAs
 * are immediately notified when a newer MedCine Studio build is deployed.
 */
export function usePWAUpdate(): PWAUpdateState {
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const waitingWorkerRef = useRef<ServiceWorker | null>(null);
  const reloadingRef = useRef(false);

  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;

    let active = true;
    let currentReg: ServiceWorkerRegistration | null = null;

    const markWaiting = (worker: ServiceWorker | null) => {
      if (!active || !worker) return;
      waitingWorkerRef.current = worker;
      setUpdateAvailable(true);
    };

    const handleControllerChange = () => {
      if (reloadingRef.current) return;
      reloadingRef.current = true;
      window.location.reload();
    };

    navigator.serviceWorker.addEventListener('controllerchange', handleControllerChange);

    const inspectRegistration = (reg: ServiceWorkerRegistration) => {
      currentReg = reg;
      if (reg.waiting && navigator.serviceWorker.controller) {
        markWaiting(reg.waiting);
      }

      reg.addEventListener('updatefound', () => {
        const installing = reg.installing;
        if (!installing) return;
        installing.addEventListener('statechange', () => {
          if (installing.state === 'installed' && navigator.serviceWorker.controller) {
            markWaiting(reg.waiting ?? installing);
          }
        });
      });
    };

    navigator.serviceWorker
      .getRegistration()
      .then((reg) => {
        if (!active || !reg) return;
        inspectRegistration(reg);
        void reg.update().catch(() => {
          // Offline or dev mode — ignore
        });
      })
      .catch(() => {
        // Ignore registration query failures
      });

    const handleFocus = () => {
      if (currentReg) {
        void currentReg.update().catch(() => {
          // Ignore offline errors
        });
      }
    };
    window.addEventListener('focus', handleFocus);

    return () => {
      active = false;
      navigator.serviceWorker.removeEventListener('controllerchange', handleControllerChange);
      window.removeEventListener('focus', handleFocus);
    };
  }, []);

  const applyUpdate = useCallback(() => {
    const waiting = waitingWorkerRef.current;
    if (waiting) {
      waiting.postMessage({type: 'SKIP_WAITING'});
      // Safety reload in case controllerchange does not fire promptly
      window.setTimeout(() => {
        if (!reloadingRef.current) {
          reloadingRef.current = true;
          window.location.reload();
        }
      }, 1200);
    } else {
      window.location.reload();
    }
  }, []);

  const dismissUpdate = useCallback(() => {
    setUpdateAvailable(false);
  }, []);

  return {updateAvailable, applyUpdate, dismissUpdate};
}
