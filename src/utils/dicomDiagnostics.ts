import dicomParser from 'dicom-parser';
import {
  DicomDiagnosticReport,
  DicomFileClassification,
  DicomHexBlock,
  DicomHexRow,
} from '../types/dicom';
import {getTransferSyntaxName} from './dicomCodecs';

const PHI_TAG_PREFIXES = ['x0010'];
const PHI_EXACT_TAGS = new Set([
  'x00080050', // Accession Number
  'x00080080', // Institution Name
  'x00080081', // Institution Address
  'x00080090', // Referring Physician Name
  'x00081048', // Physician(s) of Record
  'x00081050', // Performing Physician Name
  'x00081070', // Operators Name
  'x00380010', // Admission ID
]);

const NON_IMAGE_MODALITIES: Record<string, {de: string; en: string}> = {
  SR: {de: 'Befundbericht (Structured Report)', en: 'Structured Report (SR)'},
  PR: {de: 'Präsentationszustand (Presentation State)', en: 'Presentation State (PR)'},
  KO: {de: 'Key Object Selection', en: 'Key Object Selection (KO)'},
  DOC: {de: 'Eingebettetes Dokument (PDF/CDA)', en: 'Encapsulated Document'},
  REG: {de: 'Registrierungsdaten (REG)', en: 'Registration Object (REG)'},
  FID: {de: 'Fiducial-Metadaten (FID)', en: 'Spatial Fiducials (FID)'},
  RTSTRUCT: {de: 'Strukturset (RTSTRUCT)', en: 'RT Structure Set'},
  RTPLAN: {de: 'Bestrahlungsplan (RTPLAN)', en: 'RT Plan'},
  RAW: {de: 'Hersteller-Rohdaten (RAW)', en: 'Vendor Raw Data'},
};

export function detectNonImageDicom(
  dataSet?: dicomParser.DataSet
): {de: string; en: string} | null {
  if (!dataSet) return null;
  if (dataSet.elements.x00041220) {
    return {de: 'DICOMDIR-Verzeichnisindex', en: 'DICOMDIR Index File'};
  }
  const sop = (dataSet.string('x00080016') ?? '').replace(/\0+$/g, '').trim();
  const mod = (dataSet.string('x00080060') ?? '').replace(/\0+$/g, '').trim().toUpperCase();

  if (sop === '1.2.840.10008.1.3.10') {
    return {de: 'DICOMDIR-Verzeichnisindex', en: 'DICOMDIR Index File'};
  }
  if (sop.startsWith('1.2.840.10008.5.1.4.1.1.88.')) {
    return {de: 'Befundbericht (DICOM Structured Report)', en: 'DICOM Structured Report'};
  }
  if (sop.startsWith('1.2.840.10008.5.1.4.1.1.11.')) {
    return {de: 'Präsentationszustand (DICOM PR)', en: 'DICOM Presentation State'};
  }
  if (sop.startsWith('1.2.840.10008.5.1.4.1.1.66.')) {
    return {de: 'Hersteller-Rohdaten (DICOM Raw Data)', en: 'DICOM Raw Data'};
  }
  if (sop === '1.2.840.10008.5.1.4.1.1.104.1') {
    return {de: 'Eingebettetes PDF-Dokument', en: 'Encapsulated PDF Document'};
  }
  if (mod && NON_IMAGE_MODALITIES[mod] && !dataSet.elements.x7fe00010) {
    return NON_IMAGE_MODALITIES[mod];
  }
  return null;
}

function collectPhiByteRanges(dataSet?: dicomParser.DataSet): Array<[number, number]> {
  if (!dataSet) return [];
  const ranges: Array<[number, number]> = [];
  for (const tag of Object.keys(dataSet.elements)) {
    const lower = tag.toLowerCase();
    const isPhi =
      PHI_EXACT_TAGS.has(lower) || PHI_TAG_PREFIXES.some((prefix) => lower.startsWith(prefix));
    if (!isPhi) continue;
    const el = dataSet.elements[tag];
    if (el && el.length > 0 && el.dataOffset >= 0) {
      ranges.push([el.dataOffset, el.dataOffset + el.length]);
    }
  }
  return ranges;
}

function isOffsetInPhi(offset: number, phiRanges: Array<[number, number]>): boolean {
  for (let i = 0; i < phiRanges.length; i++) {
    if (offset >= phiRanges[i][0] && offset < phiRanges[i][1]) return true;
  }
  return false;
}

export function detectMagicSignature(bytes: Uint8Array, startOffset: number): string | null {
  const b = (i: number) => (startOffset + i < bytes.byteLength ? bytes[startOffset + i] : -1);
  if (
    startOffset === 0 &&
    bytes.byteLength >= 132 &&
    bytes[128] === 0x44 &&
    bytes[129] === 0x49 &&
    bytes[130] === 0x43 &&
    bytes[131] === 0x4d
  ) {
    return 'DICOM Part-10 ("DICM" @ 0x0080)';
  }
  if (b(0) === 0xff && b(1) === 0xd8) {
    // Scan first 64 bytes for SOF55 (FF F7 = JPEG-LS) or SOF3 (FF C3 = JPEG Lossless)
    for (let i = 2; i < Math.min(128, bytes.byteLength - startOffset - 1); i++) {
      if (b(i) === 0xff && b(i + 1) === 0xf7) return 'JPEG-LS (SOI FF D8 + SOF55 FF F7)';
      if (b(i) === 0xff && b(i + 1) === 0xc3) return 'JPEG Lossless (SOI FF D8 + SOF3 FF C3)';
    }
    return 'JPEG Bitstream (SOI FF D8)';
  }
  if (b(0) === 0xff && b(1) === 0x4f && b(2) === 0xff && b(3) === 0x51) {
    return 'JPEG 2000 Codestream (SOC FF 4F FF 51)';
  }
  if (b(0) === 0x00 && b(1) === 0x00 && b(2) === 0x00 && b(3) === 0x0c && b(4) === 0x6a && b(5) === 0x50) {
    return 'JPEG 2000 JP2 Container';
  }
  if (
    (b(0) === 0x00 && b(1) === 0x00 && b(2) === 0x00 && b(3) === 0x01) ||
    (b(0) === 0x00 && b(1) === 0x00 && b(2) === 0x01 && (b(3) === 0x67 || b(3) === 0x09 || b(3) === 0x65))
  ) {
    return 'H.264 / MPEG-4 AVC Annex B';
  }
  if (b(0) === 0x00 && b(1) === 0x00 && b(2) === 0x01 && (b(3) === 0xba || b(3) === 0xb3)) {
    return 'MPEG-2 Program / Elementary Stream';
  }
  if (b(0) === 0x47 && startOffset + 188 < bytes.byteLength && bytes[startOffset + 188] === 0x47) {
    return 'MPEG-2 Transport Stream (0x47 Sync)';
  }
  if (b(0) === 0x50 && b(1) === 0x4b && b(2) === 0x03 && b(3) === 0x04) {
    return 'ZIP-Archiv (PK\\x03\\x04)';
  }
  if (b(0) === 0x25 && b(1) === 0x50 && b(2) === 0x44 && b(3) === 0x46) {
    return 'PDF-Dokument (%PDF)';
  }
  return null;
}

export function buildMaskedHexBlock(
  bytes: Uint8Array,
  startOffset: number,
  maxBytes: number,
  phiRanges: Array<[number, number]>,
  labelDe: string,
  labelEn: string
): DicomHexBlock {
  const safeStart = Math.max(0, Math.min(startOffset, bytes.byteLength));
  const byteCount = Math.min(maxBytes, Math.max(0, bytes.byteLength - safeStart));
  const rows: DicomHexRow[] = [];

  for (let rel = 0; rel < byteCount; rel += 16) {
    const absStart = safeStart + rel;
    const rowLen = Math.min(16, byteCount - rel);
    const hexCells: string[] = [];
    let ascii = '';
    let hasMaskedPhi = false;

    for (let j = 0; j < rowLen; j++) {
      const abs = absStart + j;
      if (isOffsetInPhi(abs, phiRanges)) {
        hexCells.push('••');
        ascii += '•';
        hasMaskedPhi = true;
      } else {
        const val = bytes[abs];
        hexCells.push(val.toString(16).padStart(2, '0').toUpperCase());
        ascii += val >= 32 && val <= 126 ? String.fromCharCode(val) : '.';
      }
    }

    rows.push({
      offsetHex: `0x${absStart.toString(16).padStart(6, '0').toUpperCase()}`,
      hexCells,
      asciiText: ascii,
      hasMaskedPhi,
    });
  }

  return {
    labelDe,
    labelEn,
    startOffset: safeStart,
    byteCount,
    rows,
    detectedSignature: detectMagicSignature(bytes, safeStart),
  };
}

function readTagText(dataSet: dicomParser.DataSet, tag: string): string | null {
  try {
    const v = (dataSet.string(tag) ?? '').replace(/\0+$/g, '').trim();
    return v || null;
  } catch {
    return null;
  }
}

function readTagNumber(dataSet: dicomParser.DataSet, tag: string): number | null {
  const el = dataSet.elements[tag];
  if (!el) return null;
  if (el.length === 2 && el.vr !== 'IS' && el.vr !== 'DS') {
    const v = dataSet.uint16(tag);
    if (v !== undefined) return v;
  }
  const str = readTagText(dataSet, tag);
  if (str) {
    const parsed = Number(str.split('\\')[0].trim());
    if (Number.isFinite(parsed)) return Math.round(parsed);
  }
  return null;
}

export function buildDicomDiagnosticReport(opts: {
  fileName: string;
  bytes: Uint8Array;
  dataSet?: dicomParser.DataSet;
  transferSyntaxUid?: string | null;
  errorDetail?: string;
}): DicomDiagnosticReport {
  const {fileName, bytes, dataSet, errorDetail} = opts;
  const hasDicmPreamble =
    bytes.byteLength >= 132 &&
    bytes[128] === 0x44 &&
    bytes[129] === 0x49 &&
    bytes[130] === 0x43 &&
    bytes[131] === 0x4d;

  const tsUid =
    opts.transferSyntaxUid || (dataSet ? readTagText(dataSet, 'x00020010') : null) || null;
  const tsName = tsUid ? getTransferSyntaxName(tsUid) : null;
  const sopClassUid = dataSet ? readTagText(dataSet, 'x00080016') : null;
  const modality = dataSet ? readTagText(dataSet, 'x00080060') : null;
  const photometric = dataSet ? readTagText(dataSet, 'x00280004') : null;
  const rows = dataSet ? readTagNumber(dataSet, 'x00280010') : null;
  const columns = dataSet ? readTagNumber(dataSet, 'x00280011') : null;
  const bitsAllocated = dataSet ? readTagNumber(dataSet, 'x00280100') : null;
  const samplesPerPixel = dataSet ? readTagNumber(dataSet, 'x00280002') : null;
  const numberOfFrames = dataSet ? readTagNumber(dataSet, 'x00280008') : null;

  const px = dataSet?.elements.x7fe00010;
  const hasPixelData = Boolean(px);
  const encapsulatedPixelData = Boolean(px?.encapsulatedPixelData);
  const fragmentCount = px?.fragments?.length ?? 0;
  const basicOffsetTableLength = px?.basicOffsetTable?.length ?? 0;
  const pixelDataOffset = px ? (px.fragments?.[0]?.position ?? px.dataOffset) : null;
  const pixelDataLength = px ? px.length : null;

  const nonImage = detectNonImageDicom(dataSet);
  let classification: DicomFileClassification = 'invalid';
  if (nonImage && !hasPixelData) {
    classification = 'non_image_dicom';
  } else if (hasPixelData && !errorDetail) {
    classification = (numberOfFrames ?? 1) > 1 ? 'video' : 'image';
  }

  const phiRanges = collectPhiByteRanges(dataSet);
  const headerHex = buildMaskedHexBlock(
    bytes,
    0,
    512,
    phiRanges,
    'Dateiheader (erste 512 Bytes, PHI maskiert)',
    'File Header (first 512 bytes, PHI masked)'
  );

  const pixelHex =
    pixelDataOffset !== null && pixelDataOffset < bytes.byteLength
      ? buildMaskedHexBlock(
          bytes,
          pixelDataOffset,
          256,
          phiRanges,
          'PixelData / Fragment 0 (256 Bytes)',
          'PixelData / Fragment 0 (256 bytes)'
        )
      : null;

  return {
    fileName,
    fileSize: bytes.byteLength,
    classification,
    nonImageReasonDe: nonImage?.de,
    nonImageReasonEn: nonImage?.en,
    hasDicmPreamble,
    transferSyntaxUid: tsUid,
    transferSyntaxName: tsName,
    sopClassUid,
    modality,
    photometricInterpretation: photometric,
    rows,
    columns,
    bitsAllocated,
    samplesPerPixel,
    numberOfFrames,
    hasPixelData,
    encapsulatedPixelData,
    fragmentCount,
    basicOffsetTableLength,
    pixelDataOffset,
    pixelDataLength,
    errorDetail,
    headerHex,
    pixelHex,
  };
}

/**
 * Formats a 100% PHI-free compact technical diagnostic report suitable for pasting into support/chat.
 */
export function formatDiagnosticForClipboard(report: DicomDiagnosticReport): string {
  const lines = [
    `Datei: ${report.fileName} (${report.fileSize} Bytes)`,
    `Klassifikation: ${report.classification}${report.nonImageReasonDe ? ` (${report.nonImageReasonDe})` : ''}`,
    `DICM-Präambel: ${report.hasDicmPreamble ? 'Ja' : 'Nein'} | Header-Signatur: ${report.headerHex.detectedSignature ?? 'Unbekannt'}`,
    `Transfer Syntax: ${report.transferSyntaxUid ?? '—'} (${report.transferSyntaxName ?? 'Unbekannt'})`,
    `SOP Class: ${report.sopClassUid ?? '—'} | Modality: ${report.modality ?? '—'}`,
    `Bild: ${report.columns ?? '—'}x${report.rows ?? '—'} | Bits=${report.bitsAllocated ?? '—'} | SPP=${report.samplesPerPixel ?? '—'} | Photo=${report.photometricInterpretation ?? '—'} | Frames=${report.numberOfFrames ?? 1}`,
    `PixelData: ${report.hasPixelData ? (report.encapsulatedPixelData ? `Gekapselt (Fragmente=${report.fragmentCount}, BOT=${report.basicOffsetTableLength})` : `Unkomprimiert (${report.pixelDataLength ?? 0} B)`) : 'Fehlt'}`,
  ];
  if (report.pixelHex?.detectedSignature) {
    lines.push(`Pixel-Signatur: ${report.pixelHex.detectedSignature}`);
  }
  if (report.errorDetail) {
    lines.push(`Fehler: ${report.errorDetail}`);
  }
  if (report.pixelHex && report.pixelHex.rows.length > 0) {
    const previewHex = report.pixelHex.rows
      .slice(0, 2)
      .map((r) => `${r.offsetHex}: ${r.hexCells.join(' ')}`)
      .join('\n');
    lines.push(`PixelData-Start (32 B):\n${previewHex}`);
  } else if (report.headerHex.rows.length > 0) {
    const previewHex = report.headerHex.rows
      .slice(0, 3)
      .map((r) => `${r.offsetHex}: ${r.hexCells.join(' ')}`)
      .join('\n');
    lines.push(`Header-Start (48 B, PHI maskiert):\n${previewHex}`);
  }
  return lines.join('\n');
}
