import test from 'node:test';
import assert from 'node:assert/strict';
import jpegJs from 'jpeg-js';
import {
  DicomContentType,
  ExportProfile,
  OverlayField,
  QueueItem,
  WindowPreset,
} from '../types/dicom';
import {
  DEFAULT_CONVERSION_OPTIONS,
  applyExportProfile,
  buildOverlayLines,
  getAnonymizedBirthValue,
  getAnonymizedPatientId,
  getExportMetadataRecord,
  getPlaceholderName,
  getWindowPresetValues,
} from './anonymizer';
import {parseDicomBuffer} from './dicomParser';
import {renderDecodedFrameToRgba, resolveFrameWindowParams} from './imageProcessing';
import {
  buildConversionReport,
  moveQueueItem,
  prioritizeQueueItem,
  recordToCsv,
  resetFailedQueueItems,
} from './queueHelpers';
import {
  generateSyntheticCtThoraxDicom,
  generateSyntheticEchoDicom,
  generateSyntheticMrBrainDicom,
} from './syntheticDicom';

/**
 * Helper: builds a minimal valid Explicit VR Little Endian DICOM Part-10 binary
 * with encapsulated compressed pixel data (empty Basic Offset Table, multi-frame fragments).
 */
function buildEncapsulatedTestDicom(opts: {
  transferSyntaxUid: string;
  rows: number;
  cols: number;
  samplesPerPixel: number;
  photometric: string;
  fragments: Uint8Array[];
  numberOfFrames: number;
  trailingGarbage?: Uint8Array;
}): Uint8Array {
  const chunks: Uint8Array[] = [];
  const push = (arr: Uint8Array) => chunks.push(arr);
  const enc = new TextEncoder();

  const u16 = (v: number) => {
    const b = new Uint8Array(2);
    new DataView(b.buffer).setUint16(0, v, true);
    return b;
  };
  const u32 = (v: number) => {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, v, true);
    return b;
  };
  const writeTag = (group: number, elem: number, vr: string, data: Uint8Array) => {
    let payload = data;
    if (payload.length % 2 !== 0) {
      const padded = new Uint8Array(payload.length + 1);
      padded.set(payload);
      padded[payload.length] = vr === 'UI' || vr === 'OB' ? 0x00 : 0x20;
      payload = padded;
    }
    push(u16(group));
    push(u16(elem));
    push(enc.encode(vr));
    if (['OB', 'OW', 'OF', 'SQ', 'UT', 'UN'].includes(vr)) {
      push(u16(0));
      push(u32(payload.length));
    } else {
      push(u16(payload.length));
    }
    push(payload);
  };

  // 128-byte preamble + DICM
  push(new Uint8Array(128));
  push(enc.encode('DICM'));

  // File Meta Information (Group 0002)
  const metaChunks: Uint8Array[] = [];
  const pushMeta = (group: number, elem: number, vr: string, val: string) => {
    let raw = enc.encode(val);
    if (raw.length % 2 !== 0) {
      const p = new Uint8Array(raw.length + 1);
      p.set(raw);
      p[raw.length] = vr === 'UI' ? 0x00 : 0x20;
      raw = p;
    }
    const buf = new Uint8Array(8 + raw.length);
    const dv = new DataView(buf.buffer);
    dv.setUint16(0, group, true);
    dv.setUint16(2, elem, true);
    buf.set(enc.encode(vr), 4);
    dv.setUint16(6, raw.length, true);
    buf.set(raw, 8);
    metaChunks.push(buf);
  };
  pushMeta(0x0002, 0x0010, 'UI', opts.transferSyntaxUid);
  const metaLen = metaChunks.reduce((s, c) => s + c.length, 0);
  writeTag(0x0002, 0x0000, 'UL', u32(metaLen));
  metaChunks.forEach(push);

  // Dataset tags
  writeTag(0x0008, 0x0060, 'CS', enc.encode('US'));
  writeTag(0x0018, 0x0040, 'IS', enc.encode('25'));
  writeTag(0x0028, 0x0002, 'US', u16(opts.samplesPerPixel));
  writeTag(0x0028, 0x0004, 'CS', enc.encode(opts.photometric));
  writeTag(0x0028, 0x0008, 'IS', enc.encode(String(opts.numberOfFrames)));
  writeTag(0x0028, 0x0010, 'US', u16(opts.rows));
  writeTag(0x0028, 0x0011, 'US', u16(opts.cols));
  writeTag(0x0028, 0x0100, 'US', u16(8));
  writeTag(0x0028, 0x0101, 'US', u16(8));
  writeTag(0x0028, 0x0102, 'US', u16(7));
  writeTag(0x0028, 0x0103, 'US', u16(0));

  // Encapsulated PixelData (7FE0,0010) OB with undefined length (0xFFFFFFFF)
  push(u16(0x7fe0));
  push(u16(0x0010));
  push(enc.encode('OB'));
  push(u16(0));
  push(u32(0xffffffff));

  // Empty Basic Offset Table Item (FFFE,E000) length 0
  push(u16(0xfffe));
  push(u16(0xe000));
  push(u32(0));

  // Frame fragments
  for (const frag of opts.fragments) {
    let padded = frag;
    if (frag.length % 2 !== 0) {
      padded = new Uint8Array(frag.length + 1);
      padded.set(frag);
      padded[frag.length] = 0x00;
    }
    push(u16(0xfffe));
    push(u16(0xe000));
    push(u32(padded.length));
    push(padded);
  }

  // Sequence Delimitation Item (FFFE,E0DD)
  push(u16(0xfffe));
  push(u16(0xe0dd));
  push(u32(0));

  if (opts.trailingGarbage) {
    push(opts.trailingGarbage);
  }

  const total = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

/**
 * Helper: encodes an uncompressed 8-bit grayscale frame into DICOM RLE Lossless Annex G format.
 */
function encodeSimpleRle8(pixels: Uint8Array): Uint8Array {
  const body: number[] = [];
  let i = 0;
  while (i < pixels.length) {
    const chunkLen = Math.min(128, pixels.length - i);
    body.push(chunkLen - 1);
    for (let k = 0; k < chunkLen; k++) body.push(pixels[i + k]);
    i += chunkLen;
  }
  const out = new Uint8Array(64 + body.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 1, true); // 1 segment
  dv.setUint32(4, 64, true); // offset 64
  out.set(body, 64);
  return out;
}

test('synthetic Echo DICOM parses accurately as multi-frame moving image', async () => {
  const bytes = generateSyntheticEchoDicom();
  const parsed = await parseDicomBuffer(bytes, 'ECHO_APICAL_4CH.dcm');

  assert.equal(parsed.contentType, DicomContentType.MOVING_IMAGE);
  assert.equal(parsed.metadata.modality, 'US');
  assert.equal(parsed.metadata.numberOfFrames, 28);
  assert.equal(parsed.metadata.cineRate, 20);
  assert.equal(parsed.metadata.columns, 320);
  assert.equal(parsed.metadata.rows, 240);
  assert.equal(parsed.metadata.patientName, 'WEBER^STEFAN');
  assert.ok(parsed.tags.length >= 12);

  const frame27 = await parsed.decodeFrame(27);
  assert.equal(frame27.width, 320);
  assert.equal(frame27.height, 240);
  assert.ok(frame27.samples && frame27.samples.length === 320 * 240);
});

test('encapsulated multi-frame JPEG Baseline (1.2.840.10008.1.2.4.50) ultrasound cine decodes cleanly', async () => {
  const width = 32;
  const height = 24;
  const jpegFrames: Uint8Array[] = [];

  for (let f = 0; f < 5; f++) {
    const rgba = new Uint8Array(width * height * 4);
    for (let p = 0; p < width * height; p++) {
      rgba[p * 4] = 40 + f * 35;
      rgba[p * 4 + 1] = 100;
      rgba[p * 4 + 2] = 180;
      rgba[p * 4 + 3] = 255;
    }
    const encoded = jpegJs.encode({data: rgba, width, height}, 90);
    jpegFrames.push(new Uint8Array(encoded.data));
  }

  const dcmBytes = buildEncapsulatedTestDicom({
    transferSyntaxUid: '1.2.840.10008.1.2.4.50',
    rows: height,
    cols: width,
    samplesPerPixel: 3,
    photometric: 'YBR_FULL_422',
    fragments: jpegFrames,
    numberOfFrames: 5,
  });

  const parsed = await parseDicomBuffer(dcmBytes, 'LISO7EJ4');
  assert.equal(parsed.contentType, DicomContentType.MOVING_IMAGE);
  assert.equal(parsed.metadata.numberOfFrames, 5);
  assert.equal(parsed.metadata.transferSyntaxUid, '1.2.840.10008.1.2.4.50');
  assert.equal(parsed.metadata.cineRate, 25);

  const f0 = await parsed.decodeFrame(0);
  const f4 = await parsed.decodeFrame(4);
  assert.ok(f0.rgba && f0.rgba.length === width * height * 4);
  assert.ok(f4.rgba && f4.rgba.length === width * height * 4);
  // Frame 4 should be distinctly brighter in red channel than frame 0
  assert.ok(f4.rgba[0] > f0.rgba[0] + 60, `Expected frame 4 red (${f4.rgba[0]}) >> frame 0 red (${f0.rgba[0]})`);
});

test('encapsulated multi-frame RLE Lossless (1.2.840.10008.1.2.5) cine decodes bit-exact', async () => {
  const width = 16;
  const height = 16;
  const rleFrames: Uint8Array[] = [];

  for (let f = 0; f < 3; f++) {
    const raw = new Uint8Array(width * height);
    for (let i = 0; i < raw.length; i++) raw[i] = (i + f * 50) & 0xff;
    rleFrames.push(encodeSimpleRle8(raw));
  }

  const dcmBytes = buildEncapsulatedTestDicom({
    transferSyntaxUid: '1.2.840.10008.1.2.5',
    rows: height,
    cols: width,
    samplesPerPixel: 1,
    photometric: 'MONOCHROME2',
    fragments: rleFrames,
    numberOfFrames: 3,
  });

  const parsed = await parseDicomBuffer(dcmBytes, 'RLE_CINE_TEST');
  assert.equal(parsed.contentType, DicomContentType.MOVING_IMAGE);
  assert.equal(parsed.metadata.numberOfFrames, 3);

  const f2 = await parsed.decodeFrame(2);
  assert.ok(f2.samples);
  assert.equal(f2.samples[0], 100);
  assert.equal(f2.samples[1], 101);
});

test('partial-parse recovery rescues DICOM with malformed trailing bytes after PixelData', async () => {
  const width = 16;
  const height = 16;
  const rgba = new Uint8Array(width * height * 4).fill(128);
  const encoded = jpegJs.encode({data: rgba, width, height}, 85);

  // Append invalid trailing bytes after Sequence Delimitation Item
  const trailingGarbage = new Uint8Array([0xfc, 0xff, 0xfc, 0xff, 0x4f, 0x42, 0x00, 0x00, 0xff, 0xff, 0x00, 0x00]);
  const dcmBytes = buildEncapsulatedTestDicom({
    transferSyntaxUid: '1.2.840.10008.1.2.4.50',
    rows: height,
    cols: width,
    samplesPerPixel: 3,
    photometric: 'YBR_FULL_422',
    fragments: [new Uint8Array(encoded.data), new Uint8Array(encoded.data)],
    numberOfFrames: 2,
    trailingGarbage,
  });

  const parsed = await parseDicomBuffer(dcmBytes, 'TRAILING_GARBAGE_US');
  assert.equal(parsed.contentType, DicomContentType.MOVING_IMAGE);
  assert.equal(parsed.metadata.numberOfFrames, 2);
});

test('synthetic 16-bit CT Thorax DICOM parses with Hounsfield rescale intercept and responds to window presets', async () => {
  const bytes = generateSyntheticCtThoraxDicom();
  const parsed = await parseDicomBuffer(bytes, 'THORAX_CT_SLICE.dcm');

  assert.equal(parsed.contentType, DicomContentType.SINGLE_IMAGE);
  assert.equal(parsed.metadata.modality, 'CT');
  assert.equal(parsed.metadata.bitsAllocated, 16);
  assert.equal(parsed.metadata.rescaleIntercept, -1024);
  assert.equal(parsed.metadata.studyDescription, 'CT Thorax KM venös');

  const lungWindow = getWindowPresetValues(
    WindowPreset.CT_LUNG,
    parsed.metadata,
    parsed.pixelMin,
    parsed.pixelMax
  );
  const boneWindow = getWindowPresetValues(
    WindowPreset.CT_BONE,
    parsed.metadata,
    parsed.pixelMin,
    parsed.pixelMax
  );

  assert.deepEqual(lungWindow, {center: -600, width: 1500});
  assert.deepEqual(boneWindow, {center: 400, width: 1800});

  const lungRgba = renderDecodedFrameToRgba(
    parsed.firstFrame,
    parsed.metadata,
    resolveFrameWindowParams(parsed, {...DEFAULT_CONVERSION_OPTIONS, windowPreset: WindowPreset.CT_LUNG})
  );
  const boneRgba = renderDecodedFrameToRgba(
    parsed.firstFrame,
    parsed.metadata,
    resolveFrameWindowParams(parsed, {...DEFAULT_CONVERSION_OPTIONS, windowPreset: WindowPreset.CT_BONE})
  );

  let diffCount = 0;
  for (let i = 0; i < lungRgba.length; i += 4) {
    if (Math.abs(lungRgba[i] - boneRgba[i]) > 20) diffCount++;
  }
  assert.ok(diffCount > 5000, `Expected significant pixel difference between CT Lung and CT Bone, got ${diffCount}`);
});

test('synthetic Brain MR stack parses as multi-frame cine', async () => {
  const bytes = generateSyntheticMrBrainDicom();
  const parsed = await parseDicomBuffer(bytes, 'NEURO_MR_AXIAL.dcm');
  assert.equal(parsed.contentType, DicomContentType.MOVING_IMAGE);
  assert.equal(parsed.metadata.modality, 'MR');
  assert.equal(parsed.metadata.numberOfFrames, 20);
  assert.equal(parsed.metadata.cineRate, 10);
});

test('deterministic anonymization replaces PHI consistently and computes age from study date', async () => {
  const bytes = generateSyntheticCtThoraxDicom();
  const parsed = await parseDicomBuffer(bytes, 'THORAX_CT_SLICE.dcm');

  const id1 = getAnonymizedPatientId(parsed.metadata);
  const id2 = getAnonymizedPatientId(parsed.metadata);
  assert.equal(id1, id2);
  assert.match(id1, /^ANON-[0-9A-F]{8}$/);

  const nameDe = getPlaceholderName(parsed.metadata, 'de');
  assert.ok(['Erika Musterfrau', 'Anna Beispiel'].includes(nameDe));

  // Born 1975-09-12, Study 2026-11-19 -> Age 51
  assert.equal(getAnonymizedBirthValue(parsed.metadata, 'de'), 'Alter 51');
  assert.equal(getAnonymizedBirthValue(parsed.metadata, 'en'), 'Age 51');

  const rawLines = buildOverlayLines(
    parsed.metadata,
    [OverlayField.PATIENT_NAME, OverlayField.PATIENT_ID, OverlayField.PATIENT_BIRTH_DATE],
    false,
    'de'
  );
  assert.ok(rawLines.some((l) => l.includes('SCHMIDT CLARA')));

  const anonLines = buildOverlayLines(
    parsed.metadata,
    [OverlayField.PATIENT_NAME, OverlayField.PATIENT_ID, OverlayField.PATIENT_BIRTH_DATE],
    true,
    'de'
  );
  assert.ok(!anonLines.some((l) => l.includes('SCHMIDT')));
  assert.ok(anonLines.some((l) => l.includes('ANON-')));
  assert.ok(anonLines.some((l) => l.includes('Alter 51')));

  const exportedMeta = getExportMetadataRecord(parsed.metadata, true, 'de');
  assert.equal(exportedMeta.patientId, id1);
  assert.equal(exportedMeta.institutionName, 'Anonymized');
});

test('export profiles configure anonymization and formats correctly', () => {
  const clinic = applyExportProfile(ExportProfile.CLINIC_STANDARD, DEFAULT_CONVERSION_OPTIONS);
  assert.equal(clinic.anonymizeOverlay, false);
  assert.ok(clinic.overlayFields.includes(OverlayField.PATIENT_NAME));

  const research = applyExportProfile(ExportProfile.RESEARCH, DEFAULT_CONVERSION_OPTIONS);
  assert.equal(research.anonymizeOverlay, true);
  assert.equal(research.anonymizeSidecars, true);
  assert.ok(research.videoFormats.includes('png_zip'));
});

test('queue helpers reorder, prioritize, reload failed items, and build CSV/JSON reports', () => {
  const items: QueueItem[] = [
    {id: 'a', fileName: 'A.dcm', fileSize: 100, status: 'queued', progress: 0, artifacts: [], blackoutRects: []},
    {id: 'b', fileName: 'B.dcm', fileSize: 200, status: 'failed', progress: 0, errorMessage: 'Corrupt', artifacts: [], blackoutRects: []},
    {id: 'c', fileName: 'C.dcm', fileSize: 300, status: 'done', progress: 100, artifacts: [], blackoutRects: []},
  ];

  const movedUp = moveQueueItem(items, 'c', 'up');
  assert.deepEqual(
    movedUp.map((i) => i.id),
    ['a', 'c', 'b']
  );

  const prioritized = prioritizeQueueItem(items, 'c');
  assert.deepEqual(
    prioritized.map((i) => i.id),
    ['c', 'a', 'b']
  );

  const reloaded = resetFailedQueueItems(items);
  assert.equal(reloaded[1].status, 'queued');
  assert.equal(reloaded[1].errorMessage, undefined);
  assert.equal(reloaded[2].status, 'done');

  const csv = recordToCsv({fileName: 'A,B.dcm', frames: 28, anonymized: true});
  assert.ok(csv.includes('"A,B.dcm",28,true'));

  const report = buildConversionReport(
    [
      {
        sourceFile: 'ECHO.dcm',
        contentType: DicomContentType.MOVING_IMAGE,
        modality: 'US',
        frameCount: 28,
        fps: 20,
        outputs: ['ECHO.mp4', 'ECHO.gif'],
        anonymized: true,
        blackoutRegionCount: 1,
      },
    ],
    [{sourceFile: 'BROKEN.dcm', message: 'Missing PixelData'}],
    DEFAULT_CONVERSION_OPTIONS
  );
  assert.equal(report.summary.total, 2);
  assert.equal(report.summary.successful, 1);
  assert.equal(report.summary.failed, 1);
  assert.equal(report.summary.movingImages, 1);
});
