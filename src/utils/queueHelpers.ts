import {
  ConversionOptions,
  ConversionReport,
  ConversionReportEntry,
  DicomContentType,
  QueueItem,
} from '../types/dicom';

export function moveQueueItem(items: QueueItem[], id: string, direction: 'up' | 'down'): QueueItem[] {
  const idx = items.findIndex((item) => item.id === id);
  if (idx === -1) return items;
  const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (targetIdx < 0 || targetIdx >= items.length) return items;

  const next = [...items];
  const [moved] = next.splice(idx, 1);
  next.splice(targetIdx, 0, moved);
  return next;
}

export function prioritizeQueueItem(items: QueueItem[], id: string): QueueItem[] {
  const idx = items.findIndex((item) => item.id === id);
  if (idx <= 0) return items;
  const next = [...items];
  const [moved] = next.splice(idx, 1);
  next.unshift(moved);
  return next;
}

export function resetFailedQueueItems(items: QueueItem[]): QueueItem[] {
  return items.map((item) =>
    item.status === 'failed' || item.status === 'cancelled'
      ? {
          ...item,
          status: 'queued',
          progress: 0,
          errorMessage: undefined,
        }
      : item
  );
}

export function sanitizeBaseName(fileName: string): string {
  const stripped = fileName.replace(/\.(dcm|dicom|ima)$/i, '');
  return stripped.replace(/[^a-zA-Z0-9._-]/g, '_') || 'dicom_export';
}

export function escapeCsvCell(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function recordToCsv(record: Record<string, string | number | boolean | null>): string {
  const headers = Object.keys(record);
  const values = headers.map((key) => escapeCsvCell(record[key]));
  return `${headers.join(',')}\n${values.join(',')}\n`;
}

export function buildReportFileName(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(
    date.getHours()
  )}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  return `conversion-report-${stamp}.json`;
}

export function buildConversionReport(
  results: ConversionReportEntry[],
  failures: Array<{sourceFile: string; message: string}>,
  options: ConversionOptions,
  createdAt: Date = new Date()
): ConversionReport {
  const movingImages = results.filter((r) => r.contentType === DicomContentType.MOVING_IMAGE).length;
  const singleImages = results.length - movingImages;

  return {
    createdAt: createdAt.toISOString(),
    generator: 'MedCine Studio (Web/PWA)',
    summary: {
      total: results.length + failures.length,
      successful: results.length,
      failed: failures.length,
      movingImages,
      singleImages,
    },
    options: {
      exportProfile: options.exportProfile,
      windowPreset: options.windowPreset,
      clipLimit: options.clipLimit,
      fpsOverride: options.fpsOverride,
      exportSidecars: options.exportSidecars,
      overlayFields: [...options.overlayFields],
      anonymizeOverlay: options.anonymizeOverlay,
      anonymizeSidecars: options.anonymizeSidecars,
      imageFormats: [...options.imageFormats],
      videoFormats: [...options.videoFormats],
    },
    results,
    failures,
  };
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
