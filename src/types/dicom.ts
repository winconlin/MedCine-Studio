export enum DicomContentType {
  SINGLE_IMAGE = 'single_image',
  MOVING_IMAGE = 'moving_image',
}

export enum WindowPreset {
  AUTO = 'Auto',
  CT_SOFT_TISSUE = 'CT Soft Tissue',
  CT_LUNG = 'CT Lung',
  CT_BONE = 'CT Bone',
  MR_BRAIN = 'MR Brain',
  US_GENERAL = 'US General',
  CUSTOM = 'Custom',
}

export enum ExportProfile {
  CLINIC_STANDARD = 'Clinic Standard',
  RESEARCH = 'Research',
  ANONYMIZED = 'Anonymized',
  CUSTOM = 'Custom',
}

export enum OverlayField {
  PATIENT_NAME = 'patient_name',
  PATIENT_ID = 'patient_id',
  PATIENT_BIRTH_DATE = 'patient_birth_date',
  PATIENT_SEX = 'patient_sex',
  MODALITY = 'modality',
  STUDY_DATE = 'study_date',
  STUDY_TIME = 'study_time',
  STUDY_ID = 'study_id',
  INSTITUTION_NAME = 'institution_name',
  MANUFACTURER = 'manufacturer',
  NUMBER_OF_FRAMES = 'number_of_frames',
  FPS = 'fps',
}

export type OverlayPosition = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
export type ImageExportFormat = 'png' | 'jpg' | 'webp';
export type VideoExportFormat = 'mp4' | 'webm' | 'gif' | 'png_zip';
export type Locale = 'de' | 'en';

export interface BlackoutRect {
  id: string;
  /** Normalized 0..1 relative to image width/height */
  x: number;
  y: number;
  width: number;
  height: number;
  label: string;
}

export interface DicomTagEntry {
  tag: string;
  vr: string;
  name: string;
  value: string;
  overlayField?: OverlayField;
  isPhi: boolean;
}

export type DicomFileClassification = 'image' | 'video' | 'non_image_dicom' | 'invalid';

export interface DicomHexRow {
  offsetHex: string;
  hexCells: string[];
  asciiText: string;
  hasMaskedPhi: boolean;
}

export interface DicomHexBlock {
  labelDe: string;
  labelEn: string;
  startOffset: number;
  byteCount: number;
  rows: DicomHexRow[];
  detectedSignature: string | null;
}

export interface DicomDiagnosticReport {
  fileName: string;
  fileSize: number;
  classification: DicomFileClassification;
  nonImageReasonDe?: string;
  nonImageReasonEn?: string;
  hasDicmPreamble: boolean;
  transferSyntaxUid: string | null;
  transferSyntaxName: string | null;
  sopClassUid: string | null;
  modality: string | null;
  photometricInterpretation: string | null;
  rows: number | null;
  columns: number | null;
  bitsAllocated: number | null;
  samplesPerPixel: number | null;
  numberOfFrames: number | null;
  hasPixelData: boolean;
  encapsulatedPixelData: boolean;
  fragmentCount: number;
  basicOffsetTableLength: number;
  pixelDataOffset: number | null;
  pixelDataLength: number | null;
  errorDetail?: string;
  headerHex: DicomHexBlock;
  pixelHex: DicomHexBlock | null;
}

export interface RawVideoStream {
  bytes: Uint8Array;
  extension: 'mp4' | 'h264' | 'mpg';
  mimeType: string;
  codecLabel: string;
  framesDecoded?: boolean;
}

export interface DicomMetadata {
  fileName: string;
  relativePath: string;
  modality: string;
  patientId: string;
  patientName: string;
  patientBirthDate: string;
  patientSex: string;
  studyId: string;
  studyDescription: string;
  seriesDescription: string;
  studyDate: string;
  studyTime: string;
  institutionName: string;
  manufacturer: string;
  numberOfFrames: number;
  cineRate: number;
  rows: number;
  columns: number;
  bitsAllocated: number;
  bitsStored: number;
  pixelRepresentation: number;
  samplesPerPixel: number;
  planarConfiguration: number;
  photometricInterpretation: string;
  rescaleSlope: number;
  rescaleIntercept: number;
  windowCenter: number | null;
  windowWidth: number | null;
  transferSyntaxUid: string;
  transferSyntaxName: string;
}

export interface DecodedFrame {
  /** Grayscale or interleaved RGB samples when raw numeric */
  samples?: Uint8Array | Uint16Array | Int16Array;
  /** Pre-converted RGBA pixels (e.g. from JPEG Baseline, YBR, or VideoDecoder) */
  rgba?: Uint8ClampedArray;
  width: number;
  height: number;
  samplesPerPixel: number;
}

export interface ParsedDicomFile {
  id: string;
  fileName: string;
  fileSize: number;
  contentType: DicomContentType;
  metadata: DicomMetadata;
  tags: DicomTagEntry[];
  /** Lazy on-demand frame decoder with bounded caching for large multi-frame cine files */
  decodeFrame: (frameIndex: number) => Promise<DecodedFrame>;
  /** Synchronously cached first frame for instant render & unit tests */
  firstFrame: DecodedFrame;
  pixelMin: number;
  pixelMax: number;
  /** Optional raw binary for re-download of demo DICOMs */
  rawBytes?: Uint8Array;
  /** Optional raw elementary/container stream for encapsulated H.264 / MPEG-2 DICOMs */
  rawVideoStream?: RawVideoStream;
  /** PHI-free technical structure & hex diagnostics */
  diagnostic?: DicomDiagnosticReport;
}

export interface DicomDirSeries {
  id: string;
  studyInstanceUid: string;
  seriesInstanceUid: string;
  studyDescription: string;
  seriesDescription: string;
  modality: string;
  filePaths: string[];
}

export interface ConversionOptions {
  exportProfile: ExportProfile;
  windowPreset: WindowPreset;
  windowCenterOverride: number | null;
  windowWidthOverride: number | null;
  clipLimit: number;
  gamma: number;
  invert: boolean;
  rotation: 0 | 90 | 180 | 270;
  flipHorizontal: boolean;
  fpsOverride: number | null;
  overlayFields: OverlayField[];
  overlayPosition: OverlayPosition;
  overlayFontSize: number;
  anonymizeOverlay: boolean;
  anonymizeSidecars: boolean;
  exportSidecars: boolean;
  imageFormats: ImageExportFormat[];
  videoFormats: VideoExportFormat[];
  jpgQuality: number;
  blackoutRects: BlackoutRect[];
}

export type QueueStatus = 'queued' | 'processing' | 'done' | 'failed' | 'cancelled' | 'skipped';

export interface ConversionArtifact {
  fileName: string;
  mimeType: string;
  size: number;
  url: string;
  blob: Blob;
  kind: 'image' | 'video' | 'sidecar' | 'archive';
}

export interface QueueItem {
  id: string;
  fileName: string;
  fileSize: number;
  status: QueueStatus;
  progress: number;
  errorMessage?: string;
  parsed?: ParsedDicomFile;
  sourceFile?: File;
  diagnostic?: DicomDiagnosticReport;
  artifacts: ConversionArtifact[];
  /** Optional per-file blackout masks merged with global masks */
  blackoutRects: BlackoutRect[];
}

export interface ConversionReportEntry {
  sourceFile: string;
  contentType: DicomContentType;
  modality: string;
  frameCount: number;
  fps: number | null;
  outputs: string[];
  anonymized: boolean;
  blackoutRegionCount: number;
}

export interface ConversionReport {
  createdAt: string;
  generator: string;
  summary: {
    total: number;
    successful: number;
    failed: number;
    movingImages: number;
    singleImages: number;
  };
  options: {
    exportProfile: ExportProfile;
    windowPreset: WindowPreset;
    clipLimit: number;
    fpsOverride: number | null;
    exportSidecars: boolean;
    overlayFields: OverlayField[];
    anonymizeOverlay: boolean;
    anonymizeSidecars: boolean;
    imageFormats: ImageExportFormat[];
    videoFormats: VideoExportFormat[];
  };
  results: ConversionReportEntry[];
  failures: Array<{
    sourceFile: string;
    message: string;
  }>;
}
