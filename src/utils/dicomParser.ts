import dicomParser from 'dicom-parser';
import {
  DecodedFrame,
  DicomContentType,
  DicomDiagnosticReport,
  DicomDirSeries,
  DicomMetadata,
  DicomTagEntry,
  OverlayField,
  ParsedDicomFile,
  RawVideoStream,
} from '../types/dicom';
import {
  buildEncapsulatedFrameIndex,
  decodeEncapsulatedFrame,
  decodePaletteColorToRgba,
  decodeUncompressedColorToRgba,
  findEmbeddedJpegRanges,
  getTransferSyntaxName,
  isCompressedTransferSyntax,
} from './dicomCodecs';
import {buildDicomDiagnosticReport, detectNonImageDicom} from './dicomDiagnostics';
import {
  buildRawVideoStreamInfo,
  buildStreamFallbackFrame,
  decodeH264StreamWithWebCodecs,
  isEncapsulatedVideoTransferSyntax,
  isH264TransferSyntax,
  isMpeg2TransferSyntax,
  parseH264Stream,
  parseMpeg2Stream,
} from './dicomVideoCodecs';

export class DicomParseError extends Error {
  readonly diagnostic: DicomDiagnosticReport;
  readonly isNonImage: boolean;

  constructor(message: string, diagnostic: DicomDiagnosticReport, isNonImage = false) {
    super(message);
    this.name = 'DicomParseError';
    this.diagnostic = diagnostic;
    this.isNonImage = isNonImage;
  }
}

function concatPixelStreamBytes(
  byteArray: Uint8Array,
  pixelDataElement: dicomParser.Element
): Uint8Array {
  if (pixelDataElement.encapsulatedPixelData && pixelDataElement.fragments?.length) {
    const frags = pixelDataElement.fragments;
    let total = 0;
    for (const f of frags) total += f.length;
    const out = new Uint8Array(total);
    let offset = 0;
    for (const f of frags) {
      out.set(byteArray.subarray(f.position, f.position + f.length), offset);
      offset += f.length;
    }
    return out;
  }
  const end = Math.min(byteArray.byteLength, pixelDataElement.dataOffset + pixelDataElement.length);
  return byteArray.subarray(pixelDataElement.dataOffset, end);
}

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
  x00280006: {name: 'Planar Configuration'},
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
  if (element.length === 2 && element.vr !== 'IS' && element.vr !== 'DS') {
    try {
      const val = dataSet.uint16(tag);
      if (val !== undefined) return val;
    } catch {
      // fall through
    }
  }
  if (element.length === 4 && element.vr !== 'IS' && element.vr !== 'DS') {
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

export function inferFrameRate(
  dataSet: dicomParser.DataSet,
  numberOfFrames: number,
  defaultFps = 15
): number {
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
    if (tag === 'x7fe00010') continue;
    const el = dataSet.elements[tag];
    if (!el || el.items) continue;

    const vr = el.vr ?? '';
    const known = KNOWN_DICOM_TAGS[tag.toLowerCase()];
    let value = '';

    if (vr === 'US' || (el.length === 2 && !vr && known?.name !== 'Number of Frames')) {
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

function formatDicomParserError(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  if (err && typeof err === 'object' && 'exception' in err) {
    const inner = (err as {exception: unknown}).exception;
    return inner instanceof Error ? inner.message : String(inner);
  }
  return String(err);
}

function extractTransferSyntaxFromMetaHeader(bytes: Uint8Array): {
  transferSyntax: string | null;
  metaEndOffset: number | null;
} {
  try {
    const metaDs = dicomParser.parseDicom(bytes, {untilTag: 'x0002ffff'});
    const ts = safeString(metaDs, 'x00020010') || null;
    let metaEndOffset: number | null = null;
    for (const key of Object.keys(metaDs.elements)) {
      if (key.startsWith('x0002')) {
        const el = metaDs.elements[key];
        const end = el.dataOffset + el.length;
        if (metaEndOffset === null || end > metaEndOffset) metaEndOffset = end;
      }
    }
    return {transferSyntax: ts, metaEndOffset};
  } catch (err) {
    if (err && typeof err === 'object' && 'dataSet' in err) {
      const ds = (err as {dataSet?: dicomParser.DataSet}).dataSet;
      if (ds) {
        const ts = safeString(ds, 'x00020010') || null;
        return {transferSyntax: ts, metaEndOffset: null};
      }
    }
    return {transferSyntax: null, metaEndOffset: null};
  }
}

async function inflateRawBytes(deflated: Uint8Array): Promise<Uint8Array | null> {
  if (typeof DecompressionStream !== 'undefined') {
    try {
      const ds = new DecompressionStream('deflate-raw');
      const writer = ds.writable.getWriter();
      await writer.write(new Uint8Array(deflated));
      await writer.close();
      const reader = ds.readable.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      while (true) {
        const {done, value} = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          total += value.byteLength;
        }
      }
      const out = new Uint8Array(total);
      let pos = 0;
      for (const c of chunks) {
        out.set(c, pos);
        pos += c.byteLength;
      }
      return out;
    } catch {
      return null;
    }
  }
  return null;
}

function buildDicomDiagnosticSummary(
  bytes: Uint8Array,
  dataSet?: dicomParser.DataSet,
  transferSyntaxUid?: string
): string {
  const hasDicm =
    bytes.byteLength >= 132 &&
    bytes[128] === 0x44 &&
    bytes[129] === 0x49 &&
    bytes[130] === 0x43 &&
    bytes[131] === 0x4d;
  const magic = Array.from(bytes.subarray(0, Math.min(8, bytes.byteLength)))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join(' ');
  const parts: string[] = [`size=${bytes.byteLength}B`, `DICM=${hasDicm ? 'ja' : 'nein'}`];
  const ts = transferSyntaxUid || (dataSet ? safeString(dataSet, 'x00020010') : '') || extractTransferSyntaxFromMetaHeader(bytes).transferSyntax;
  if (ts) parts.push(`TS=${ts} (${getTransferSyntaxName(ts)})`);
  if (dataSet) {
    const mod = safeString(dataSet, 'x00080060');
    const photo = safeString(dataSet, 'x00280004');
    const r = safeInt(dataSet, 'x00280010', 0);
    const c = safeInt(dataSet, 'x00280011', 0);
    const ba = safeInt(dataSet, 'x00280100', 0);
    const spp = safeInt(dataSet, 'x00280002', 0);
    const nf = safeInt(dataSet, 'x00280008', 1);
    const px = dataSet.elements.x7fe00010;
    if (mod) parts.push(`Mod=${mod}`);
    if (photo) parts.push(`Photo=${photo}`);
    if (r || c) parts.push(`Dim=${c}x${r}`);
    if (ba) parts.push(`Bits=${ba}`);
    if (spp) parts.push(`SPP=${spp}`);
    parts.push(`Frames=${nf}`);
    if (px) {
      parts.push(
        `Px=${px.encapsulatedPixelData ? `encap(frags=${px.fragments?.length ?? 0},bot=${px.basicOffsetTable?.length ?? 0})` : `raw(${px.length}B)`}`
      );
    } else {
      parts.push('Px=fehlt');
    }
  } else {
    parts.push(`magic=${magic}`);
  }
  return `[${parts.join(' | ')}]`;
}

function readPaletteLutChannel(
  dataSet: dicomParser.DataSet,
  descTag: string,
  dataTag: string
): {lut: Uint8Array; firstMapped: number} | null {
  const dataEl = dataSet.elements[dataTag];
  if (!dataEl || dataEl.length <= 0) return null;
  let numEntries = dataEl.length;
  let firstMapped = 0;
  let bitsPerEntry = 8;

  const descEl = dataSet.elements[descTag];
  if (descEl && descEl.length >= 6) {
    const rawCount = dataSet.uint16(descTag, 0) ?? 0;
    numEntries = rawCount === 0 ? 65536 : rawCount;
    firstMapped = dataSet.uint16(descTag, 1) ?? 0;
    bitsPerEntry = dataSet.uint16(descTag, 2) ?? 8;
  }

  const start = dataEl.dataOffset;
  const len = Math.min(dataEl.length, Math.max(0, dataSet.byteArray.byteLength - start));
  if (bitsPerEntry > 8 && len >= numEntries * 2) {
    const view = new DataView(dataSet.byteArray.buffer, dataSet.byteArray.byteOffset + start, len);
    const count = Math.min(numEntries, Math.floor(len / 2));
    const lut = new Uint8Array(count);
    let maxVal = 0;
    for (let i = 0; i < count; i++) {
      const v = view.getUint16(i * 2, true);
      if (v > maxVal) maxVal = v;
    }
    const shift = maxVal > 255 ? 8 : 0;
    for (let i = 0; i < count; i++) {
      lut[i] = Math.min(255, view.getUint16(i * 2, true) >> shift);
    }
    return {lut, firstMapped};
  }

  const lut = dataSet.byteArray.subarray(start, start + len);
  return {lut, firstMapped};
}

function parseDicomFlexible(bytes: Uint8Array): {dataSet: dicomParser.DataSet; inferredTransferSyntax: string} {
  // 1. Standard Part-10 with 128-byte preamble + "DICM"
  try {
    const ds = dicomParser.parseDicom(bytes);
    const ts = safeString(ds, 'x00020010') || '1.2.840.10008.1.2.1';
    return {dataSet: ds, inferredTransferSyntax: ts};
  } catch (part10Err) {
    // 1b. Recover partial dataset if parsing succeeded past PixelData (common on vendor trailing padding!)
    if (part10Err && typeof part10Err === 'object' && 'dataSet' in part10Err) {
      const partial = (part10Err as {dataSet?: dicomParser.DataSet}).dataSet;
      if (partial && (partial.elements.x7fe00010 || partial.elements.x00041220)) {
        const ts =
          safeString(partial, 'x00020010') ||
          extractTransferSyntaxFromMetaHeader(bytes).transferSyntax ||
          '1.2.840.10008.1.2.1';
        return {dataSet: partial, inferredTransferSyntax: ts};
      }
    }

    // 2. Headerless DICOM without DICM preamble (equivalent to pydicom force=True)
    for (const ts of ['1.2.840.10008.1.2', '1.2.840.10008.1.2.1']) {
      try {
        const ds = dicomParser.parseDicom(bytes, {TransferSyntaxUID: ts});
        if (ds.elements.x7fe00010 || ds.elements.x00280010 || ds.elements.x00041220) {
          return {dataSet: ds, inferredTransferSyntax: ts};
        }
      } catch (headerlessErr) {
        if (headerlessErr && typeof headerlessErr === 'object' && 'dataSet' in headerlessErr) {
          const partial = (headerlessErr as {dataSet?: dicomParser.DataSet}).dataSet;
          if (partial && partial.elements.x7fe00010 && partial.elements.x00280010) {
            return {dataSet: partial, inferredTransferSyntax: ts};
          }
        }
      }
    }
    throw new Error(formatDicomParserError(part10Err));
  }
}

export function isDicomDirBuffer(bytes: Uint8Array): boolean {
  try {
    const {dataSet} = parseDicomFlexible(bytes);
    return Boolean(dataSet.elements.x00041220);
  } catch {
    return false;
  }
}

export function parseDicomDirBuffer(bytes: Uint8Array): DicomDirSeries[] {
  const {dataSet} = parseDicomFlexible(bytes);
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

function computePixelMinMax(frame: DecodedFrame, rescaleSlope: number, rescaleIntercept: number): {
  min: number;
  max: number;
} {
  if (frame.rgba || !frame.samples) {
    return {min: 0, max: 255};
  }
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  const arr = frame.samples;
  // Subsample large frames lightly for instant min/max scan
  const step = arr.length > 300_000 ? 4 : 1;
  for (let i = 0; i < arr.length; i += step) {
    const v = arr[i] * rescaleSlope + rescaleIntercept;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) {
    return {min: 0, max: 255};
  }
  return {min, max};
}

/**
 * Parses uncompressed, RLE Lossless, JPEG Baseline/Extended, JPEG Lossless, and JPEG 2000
 * DICOM files (including extensionless files and headerless DICOMs) with lazy on-demand frame decoding.
 */
export async function parseDicomBuffer(
  bytes: Uint8Array,
  fileName: string,
  relativePath = fileName,
  id = `dcm-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  keepRawBytes = false
): Promise<ParsedDicomFile> {
  let workingBytes = bytes;
  let dataSet: dicomParser.DataSet;
  let transferSyntaxUid: string;

  // Handle Deflated Explicit VR Little Endian (1.2.840.10008.1.2.1.99) in browser before parsing
  const metaProbe = extractTransferSyntaxFromMetaHeader(bytes);
  if (metaProbe.transferSyntax === '1.2.840.10008.1.2.1.99' && metaProbe.metaEndOffset !== null) {
    const inflated = await inflateRawBytes(bytes.subarray(metaProbe.metaEndOffset));
    if (inflated) {
      const combined = new Uint8Array(metaProbe.metaEndOffset + inflated.byteLength);
      combined.set(bytes.subarray(0, metaProbe.metaEndOffset), 0);
      combined.set(inflated, metaProbe.metaEndOffset);
      workingBytes = combined;
    }
  }

  try {
    const res = parseDicomFlexible(workingBytes);
    dataSet = res.dataSet;
    transferSyntaxUid = res.inferredTransferSyntax;
  } catch (err) {
    const msg = formatDicomParserError(err);
    const diag = buildDicomDiagnosticSummary(workingBytes);
    const report = buildDicomDiagnosticReport({
      fileName,
      bytes: workingBytes,
      transferSyntaxUid: metaProbe.transferSyntax,
      errorDetail: msg,
    });
    throw new DicomParseError(`Ungültige DICOM-Struktur in ${fileName}: ${msg} ${diag}`, report, false);
  }

  const pixelDataElement = dataSet.elements.x7fe00010;
  if (!pixelDataElement) {
    const nonImage = detectNonImageDicom(dataSet);
    const diag = buildDicomDiagnosticSummary(workingBytes, dataSet, transferSyntaxUid);
    const report = buildDicomDiagnosticReport({
      fileName,
      bytes: workingBytes,
      dataSet,
      transferSyntaxUid,
      errorDetail: nonImage
        ? `Kein Bild/Video: ${nonImage.de}`
        : 'Keine Pixeldaten (Tag 7FE0,0010) enthalten.',
    });
    if (nonImage) {
      throw new DicomParseError(`Kein Bild/Video: ${nonImage.de}`, report, true);
    }
    throw new DicomParseError(
      `${fileName} enthält keine Pixeldaten (Tag 7FE0,0010). ${diag}`,
      report,
      false
    );
  }

  const isVideoStreamTs = isEncapsulatedVideoTransferSyntax(transferSyntaxUid);
  const rows = safeInt(dataSet, 'x00280010', 0);
  const columns = safeInt(dataSet, 'x00280011', 0);
  if ((rows <= 0 || columns <= 0) && !isVideoStreamTs) {
    const diag = buildDicomDiagnosticSummary(workingBytes, dataSet, transferSyntaxUid);
    const report = buildDicomDiagnosticReport({
      fileName,
      bytes: workingBytes,
      dataSet,
      transferSyntaxUid,
      errorDetail: `Ungültige Bilddimensionen (${columns}×${rows}).`,
    });
    throw new DicomParseError(
      `${fileName} hat ungültige Bilddimensionen (${columns}×${rows}). ${diag}`,
      report,
      false
    );
  }

  const bitsAllocated = safeInt(dataSet, 'x00280100', 8);
  const bitsStored = safeInt(dataSet, 'x00280101', bitsAllocated);
  const pixelRepresentation = safeInt(dataSet, 'x00280103', 0);
  const samplesPerPixel = safeInt(dataSet, 'x00280002', 1);
  const planarConfiguration = safeInt(dataSet, 'x00280006', 0);
  const photometricInterpretation = safeString(dataSet, 'x00280004') || 'MONOCHROME2';
  const rescaleSlope = safeFirstNumber(dataSet, 'x00281053') ?? 1;
  const rescaleIntercept = safeFirstNumber(dataSet, 'x00281052') ?? 0;
  const windowCenter = safeFirstNumber(dataSet, 'x00281050');
  const windowWidth = safeFirstNumber(dataSet, 'x00281051');
  const declaredFrames = Math.max(1, safeInt(dataSet, 'x00280008', 1));
  const transferSyntaxName = getTransferSyntaxName(transferSyntaxUid);

  const baseMetadata: DicomMetadata = {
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
    numberOfFrames: declaredFrames,
    cineRate: inferFrameRate(dataSet, declaredFrames, 15),
    rows: rows || 480,
    columns: columns || 640,
    bitsAllocated,
    bitsStored,
    pixelRepresentation,
    samplesPerPixel,
    planarConfiguration,
    photometricInterpretation,
    rescaleSlope,
    rescaleIntercept,
    windowCenter,
    windowWidth,
    transferSyntaxUid,
    transferSyntaxName,
  };

  let actualFrames = declaredFrames;
  let decodeRawFrame: (frameIndex: number) => Promise<DecodedFrame>;
  let rawVideoStream: RawVideoStream | undefined;
  const activeBytes = dataSet.byteArray;

  if (isVideoStreamTs) {
    const streamBytes = concatPixelStreamBytes(activeBytes, pixelDataElement);
    if (streamBytes.byteLength === 0) {
      const report = buildDicomDiagnosticReport({
        fileName,
        bytes: workingBytes,
        dataSet,
        transferSyntaxUid,
        errorDetail: 'Eingebetteter Videostream enthält keine Daten.',
      });
      throw new DicomParseError(`${fileName}: Eingebetteter Videostream ist leer.`, report, false);
    }

    if (isH264TransferSyntax(transferSyntaxUid)) {
      const parsedH264 = parseH264Stream(streamBytes);
      const webCodecsFrames = await decodeH264StreamWithWebCodecs(parsedH264, baseMetadata);
      if (webCodecsFrames && webCodecsFrames.length > 0) {
        actualFrames = webCodecsFrames.length;
        baseMetadata.numberOfFrames = actualFrames;
        baseMetadata.columns = webCodecsFrames[0].width || baseMetadata.columns;
        baseMetadata.rows = webCodecsFrames[0].height || baseMetadata.rows;
        rawVideoStream = {
          ...buildRawVideoStreamInfo(parsedH264.elementaryBytes, transferSyntaxUid),
          framesDecoded: true,
        };
        decodeRawFrame = async (frameIndex: number) => {
          const clamped = Math.max(0, Math.min(frameIndex, webCodecsFrames.length - 1));
          return webCodecsFrames[clamped];
        };
      } else {
        actualFrames = Math.max(2, parsedH264.accessUnits.length || declaredFrames);
        baseMetadata.numberOfFrames = actualFrames;
        rawVideoStream = {
          ...buildRawVideoStreamInfo(parsedH264.elementaryBytes, transferSyntaxUid),
          framesDecoded: false,
        };
        const fallback = buildStreamFallbackFrame(baseMetadata.columns, baseMetadata.rows);
        decodeRawFrame = async () => fallback;
      }
    } else if (isMpeg2TransferSyntax(transferSyntaxUid)) {
      const parsedMpeg2 = parseMpeg2Stream(streamBytes, baseMetadata);
      baseMetadata.columns = parsedMpeg2.width || baseMetadata.columns;
      baseMetadata.rows = parsedMpeg2.height || baseMetadata.rows;
      baseMetadata.cineRate = parsedMpeg2.fps;
      actualFrames = Math.max(2, parsedMpeg2.pictureCount);
      baseMetadata.numberOfFrames = actualFrames;
      rawVideoStream = {
        ...buildRawVideoStreamInfo(parsedMpeg2.streamBytes, transferSyntaxUid),
        framesDecoded: false,
      };
      const fallback = buildStreamFallbackFrame(baseMetadata.columns, baseMetadata.rows);
      decodeRawFrame = async () => fallback;
    } else {
      const fallback = buildStreamFallbackFrame(baseMetadata.columns, baseMetadata.rows);
      decodeRawFrame = async () => fallback;
    }
  } else if (pixelDataElement.encapsulatedPixelData) {
    const frameIndexTable = buildEncapsulatedFrameIndex(
      dataSet,
      pixelDataElement,
      declaredFrames,
      transferSyntaxUid
    );
    actualFrames = frameIndexTable.frameCount;
    baseMetadata.numberOfFrames = actualFrames;
    baseMetadata.cineRate = inferFrameRate(dataSet, actualFrames, 15);

    decodeRawFrame = async (frameIndex: number) => {
      const clamped = Math.max(0, Math.min(frameIndex, actualFrames - 1));
      const frameBytes = frameIndexTable.getFrameBytes(clamped);
      return decodeEncapsulatedFrame(frameBytes, baseMetadata);
    };
  } else if (isCompressedTransferSyntax(transferSyntaxUid)) {
    // Vendor quirk: compressed Transfer Syntax stored with fixed-length PixelData instead of encapsulated fragments
    const rawSlice = activeBytes.subarray(
      pixelDataElement.dataOffset,
      Math.min(activeBytes.byteLength, pixelDataElement.dataOffset + pixelDataElement.length)
    );
    const embeddedRanges =
      declaredFrames > 1 ? findEmbeddedJpegRanges(rawSlice) : [];
    actualFrames = embeddedRanges.length > 1 ? embeddedRanges.length : 1;
    baseMetadata.numberOfFrames = actualFrames;
    baseMetadata.cineRate = inferFrameRate(dataSet, actualFrames, 15);

    decodeRawFrame = async (frameIndex: number) => {
      const clamped = Math.max(0, Math.min(frameIndex, actualFrames - 1));
      const frameBytes =
        embeddedRanges.length > 1
          ? rawSlice.subarray(embeddedRanges[clamped].start, embeddedRanges[clamped].end)
          : rawSlice;
      return decodeEncapsulatedFrame(frameBytes, baseMetadata);
    };
  } else {
    // Uncompressed pixel data (Implicit/Explicit VR Little or Big Endian)
    const littleEndian = transferSyntaxUid !== '1.2.840.10008.1.2.2';
    const bytesPerSample = bitsAllocated > 8 ? 2 : 1;
    const photoUpper = photometricInterpretation.toUpperCase();
    const isYbr422 = photoUpper === 'YBR_FULL_422';
    const isPalette = photoUpper === 'PALETTE COLOR';
    const paletteR = isPalette ? readPaletteLutChannel(dataSet, 'x00281101', 'x00281201') : null;
    const paletteG = isPalette ? readPaletteLutChannel(dataSet, 'x00281102', 'x00281202') : null;
    const paletteB = isPalette ? readPaletteLutChannel(dataSet, 'x00281103', 'x00281203') : null;

    const bytesPerFrame = isYbr422
      ? rows * columns * 2
      : rows * columns * samplesPerPixel * bytesPerSample;

    const availableBytes = Math.min(
      pixelDataElement.length,
      Math.max(0, activeBytes.byteLength - pixelDataElement.dataOffset)
    );
    const inferredFrames = Math.max(1, Math.floor(availableBytes / Math.max(1, bytesPerFrame)));
    actualFrames = Math.min(declaredFrames, inferredFrames);
    baseMetadata.numberOfFrames = actualFrames;
    baseMetadata.cineRate = inferFrameRate(dataSet, actualFrames, 15);

    const startOffset = pixelDataElement.dataOffset;

    decodeRawFrame = async (frameIndex: number) => {
      const clamped = Math.max(0, Math.min(frameIndex, actualFrames - 1));
      const frameByteStart = startOffset + clamped * bytesPerFrame;
      const safeFrameByteLen = Math.min(
        bytesPerFrame,
        Math.max(0, activeBytes.byteLength - frameByteStart)
      );

      if (samplesPerPixel >= 3 || isYbr422) {
        const slice = activeBytes.subarray(frameByteStart, frameByteStart + safeFrameByteLen);
        return {
          rgba: decodeUncompressedColorToRgba(
            slice,
            rows,
            columns,
            photometricInterpretation,
            planarConfiguration
          ),
          width: columns,
          height: rows,
          samplesPerPixel: 3,
        };
      }

      const totalPixels = rows * columns;
      if (bytesPerSample === 1) {
        const arr = activeBytes.subarray(
          frameByteStart,
          Math.min(activeBytes.byteLength, frameByteStart + totalPixels)
        );
        if (isPalette && paletteR && paletteG && paletteB) {
          return {
            rgba: decodePaletteColorToRgba(arr, paletteR.lut, paletteG.lut, paletteB.lut, paletteR.firstMapped),
            width: columns,
            height: rows,
            samplesPerPixel: 3,
          };
        }
        return {samples: arr, width: columns, height: rows, samplesPerPixel: 1};
      }

      const view = new DataView(
        activeBytes.buffer,
        activeBytes.byteOffset + frameByteStart,
        safeFrameByteLen
      );
      const safePixels = Math.min(totalPixels, Math.floor(safeFrameByteLen / 2));
      if (pixelRepresentation === 1) {
        const arr = new Int16Array(totalPixels);
        for (let i = 0; i < safePixels; i++) {
          arr[i] = view.getInt16(i * 2, littleEndian);
        }
        return {samples: arr, width: columns, height: rows, samplesPerPixel: 1};
      }

      const arr = new Uint16Array(totalPixels);
      for (let i = 0; i < safePixels; i++) {
        arr[i] = view.getUint16(i * 2, littleEndian);
      }
      if (isPalette && paletteR && paletteG && paletteB) {
        return {
          rgba: decodePaletteColorToRgba(arr, paletteR.lut, paletteG.lut, paletteB.lut, paletteR.firstMapped),
          width: columns,
          height: rows,
          samplesPerPixel: 3,
        };
      }
      return {samples: arr, width: columns, height: rows, samplesPerPixel: 1};
    };
  }

  // Verify frame 0 decodes cleanly right away and compute pixel range
  let firstFrame: DecodedFrame;
  try {
    firstFrame = await decodeRawFrame(0);
  } catch (err) {
    const detail = formatDicomParserError(err);
    const diag = buildDicomDiagnosticSummary(workingBytes, dataSet, transferSyntaxUid);
    const report = buildDicomDiagnosticReport({
      fileName,
      bytes: workingBytes,
      dataSet,
      transferSyntaxUid,
      errorDetail: detail,
    });
    throw new DicomParseError(
      `${fileName} (${transferSyntaxName}, ${actualFrames}F): ${detail} ${diag}`,
      report,
      false
    );
  }

  // Bounded LRU cache (max 24 frames per file) for smooth cine playback without OOM on 40+ files
  const cache = new Map<number, DecodedFrame>();
  cache.set(0, firstFrame);
  const MAX_CACHE_FRAMES = 24;

  const decodeFrame = async (frameIndex: number): Promise<DecodedFrame> => {
    const clamped = Math.max(0, Math.min(frameIndex, actualFrames - 1));
    const hit = cache.get(clamped);
    if (hit) {
      // Refresh LRU position
      cache.delete(clamped);
      cache.set(clamped, hit);
      return hit;
    }

    const decoded = await decodeRawFrame(clamped);
    cache.set(clamped, decoded);
    if (cache.size > MAX_CACHE_FRAMES) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey !== undefined && oldestKey !== 0) {
        cache.delete(oldestKey);
      }
    }
    return decoded;
  };

  const {min: pixelMin, max: pixelMax} = computePixelMinMax(
    firstFrame,
    rescaleSlope,
    rescaleIntercept
  );

  const contentType =
    actualFrames > 1 ? DicomContentType.MOVING_IMAGE : DicomContentType.SINGLE_IMAGE;

  const diagnostic = buildDicomDiagnosticReport({
    fileName,
    bytes: workingBytes,
    dataSet,
    transferSyntaxUid,
  });

  return {
    id,
    fileName,
    fileSize: bytes.byteLength,
    contentType,
    metadata: baseMetadata,
    tags: extractDicomTags(dataSet),
    decodeFrame,
    firstFrame,
    pixelMin,
    pixelMax,
    rawBytes: keepRawBytes ? bytes : undefined,
    rawVideoStream,
    diagnostic,
  };
}
