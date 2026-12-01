import dicomParser from 'dicom-parser';
import {
  DicomContentType,
  DicomDirSeries,
  DicomMetadata,
  DicomTagEntry,
  OverlayField,
  ParsedDicomFile,
} from '../types/dicom';

interface KnownTagInfo {
  name: string;
  overlayField?: OverlayField;
  isPhi?: boolean;
}

const KNOWN_DICOM_TAGS: Record<string, KnownTagInfo> = {
  x00020010: {name: 'Transfer Syntax UID'},
  x00080005: {name: 'Specific Character Set'},
  x00080008: {name: 'Image Type'},
  x00080016: {name: 'SOP Class UID'},
  x00080018: {name: 'SOP Instance UID'},
  x00080020: {name: 'Study Date', overlayField: OverlayField.STUDY_DATE},
  x00080021: {name: 'Series Date'},
  x00080030: {name: 'Study Time', overlayField: OverlayField.STUDY_TIME},
  x00080050: {name: 'Accession Number', isPhi: true},
  x00080060: {name: 'Modality', overlayField: OverlayField.MODALITY},
  x00080070: {name: 'Manufacturer', overlayField: OverlayField.MANUFACTURER},
  x00080080: {name: 'Institution Name', overlayField: OverlayField.INSTITUTION_NAME, isPhi: true},
  x00080090: {name: 'Referring Physician Name', isPhi: true},
  x00081030: {name: 'Study Description'},
  x0008103e: {name: 'Series Description'},
  x00081090: {name: 'Manufacturer Model Name'},
  x00100010: {name: 'Patient Name', overlayField: OverlayField.PATIENT_NAME, isPhi: true},
  x00100020: {name: 'Patient ID', overlayField: OverlayField.PATIENT_ID, isPhi: true},
  x00100030: {name: 'Patient Birth Date', overlayField: OverlayField.PATIENT_BIRTH_DATE, isPhi: true},
  x00100040: {name: 'Patient Sex', overlayField: OverlayField.PATIENT_SEX},
  x00101010: {name: 'Patient Age'},
  x00180040: {name: 'Cine Rate', overlayField: OverlayField.FPS},
  x00181063: {name: 'Frame Time (ms)'},
  x00181065: {name: 'Frame Time Vector'},
  x00180072: {name: 'Effective Duration (s)'},
  x00181160: {name: 'Filter Type'},
  x0020000d: {name: 'Study Instance UID'},
  x0020000e: {name: 'Series Instance UID'},
  x00200010: {name: 'Study ID', overlayField: OverlayField.STUDY_ID},
  x00200011: {name: 'Series Number'},
  x00200013: {name: 'Instance Number'},
  x00280002: {name: 'Samples per Pixel'},
  x00280004: {name: 'Photometric Interpretation'},
  x00280008: {name: 'Number of Frames', overlayField: OverlayField.NUMBER_OF_FRAMES},
  x00280010: {name: 'Rows'},
  x00280011: {name: 'Columns'},
  x00280100: {name: 'Bits Allocated'},
  x00280101: {name: 'Bits Stored'},
  x00280102: {name: 'High Bit'},
  x00280103: {name: 'Pixel Representation'},
  x00281050: {name: 'Window Center'},
  x00281051: {name: 'Window Width'},
  x00281052: {name: 'Rescale Intercept'},
  x00281053: {name: 'Rescale Slope'},
  x00082144: {name: 'Recommended Display Frame Rate'},
};

const utf8Decoder = new TextDecoder('utf-8', {fatal: true});

function safeString(dataSet: dicomParser.DataSet, tag: string): string {
  try {
    const el = dataSet.elements[tag];
    if (el && el.length > 0 && dataSet.byteArray) {
      const slice = dataSet.byteArray.subarray(el.dataOffset, el.dataOffset + el.length);
      try {
        return utf8Decoder.decode(slice).replace(/\0+$/g, '').trim();
      } catch {
        // Fallback to Latin-1 via dicomParser if bytes are ISO_IR 100
      }
    }
    return (dataSet.string(tag) ?? '').replace(/\0+$/g, '').trim();
  } catch {
    return '';
  }
}

function safeFirstNumber(dataSet: dicomParser.DataSet, tag: string): number | null {
  const raw = safeString(dataSet, tag);
  if (raw) {
    const first = raw.split('\\')[0].trim();
    const parsed = Number(first);
    if (Number.isFinite(parsed)) return parsed;
  }
  try {
    const num = dataSet.uint16(tag);
    if (num !== undefined && Number.isFinite(num)) return num;
  } catch {
    // ignore
  }
  try {
    const f = dataSet.floatString(tag);
    if (f !== undefined && Number.isFinite(f)) return f;
  } catch {
    // ignore
  }
  return null;
}

function safeInt(dataSet: dicomParser.DataSet, tag: string, fallback: number): number {
  const element = dataSet.elements[tag];
  if (!element) return fallback;
  if (element.length === 2) {
    try {
      const val = dataSet.uint16(tag);
      if (val !== undefined) return val;
    } catch {
      // fall through
    }
  }
  if (element.length === 4) {
    try {
      const val = dataSet.uint32(tag);
      if (val !== undefined) return val;
    } catch {
      // fall through
    }
  }
  const parsed = safeFirstNumber(dataSet, tag);
  return parsed !== null ? Math.round(parsed) : fallback;
}

export function formatTagHex(tag: string): string {
  const clean = tag.replace(/^x/i, '').toUpperCase().padStart(8, '0');
  return `(${clean.slice(0, 4)},${clean.slice(4, 8)})`;
}

export function inferFrameRate(dataSet: dicomParser.DataSet, numberOfFrames: number, defaultFps = 15): number {
  const cineRate = safeFirstNumber(dataSet, 'x00180040');
  if (cineRate && cineRate > 0) return cineRate;

  const recommended = safeFirstNumber(dataSet, 'x00082144');
  if (recommended && recommended > 0) return recommended;

  const frameTimeMs = safeFirstNumber(dataSet, 'x00181063');
  if (frameTimeMs && frameTimeMs > 0) return Number((1000 / frameTimeMs).toFixed(2));

  const ftvRaw = safeString(dataSet, 'x00181065');
  if (ftvRaw) {
    const vals = ftvRaw
      .split('\\')
      .map((v) => Number(v.trim()))
      .filter((v) => Number.isFinite(v) && v > 0);
    if (vals.length > 0) {
      const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
      if (avg > 0) return Number((1000 / avg).toFixed(2));
    }
  }

  const effectiveDuration = safeFirstNumber(dataSet, 'x00180072');
  if (effectiveDuration && effectiveDuration > 0 && numberOfFrames > 1) {
    return Number((numberOfFrames / effectiveDuration).toFixed(2));
  }

  return defaultFps;
}

export function extractDicomTags(dataSet: dicomParser.DataSet): DicomTagEntry[] {
  const entries: DicomTagEntry[] = [];
  const sortedKeys = Object.keys(dataSet.elements).sort();

  for (const tag of sortedKeys) {
    if (tag === 'x7fe00010') continue; // Skip binary pixel payload
    const el = dataSet.elements[tag];
    if (!el || el.items) continue;

    const vr = el.vr ?? '';
    const known = KNOWN_DICOM_TAGS[tag.toLowerCase()];
    let value = '';

    if (vr === 'US' || (el.length === 2 && !vr)) {
      const v = dataSet.uint16(tag);
      value = v !== undefined ? String(v) : '';
    } else if (vr === 'SS') {
      const v = dataSet.int16(tag);
      value = v !== undefined ? String(v) : '';
    } else if (vr === 'UL') {
      const v = dataSet.uint32(tag);
      value = v !== undefined ? String(v) : '';
    } else if (vr === 'SL') {
      const v = dataSet.int32(tag);
      value = v !== undefined ? String(v) : '';
    } else if (vr === 'FL') {
      const v = dataSet.float(tag);
      value = v !== undefined ? String(Number(v.toFixed(4))) : '';
    } else if (vr === 'FD') {
      const v = dataSet.double(tag);
      value = v !== undefined ? String(Number(v.toFixed(4))) : '';
    } else if (vr === 'OB' || vr === 'OW' || vr === 'UN') {
      value = `[Binary ${el.length} B]`;
    } else {
      value = safeString(dataSet, tag);
    }

    if (!known && (!value || value.length > 160)) continue;

    entries.push({
      tag: formatTagHex(tag),
      vr: vr || '—',
      name: known?.name ?? `DICOM Tag ${formatTagHex(tag)}`,
      value: value || '—',
      overlayField: known?.overlayField,
      isPhi: Boolean(known?.isPhi),
    });
  }

  return entries;
}

async function decodeEncapsulatedFrames(
  byteArray: Uint8Array,
  dataSet: dicomParser.DataSet,
  pixelDataElement: dicomParser.Element,
  numberOfFrames: number,
  rows: number,
  columns: number
): Promise<Uint8ClampedArray[] | null> {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') {
    return null;
  }

  const fragments = pixelDataElement.fragments;
  if (!fragments || fragments.length === 0) return null;

  const decodedFrames: Uint8ClampedArray[] = [];
  const scratch = document.createElement('canvas');
  scratch.width = columns;
  scratch.height = rows;
  const ctx = scratch.getContext('2d');
  if (!ctx) return null;

  const frameCount = Math.max(1, numberOfFrames);
  for (let frameIdx = 0; frameIdx < frameCount; frameIdx++) {
    try {
      const frameBytes = dicomParser.readEncapsulatedPixelDataFromFragments(
        dataSet,
        pixelDataElement,
        frameIdx
      );
      const blob = new Blob([new Uint8Array(frameBytes)], {type: 'image/jpeg'});
      const bitmap = await createImageBitmap(blob);
      ctx.clearRect(0, 0, columns, rows);
      ctx.drawImage(bitmap, 0, 0, columns, rows);
      bitmap.close();
      decodedFrames.push(new Uint8ClampedArray(ctx.getImageData(0, 0, columns, rows).data));
    } catch {
      // Fallback: try raw fragment directly
      const frag = fragments[frameIdx];
      if (!frag) break;
      try {
        const slice = byteArray.slice(frag.position, frag.position + frag.length);
        const blob = new Blob([slice], {type: 'image/jpeg'});
        const bitmap = await createImageBitmap(blob);
        ctx.clearRect(0, 0, columns, rows);
        ctx.drawImage(bitmap, 0, 0, columns, rows);
        bitmap.close();
        decodedFrames.push(new Uint8ClampedArray(ctx.getImageData(0, 0, columns, rows).data));
      } catch {
        return null;
      }
    }
  }

  return decodedFrames.length > 0 ? decodedFrames : null;
}

export function isDicomDirBuffer(bytes: Uint8Array): boolean {
  try {
    const dataSet = dicomParser.parseDicom(bytes);
    return Boolean(dataSet.elements.x00041220);
  } catch {
    return false;
  }
}

export function parseDicomDirBuffer(bytes: Uint8Array): DicomDirSeries[] {
  const dataSet = dicomParser.parseDicom(bytes);
  const seq = dataSet.elements.x00041220;
  if (!seq || !seq.items || seq.items.length === 0) {
    throw new Error('DICOMDIR enthält keine DirectoryRecordSequence (0004,1220).');
  }

  let currentStudyUid = '';
  let currentStudyDesc = '';
  let currentSeriesUid = '';
  let currentSeriesDesc = '';
  let currentModality = '';

  const grouped = new Map<string, DicomDirSeries>();

  for (const item of seq.items) {
    const ds = item.dataSet;
    if (!ds) continue;
    const recordType = safeString(ds, 'x00041430').toUpperCase();

    if (recordType === 'STUDY') {
      currentStudyUid = safeString(ds, 'x0020000d');
      currentStudyDesc = safeString(ds, 'x00081030');
      currentSeriesUid = '';
      currentSeriesDesc = '';
      currentModality = '';
      continue;
    }

    if (recordType === 'SERIES') {
      currentSeriesUid = safeString(ds, 'x0020000e');
      currentSeriesDesc = safeString(ds, 'x0008103e');
      currentModality = safeString(ds, 'x00080060');
      continue;
    }

    const refFileId = safeString(ds, 'x00041500');
    if (!refFileId) continue;

    const normalizedPath = refFileId
      .replace(/\\/g, '/')
      .split('/')
      .filter(Boolean)
      .join('/');

    const key = `${currentStudyUid}||${currentSeriesUid}||${currentModality}`;
    if (!grouped.has(key)) {
      grouped.set(key, {
        id: key || `series-${grouped.size + 1}`,
        studyInstanceUid: currentStudyUid,
        seriesInstanceUid: currentSeriesUid,
        studyDescription: currentStudyDesc || 'Unbenannte Studie',
        seriesDescription: currentSeriesDesc || 'Serie',
        modality: currentModality || 'OT',
        filePaths: [],
      });
    }
    const target = grouped.get(key)!;
    if (!target.filePaths.includes(normalizedPath)) {
      target.filePaths.push(normalizedPath);
    }
  }

  return Array.from(grouped.values()).sort((a, b) =>
    `${a.studyDescription}-${a.seriesDescription}`.localeCompare(
      `${b.studyDescription}-${b.seriesDescription}`
    )
  );
}

/**
 * Parses any uncompressed or browser-decodable JPEG-encapsulated DICOM buffer
 * (supports .dcm and extensionless DICOM files).
 */
export async function parseDicomBuffer(
  bytes: Uint8Array,
  fileName: string,
  relativePath = fileName,
  id = `dcm-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
): Promise<ParsedDicomFile> {
  let dataSet: dicomParser.DataSet;
  try {
    dataSet = dicomParser.parseDicom(bytes);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Ungültige DICOM-Struktur in ${fileName}: ${msg}`);
  }

  const pixelDataElement = dataSet.elements.x7fe00010;
  if (!pixelDataElement) {
    throw new Error(`${fileName} enthält keine Pixeldaten (Tag 7FE0,0010).`);
  }

  const rows = safeInt(dataSet, 'x00280010', 0);
  const columns = safeInt(dataSet, 'x00280011', 0);
  if (rows <= 0 || columns <= 0) {
    throw new Error(`${fileName} hat ungültige Bilddimensionen (${columns}×${rows}).`);
  }

  const bitsAllocated = safeInt(dataSet, 'x00280100', 8);
  const bitsStored = safeInt(dataSet, 'x00280101', bitsAllocated);
  const pixelRepresentation = safeInt(dataSet, 'x00280103', 0);
  const samplesPerPixel = safeInt(dataSet, 'x00280002', 1);
  const photometricInterpretation = safeString(dataSet, 'x00280004') || 'MONOCHROME2';
  const rescaleSlope = safeFirstNumber(dataSet, 'x00281053') ?? 1;
  const rescaleIntercept = safeFirstNumber(dataSet, 'x00281052') ?? 0;
  const windowCenter = safeFirstNumber(dataSet, 'x00281050');
  const windowWidth = safeFirstNumber(dataSet, 'x00281051');
  const declaredFrames = Math.max(1, safeInt(dataSet, 'x00280008', 1));
  const transferSyntaxUid = safeString(dataSet, 'x00020010') || '1.2.840.10008.1.2.1';

  const bytesPerSample = bitsAllocated > 8 ? 2 : 1;
  const valuesPerFrame = rows * columns * samplesPerPixel;
  const bytesPerFrame = valuesPerFrame * bytesPerSample;

  let frames: Array<Uint8Array | Uint16Array | Int16Array> = [];
  let rgbaFrames: Uint8ClampedArray[] | undefined;
  let pixelMin = Number.POSITIVE_INFINITY;
  let pixelMax = Number.NEGATIVE_INFINITY;

  if (pixelDataElement.encapsulatedPixelData) {
    const decoded = await decodeEncapsulatedFrames(
      bytes,
      dataSet,
      pixelDataElement,
      declaredFrames,
      rows,
      columns
    );
    if (!decoded) {
      throw new Error(
        `${fileName} verwendet eine komprimierte Transfer-Syntax (${transferSyntaxUid}), die vom Browser-Decoder nicht direkt unterstützt wird.`
      );
    }
    rgbaFrames = decoded;
    pixelMin = 0;
    pixelMax = 255;
  } else {
    const availableBytes = pixelDataElement.length;
    const inferredFrames = Math.max(1, Math.floor(availableBytes / Math.max(1, bytesPerFrame)));
    const frameCount = Math.min(declaredFrames, inferredFrames);
    const startOffset = pixelDataElement.dataOffset;

    for (let f = 0; f < frameCount; f++) {
      const frameByteStart = startOffset + f * bytesPerFrame;
      if (bytesPerSample === 1) {
        const arr = new Uint8Array(valuesPerFrame);
        arr.set(bytes.subarray(frameByteStart, frameByteStart + bytesPerFrame));
        if (f === 0) {
          for (let i = 0; i < arr.length; i++) {
            const v = arr[i] * rescaleSlope + rescaleIntercept;
            if (v < pixelMin) pixelMin = v;
            if (v > pixelMax) pixelMax = v;
          }
        }
        frames.push(arr);
      } else {
        const view = new DataView(bytes.buffer, bytes.byteOffset + frameByteStart, bytesPerFrame);
        if (pixelRepresentation === 1) {
          const arr = new Int16Array(valuesPerFrame);
          for (let i = 0; i < valuesPerFrame; i++) {
            const rawVal = view.getInt16(i * 2, true);
            arr[i] = rawVal;
            if (f === 0) {
              const v = rawVal * rescaleSlope + rescaleIntercept;
              if (v < pixelMin) pixelMin = v;
              if (v > pixelMax) pixelMax = v;
            }
          }
          frames.push(arr);
        } else {
          const arr = new Uint16Array(valuesPerFrame);
          for (let i = 0; i < valuesPerFrame; i++) {
            const rawVal = view.getUint16(i * 2, true);
            arr[i] = rawVal;
            if (f === 0) {
              const v = rawVal * rescaleSlope + rescaleIntercept;
              if (v < pixelMin) pixelMin = v;
              if (v > pixelMax) pixelMax = v;
            }
          }
          frames.push(arr);
        }
      }
    }
  }

  if (!Number.isFinite(pixelMin) || !Number.isFinite(pixelMax)) {
    pixelMin = 0;
    pixelMax = 255;
  }

  const actualFrames = rgbaFrames ? rgbaFrames.length : frames.length;
  const cineRate = inferFrameRate(dataSet, actualFrames, 15);
  const contentType =
    actualFrames > 1 ? DicomContentType.MOVING_IMAGE : DicomContentType.SINGLE_IMAGE;

  const metadata: DicomMetadata = {
    fileName,
    relativePath,
    modality: safeString(dataSet, 'x00080060') || 'OT',
    patientId: safeString(dataSet, 'x00100020'),
    patientName: safeString(dataSet, 'x00100010'),
    patientBirthDate: safeString(dataSet, 'x00100030'),
    patientSex: safeString(dataSet, 'x00100040'),
    studyId: safeString(dataSet, 'x00200010'),
    studyDescription: safeString(dataSet, 'x00081030'),
    seriesDescription: safeString(dataSet, 'x0008103e'),
    studyDate: safeString(dataSet, 'x00080020'),
    studyTime: safeString(dataSet, 'x00080030'),
    institutionName: safeString(dataSet, 'x00080080'),
    manufacturer: safeString(dataSet, 'x00080070'),
    numberOfFrames: actualFrames,
    cineRate,
    rows,
    columns,
    bitsAllocated,
    bitsStored,
    pixelRepresentation,
    samplesPerPixel,
    photometricInterpretation,
    rescaleSlope,
    rescaleIntercept,
    windowCenter,
    windowWidth,
    transferSyntaxUid,
  };

  return {
    id,
    fileName,
    fileSize: bytes.byteLength,
    contentType,
    metadata,
    tags: extractDicomTags(dataSet),
    frames,
    rgbaFrames,
    pixelMin,
    pixelMax,
    rawBytes: bytes,
  };
}
