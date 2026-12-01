import {DecodedFrame, DicomMetadata, RawVideoStream} from '../types/dicom';

export interface H264AccessUnit {
  data: Uint8Array;
  isKey: boolean;
}

export interface ParsedH264Stream {
  codecString: string;
  sps: Uint8Array | null;
  pps: Uint8Array | null;
  accessUnits: H264AccessUnit[];
  elementaryBytes: Uint8Array;
}

export interface ParsedMpeg2Stream {
  width: number;
  height: number;
  fps: number;
  pictureCount: number;
  streamBytes: Uint8Array;
}

export function isH264TransferSyntax(uid: string): boolean {
  return (
    uid === '1.2.840.10008.1.2.4.102' ||
    uid === '1.2.840.10008.1.2.4.103' ||
    uid === '1.2.840.10008.1.2.4.104' ||
    uid === '1.2.840.10008.1.2.4.105' ||
    uid === '1.2.840.10008.1.2.4.106'
  );
}

export function isMpeg2TransferSyntax(uid: string): boolean {
  return uid === '1.2.840.10008.1.2.4.100' || uid === '1.2.840.10008.1.2.4.101';
}

export function isEncapsulatedVideoTransferSyntax(uid: string): boolean {
  return isH264TransferSyntax(uid) || isMpeg2TransferSyntax(uid);
}

function concatUint8Arrays(chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const c of chunks) total += c.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

/**
 * Detects MPEG-2 Transport Stream (188-byte packets starting with sync byte 0x47)
 * and strips TS + PES headers to recover the raw video elementary stream (H.264 or MPEG-2).
 */
export function demuxMpegTransportStream(bytes: Uint8Array): Uint8Array | null {
  if (bytes.byteLength < 188 * 2) return null;
  let syncOffset = -1;
  for (let i = 0; i <= Math.min(188, bytes.byteLength - 188 * 2); i++) {
    if (bytes[i] === 0x47 && bytes[i + 188] === 0x47) {
      if (i + 376 >= bytes.byteLength || bytes[i + 376] === 0x47) {
        syncOffset = i;
        break;
      }
    }
  }
  if (syncOffset < 0) return null;

  let videoPid: number | null = null;
  const payloads: Uint8Array[] = [];

  for (let pos = syncOffset; pos + 188 <= bytes.byteLength; pos += 188) {
    if (bytes[pos] !== 0x47) continue;
    const pusi = (bytes[pos + 1] & 0x40) !== 0;
    const pid = ((bytes[pos + 1] & 0x1f) << 8) | bytes[pos + 2];
    const afc = (bytes[pos + 3] >> 4) & 0x03;

    // Skip null packets and PAT/CAT
    if (pid === 0x1fff || pid === 0x0000 || pid === 0x0001) continue;
    if ((afc & 0x01) === 0) continue; // no payload

    let payloadStart = pos + 4;
    if ((afc & 0x02) !== 0) {
      const adaptationLen = bytes[pos + 4];
      payloadStart = pos + 5 + adaptationLen;
    }
    if (payloadStart >= pos + 188) continue;

    let payload = bytes.subarray(payloadStart, pos + 188);

    if (pusi && payload.byteLength >= 9 && payload[0] === 0x00 && payload[1] === 0x00 && payload[2] === 0x01) {
      const streamId = payload[3];
      // Video PES stream IDs are 0xE0..0xEF
      if (streamId >= 0xe0 && streamId <= 0xef) {
        if (videoPid === null) videoPid = pid;
        if (pid === videoPid) {
          const pesHeaderDataLen = payload[8];
          const esOffset = 9 + pesHeaderDataLen;
          if (esOffset < payload.byteLength) {
            payloads.push(payload.subarray(esOffset));
          }
        }
      }
      continue;
    }

    if (videoPid !== null && pid === videoPid) {
      payloads.push(payload);
    }
  }

  return payloads.length > 0 ? concatUint8Arrays(payloads) : null;
}

/**
 * Detects MPEG-2 Program Stream (pack start code 00 00 01 BA) and extracts video PES payloads (00 00 01 E0..EF).
 */
export function demuxMpegProgramStream(bytes: Uint8Array): Uint8Array | null {
  if (bytes.byteLength < 14) return null;
  if (!(bytes[0] === 0x00 && bytes[1] === 0x00 && bytes[2] === 0x01 && bytes[3] === 0xba)) {
    return null;
  }

  const payloads: Uint8Array[] = [];
  let pos = 0;

  while (pos + 6 < bytes.byteLength) {
    if (bytes[pos] === 0x00 && bytes[pos + 1] === 0x00 && bytes[pos + 2] === 0x01) {
      const code = bytes[pos + 3];
      if (code === 0xba) {
        // Pack header: MPEG-2 has (bytes[pos+4] & 0xC0) === 0x40
        if ((bytes[pos + 4] & 0xc0) === 0x40 && pos + 14 <= bytes.byteLength) {
          const stuffing = bytes[pos + 13] & 0x07;
          pos += 14 + stuffing;
        } else {
          pos += 12;
        }
        continue;
      }
      if (code === 0xb9) break; // Program end
      if (code >= 0xbb) {
        const packetLen = (bytes[pos + 4] << 8) | bytes[pos + 5];
        const nextPos = pos + 6 + packetLen;
        if (code >= 0xe0 && code <= 0xef && pos + 9 <= bytes.byteLength) {
          const pesHeaderDataLen = bytes[pos + 8];
          const esStart = pos + 9 + pesHeaderDataLen;
          const esEnd = Math.min(bytes.byteLength, nextPos);
          if (esStart < esEnd) {
            payloads.push(bytes.subarray(esStart, esEnd));
          }
        }
        pos = nextPos > pos ? nextPos : pos + 4;
        continue;
      }
    }
    pos++;
  }

  return payloads.length > 0 ? concatUint8Arrays(payloads) : null;
}

interface NalSlice {
  start: number;
  end: number;
  headerOffset: number;
  nalType: number;
}

/**
 * Splits an H.264 Annex B byte stream into individual NAL units (handling 3-byte and 4-byte start codes).
 */
export function extractH264NalUnits(bytes: Uint8Array): NalSlice[] {
  const starts: Array<{start: number; headerOffset: number}> = [];
  const len = bytes.byteLength;
  let i = 0;

  while (i + 3 < len) {
    if (bytes[i] === 0x00 && bytes[i + 1] === 0x00) {
      if (bytes[i + 2] === 0x01) {
        starts.push({start: i, headerOffset: i + 3});
        i += 3;
        continue;
      }
      if (i + 4 < len && bytes[i + 2] === 0x00 && bytes[i + 3] === 0x01) {
        starts.push({start: i, headerOffset: i + 4});
        i += 4;
        continue;
      }
    }
    i++;
  }

  const slices: NalSlice[] = [];
  for (let idx = 0; idx < starts.length; idx++) {
    const start = starts[idx].start;
    const headerOffset = starts[idx].headerOffset;
    const end = idx + 1 < starts.length ? starts[idx + 1].start : len;
    if (headerOffset < end) {
      const nalType = bytes[headerOffset] & 0x1f;
      slices.push({start, end, headerOffset, nalType});
    }
  }
  return slices;
}

/**
 * Parses an encapsulated H.264 DICOM payload (raw Annex B, TS-wrapped, or PS-wrapped)
 * into WebCodecs-ready Access Units and derives the RFC 6381 avc1.PPCCLL codec string from SPS.
 */
export function parseH264Stream(rawBytes: Uint8Array): ParsedH264Stream {
  const elementaryBytes =
    demuxMpegTransportStream(rawBytes) ?? demuxMpegProgramStream(rawBytes) ?? rawBytes;
  const nals = extractH264NalUnits(elementaryBytes);

  let sps: Uint8Array | null = null;
  let pps: Uint8Array | null = null;
  let codecString = 'avc1.64002a'; // High Profile Level 4.2 default

  for (const nal of nals) {
    if (nal.nalType === 7 && !sps) {
      sps = elementaryBytes.subarray(nal.start, nal.end);
      if (nal.headerOffset + 3 < nal.end) {
        const profile = elementaryBytes[nal.headerOffset + 1].toString(16).padStart(2, '0');
        const compat = elementaryBytes[nal.headerOffset + 2].toString(16).padStart(2, '0');
        const level = elementaryBytes[nal.headerOffset + 3].toString(16).padStart(2, '0');
        codecString = `avc1.${profile}${compat}${level}`;
      }
    } else if (nal.nalType === 8 && !pps) {
      pps = elementaryBytes.subarray(nal.start, nal.end);
    }
  }

  // Group NAL units into Access Units (each VCL slice starts or completes a frame)
  const accessUnits: H264AccessUnit[] = [];
  let pendingChunks: Uint8Array[] = [];
  let hasVcl = false;
  let isKey = false;

  const flushUnit = () => {
    if (pendingChunks.length === 0 || !hasVcl) return;
    // Ensure keyframe Access Units always start with SPS + PPS for WebCodecs Annex B decoding
    const finalChunks: Uint8Array[] = [];
    if (isKey && sps && pps) {
      const hasSpsInUnit = pendingChunks.some((c) => {
        const off = c[2] === 0x01 ? 3 : 4;
        return off < c.length && (c[off] & 0x1f) === 7;
      });
      if (!hasSpsInUnit) {
        finalChunks.push(sps, pps);
      }
    }
    finalChunks.push(...pendingChunks);
    accessUnits.push({data: concatUint8Arrays(finalChunks), isKey});
    pendingChunks = [];
    hasVcl = false;
    isKey = false;
  };

  for (const nal of nals) {
    const sliceBytes = elementaryBytes.subarray(nal.start, nal.end);
    const isAud = nal.nalType === 9;
    const isParamOrSei = nal.nalType === 6 || nal.nalType === 7 || nal.nalType === 8;
    const isVcl = nal.nalType >= 1 && nal.nalType <= 5;

    if (isAud && hasVcl) {
      flushUnit();
    } else if (isParamOrSei && hasVcl) {
      flushUnit();
    } else if (isVcl && hasVcl) {
      // Check first_mb_in_slice === 0 (top bit of byte after NAL header is 1 in Exp-Golomb for 0)
      const firstSliceByte = nal.headerOffset + 1 < nal.end ? elementaryBytes[nal.headerOffset + 1] : 0;
      if ((firstSliceByte & 0x80) !== 0) {
        flushUnit();
      }
    }

    if (!isAud) {
      pendingChunks.push(sliceBytes);
    }
    if (isVcl) {
      hasVcl = true;
      if (nal.nalType === 5) isKey = true;
    }
  }
  flushUnit();

  return {codecString, sps, pps, accessUnits, elementaryBytes};
}

/**
 * Decodes all frames of an H.264 Annex B stream via browser WebCodecs VideoDecoder (hardware-accelerated).
 * Returns null if WebCodecs VideoDecoder is unavailable or unsupported in the current environment.
 */
export async function decodeH264StreamWithWebCodecs(
  parsed: ParsedH264Stream,
  metadata: DicomMetadata
): Promise<DecodedFrame[] | null> {
  if (typeof VideoDecoder === 'undefined' || typeof EncodedVideoChunk === 'undefined') {
    return null;
  }
  if (parsed.accessUnits.length === 0) return null;

  const codecCandidates = [parsed.codecString, 'avc1.64002a', 'avc1.4d002a', 'avc1.420028', 'avc1.42E01E'];
  let supportedCodec: string | null = null;
  for (const codec of codecCandidates) {
    try {
      const check = await VideoDecoder.isConfigSupported({
        codec,
        codedWidth: metadata.columns,
        codedHeight: metadata.rows,
      });
      if (check.supported) {
        supportedCodec = codec;
        break;
      }
    } catch {
      // try next codec profile
    }
  }
  if (!supportedCodec) return null;

  const decodedFrames: DecodedFrame[] = [];
  const canvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
  if (!canvas) return null;
  const ctx = canvas.getContext('2d', {willReadFrequently: true});
  if (!ctx) return null;

  let decodeErr: Error | null = null;

  const decoder = new VideoDecoder({
    output: (videoFrame) => {
      try {
        const w = videoFrame.displayWidth || videoFrame.codedWidth || metadata.columns;
        const h = videoFrame.displayHeight || videoFrame.codedHeight || metadata.rows;
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
        ctx.drawImage(videoFrame, 0, 0, w, h);
        const rgba = new Uint8ClampedArray(ctx.getImageData(0, 0, w, h).data);
        decodedFrames.push({rgba, width: w, height: h, samplesPerPixel: 3});
      } finally {
        videoFrame.close();
      }
    },
    error: (err) => {
      decodeErr = err instanceof Error ? err : new Error(String(err));
    },
  });

  try {
    decoder.configure({
      codec: supportedCodec,
      codedWidth: metadata.columns,
      codedHeight: metadata.rows,
      hardwareAcceleration: 'prefer-hardware',
    });

    const fps = Math.max(1, metadata.cineRate || 25);
    const frameDurUs = Math.round(1_000_000 / fps);
    let startedWithKey = false;

    for (let i = 0; i < parsed.accessUnits.length; i++) {
      if (decodeErr) throw decodeErr;
      const au = parsed.accessUnits[i];
      if (!startedWithKey && !au.isKey) continue;
      startedWithKey = true;
      const chunk = new EncodedVideoChunk({
        type: au.isKey ? 'key' : 'delta',
        timestamp: i * frameDurUs,
        duration: frameDurUs,
        data: au.data,
      });
      decoder.decode(chunk);
    }

    await decoder.flush();
    decoder.close();
    return decodedFrames.length > 0 ? decodedFrames : null;
  } catch {
    try {
      decoder.close();
    } catch {
      // ignore
    }
    return null;
  }
}

const MPEG2_FRAME_RATES: Record<number, number> = {
  1: 23.976,
  2: 24,
  3: 25,
  4: 29.97,
  5: 30,
  6: 50,
  7: 59.94,
  8: 60,
};

/**
 * Inspects an encapsulated MPEG-2 stream (TS, PS, or Elementary Stream) for sequence header metadata
 * (width, height, fps) and picture count so it can be cleanly extracted as a playable .mpg video.
 */
export function parseMpeg2Stream(rawBytes: Uint8Array, metadata: DicomMetadata): ParsedMpeg2Stream {
  const elementary =
    demuxMpegTransportStream(rawBytes) ?? demuxMpegProgramStream(rawBytes) ?? rawBytes;

  let width = metadata.columns;
  let height = metadata.rows;
  let fps = metadata.cineRate || 25;
  let pictureCount = 0;

  for (let i = 0; i + 3 < elementary.byteLength; i++) {
    if (elementary[i] === 0x00 && elementary[i + 1] === 0x00 && elementary[i + 2] === 0x01) {
      const code = elementary[i + 3];
      if (code === 0xb3 && i + 7 < elementary.byteLength && width === metadata.columns) {
        // Sequence Header: 12-bit horizontal_size, 12-bit vertical_size, 4-bit aspect, 4-bit frame_rate_code
        const w = (elementary[i + 4] << 4) | (elementary[i + 5] >> 4);
        const h = ((elementary[i + 5] & 0x0f) << 8) | elementary[i + 6];
        const fpsCode = elementary[i + 7] & 0x0f;
        if (w > 0 && h > 0) {
          width = w;
          height = h;
        }
        if (MPEG2_FRAME_RATES[fpsCode]) {
          fps = MPEG2_FRAME_RATES[fpsCode];
        }
      } else if (code === 0x00) {
        pictureCount++;
      }
    }
  }

  return {
    width,
    height,
    fps,
    pictureCount: Math.max(1, pictureCount || metadata.numberOfFrames),
    streamBytes: rawBytes,
  };
}

/**
 * Renders a crisp technical placeholder RGBA frame when an encapsulated MPEG-2 or H.264 stream
 * cannot be frame-decoded in the current browser, while still allowing lossless raw stream export.
 */
export function buildStreamFallbackFrame(
  width: number,
  height: number
): DecodedFrame {
  const w = Math.max(64, Math.min(width || 320, 640));
  const h = Math.max(64, Math.min(height || 240, 480));
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dst = (y * w + x) * 4;
      const grid = x % 32 === 0 || y % 32 === 0 ? 22 : 12;
      rgba[dst] = grid;
      rgba[dst + 1] = grid + 4;
      rgba[dst + 2] = grid + 10;
      rgba[dst + 3] = 255;
    }
  }
  return {rgba, width: w, height: h, samplesPerPixel: 3};
}

export function buildRawVideoStreamInfo(
  rawBytes: Uint8Array,
  transferSyntaxUid: string
): RawVideoStream {
  if (isH264TransferSyntax(transferSyntaxUid)) {
    return {
      bytes: rawBytes,
      extension: 'h264',
      mimeType: 'video/h264',
      codecLabel: 'MPEG-4 AVC / H.264',
    };
  }
  return {
    bytes: rawBytes,
    extension: 'mpg',
    mimeType: 'video/mpeg',
    codecLabel: 'MPEG-2 Video',
  };
}
