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
  photometricInterpretation: string;
  rescaleSlope: number;
  rescaleIntercept: number;
  windowCenter: number | null;
  windowWidth: number | null;
  transferSyntaxUid: string;
}

export interface ParsedDicomFile {
  id: string;
  fileName: string;
  fileSize: number;
  contentType: DicomContentType;
  metadata: DicomMetadata;
  tags: DicomTagEntry[];
  /** Raw numeric frames (either Int16Array/Uint16Array/Uint8Array per frame) */
  frames: Array<Uint8Array | Uint16Array | Int16Array>;
  /** Optional pre-decoded RGBA frames for encapsulated JPEG/compressed DICOMs */
  rgbaFrames?: Uint8ClampedArray[];
  pixelMin: number;
  pixelMax: number;
  /** Original binary for re-download of demo DICOMs */
  rawBytes?: Uint8Array;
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

export type QueueStatus = 'queued' | 'processing' | 'done' | 'failed' | 'cancelled';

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
