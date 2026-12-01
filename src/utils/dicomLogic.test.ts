import test from 'node:test';
import assert from 'node:assert/strict';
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
import {renderRawFrameToRgba, resolveFrameWindowParams} from './imageProcessing';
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

test('synthetic Echo DICOM parses accurately as multi-frame moving image', async () => {
  const bytes = generateSyntheticEchoDicom();
  const parsed = await parseDicomBuffer(bytes, 'ECHO_APICAL_4CH.dcm');

  assert.equal(parsed.contentType, DicomContentType.MOVING_IMAGE);
  assert.equal(parsed.metadata.modality, 'US');
  assert.equal(parsed.metadata.numberOfFrames, 28);
  assert.equal(parsed.metadata.cineRate, 20);
  assert.equal(parsed.metadata.columns, 320);
  assert.equal(parsed.metadata.rows, 240);
  assert.equal(parsed.frames.length, 28);
  assert.equal(parsed.metadata.patientName, 'WEBER^STEFAN');
  assert.ok(parsed.tags.length >= 12);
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

  const lungRgba = renderRawFrameToRgba(parsed, 0, {
    ...resolveFrameWindowParams(parsed, {...DEFAULT_CONVERSION_OPTIONS, windowPreset: WindowPreset.CT_LUNG}),
  });
  const boneRgba = renderRawFrameToRgba(parsed, 0, {
    ...resolveFrameWindowParams(parsed, {...DEFAULT_CONVERSION_OPTIONS, windowPreset: WindowPreset.CT_BONE}),
  });

  // Lung window and Bone window should produce visibly different pixel luminance distributions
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
