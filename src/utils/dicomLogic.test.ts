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
import {formatDiagnosticForClipboard} from './dicomDiagnostics';
import {DicomParseError, parseDicomBuffer} from './dicomParser';
import {demuxMpegTransportStream, parseH264Stream} from './dicomVideoCodecs';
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

test('unsupported transfer syntax (HEVC/H.265) reports PHI-free technical diagnostic report', async () => {
  const fakeHevc = new Uint8Array([0x00, 0x00, 0x00, 0x01, 0x40, 0x01, 0x0c, 0x01]);
  const dcmBytes = buildEncapsulatedTestDicom({
    transferSyntaxUid: '1.2.840.10008.1.2.4.107',
    rows: 64,
    cols: 64,
    samplesPerPixel: 3,
    photometric: 'YBR_PARTIAL_420',
    fragments: [fakeHevc],
    numberOfFrames: 30,
  });

  await assert.rejects(
    async () => parseDicomBuffer(dcmBytes, 'LISO7EJ5'),
    (err: unknown) => {
      assert.ok(err instanceof DicomParseError, 'Expected DicomParseError');
      assert.equal(err.isNonImage, false);
      assert.equal(err.diagnostic.transferSyntaxUid, '1.2.840.10008.1.2.4.107');
      assert.equal(err.diagnostic.columns, 64);
      assert.equal(err.diagnostic.rows, 64);
      const clipboard = formatDiagnosticForClipboard(err.diagnostic);
      assert.ok(clipboard.includes('1.2.840.10008.1.2.4.107'));
      assert.ok(clipboard.includes('HEVC / H.265'));
      return true;
    }
  );
});

test('encapsulated multi-frame JPEG-LS Lossless (1.2.840.10008.1.2.4.80) decodes bit-exact via CharLS', async () => {
  const charlsMod = await import('@cornerstonejs/codec-charls');
  const factory = (charlsMod.default ?? charlsMod) as unknown as () => Promise<{
    JpegLSEncoder: new () => {
      getDecodedBuffer: (info: {
        width: number;
        height: number;
        bitsPerSample: number;
        componentCount: number;
      }) => Uint8Array;
      encode: () => void;
      getEncodedBuffer: () => Uint8Array;
      delete: () => void;
    };
  }>;
  const charls = await factory();

  const width = 16;
  const height = 16;
  const jlsFrames: Uint8Array[] = [];

  for (let f = 0; f < 3; f++) {
    const encoder = new charls.JpegLSEncoder();
    const buf = encoder.getDecodedBuffer({
      width,
      height,
      bitsPerSample: 8,
      componentCount: 1,
    });
    for (let i = 0; i < width * height; i++) {
      buf[i] = (i + f * 40) & 0xff;
    }
    encoder.encode();
    jlsFrames.push(new Uint8Array(encoder.getEncodedBuffer()));
    encoder.delete();
  }

  const dcmBytes = buildEncapsulatedTestDicom({
    transferSyntaxUid: '1.2.840.10008.1.2.4.80',
    rows: height,
    cols: width,
    samplesPerPixel: 1,
    photometric: 'MONOCHROME2',
    fragments: jlsFrames,
    numberOfFrames: 3,
  });

  const parsed = await parseDicomBuffer(dcmBytes, 'JLS_CINE_TEST');
  assert.equal(parsed.contentType, DicomContentType.MOVING_IMAGE);
  assert.equal(parsed.metadata.numberOfFrames, 3);
  assert.equal(parsed.metadata.transferSyntaxUid, '1.2.840.10008.1.2.4.80');
  assert.equal(parsed.diagnostic?.pixelHex?.detectedSignature, 'JPEG-LS (SOI FF D8 + SOF55 FF F7)');

  const f2 = await parsed.decodeFrame(2);
  assert.ok(f2.samples);
  assert.equal(f2.samples[0], 80);
  assert.equal(f2.samples[5], 85);
});

test('encapsulated H.264 (1.2.840.10008.1.2.4.102) & MPEG-TS demuxing extract SPS codec and raw stream', async () => {
  // Construct synthetic H.264 Annex B stream: SPS (High Profile 0x64, compat 0x00, level 0x28 = 4.0) + PPS + IDR + P-slice
  const annexB = new Uint8Array([
    0x00, 0x00, 0x00, 0x01, 0x67, 0x64, 0x00, 0x28, 0xac, 0xd9, // SPS
    0x00, 0x00, 0x00, 0x01, 0x68, 0xee, 0x3c, 0x80, // PPS
    0x00, 0x00, 0x00, 0x01, 0x65, 0x88, 0x84, 0x00, 0x11, // IDR keyframe
    0x00, 0x00, 0x00, 0x01, 0x41, 0x9a, 0x22, 0x33, // Delta frame
  ]);

  const h264Parsed = parseH264Stream(annexB);
  assert.equal(h264Parsed.codecString, 'avc1.640028');
  assert.equal(h264Parsed.accessUnits.length, 2);
  assert.equal(h264Parsed.accessUnits[0].isKey, true);
  assert.equal(h264Parsed.accessUnits[1].isKey, false);

  // Wrap Annex B inside two 188-byte MPEG-TS packets with PES video header (00 00 01 E0)
  const ts = new Uint8Array(188 * 2);
  ts[0] = 0x47;
  ts[1] = 0x41; // PUSI=1, PID=0x0100
  ts[2] = 0x00;
  ts[3] = 0x10; // Payload only
  // PES header at offset 4: 00 00 01 E0 00 00 80 00 00 (9 bytes)
  ts.set([0x00, 0x00, 0x01, 0xe0, 0x00, 0x00, 0x80, 0x00, 0x00], 4);
  ts.set(annexB, 13);
  // Second TS packet (sync byte + null PID 0x1FFF)
  ts[188] = 0x47;
  ts[189] = 0x1f;
  ts[190] = 0xff;
  ts[191] = 0x10;

  const demuxed = demuxMpegTransportStream(ts);
  assert.ok(demuxed && demuxed.byteLength >= annexB.byteLength);
  assert.equal(demuxed[0], 0x00);
  assert.equal(demuxed[3], 0x01);
  assert.equal(demuxed[4], 0x67);

  const dcmBytes = buildEncapsulatedTestDicom({
    transferSyntaxUid: '1.2.840.10008.1.2.4.102',
    rows: 480,
    cols: 640,
    samplesPerPixel: 3,
    photometric: 'YBR_PARTIAL_420',
    fragments: [annexB],
    numberOfFrames: 2,
  });

  const parsed = await parseDicomBuffer(dcmBytes, 'H264_CLIP');
  assert.equal(parsed.contentType, DicomContentType.MOVING_IMAGE);
  assert.ok(parsed.rawVideoStream);
  assert.equal(parsed.rawVideoStream.extension, 'h264');
  assert.ok(parsed.rawVideoStream.bytes.byteLength >= annexB.byteLength);
});

test('encapsulated MPEG-2 (1.2.840.10008.1.2.4.100) parses sequence header dimensions, fps, and raw .mpg stream', async () => {
  // MPEG-2 Sequence Header (00 00 01 B3): 720x576, frame_rate_code=3 (25 fps) + 3 Picture Start Codes (00 00 01 00)
  // width=720 (0x2D0), height=576 (0x240) -> b4=0x2D, b5=0x02, b6=0x40, b7=0x13 (aspect=1, fps=3)
  const mpeg2 = new Uint8Array([
    0x00, 0x00, 0x01, 0xb3, 0x2d, 0x02, 0x40, 0x13, 0xff, 0xff, 0xe0, 0x18,
    0x00, 0x00, 0x01, 0x00, 0x00, 0x08,
    0x00, 0x00, 0x01, 0x00, 0x00, 0x10,
    0x00, 0x00, 0x01, 0x00, 0x00, 0x18,
  ]);

  const dcmBytes = buildEncapsulatedTestDicom({
    transferSyntaxUid: '1.2.840.10008.1.2.4.100',
    rows: 0,
    cols: 0,
    samplesPerPixel: 3,
    photometric: 'YBR_PARTIAL_420',
    fragments: [mpeg2],
    numberOfFrames: 1,
  });

  const parsed = await parseDicomBuffer(dcmBytes, 'MPEG2_CLIP');
  assert.equal(parsed.contentType, DicomContentType.MOVING_IMAGE);
  assert.equal(parsed.metadata.columns, 720);
  assert.equal(parsed.metadata.rows, 576);
  assert.equal(parsed.metadata.cineRate, 25);
  assert.equal(parsed.metadata.numberOfFrames, 3);
  assert.ok(parsed.rawVideoStream);
  assert.equal(parsed.rawVideoStream.extension, 'mpg');
});

test('non-image DICOM Structured Report (SR) is classified as skipped non-image instead of fatal error', async () => {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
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
  const writeTag = (g: number, e: number, vr: string, val: string) => {
    let raw = enc.encode(val);
    if (raw.length % 2 !== 0) {
      const p = new Uint8Array(raw.length + 1);
      p.set(raw);
      p[raw.length] = vr === 'UI' ? 0x00 : 0x20;
      raw = p;
    }
    chunks.push(u16(g), u16(e), enc.encode(vr), u16(raw.length), raw);
  };

  chunks.push(new Uint8Array(128), enc.encode('DICM'));
  const tsVal = '1.2.840.10008.1.2.1\0';
  const metaLen = 8 + tsVal.length;
  chunks.push(u16(0x0002), u16(0x0000), enc.encode('UL'), u16(4), u32(metaLen));
  chunks.push(u16(0x0002), u16(0x0010), enc.encode('UI'), u16(tsVal.length), enc.encode(tsVal));
  writeTag(0x0008, 0x0016, 'UI', '1.2.840.10008.5.1.4.1.1.88.11'); // Basic Text SR
  writeTag(0x0008, 0x0060, 'CS', 'SR');

  const total = chunks.reduce((s, c) => s + c.length, 0);
  const bytes = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    bytes.set(c, pos);
    pos += c.length;
  }

  await assert.rejects(
    async () => parseDicomBuffer(bytes, 'REPORT_SR'),
    (err: unknown) => {
      assert.ok(err instanceof DicomParseError);
      assert.equal(err.isNonImage, true);
      assert.equal(err.diagnostic.classification, 'non_image_dicom');
      assert.equal(err.diagnostic.modality, 'SR');
      return true;
    }
  );
});

test('diagnostic report masks patient PHI bytes in hex preview and clipboard output', async () => {
  const bytes = generateSyntheticEchoDicom();
  const parsed = await parseDicomBuffer(bytes, 'ECHO_PHI_CHECK.dcm');
  assert.ok(parsed.diagnostic);

  const anyMaskedRow = parsed.diagnostic.headerHex.rows.some(
    (row) => row.hasMaskedPhi && row.hexCells.includes('••')
  );
  assert.equal(anyMaskedRow, true, 'Expected at least one PHI-masked hex row in headerHex');

  const combinedAscii = parsed.diagnostic.headerHex.rows.map((r) => r.asciiText).join('');
  assert.equal(combinedAscii.includes('WEBER'), false, 'Patient name must not appear in headerHex ASCII');
  assert.equal(combinedAscii.includes('STEFAN'), false, 'Patient name must not appear in headerHex ASCII');

  const clipboardText = formatDiagnosticForClipboard(parsed.diagnostic);
  assert.equal(clipboardText.includes('WEBER'), false, 'Patient name must not leak to clipboard');
});
