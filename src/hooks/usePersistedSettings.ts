import {useEffect, useState} from 'react';
import {ConversionOptions, Locale} from '../types/dicom';
import {DEFAULT_CONVERSION_OPTIONS} from '../utils/anonymizer';

const STORAGE_KEY = 'medcine_studio_settings_v1';

interface PersistedState {
  options: ConversionOptions;
  locale: Locale;
  theme: 'dark' | 'light';
}

function loadInitialState(): PersistedState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return {options: DEFAULT_CONVERSION_OPTIONS, locale: 'de', theme: 'dark'};
    }
    const parsed = JSON.parse(raw) as Partial<PersistedState>;
    return {
      options: {
        ...DEFAULT_CONVERSION_OPTIONS,
        ...(parsed.options ?? {}),
      },
      locale: parsed.locale === 'en' ? 'en' : 'de',
      theme: parsed.theme === 'light' ? 'light' : 'dark',
    };
  } catch {
    return {options: DEFAULT_CONVERSION_OPTIONS, locale: 'de', theme: 'dark'};
  }
}

export function usePersistedSettings() {
  const [state, setState] = useState<PersistedState>(() => loadInitialState());

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage quota errors
    }
  }, [state]);

  useEffect(() => {
    const root = document.documentElement;
    if (state.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [state.theme]);

  const setOptions = (updater: ConversionOptions | ((prev: ConversionOptions) => ConversionOptions)) => {
    setState((prev) => ({
      ...prev,
      options: typeof updater === 'function' ? updater(prev.options) : updater,
    }));
  };

  const setLocale = (locale: Locale) => setState((prev) => ({...prev, locale}));
  const setTheme = (theme: 'dark' | 'light') => setState((prev) => ({...prev, theme}));

  const resetAllSettings = () => {
    setState({
      options: DEFAULT_CONVERSION_OPTIONS,
      locale: 'de',
      theme: 'dark',
    });
  };

  return {
    options: state.options,
    locale: state.locale,
    theme: state.theme,
    setOptions,
    setLocale,
    setTheme,
    resetAllSettings,
  };
}
