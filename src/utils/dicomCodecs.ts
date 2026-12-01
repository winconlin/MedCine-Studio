import type {CharLSDecodeModule} from '@cornerstonejs/codec-charls/decode';
import dicomParser from 'dicom-parser';
import jpegJs from 'jpeg-js';
import {Decoder as JpegLosslessDecoder} from 'jpeg-lossless-decoder-js';
import {JpxImage} from 'jpeg2000';
import {DecodedFrame, DicomMetadata} from '../types/dicom';

export const TRANSFER_SYNTAX_NAMES: Record<string, string> = {
  '1.2.840.10008.1.2': 'Implicit VR Little Endian',
  '1.2.840.10008.1.2.1': 'Explicit VR Little Endian',
  '1.2.840.10008.1.2.1.99': 'Deflated Explicit VR Little Endian',
  '1.2.840.10008.1.2.2': 'Explicit VR Big Endian',
  '1.2.840.10008.1.2.4.50': 'JPEG Baseline (Process 1)',
  '1.2.840.10008.1.2.4.51': 'JPEG Extended (Process 2 & 4)',
  '1.2.840.10008.1.2.4.57': 'JPEG Lossless (Process 14)',
  '1.2.840.10008.1.2.4.70': 'JPEG Lossless SV1 (Process 14)',
  '1.2.840.10008.1.2.4.80': 'JPEG-LS Lossless',
  '1.2.840.10008.1.2.4.81': 'JPEG-LS Near-Lossless',
  '1.2.840.10008.1.2.4.90': 'JPEG 2000 Lossless',
  '1.2.840.10008.1.2.4.91': 'JPEG 2000',
  '1.2.840.10008.1.2.4.100': 'MPEG2 Main Profile',
  '1.2.840.10008.1.2.4.101': 'MPEG2 High Profile',
  '1.2.840.10008.1.2.4.102': 'MPEG-4 AVC / H.264',
  '1.2.840.10008.1.2.4.103': 'MPEG-4 AVC / H.264 BD',
  '1.2.840.10008.1.2.4.104': 'MPEG-4 AVC / H.264 2D',
  '1.2.840.10008.1.2.4.105': 'MPEG-4 AVC / H.264 3D',
  '1.2.840.10008.1.2.4.106': 'MPEG-4 AVC / H.264 Stereo',
  '1.2.840.10008.1.2.4.107': 'HEVC / H.265 Main Profile',
  '1.2.840.10008.1.2.4.108': 'HEVC / H.265 Main 10 Profile',
  '1.2.840.10008.1.2.5': 'RLE Lossless',
};

export function getTransferSyntaxName(uid: string): string {
  return TRANSFER_SYNTAX_NAMES[uid] ?? `Transfer Syntax ${uid}`;
}

function clampByte(n: number): number {
  return n < 0 ? 0 : n > 255 ? 255 : Math.round(n);
}

/**
 * DICOM PS3.3 C.7.6.3.1.2 YBR_FULL -> RGB conversion
 */
export function ybrFullToRgb(y: number, cb: number, cr: number): [number, number, number] {
  const r = y + 1.402 * (cr - 128);
  const g = y - 0.344136 * (cb - 128) - 0.714136 * (cr - 128);
  const b = y + 1.772 * (cb - 128);
  return [clampByte(r), clampByte(g), clampByte(b)];
}

/**
 * Converts interleaved or planar 8-bit RGB / YBR_FULL / YBR_FULL_422 buffers into RGBA.
 */
export function decodeUncompressedColorToRgba(
  raw: Uint8Array,
  rows: number,
  columns: number,
  photometricInterpretation: string,
  planarConfiguration: number
): Uint8ClampedArray {
  const totalPixels = rows * columns;
  const rgba = new Uint8ClampedArray(totalPixels * 4);
  const photo = photometricInterpretation.toUpperCase();

  if (photo === 'YBR_FULL_422') {
    // Every 2 pixels stored as 4 bytes: [Y1, Y2, Cb, Cr]
    let src = 0;
    for (let i = 0; i < totalPixels; i += 2) {
      const y1 = raw[src++] ?? 0;
      const y2 = raw[src++] ?? 0;
      const cb = raw[src++] ?? 128;
      const cr = raw[src++] ?? 128;

      const [r1, g1, b1] = ybrFullToRgb(y1, cb, cr);
      const dst1 = i * 4;
      rgba[dst1] = r1;
      rgba[dst1 + 1] = g1;
      rgba[dst1 + 2] = b1;
      rgba[dst1 + 3] = 255;

      if (i + 1 < totalPixels) {
        const [r2, g2, b2] = ybrFullToRgb(y2, cb, cr);
        const dst2 = (i + 1) * 4;
        rgba[dst2] = r2;
        rgba[dst2 + 1] = g2;
        rgba[dst2 + 2] = b2;
        rgba[dst2 + 3] = 255;
      }
    }
    return rgba;
  }

  const isYbr = photo.startsWith('YBR');
  if (planarConfiguration === 1) {
    // Planar: RRR... GGG... BBB... (or YYY... CbCb... CrCr...)
    const plane2 = totalPixels;
    const plane3 = totalPixels * 2;
    for (let i = 0; i < totalPixels; i++) {
      const c1 = raw[i] ?? 0;
      const c2 = raw[plane2 + i] ?? 0;
      const c3 = raw[plane3 + i] ?? 0;
      const dst = i * 4;
      if (isYbr) {
        const [r, g, b] = ybrFullToRgb(c1, c2, c3);
        rgba[dst] = r;
        rgba[dst + 1] = g;
        rgba[dst + 2] = b;
      } else {
        rgba[dst] = c1;
        rgba[dst + 1] = c2;
        rgba[dst + 2] = c3;
      }
      rgba[dst + 3] = 255;
    }
  } else {
    // Interleaved: RGBRGB... or YCbCrYCbCr...
    for (let i = 0; i < totalPixels; i++) {
      const src = i * 3;
      const c1 = raw[src] ?? 0;
      const c2 = raw[src + 1] ?? 0;
      const c3 = raw[src + 2] ?? 0;
      const dst = i * 4;
      if (isYbr) {
        const [r, g, b] = ybrFullToRgb(c1, c2, c3);
        rgba[dst] = r;
        rgba[dst + 1] = g;
        rgba[dst + 2] = b;
      } else {
        rgba[dst] = c1;
        rgba[dst + 1] = c2;
        rgba[dst + 2] = c3;
      }
      rgba[dst + 3] = 255;
    }
  }

  return rgba;
}

export function isCompressedTransferSyntax(uid: string): boolean {
  return (
    uid.startsWith('1.2.840.10008.1.2.4.') ||
    uid === '1.2.840.10008.1.2.5'
  );
}

/**
 * Decodes PALETTE COLOR (0028,0004) indexed pixels into RGBA using DICOM Red/Green/Blue LUTs.
 */
export function decodePaletteColorToRgba(
  indices: Uint8Array | Uint16Array,
  redLut: Uint8Array,
  greenLut: Uint8Array,
  blueLut: Uint8Array,
  firstMapped: number
): Uint8ClampedArray {
  const totalPixels = indices.length;
  const rgba = new Uint8ClampedArray(totalPixels * 4);
  const maxR = Math.max(0, redLut.length - 1);
  const maxG = Math.max(0, greenLut.length - 1);
  const maxB = Math.max(0, blueLut.length - 1);

  for (let i = 0; i < totalPixels; i++) {
    const idx = Math.max(0, indices[i] - firstMapped);
    const dst = i * 4;
    rgba[dst] = redLut[idx <= maxR ? idx : maxR] ?? 0;
    rgba[dst + 1] = greenLut[idx <= maxG ? idx : maxG] ?? 0;
    rgba[dst + 2] = blueLut[idx <= maxB ? idx : maxB] ?? 0;
    rgba[dst + 3] = 255;
  }
  return rgba;
}

/**
 * Pure TypeScript DICOM RLE Lossless (1.2.840.10008.1.2.5) decoder (DICOM PS3.5 Annex G).
 */
export function decodeRleFrame(frameBytes: Uint8Array, metadata: DicomMetadata): DecodedFrame {
  if (frameBytes.byteLength < 64) {
    throw new Error('RLE-Frame ist kürzer als der 64-Byte-Header.');
  }

  const view = new DataView(frameBytes.buffer, frameBytes.byteOffset, frameBytes.byteLength);
  const numSegments = view.getUint32(0, true);
  if (numSegments < 1 || numSegments > 15) {
    throw new Error(`Ungültige RLE-Segmentanzahl (${numSegments}).`);
  }

  const offsets: number[] = [];
  for (let s = 0; s < numSegments; s++) {
    offsets.push(view.getUint32((s + 1) * 4, true));
  }

  const totalPixels = metadata.rows * metadata.columns;
  const decodedSegments: Uint8Array[] = [];

  for (let s = 0; s < numSegments; s++) {
    const start = offsets[s];
    const end = s + 1 < numSegments ? offsets[s + 1] : frameBytes.byteLength;
    const out = new Uint8Array(totalPixels);
    let inPos = start;
    let outPos = 0;

    while (inPos < end && outPos < totalPixels) {
      const nSigned = (frameBytes[inPos++] << 24) >> 24;
      if (nSigned >= 0 && nSigned <= 127) {
        const count = nSigned + 1;
        for (let k = 0; k < count && inPos < end && outPos < totalPixels; k++) {
          out[outPos++] = frameBytes[inPos++];
        }
      } else if (nSigned >= -127 && nSigned <= -1) {
        const count = -nSigned + 1;
        const val = inPos < end ? frameBytes[inPos++] : 0;
        for (let k = 0; k < count && outPos < totalPixels; k++) {
          out[outPos++] = val;
        }
      }
      // nSigned === -128 is a no-op per DICOM Annex G
    }

    decodedSegments.push(out);
  }

  if (metadata.samplesPerPixel >= 3 && numSegments >= 3) {
    const planar = new Uint8Array(totalPixels * 3);
    planar.set(decodedSegments[0], 0);
    planar.set(decodedSegments[1], totalPixels);
    planar.set(decodedSegments[2], totalPixels * 2);
    return {
      rgba: decodeUncompressedColorToRgba(
        planar,
        metadata.rows,
        metadata.columns,
        metadata.photometricInterpretation,
        1
      ),
      width: metadata.columns,
      height: metadata.rows,
      samplesPerPixel: 3,
    };
  }

  if (metadata.bitsAllocated > 8 && numSegments >= 2) {
    const hi = decodedSegments[0];
    const lo = decodedSegments[1];
    if (metadata.pixelRepresentation === 1) {
      const signed = new Int16Array(totalPixels);
      for (let i = 0; i < totalPixels; i++) {
        const u16 = (hi[i] << 8) | lo[i];
        signed[i] = u16 >= 0x8000 ? u16 - 0x10000 : u16;
      }
      return {samples: signed, width: metadata.columns, height: metadata.rows, samplesPerPixel: 1};
    }
    const unsigned = new Uint16Array(totalPixels);
    for (let i = 0; i < totalPixels; i++) {
      unsigned[i] = (hi[i] << 8) | lo[i];
    }
    return {samples: unsigned, width: metadata.columns, height: metadata.rows, samplesPerPixel: 1};
  }

  return {
    samples: decodedSegments[0],
    width: metadata.columns,
    height: metadata.rows,
    samplesPerPixel: 1,
  };
}

/**
 * Builds a reliable frame offset / fragment mapping for multi-frame encapsulated DICOMs.
 * Solves empty or malformed Basic Offset Tables (BOT) and multi-fragment JPEG / J2K / RLE cine streams.
 */
export interface EncapsulatedFrameIndex {
  frameCount: number;
  getFrameBytes: (frameIdx: number) => Uint8Array;
}

function concatFragments(
  byteArray: Uint8Array,
  fragments: dicomParser.Fragment[],
  startIdx: number,
  endIdxExclusive: number
): Uint8Array {
  let total = 0;
  for (let i = startIdx; i < endIdxExclusive; i++) {
    total += fragments[i].length;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (let i = startIdx; i < endIdxExclusive; i++) {
    const frag = fragments[i];
    out.set(byteArray.subarray(frag.position, frag.position + frag.length), offset);
    offset += frag.length;
  }
  return out;
}

function startsWithMarker(bytes: Uint8Array, pos: number, marker: number[]): boolean {
  if (pos + marker.length > bytes.length) return false;
  for (let i = 0; i < marker.length; i++) {
    if (bytes[pos + i] !== marker[i]) return false;
  }
  return true;
}

/**
 * Splits concatenated JPEG frames stored inside a single encapsulated fragment (rare vendor quirk).
 */
export function findEmbeddedJpegRanges(bytes: Uint8Array): Array<{start: number; end: number}> {
  const ranges: Array<{start: number; end: number}> = [];
  let i = 0;
  while (i + 3 < bytes.length) {
    if (bytes[i] === 0xff && bytes[i + 1] === 0xd8 && bytes[i + 2] === 0xff) {
      const start = i;
      let j = i + 3;
      let foundEnd = bytes.length;
      while (j + 1 < bytes.length) {
        if (bytes[j] === 0xff && bytes[j + 1] === 0xd9) {
          foundEnd = j + 2;
          break;
        }
        j++;
      }
      ranges.push({start, end: foundEnd});
      i = foundEnd;
    } else {
      i++;
    }
  }
  return ranges;
}

export function buildEncapsulatedFrameIndex(
  dataSet: dicomParser.DataSet,
  pixelDataElement: dicomParser.Element,
  declaredFrames: number,
  transferSyntaxUid: string
): EncapsulatedFrameIndex {
  const fragments = pixelDataElement.fragments ?? [];
  if (fragments.length === 0) {
    throw new Error('Kapsel-PixelData enthält keine Fragmente.');
  }

  const byteArray = dataSet.byteArray;
  const bot = pixelDataElement.basicOffsetTable ?? [];

  // 1. Validate Basic Offset Table when present (some vendors emit malformed BOT entries!)
  if (bot.length >= declaredFrames && bot.length > 0) {
    try {
      const testFirst = dicomParser.readEncapsulatedImageFrame(dataSet, pixelDataElement, 0, bot);
      const lastIdx = Math.min(declaredFrames, bot.length) - 1;
      const testLast = dicomParser.readEncapsulatedImageFrame(dataSet, pixelDataElement, lastIdx, bot);
      if (testFirst.byteLength > 0 && testLast.byteLength > 0) {
        const count = Math.min(declaredFrames, bot.length);
        return {
          frameCount: count,
          getFrameBytes: (frameIdx: number) =>
            new Uint8Array(
              dicomParser.readEncapsulatedImageFrame(dataSet, pixelDataElement, frameIdx, bot)
            ),
        };
      }
    } catch {
      // Malformed BOT — fall through to robust fragment-based indexing below
    }
  }

  // 2. Single frame spanning 1 or more fragments
  if (declaredFrames <= 1) {
    return {
      frameCount: 1,
      getFrameBytes: () => concatFragments(byteArray, fragments, 0, fragments.length),
    };
  }

  // 3. Exact 1-to-1 fragment-to-frame mapping (very common in Ultrasound & Echo DICOMs!)
  if (fragments.length === declaredFrames) {
    return {
      frameCount: declaredFrames,
      getFrameBytes: (frameIdx: number) => {
        const frag = fragments[frameIdx];
        return byteArray.subarray(frag.position, frag.position + frag.length);
      },
    };
  }

  // 4. Empty/broken BOT + Multi-fragment JPEG frames -> scan SOI markers (FF D8 FF)
  const isJpeg =
    transferSyntaxUid.startsWith('1.2.840.10008.1.2.4.5') ||
    transferSyntaxUid === '1.2.840.10008.1.2.4.70' ||
    transferSyntaxUid === '1.2.840.10008.1.2.4.80' ||
    transferSyntaxUid === '1.2.840.10008.1.2.4.81';

  if (isJpeg) {
    // Special case: multiple JPEGs packed into 1 fragment
    if (fragments.length === 1) {
      const single = byteArray.subarray(fragments[0].position, fragments[0].position + fragments[0].length);
      const ranges = findEmbeddedJpegRanges(single);
      if (ranges.length > 1) {
        return {
          frameCount: ranges.length,
          getFrameBytes: (frameIdx: number) => {
            const r = ranges[frameIdx];
            return single.subarray(r.start, r.end);
          },
        };
      }
    }

    try {
      const builtBot = dicomParser.createJPEGBasicOffsetTable(dataSet, pixelDataElement);
      if (builtBot && builtBot.length > 0) {
        const test0 = dicomParser.readEncapsulatedImageFrame(dataSet, pixelDataElement, 0, builtBot);
        if (test0.byteLength > 0) {
          return {
            frameCount: Math.min(declaredFrames, builtBot.length),
            getFrameBytes: (frameIdx: number) =>
              new Uint8Array(
                dicomParser.readEncapsulatedImageFrame(dataSet, pixelDataElement, frameIdx, builtBot)
              ),
          };
        }
      }
    } catch {
      // Fall through to manual fragment marker grouping
    }

    // Group fragments by JPEG SOI (0xFF 0xD8 0xFF)
    const starts: number[] = [];
    for (let i = 0; i < fragments.length; i++) {
      if (startsWithMarker(byteArray, fragments[i].position, [0xff, 0xd8, 0xff])) {
        starts.push(i);
      }
    }
    if (starts.length > 0) {
      return {
        frameCount: starts.length,
        getFrameBytes: (frameIdx: number) => {
          const s = starts[frameIdx];
          const e = frameIdx + 1 < starts.length ? starts[frameIdx + 1] : fragments.length;
          return concatFragments(byteArray, fragments, s, e);
        },
      };
    }
  }

  // 5. Empty BOT + Multi-fragment JPEG 2000 -> scan SOC (FF 4F FF 51) or JP2 signature
  if (transferSyntaxUid === '1.2.840.10008.1.2.4.90' || transferSyntaxUid === '1.2.840.10008.1.2.4.91') {
    const starts: number[] = [];
    for (let i = 0; i < fragments.length; i++) {
      const pos = fragments[i].position;
      if (
        startsWithMarker(byteArray, pos, [0xff, 0x4f, 0xff, 0x51]) ||
        startsWithMarker(byteArray, pos, [0x00, 0x00, 0x00, 0x0c, 0x6a, 0x50])
      ) {
        starts.push(i);
      }
    }
    if (starts.length > 0) {
      return {
        frameCount: starts.length,
        getFrameBytes: (frameIdx: number) => {
          const s = starts[frameIdx];
          const e = frameIdx + 1 < starts.length ? starts[frameIdx + 1] : fragments.length;
          return concatFragments(byteArray, fragments, s, e);
        },
      };
    }
  }

  // 6. Empty BOT + RLE multi-fragment -> detect RLE 64-byte headers (first offset === 64)
  if (transferSyntaxUid === '1.2.840.10008.1.2.5') {
    const starts: number[] = [];
    for (let i = 0; i < fragments.length; i++) {
      const frag = fragments[i];
      if (frag.length >= 64) {
        const v = new DataView(byteArray.buffer, byteArray.byteOffset + frag.position, 8);
        const segs = v.getUint32(0, true);
        const firstOff = v.getUint32(4, true);
        if (segs >= 1 && segs <= 15 && firstOff === 64) {
          starts.push(i);
        }
      }
    }
    if (starts.length > 0) {
      return {
        frameCount: starts.length,
        getFrameBytes: (frameIdx: number) => {
          const s = starts[frameIdx];
          const e = frameIdx + 1 < starts.length ? starts[frameIdx + 1] : fragments.length;
          return concatFragments(byteArray, fragments, s, e);
        },
      };
    }
  }

  // 7. Fallback: map available fragments 1:1 up to declaredFrames
  const count = Math.min(declaredFrames, fragments.length);
  return {
    frameCount: count,
    getFrameBytes: (frameIdx: number) => {
      const frag = fragments[frameIdx];
      return byteArray.subarray(frag.position, frag.position + frag.length);
    },
  };
}

/**
 * Trims DICOM's even-length trailing 0x00 padding bytes after JPEG EOI (0xFF 0xD9).
 */
function trimJpegPadding(bytes: Uint8Array): Uint8Array {
  let end = bytes.length;
  while (end > 2 && bytes[end - 1] === 0x00 && bytes[end - 2] === 0xd9 && bytes[end - 3] === 0xff) {
    end--;
  }
  return end === bytes.length ? bytes : bytes.subarray(0, end);
}

/**
 * Checks if JPEG contains an Adobe APP14 marker (0xFF 0xEE) specifying color space.
 */
function hasAdobeApp14Marker(bytes: Uint8Array): boolean {
  const limit = Math.min(bytes.length - 4, 256);
  for (let i = 2; i < limit; i++) {
    if (bytes[i] === 0xff && bytes[i + 1] === 0xee) return true;
  }
  return false;
}

function rgbaToGraySamples(rgba: Uint8ClampedArray): Uint8Array {
  const pixelCount = rgba.length >> 2;
  const samples = new Uint8Array(pixelCount);
  for (let i = 0; i < pixelCount; i++) {
    samples[i] = rgba[i << 2];
  }
  return samples;
}

let sharedBitmapCanvas: HTMLCanvasElement | null = null;

async function decodeJpegBaseline(
  rawFrameBytes: Uint8Array,
  metadata: DicomMetadata
): Promise<DecodedFrame> {
  const frameBytes = trimJpegPadding(rawFrameBytes);
  const photo = metadata.photometricInterpretation.toUpperCase();
  const isMono = metadata.samplesPerPixel === 1 || photo.startsWith('MONOCHROME');
  // DICOM RGB JPEGs without an Adobe APP14 marker would be misinterpreted as YCbCr by createImageBitmap
  const preferPureJsForRawRgb = photo === 'RGB' && !hasAdobeApp14Marker(frameBytes);

  // Fast native browser decode path (hardware-accelerated on desktop & mobile!)
  if (!preferPureJsForRawRgb && typeof createImageBitmap === 'function' && typeof document !== 'undefined') {
    try {
      const copy = new Uint8Array(frameBytes);
      const blob = new Blob([copy], {type: 'image/jpeg'});
      const bitmap = await createImageBitmap(blob);
      const width = bitmap.width || metadata.columns;
      const height = bitmap.height || metadata.rows;
      if (!sharedBitmapCanvas) sharedBitmapCanvas = document.createElement('canvas');
      sharedBitmapCanvas.width = width;
      sharedBitmapCanvas.height = height;
      const ctx = sharedBitmapCanvas.getContext('2d', {willReadFrequently: true});
      if (ctx) {
        ctx.drawImage(bitmap, 0, 0, width, height);
        bitmap.close();
        const rgba = new Uint8ClampedArray(ctx.getImageData(0, 0, width, height).data);
        if (isMono) {
          return {samples: rgbaToGraySamples(rgba), width, height, samplesPerPixel: 1};
        }
        return {rgba, width, height, samplesPerPixel: metadata.samplesPerPixel};
      }
      bitmap.close();
    } catch {
      // Fall through to pure-JS tolerant JPEG decoder
    }
  }

  // Tolerant pure-JS JPEG decoder fallback (handles DICOM JPEGs missing JFIF/APP14 headers & works in Node!)
  const decoded = jpegJs.decode(frameBytes, {
    useTArray: true,
    formatAsRGBA: true,
    tolerantDecoding: true,
    colorTransform: photo !== 'RGB',
  });

  const rgba = new Uint8ClampedArray(decoded.data);
  const width = decoded.width || metadata.columns;
  const height = decoded.height || metadata.rows;

  if (isMono) {
    return {samples: rgbaToGraySamples(rgba), width, height, samplesPerPixel: 1};
  }

  return {
    rgba,
    width,
    height,
    samplesPerPixel: metadata.samplesPerPixel,
  };
}

function decodeJpegLossless(frameBytes: Uint8Array, metadata: DicomMetadata): DecodedFrame {
  const decoder = new JpegLosslessDecoder();
  const decodedTyped = decoder.decode(
    frameBytes.buffer as ArrayBuffer,
    frameBytes.byteOffset,
    frameBytes.byteLength
  );

  const compCount = decoder.numComp || metadata.samplesPerPixel;
  if (compCount >= 3 || metadata.samplesPerPixel >= 3) {
    const raw =
      decodedTyped instanceof Uint8Array
        ? decodedTyped
        : new Uint8Array(decodedTyped.buffer, decodedTyped.byteOffset, decodedTyped.byteLength);
    return {
      rgba: decodeUncompressedColorToRgba(
        raw,
        metadata.rows,
        metadata.columns,
        metadata.photometricInterpretation,
        metadata.planarConfiguration
      ),
      width: metadata.columns,
      height: metadata.rows,
      samplesPerPixel: 3,
    };
  }

  if (decodedTyped instanceof Uint16Array) {
    const samples =
      metadata.pixelRepresentation === 1
        ? new Int16Array(decodedTyped.buffer, decodedTyped.byteOffset, decodedTyped.length)
        : decodedTyped;
    return {
      samples,
      width: metadata.columns,
      height: metadata.rows,
      samplesPerPixel: 1,
    };
  }

  return {
    samples: decodedTyped,
    width: metadata.columns,
    height: metadata.rows,
    samplesPerPixel: 1,
  };
}

function decodeJpeg2000(frameBytes: Uint8Array, metadata: DicomMetadata): DecodedFrame {
  const jpx = new JpxImage();
  jpx.parse(frameBytes);

  const width = jpx.width || metadata.columns;
  const height = jpx.height || metadata.rows;
  const comps = jpx.componentsCount || metadata.samplesPerPixel || 1;
  const totalPixels = width * height;

  if (comps >= 3) {
    const rgba = new Uint8ClampedArray(totalPixels * 4);
    for (const tile of jpx.tiles) {
      const items = tile.items;
      let idx = 0;
      for (let ty = 0; ty < tile.height; ty++) {
        const y = tile.top + ty;
        if (y >= height) continue;
        for (let tx = 0; tx < tile.width; tx++) {
          const x = tile.left + tx;
          const c1 = items[idx++] ?? 0;
          const c2 = items[idx++] ?? 0;
          const c3 = items[idx++] ?? 0;
          if (x >= width) continue;
          const dst = (y * width + x) * 4;
          rgba[dst] = clampByte(c1);
          rgba[dst + 1] = clampByte(c2);
          rgba[dst + 2] = clampByte(c3);
          rgba[dst + 3] = 255;
        }
      }
    }
    return {rgba, width, height, samplesPerPixel: 3};
  }

  const samples =
    metadata.bitsAllocated > 8
      ? metadata.pixelRepresentation === 1
        ? new Int16Array(totalPixels)
        : new Uint16Array(totalPixels)
      : new Uint8Array(totalPixels);

  for (const tile of jpx.tiles) {
    const items = tile.items;
    let idx = 0;
    for (let ty = 0; ty < tile.height; ty++) {
      const y = tile.top + ty;
      if (y >= height) continue;
      for (let tx = 0; tx < tile.width; tx++) {
        const x = tile.left + tx;
        const val = items[idx++] ?? 0;
        if (x >= width) continue;
        samples[y * width + x] = val;
      }
    }
  }

  return {samples, width, height, samplesPerPixel: 1};
}

let charLsModulePromise: Promise<CharLSDecodeModule> | null = null;

async function getCharLsModule(): Promise<CharLSDecodeModule> {
  if (!charLsModulePromise) {
    charLsModulePromise = import('@cornerstonejs/codec-charls/decode').then(async (mod) => {
      const factory = (mod.default ?? mod) as unknown as () => Promise<CharLSDecodeModule>;
      return factory();
    });
  }
  return charLsModulePromise;
}

function hasJpegLsSof55Marker(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return false;
  const limit = Math.min(bytes.byteLength - 1, 128);
  for (let i = 2; i < limit; i++) {
    if (bytes[i] === 0xff && bytes[i + 1] === 0xf7) return true;
  }
  return false;
}

/**
 * Decodes JPEG-LS Lossless (1.2.840.10008.1.2.4.80) and Near-Lossless (.81) frames
 * via lazy-loaded CharLS WebAssembly codec.
 */
export async function decodeJpegLs(
  rawFrameBytes: Uint8Array,
  metadata: DicomMetadata
): Promise<DecodedFrame> {
  const frameBytes = trimJpegPadding(rawFrameBytes);
  const charls = await getCharLsModule();
  const decoder = new charls.JpegLSDecoder();

  try {
    const encodedBuffer = decoder.getEncodedBuffer(frameBytes.byteLength);
    encodedBuffer.set(frameBytes);
    decoder.decode();

    const frameInfo = decoder.getFrameInfo();
    const interleaveMode = decoder.getInterleaveMode();
    // Copy immediately out of WASM linear memory before freeing the decoder
    const decodedCopy = new Uint8Array(decoder.getDecodedBuffer());

    const width = frameInfo.width || metadata.columns;
    const height = frameInfo.height || metadata.rows;
    const components = frameInfo.componentCount || metadata.samplesPerPixel || 1;
    const bitsPerSample = frameInfo.bitsPerSample || metadata.bitsAllocated || 8;
    const totalPixels = width * height;

    if (components >= 3) {
      let colorRaw = decodedCopy;
      let planarConfig = interleaveMode === 0 ? 1 : 0;

      // InterleaveMode 1 = line-interleaved (row R, row G, row B) -> convert to pixel-interleaved
      if (interleaveMode === 1 && decodedCopy.byteLength >= width * height * 3) {
        const interleaved = new Uint8Array(width * height * 3);
        for (let y = 0; y < height; y++) {
          const rowBase = y * width * 3;
          for (let x = 0; x < width; x++) {
            const dst = (y * width + x) * 3;
            interleaved[dst] = decodedCopy[rowBase + x];
            interleaved[dst + 1] = decodedCopy[rowBase + width + x];
            interleaved[dst + 2] = decodedCopy[rowBase + width * 2 + x];
          }
        }
        colorRaw = interleaved;
        planarConfig = 0;
      }

      return {
        rgba: decodeUncompressedColorToRgba(
          colorRaw,
          height,
          width,
          metadata.photometricInterpretation,
          planarConfig
        ),
        width,
        height,
        samplesPerPixel: 3,
      };
    }

    if (bitsPerSample > 8 && decodedCopy.byteLength >= totalPixels * 2) {
      const sampleCount = Math.floor(decodedCopy.byteLength / 2);
      const samples =
        metadata.pixelRepresentation === 1
          ? new Int16Array(decodedCopy.buffer, decodedCopy.byteOffset, sampleCount)
          : new Uint16Array(decodedCopy.buffer, decodedCopy.byteOffset, sampleCount);
      return {samples, width, height, samplesPerPixel: 1};
    }

    return {
      samples: decodedCopy,
      width,
      height,
      samplesPerPixel: 1,
    };
  } finally {
    decoder.delete();
  }
}

/**
 * Decodes a single encapsulated DICOM frame according to Transfer Syntax UID,
 * with smart fallback detection by bitstream magic bytes if the header UID is misleading.
 */
export async function decodeEncapsulatedFrame(
  frameBytes: Uint8Array,
  metadata: DicomMetadata
): Promise<DecodedFrame> {
  const uid = metadata.transferSyntaxUid;

  if (uid === '1.2.840.10008.1.2.5') {
    return decodeRleFrame(frameBytes, metadata);
  }

  if (uid === '1.2.840.10008.1.2.4.80' || uid === '1.2.840.10008.1.2.4.81') {
    return decodeJpegLs(frameBytes, metadata);
  }

  if (uid === '1.2.840.10008.1.2.4.57' || uid === '1.2.840.10008.1.2.4.70') {
    return decodeJpegLossless(frameBytes, metadata);
  }

  if (uid === '1.2.840.10008.1.2.4.90' || uid === '1.2.840.10008.1.2.4.91') {
    return decodeJpeg2000(frameBytes, metadata);
  }

  if (uid === '1.2.840.10008.1.2.4.50' || uid === '1.2.840.10008.1.2.4.51') {
    try {
      return await decodeJpegBaseline(frameBytes, metadata);
    } catch {
      // Some vendors label JPEG-LS or JPEG Lossless frames under .50/.51
      if (hasJpegLsSof55Marker(frameBytes)) {
        return decodeJpegLs(frameBytes, metadata);
      }
      return decodeJpegLossless(frameBytes, metadata);
    }
  }

  // Magic-byte sniffing fallback for non-standard or missing Transfer Syntax UIDs
  if (hasJpegLsSof55Marker(frameBytes)) {
    return decodeJpegLs(frameBytes, metadata);
  }

  if (startsWithMarker(frameBytes, 0, [0xff, 0xd8])) {
    try {
      return await decodeJpegBaseline(frameBytes, metadata);
    } catch {
      return decodeJpegLossless(frameBytes, metadata);
    }
  }

  if (
    startsWithMarker(frameBytes, 0, [0xff, 0x4f, 0xff, 0x51]) ||
    startsWithMarker(frameBytes, 0, [0x00, 0x00, 0x00, 0x0c, 0x6a, 0x50])
  ) {
    return decodeJpeg2000(frameBytes, metadata);
  }

  throw new Error(
    `Komprimierte Transfer-Syntax nicht unterstützt: ${getTransferSyntaxName(uid)} (${uid}).`
  );
}
