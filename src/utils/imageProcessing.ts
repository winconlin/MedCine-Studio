import {
  BlackoutRect,
  ConversionOptions,
  DecodedFrame,
  DicomMetadata,
  Locale,
  ParsedDicomFile,
} from '../types/dicom';
import {buildOverlayLines, getWindowPresetValues} from './anonymizer';

export interface FrameWindowParams {
  center: number;
  width: number;
  clipLimit: number;
  gamma: number;
  invert: boolean;
}

export function resolveFrameWindowParams(
  dicom: ParsedDicomFile,
  options: ConversionOptions
): FrameWindowParams {
  const presetValues = getWindowPresetValues(
    options.windowPreset,
    dicom.metadata,
    dicom.pixelMin,
    dicom.pixelMax
  );
  return {
    center: options.windowCenterOverride ?? presetValues.center,
    width: Math.max(1, options.windowWidthOverride ?? presetValues.width),
    clipLimit: options.clipLimit,
    gamma: options.gamma,
    invert: options.invert,
  };
}

/**
 * Pure DecodedFrame-to-RGBA windowing & contrast pipeline.
 * Supports 8/12/16-bit signed/unsigned grayscale, MONOCHROME1/2, RGB/YBR/JPEG RGBA,
 * RescaleSlope/Intercept, Window Level/Width, local contrast boost (clipLimit), and gamma.
 */
export function renderDecodedFrameToRgba(
  frame: DecodedFrame,
  metadata: DicomMetadata,
  params: FrameWindowParams
): Uint8ClampedArray {
  const width = frame.width || metadata.columns;
  const height = frame.height || metadata.rows;
  const totalPixels = width * height;
  const contrastFactor = 1 + (params.clipLimit - 1) * 0.45;
  const invGamma = 1 / Math.max(0.2, params.gamma);

  // Pre-decoded color frames (JPEG Baseline/Lossless/J2K RGB/YBR, uncompressed RGB/YBR, RLE Color)
  if (frame.rgba) {
    const src = frame.rgba;
    // Fast path when no color/contrast adjustments are needed
    if (contrastFactor === 1 && params.gamma === 1 && !params.invert) {
      return src;
    }
    const out = new Uint8ClampedArray(src.length);
    for (let i = 0; i < src.length; i += 4) {
      for (let c = 0; c < 3; c++) {
        let norm = src[i + c] / 255;
        if (contrastFactor !== 1) {
          norm = (norm - 0.5) * contrastFactor + 0.5;
          if (norm < 0) norm = 0;
          else if (norm > 1) norm = 1;
        }
        if (params.gamma !== 1) norm = Math.pow(norm, invGamma);
        if (params.invert) norm = 1 - norm;
        out[i + c] = Math.round(norm * 255);
      }
      out[i + 3] = 255;
    }
    return out;
  }

  const raw = frame.samples;
  const rgba = new Uint8ClampedArray(totalPixels * 4);
  if (!raw) return rgba;

  const isMonochrome1 = metadata.photometricInterpretation.toUpperCase() === 'MONOCHROME1';
  const effectiveInvert = isMonochrome1 ? !params.invert : params.invert;
  const {rescaleSlope, rescaleIntercept} = metadata;

  const low = params.center - params.width / 2;
  const invWidth = 1 / Math.max(1, params.width);
  const pixelCount = Math.min(totalPixels, raw.length);

  for (let i = 0; i < pixelCount; i++) {
    const hu = raw[i] * rescaleSlope + rescaleIntercept;
    let norm = (hu - low) * invWidth;
    if (norm < 0) norm = 0;
    else if (norm > 1) norm = 1;

    if (contrastFactor !== 1) {
      norm = (norm - 0.5) * contrastFactor + 0.5;
      if (norm < 0) norm = 0;
      else if (norm > 1) norm = 1;
    }

    if (params.gamma !== 1) {
      norm = Math.pow(norm, invGamma);
    }

    if (effectiveInvert) {
      norm = 1 - norm;
    }

    const byte = Math.round(norm * 255);
    const dst = i * 4;
    rgba[dst] = byte;
    rgba[dst + 1] = byte;
    rgba[dst + 2] = byte;
    rgba[dst + 3] = 255;
  }

  return rgba;
}

export function getOutputDimensions(
  rows: number,
  columns: number,
  rotation: 0 | 90 | 180 | 270
): {width: number; height: number} {
  if (rotation === 90 || rotation === 270) {
    return {width: rows, height: columns};
  }
  return {width: columns, height: rows};
}

/**
 * Synchronously renders a pre-decoded DICOM frame onto a 2D canvas with:
 * - Windowing + contrast + gamma + invert
 * - Rotation & horizontal flip
 * - Burned-in PHI blackout rectangles (drawn in image coordinate space)
 * - Configurable DICOM metadata overlay with high-contrast scrim
 * Set preserveCanvasDimensions=true when encoding H.264 MP4 with padded even dimensions.
 */
export function drawDecodedFrameToCanvas(
  canvas: HTMLCanvasElement,
  dicom: ParsedDicomFile,
  frame: DecodedFrame,
  options: ConversionOptions,
  blackoutRects: BlackoutRect[],
  locale: Locale = 'de',
  scratchCanvas?: HTMLCanvasElement,
  preserveCanvasDimensions = false
): void {
  const srcW = frame.width || dicom.metadata.columns;
  const srcH = frame.height || dicom.metadata.rows;
  const {width: naturalW, height: naturalH} = getOutputDimensions(srcH, srcW, options.rotation);

  if (!preserveCanvasDimensions && (canvas.width !== naturalW || canvas.height !== naturalH)) {
    canvas.width = naturalW;
    canvas.height = naturalH;
  }

  const outW = canvas.width || naturalW;
  const outH = canvas.height || naturalH;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const params = resolveFrameWindowParams(dicom, options);
  const rgba = renderDecodedFrameToRgba(frame, dicom.metadata, params);

  const srcCanvas = scratchCanvas ?? document.createElement('canvas');
  if (srcCanvas.width !== srcW || srcCanvas.height !== srcH) {
    srcCanvas.width = srcW;
    srcCanvas.height = srcH;
  }
  const srcCtx = srcCanvas.getContext('2d');
  if (!srcCtx) return;

  const expectedLen = srcW * srcH * 4;
  const pixelBuf =
    rgba.length === expectedLen
      ? new Uint8ClampedArray(rgba)
      : new Uint8ClampedArray(expectedLen);
  if (rgba.length !== expectedLen) {
    pixelBuf.set(rgba.subarray(0, Math.min(rgba.length, expectedLen)));
  }

  const imgData = new ImageData(pixelBuf, srcW, srcH);
  srcCtx.putImageData(imgData, 0, 0);

  // Draw base image with rotation & flip
  ctx.save();
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, outW, outH);
  ctx.translate(outW / 2, outH / 2);
  ctx.rotate((options.rotation * Math.PI) / 180);
  if (options.flipHorizontal) {
    ctx.scale(-1, 1);
  }
  ctx.drawImage(srcCanvas, -srcW / 2, -srcH / 2);
  ctx.restore();

  // Apply PHI Blackout / Pixel-Schwärzung regions in output viewport coordinates
  for (const rect of blackoutRects) {
    const rx = Math.round(rect.x * outW);
    const ry = Math.round(rect.y * outH);
    const rw = Math.round(rect.width * outW);
    const rh = Math.round(rect.height * outH);
    ctx.fillStyle = '#000000';
    ctx.fillRect(rx, ry, rw, rh);
  }

  // Draw optional metadata overlay with measured scrim for WCAG legibility
  const lines = buildOverlayLines(
    dicom.metadata,
    options.overlayFields,
    options.anonymizeOverlay,
    locale
  );

  if (lines.length > 0) {
    const scaleRatio = Math.max(0.75, Math.min(1.6, Math.min(outW, outH) / 420));
    const fontSize = Math.max(10, Math.round(options.overlayFontSize * scaleRatio));
    const lineHeight = Math.round(fontSize * 1.38);
    const padX = Math.round(fontSize * 0.7);
    const padY = Math.round(fontSize * 0.55);
    const margin = Math.round(Math.max(8, Math.min(outW, outH) * 0.025));

    ctx.save();
    ctx.font = `500 ${fontSize}px "IBM Plex Mono", ui-monospace, monospace`;
    let maxTextWidth = 0;
    for (const line of lines) {
      const m = ctx.measureText(line);
      if (m.width > maxTextWidth) maxTextWidth = m.width;
    }

    const boxW = Math.min(outW - margin * 2, maxTextWidth + padX * 2);
    const boxH = lines.length * lineHeight + padY * 2;

    let boxX = margin;
    let boxY = margin;
    if (options.overlayPosition === 'top-right' || options.overlayPosition === 'bottom-right') {
      boxX = Math.max(margin, outW - boxW - margin);
    }
    if (options.overlayPosition === 'bottom-left' || options.overlayPosition === 'bottom-right') {
      boxY = Math.max(margin, outH - boxH - margin);
    }

    ctx.fillStyle = 'rgba(7, 10, 16, 0.74)';
    ctx.fillRect(boxX, boxY, boxW, boxH);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
    ctx.lineWidth = 1;
    ctx.strokeRect(boxX + 0.5, boxY + 0.5, boxW - 1, boxH - 1);

    ctx.fillStyle = '#F1F5F9';
    ctx.textBaseline = 'top';
    lines.forEach((line, idx) => {
      ctx.fillText(line, boxX + padX, boxY + padY + idx * lineHeight, boxW - padX * 2);
    });
    ctx.restore();
  }
}

/**
 * Async helper: decodes a DICOM frame on-demand (uncompressed, JPEG, Lossless, J2K, RLE)
 * and renders it onto the target 2D canvas.
 */
export async function drawDicomFrameToCanvas(
  canvas: HTMLCanvasElement,
  dicom: ParsedDicomFile,
  frameIndex: number,
  options: ConversionOptions,
  blackoutRects: BlackoutRect[],
  locale: Locale = 'de',
  scratchCanvas?: HTMLCanvasElement,
  preserveCanvasDimensions = false
): Promise<void> {
  const frame = await dicom.decodeFrame(frameIndex);
  drawDecodedFrameToCanvas(
    canvas,
    dicom,
    frame,
    options,
    blackoutRects,
    locale,
    scratchCanvas,
    preserveCanvasDimensions
  );
}

export function getDisplayMetadataSummary(metadata: DicomMetadata, locale: Locale): string {
  const modality = metadata.modality || 'OT';
  const dims = `${metadata.columns}×${metadata.rows}`;
  if (metadata.numberOfFrames > 1) {
    const fps = metadata.cineRate ? `${Number(metadata.cineRate.toFixed(1))} FPS` : '15 FPS';
    return `${modality} · ${dims} · ${metadata.numberOfFrames} ${
      locale === 'de' ? 'Frames' : 'Frames'
    } · ${fps}`;
  }
  return `${modality} · ${dims} · ${locale === 'de' ? 'Einzelbild' : 'Single Image'}`;
}
