import {
  ConversionOptions,
  DicomMetadata,
  ExportProfile,
  Locale,
  OverlayField,
  WindowPreset,
} from '../types/dicom';

export const ORDERED_OVERLAY_FIELDS: readonly OverlayField[] = [
  OverlayField.PATIENT_NAME,
  OverlayField.PATIENT_ID,
  OverlayField.PATIENT_BIRTH_DATE,
  OverlayField.PATIENT_SEX,
  OverlayField.MODALITY,
  OverlayField.STUDY_DATE,
  OverlayField.STUDY_TIME,
  OverlayField.STUDY_ID,
  OverlayField.INSTITUTION_NAME,
  OverlayField.MANUFACTURER,
  OverlayField.NUMBER_OF_FRAMES,
  OverlayField.FPS,
];

export const OVERLAY_FIELD_LABELS: Record<OverlayField, {de: string; en: string}> = {
  [OverlayField.PATIENT_NAME]: {de: 'Patientenname', en: 'Patient Name'},
  [OverlayField.PATIENT_ID]: {de: 'Patienten-ID', en: 'Patient ID'},
  [OverlayField.PATIENT_BIRTH_DATE]: {de: 'Geburtsdatum', en: 'Birth Date'},
  [OverlayField.PATIENT_SEX]: {de: 'Geschlecht', en: 'Patient Sex'},
  [OverlayField.MODALITY]: {de: 'Modalität', en: 'Modality'},
  [OverlayField.STUDY_DATE]: {de: 'Studiendatum', en: 'Study Date'},
  [OverlayField.STUDY_TIME]: {de: 'Studienzeit', en: 'Study Time'},
  [OverlayField.STUDY_ID]: {de: 'Studien-ID', en: 'Study ID'},
  [OverlayField.INSTITUTION_NAME]: {de: 'Einrichtung', en: 'Institution'},
  [OverlayField.MANUFACTURER]: {de: 'Hersteller', en: 'Manufacturer'},
  [OverlayField.NUMBER_OF_FRAMES]: {de: 'Frames', en: 'Frames'},
  [OverlayField.FPS]: {de: 'FPS', en: 'FPS'},
};

export const PHI_OVERLAY_FIELDS = new Set<OverlayField>([
  OverlayField.PATIENT_NAME,
  OverlayField.PATIENT_ID,
  OverlayField.PATIENT_BIRTH_DATE,
  OverlayField.INSTITUTION_NAME,
]);

/**
 * Deterministic 32-bit FNV-1a + mixing hash for repeatable offline anonymization
 * (works synchronously in both browser and Node without WebCrypto async delays).
 */
export function deterministicHexHash(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + ((h1 >>> 13) & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const part1 = (h1 >>> 0).toString(16).padStart(8, '0').toUpperCase();
  const part2 = (h2 >>> 0).toString(16).padStart(8, '0').toUpperCase();
  return `${part1}${part2}`;
}

export function formatDicomDate(rawValue: string): string {
  const cleaned = rawValue.trim();
  if (/^\d{8}$/.test(cleaned)) {
    return `${cleaned.slice(0, 4)}-${cleaned.slice(4, 6)}-${cleaned.slice(6, 8)}`;
  }
  return cleaned;
}

export function formatDicomTime(rawValue: string): string {
  const cleaned = rawValue.trim().split('.')[0];
  if (/^\d{6}$/.test(cleaned)) {
    return `${cleaned.slice(0, 2)}:${cleaned.slice(2, 4)}:${cleaned.slice(4, 6)}`;
  }
  if (/^\d{4}$/.test(cleaned)) {
    return `${cleaned.slice(0, 2)}:${cleaned.slice(2, 4)}`;
  }
  return cleaned;
}

export function parseDicomDate(rawValue: string): {year: number; month: number; day: number} | null {
  const cleaned = rawValue.trim();
  if (!cleaned) return null;

  const yyyymmdd = /^(\d{4})(\d{2})(\d{2})$/.exec(cleaned);
  if (yyyymmdd) {
    return {
      year: Number(yyyymmdd[1]),
      month: Number(yyyymmdd[2]),
      day: Number(yyyymmdd[3]),
    };
  }

  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(cleaned);
  if (iso) {
    return {
      year: Number(iso[1]),
      month: Number(iso[2]),
      day: Number(iso[3]),
    };
  }

  const dmy = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(cleaned);
  if (dmy) {
    return {
      year: Number(dmy[3]),
      month: Number(dmy[2]),
      day: Number(dmy[1]),
    };
  }

  return null;
}

export function getRawFieldValue(metadata: DicomMetadata, field: OverlayField): string {
  switch (field) {
    case OverlayField.PATIENT_NAME:
      return metadata.patientName.replace(/\^+/g, ' ').trim();
    case OverlayField.PATIENT_ID:
      return metadata.patientId.trim();
    case OverlayField.PATIENT_SEX:
      return metadata.patientSex.trim();
    case OverlayField.PATIENT_BIRTH_DATE:
      return formatDicomDate(metadata.patientBirthDate);
    case OverlayField.MODALITY:
      return metadata.modality.trim();
    case OverlayField.STUDY_ID:
      return metadata.studyId.trim();
    case OverlayField.STUDY_DATE:
      return formatDicomDate(metadata.studyDate);
    case OverlayField.STUDY_TIME:
      return formatDicomTime(metadata.studyTime);
    case OverlayField.INSTITUTION_NAME:
      return metadata.institutionName.trim();
    case OverlayField.MANUFACTURER:
      return metadata.manufacturer.trim();
    case OverlayField.NUMBER_OF_FRAMES:
      return metadata.numberOfFrames ? String(metadata.numberOfFrames) : '';
    case OverlayField.FPS:
      return metadata.numberOfFrames > 1 && metadata.cineRate
        ? `${Number(metadata.cineRate.toFixed(1))}`
        : '';
    default:
      return '';
  }
}

export function getPlaceholderName(metadata: DicomMetadata, locale: Locale = 'de'): string {
  const source = metadata.patientName.trim() || metadata.patientId.trim() || 'anonymous';
  const sex = metadata.patientSex.trim().toUpperCase();
  const options =
    sex.startsWith('M')
      ? locale === 'de'
        ? ['Max Mustermann', 'Lukas Beispiel']
        : ['John Doe', 'Max Mustermann']
      : sex.startsWith('F') || sex.startsWith('W')
        ? locale === 'de'
          ? ['Erika Musterfrau', 'Anna Beispiel']
          : ['Jane Doe', 'Erika Musterfrau']
        : locale === 'de'
          ? ['Alex Beispiel', 'Kim Muster']
          : ['Alex Sample', 'Jordan Doe'];

  const digestNum = parseInt(deterministicHexHash(source).slice(0, 8), 16);
  return options[digestNum % options.length];
}

export function getAnonymizedPatientId(metadata: DicomMetadata): string {
  const source = metadata.patientId.trim() || metadata.patientName.trim() || 'anonymous';
  return `ANON-${deterministicHexHash(source).slice(0, 8)}`;
}

export function getAnonymizedBirthValue(metadata: DicomMetadata, locale: Locale = 'de'): string {
  const birth = parseDicomDate(metadata.patientBirthDate);
  const study = parseDicomDate(metadata.studyDate);
  if (birth && study) {
    let age = study.year - birth.year;
    if (study.month < birth.month || (study.month === birth.month && study.day < birth.day)) {
      age -= 1;
    }
    if (age >= 0 && age <= 125) {
      return locale === 'de' ? `Alter ${age}` : `Age ${age}`;
    }
  }
  if (birth) {
    return String(birth.year);
  }
  const stripped = metadata.patientBirthDate.trim();
  if (stripped.length >= 4 && /^\d{4}/.test(stripped)) {
    return stripped.slice(0, 4);
  }
  return '';
}

export function getOverlayFieldValue(
  metadata: DicomMetadata,
  field: OverlayField,
  anonymize: boolean,
  locale: Locale = 'de'
): string {
  if (!anonymize) {
    return getRawFieldValue(metadata, field);
  }

  switch (field) {
    case OverlayField.PATIENT_NAME:
      return getPlaceholderName(metadata, locale);
    case OverlayField.PATIENT_ID:
      return getAnonymizedPatientId(metadata);
    case OverlayField.PATIENT_BIRTH_DATE:
      return getAnonymizedBirthValue(metadata, locale);
    case OverlayField.INSTITUTION_NAME:
      return metadata.institutionName.trim() ? (locale === 'de' ? 'Klinik (anonym)' : 'Clinic (anonymized)') : '';
    default:
      return getRawFieldValue(metadata, field);
  }
}

export function buildOverlayLines(
  metadata: DicomMetadata,
  fields: readonly OverlayField[],
  anonymize: boolean,
  locale: Locale = 'de'
): string[] {
  const activeSet = new Set(fields);
  const lines: string[] = [];

  for (const field of ORDERED_OVERLAY_FIELDS) {
    if (!activeSet.has(field)) continue;
    const value = getOverlayFieldValue(metadata, field, anonymize, locale);
    if (!value) continue;
    lines.push(`${OVERLAY_FIELD_LABELS[field][locale]}: ${value}`);
  }

  return lines;
}

export function getExportMetadataRecord(
  metadata: DicomMetadata,
  anonymize: boolean,
  locale: Locale = 'de'
): Record<string, string | number | null> {
  return {
    fileName: metadata.fileName,
    modality: metadata.modality,
    patientId: anonymize ? getAnonymizedPatientId(metadata) : metadata.patientId,
    patientName: anonymize ? getPlaceholderName(metadata, locale) : metadata.patientName.replace(/\^+/g, ' ').trim(),
    patientBirthDate: anonymize
      ? getAnonymizedBirthValue(metadata, locale)
      : formatDicomDate(metadata.patientBirthDate),
    patientSex: metadata.patientSex,
    studyId: anonymize ? `STUDY-${deterministicHexHash(metadata.studyId || metadata.fileName).slice(0, 6)}` : metadata.studyId,
    studyDescription: metadata.studyDescription,
    seriesDescription: metadata.seriesDescription,
    studyDate: formatDicomDate(metadata.studyDate),
    studyTime: formatDicomTime(metadata.studyTime),
    institutionName: anonymize ? (metadata.institutionName ? 'Anonymized' : '') : metadata.institutionName,
    manufacturer: metadata.manufacturer,
    rows: metadata.rows,
    columns: metadata.columns,
    numberOfFrames: metadata.numberOfFrames,
    cineRate: metadata.cineRate,
    windowCenter: metadata.windowCenter,
    windowWidth: metadata.windowWidth,
  };
}

export function getWindowPresetValues(
  preset: WindowPreset,
  metadata: DicomMetadata,
  pixelMin: number,
  pixelMax: number
): {center: number; width: number} {
  switch (preset) {
    case WindowPreset.CT_SOFT_TISSUE:
      return {center: 40, width: 400};
    case WindowPreset.CT_LUNG:
      return {center: -600, width: 1500};
    case WindowPreset.CT_BONE:
      return {center: 400, width: 1800};
    case WindowPreset.MR_BRAIN:
      return {center: 600, width: 1200};
    case WindowPreset.US_GENERAL:
      return {center: 128, width: 255};
    case WindowPreset.AUTO:
    default: {
      if (
        metadata.windowCenter !== null &&
        metadata.windowWidth !== null &&
        Number.isFinite(metadata.windowCenter) &&
        Number.isFinite(metadata.windowWidth) &&
        metadata.windowWidth > 0
      ) {
        return {center: metadata.windowCenter, width: metadata.windowWidth};
      }
      const span = Math.max(1, pixelMax - pixelMin);
      return {
        center: Math.round(pixelMin + span / 2),
        width: Math.round(span),
      };
    }
  }
}

export const DEFAULT_CONVERSION_OPTIONS: ConversionOptions = {
  exportProfile: ExportProfile.ANONYMIZED,
  windowPreset: WindowPreset.AUTO,
  windowCenterOverride: null,
  windowWidthOverride: null,
  clipLimit: 1.2,
  gamma: 1.0,
  invert: false,
  rotation: 0,
  flipHorizontal: false,
  fpsOverride: null,
  overlayFields: [
    OverlayField.PATIENT_ID,
    OverlayField.PATIENT_BIRTH_DATE,
    OverlayField.MODALITY,
    OverlayField.STUDY_DATE,
  ],
  overlayPosition: 'top-left',
  overlayFontSize: 12,
  anonymizeOverlay: true,
  anonymizeSidecars: true,
  exportSidecars: true,
  imageFormats: ['png', 'jpg'],
  videoFormats: ['mp4', 'gif'],
  jpgQuality: 0.92,
  blackoutRects: [],
};

export function applyExportProfile(
  profile: ExportProfile,
  current: ConversionOptions
): ConversionOptions {
  switch (profile) {
    case ExportProfile.CLINIC_STANDARD:
      return {
        ...current,
        exportProfile: profile,
        anonymizeOverlay: false,
        anonymizeSidecars: false,
        exportSidecars: true,
        clipLimit: 1.2,
        overlayFields: [
          OverlayField.PATIENT_NAME,
          OverlayField.PATIENT_ID,
          OverlayField.PATIENT_BIRTH_DATE,
          OverlayField.MODALITY,
          OverlayField.STUDY_DATE,
          OverlayField.INSTITUTION_NAME,
        ],
        imageFormats: ['png', 'jpg'],
        videoFormats: ['mp4'],
      };
    case ExportProfile.RESEARCH:
      return {
        ...current,
        exportProfile: profile,
        anonymizeOverlay: true,
        anonymizeSidecars: true,
        exportSidecars: true,
        clipLimit: 1.0,
        overlayFields: [
          OverlayField.PATIENT_ID,
          OverlayField.PATIENT_BIRTH_DATE,
          OverlayField.PATIENT_SEX,
          OverlayField.MODALITY,
          OverlayField.STUDY_DATE,
          OverlayField.FPS,
        ],
        imageFormats: ['png'],
        videoFormats: ['mp4', 'png_zip'],
      };
    case ExportProfile.ANONYMIZED:
      return {
        ...current,
        exportProfile: profile,
        anonymizeOverlay: true,
        anonymizeSidecars: true,
        exportSidecars: true,
        clipLimit: 1.2,
        overlayFields: [
          OverlayField.PATIENT_ID,
          OverlayField.PATIENT_BIRTH_DATE,
          OverlayField.MODALITY,
          OverlayField.STUDY_DATE,
        ],
        imageFormats: ['png', 'jpg'],
        videoFormats: ['mp4', 'gif'],
      };
    case ExportProfile.CUSTOM:
    default:
      return {
        ...current,
        exportProfile: ExportProfile.CUSTOM,
      };
  }
}
