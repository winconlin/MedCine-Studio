import {GIFEncoder, applyPalette, quantize} from 'gifenc';
import JSZip from 'jszip';
import {ArrayBufferTarget, Muxer} from 'mp4-muxer';
import {
  BlackoutRect,
  ConversionArtifact,
  ConversionOptions,
  ConversionReport,
  DicomContentType,
  Locale,
  ParsedDicomFile,
} from '../types/dicom';
import {getExportMetadataRecord} from './anonymizer';
import {drawDicomFrameToCanvas, getOutputDimensions} from './imageProcessing';
import {recordToCsv, sanitizeBaseName} from './queueHelpers';

function canvasToBlob(canvas: HTMLCanvasElement, mimeType: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error(`Canvas-Export (${mimeType}) fehlgeschlagen.`));
      },
      mimeType,
      quality
    );
  });
}

function makeEvenDimension(n: number): number {
  return n % 2 === 0 ? n : n + 1;
}

async function encodeGifFromDicom(
  dicom: ParsedDicomFile,
  options: ConversionOptions,
  blackoutRects: BlackoutRect[],
  fps: number,
  locale: Locale,
  onFrameProgress?: (ratio: number) => void
): Promise<Blob> {
  const {rows, columns} = dicom.metadata;
  const {width, height} = getOutputDimensions(rows, columns, options.rotation);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const scratch = document.createElement('canvas');
  const ctx = canvas.getContext('2d', {willReadFrequently: true});
  if (!ctx) throw new Error('2D-Kontext konnte nicht erstellt werden.');

  const gif = GIFEncoder();
  const delayMs = Math.max(20, Math.round(1000 / Math.max(1, fps)));
  const total = dicom.metadata.numberOfFrames;

  for (let i = 0; i < total; i++) {
    await drawDicomFrameToCanvas(canvas, dicom, i, options, blackoutRects, locale, scratch);
    const {data} = ctx.getImageData(0, 0, width, height);
    const palette = quantize(data, 128);
    const indexed = applyPalette(data, palette);
    gif.writeFrame(indexed, width, height, {palette, delay: delayMs});
    onFrameProgress?.((i + 1) / total);
    if (i % 6 === 0) {
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  gif.finish();
  return new Blob([new Uint8Array(gif.bytes())], {type: 'image/gif'});
}

async function encodeMp4WithWebCodecs(
  dicom: ParsedDicomFile,
  options: ConversionOptions,
  blackoutRects: BlackoutRect[],
  fps: number,
  locale: Locale,
  onFrameProgress?: (ratio: number) => void
): Promise<Blob | null> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
    return null;
  }

  const {rows, columns} = dicom.metadata;
  const rawDims = getOutputDimensions(rows, columns, options.rotation);
  const width = makeEvenDimension(rawDims.width);
  const height = makeEvenDimension(rawDims.height);

  const codecCandidates = [
    'avc1.42001f',
    'avc1.420028',
    'avc1.4d002a',
    'avc1.64002a',
    'avc1.640032',
    'avc1.42E01E',
  ];
  let selectedCodec: string | null = null;
  for (const codec of codecCandidates) {
    try {
      const support = await VideoEncoder.isConfigSupported({
        codec,
        width,
        height,
        bitrate: 2_200_000,
        framerate: fps,
      });
      if (support.supported) {
        selectedCodec = codec;
        break;
      }
    } catch {
      // try next codec
    }
  }

  if (!selectedCodec) return null;

  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: {
      codec: 'avc',
      width,
      height,
    },
    fastStart: 'in-memory',
  });

  let encodeError: Error | null = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      muxer.addVideoChunk(chunk, meta);
    },
    error: (err) => {
      encodeError = err instanceof Error ? err : new Error(String(err));
    },
  });

  encoder.configure({
    codec: selectedCodec,
    width,
    height,
    bitrate: 2_200_000,
    framerate: fps,
  });

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const scratch = document.createElement('canvas');
  const total = dicom.metadata.numberOfFrames;
  const frameDurationUs = Math.round(1_000_000 / Math.max(1, fps));

  try {
    for (let i = 0; i < total; i++) {
      if (encodeError) throw encodeError;
      while (encoder.encodeQueueSize > 8 && !encodeError) {
        await new Promise((r) => setTimeout(r, 8));
      }
      await drawDicomFrameToCanvas(canvas, dicom, i, options, blackoutRects, locale, scratch, true);
      const frame = new VideoFrame(canvas, {
        timestamp: i * frameDurationUs,
        duration: frameDurationUs,
      });
      encoder.encode(frame, {keyFrame: i % 15 === 0});
      frame.close();
      onFrameProgress?.((i + 1) / total);
      if (i % 4 === 0) await new Promise((r) => setTimeout(r, 0));
    }

    await encoder.flush();
    encoder.close();
    muxer.finalize();
    return new Blob([target.buffer], {type: 'video/mp4'});
  } catch {
    try {
      encoder.close();
    } catch {
      // ignore
    }
    return null;
  }
}

async function encodeWithMediaRecorder(
  dicom: ParsedDicomFile,
  options: ConversionOptions,
  blackoutRects: BlackoutRect[],
  fps: number,
  preferredMime: 'video/mp4' | 'video/webm',
  locale: Locale,
  onFrameProgress?: (ratio: number) => void
): Promise<{blob: Blob; ext: string; mimeType: string} | null> {
  if (typeof MediaRecorder === 'undefined') return null;

  const mimeCandidates =
    preferredMime === 'video/mp4'
      ? ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
      : ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'];

  const supportedMime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m));
  if (!supportedMime) return null;

  const {rows, columns} = dicom.metadata;
  const {width, height} = getOutputDimensions(rows, columns, options.rotation);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const scratch = document.createElement('canvas');

  const stream = canvas.captureStream(Math.max(1, Math.min(60, fps)));
  const chunks: BlobPart[] = [];
  const recorder = new MediaRecorder(stream, {
    mimeType: supportedMime,
    videoBitsPerSecond: 2_500_000,
  });

  const stopped = new Promise<Blob>((resolve, reject) => {
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };
    recorder.onerror = () => reject(new Error('MediaRecorder-Fehler bei der Video-Codierung.'));
    recorder.onstop = () => resolve(new Blob(chunks, {type: supportedMime.split(';')[0]}));
  });

  recorder.start();
  const total = dicom.metadata.numberOfFrames;
  const frameIntervalMs = Math.max(16, Math.round(1000 / Math.max(1, fps)));

  for (let i = 0; i < total; i++) {
    await drawDicomFrameToCanvas(canvas, dicom, i, options, blackoutRects, locale, scratch);
    onFrameProgress?.((i + 1) / total);
    await new Promise((r) => setTimeout(r, Math.min(frameIntervalMs, 45)));
  }

  recorder.stop();
  const blob = await stopped;
  stream.getTracks().forEach((t) => t.stop());

  const actualMime = supportedMime.split(';')[0];
  const ext = actualMime.includes('mp4') ? 'mp4' : 'webm';
  return {blob, ext, mimeType: actualMime};
}

async function encodePngSequenceZip(
  dicom: ParsedDicomFile,
  options: ConversionOptions,
  blackoutRects: BlackoutRect[],
  baseName: string,
  locale: Locale,
  onFrameProgress?: (ratio: number) => void
): Promise<Blob> {
  const zip = new JSZip();
  const {rows, columns} = dicom.metadata;
  const {width, height} = getOutputDimensions(rows, columns, options.rotation);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const scratch = document.createElement('canvas');
  const total = dicom.metadata.numberOfFrames;
  const padWidth = Math.max(3, String(total).length);

  for (let i = 0; i < total; i++) {
    await drawDicomFrameToCanvas(canvas, dicom, i, options, blackoutRects, locale, scratch);
    const pngBlob = await canvasToBlob(canvas, 'image/png');
    zip.file(`${baseName}_frame_${String(i + 1).padStart(padWidth, '0')}.png`, pngBlob);
    onFrameProgress?.((i + 1) / total);
    if (i % 6 === 0) await new Promise((r) => setTimeout(r, 0));
  }

  return zip.generateAsync({type: 'blob'});
}

function createArtifact(
  fileName: string,
  blob: Blob,
  kind: ConversionArtifact['kind']
): ConversionArtifact {
  return {
    fileName,
    mimeType: blob.type || 'application/octet-stream',
    size: blob.size,
    url: URL.createObjectURL(blob),
    blob,
    kind,
  };
}

export async function exportSingleDicom(
  dicom: ParsedDicomFile,
  options: ConversionOptions,
  itemBlackoutRects: BlackoutRect[],
  locale: Locale,
  onProgress?: (percent: number) => void
): Promise<ConversionArtifact[]> {
  const baseName = sanitizeBaseName(dicom.fileName);
  const mergedMasks = [...options.blackoutRects, ...itemBlackoutRects];
  const artifacts: ConversionArtifact[] = [];
  const effectiveFps = Math.max(1, options.fpsOverride ?? dicom.metadata.cineRate ?? 15);

  if (dicom.contentType === DicomContentType.SINGLE_IMAGE) {
    const {rows, columns} = dicom.metadata;
    const {width, height} = getOutputDimensions(rows, columns, options.rotation);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    await drawDicomFrameToCanvas(canvas, dicom, 0, options, mergedMasks, locale);

    const formats = options.imageFormats.length > 0 ? options.imageFormats : ['png'];
    for (let idx = 0; idx < formats.length; idx++) {
      const fmt = formats[idx];
      if (fmt === 'png') {
        const blob = await canvasToBlob(canvas, 'image/png');
        artifacts.push(createArtifact(`${baseName}.png`, blob, 'image'));
      } else if (fmt === 'jpg') {
        const blob = await canvasToBlob(canvas, 'image/jpeg', options.jpgQuality);
        artifacts.push(createArtifact(`${baseName}.jpg`, blob, 'image'));
      } else if (fmt === 'webp') {
        const blob = await canvasToBlob(canvas, 'image/webp', options.jpgQuality);
        artifacts.push(createArtifact(`${baseName}.webp`, blob, 'image'));
      }
      onProgress?.(Math.round(((idx + 1) / (formats.length + 1)) * 90));
    }
  } else if (dicom.rawVideoStream && !dicom.rawVideoStream.framesDecoded) {
    // Encapsulated MPEG-2 or H.264 stream where browser couldn't frame-decode: export lossless raw stream directly
    const rawCopy = new Uint8Array(dicom.rawVideoStream.bytes);
    const streamBlob = new Blob([rawCopy], {type: dicom.rawVideoStream.mimeType});
    artifacts.push(
      createArtifact(`${baseName}.${dicom.rawVideoStream.extension}`, streamBlob, 'video')
    );
    onProgress?.(85);
  } else {
    const formats = options.videoFormats.length > 0 ? options.videoFormats : ['mp4'];
    for (let idx = 0; idx < formats.length; idx++) {
      const fmt = formats[idx];
      const basePct = (idx / formats.length) * 85;
      const stepPct = 85 / formats.length;

      if (fmt === 'mp4') {
        const mp4Blob = await encodeMp4WithWebCodecs(
          dicom,
          options,
          mergedMasks,
          effectiveFps,
          locale,
          (r) => onProgress?.(Math.round(basePct + r * stepPct))
        );
        if (mp4Blob) {
          artifacts.push(createArtifact(`${baseName}.mp4`, mp4Blob, 'video'));
        } else {
          const fallback = await encodeWithMediaRecorder(
            dicom,
            options,
            mergedMasks,
            effectiveFps,
            'video/mp4',
            locale,
            (r) => onProgress?.(Math.round(basePct + r * stepPct))
          );
          if (fallback) {
            artifacts.push(createArtifact(`${baseName}.${fallback.ext}`, fallback.blob, 'video'));
          } else {
            // Ultimate universal fallback (works even in headless environments without video codecs)
            const gifBlob = await encodeGifFromDicom(
              dicom,
              options,
              mergedMasks,
              effectiveFps,
              locale,
              (r) => onProgress?.(Math.round(basePct + r * stepPct))
            );
            artifacts.push(createArtifact(`${baseName}.gif`, gifBlob, 'video'));
          }
        }
      } else if (fmt === 'webm') {
        const webmRes = await encodeWithMediaRecorder(
          dicom,
          options,
          mergedMasks,
          effectiveFps,
          'video/webm',
          locale,
          (r) => onProgress?.(Math.round(basePct + r * stepPct))
        );
        if (webmRes) {
          artifacts.push(createArtifact(`${baseName}.${webmRes.ext}`, webmRes.blob, 'video'));
        }
      } else if (fmt === 'gif') {
        const gifBlob = await encodeGifFromDicom(
          dicom,
          options,
          mergedMasks,
          effectiveFps,
          locale,
          (r) => onProgress?.(Math.round(basePct + r * stepPct))
        );
        artifacts.push(createArtifact(`${baseName}.gif`, gifBlob, 'video'));
      } else if (fmt === 'png_zip') {
        const zipBlob = await encodePngSequenceZip(
          dicom,
          options,
          mergedMasks,
          baseName,
          locale,
          (r) => onProgress?.(Math.round(basePct + r * stepPct))
        );
        artifacts.push(createArtifact(`${baseName}_frames.zip`, zipBlob, 'archive'));
      }
    }
  }

  if (options.exportSidecars) {
    const metaRecord = getExportMetadataRecord(dicom.metadata, options.anonymizeSidecars, locale);
    const fullRecord: Record<string, string | number | boolean | null> = {
      ...metaRecord,
      contentType: dicom.contentType,
      exportProfile: options.exportProfile,
      windowPreset: options.windowPreset,
      anonymizedOverlay: options.anonymizeOverlay,
      anonymizedSidecar: options.anonymizeSidecars,
      blackoutRegions: mergedMasks.length,
      outputs: artifacts.map((a) => a.fileName).join('|'),
    };

    const jsonBlob = new Blob([JSON.stringify(fullRecord, null, 2)], {type: 'application/json'});
    artifacts.push(createArtifact(`${baseName}.metadata.json`, jsonBlob, 'sidecar'));

    const csvBlob = new Blob([recordToCsv(fullRecord)], {type: 'text/csv;charset=utf-8'});
    artifacts.push(createArtifact(`${baseName}.metadata.csv`, csvBlob, 'sidecar'));
  }

  onProgress?.(100);
  return artifacts;
}

export async function packageBatchZip(
  allArtifacts: ConversionArtifact[],
  report: ConversionReport,
  reportFileName: string
): Promise<Blob> {
  const zip = new JSZip();
  const usedNames = new Set<string>();

  for (const art of allArtifacts) {
    let uniqueName = art.fileName;
    let counter = 2;
    while (usedNames.has(uniqueName)) {
      const dot = art.fileName.lastIndexOf('.');
      uniqueName =
        dot > 0
          ? `${art.fileName.slice(0, dot)}_${counter}${art.fileName.slice(dot)}`
          : `${art.fileName}_${counter}`;
      counter++;
    }
    usedNames.add(uniqueName);
    zip.file(uniqueName, art.blob);
  }

  zip.file(reportFileName, JSON.stringify(report, null, 2));
  return zip.generateAsync({type: 'blob'});
}

export function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
