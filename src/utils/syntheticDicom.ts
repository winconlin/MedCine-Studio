/**
 * Pure TypeScript DICOM Part-10 binary file generator.
 * Produces spec-compliant Explicit VR Little Endian (.dcm) buffers with real medical
 * anatomical phantom imagery so users can immediately test cine playback, CT Hounsfield
 * windowing presets (Lung / Soft Tissue / Bone), anonymization, and blackout masking
 * without needing external sample files.
 */

interface RawTagDef {
  group: number;
  element: number;
  vr: string;
  value: string | number | Uint8Array;
}

const LONG_VRS = new Set(['OB', 'OW', 'OF', 'SQ', 'UT', 'UN']);

function encodeTag(tag: RawTagDef): Uint8Array {
  const isLong = LONG_VRS.has(tag.vr);
  let payload: Uint8Array;

  if (tag.value instanceof Uint8Array) {
    payload = tag.value;
  } else if (tag.vr === 'US') {
    payload = new Uint8Array(2);
    new DataView(payload.buffer).setUint16(0, Number(tag.value), true);
  } else if (tag.vr === 'UL') {
    payload = new Uint8Array(4);
    new DataView(payload.buffer).setUint32(0, Number(tag.value), true);
  } else {
    const str = String(tag.value);
    const bytes = new TextEncoder().encode(str);
    if (bytes.length % 2 === 1) {
      payload = new Uint8Array(bytes.length + 1);
      payload.set(bytes);
      payload[bytes.length] = tag.vr === 'UI' ? 0x00 : 0x20;
    } else {
      payload = bytes;
    }
  }

  // Pad binary payloads to even length per DICOM spec
  if (payload.length % 2 === 1) {
    const padded = new Uint8Array(payload.length + 1);
    padded.set(payload);
    payload = padded;
  }

  const headerLen = isLong ? 12 : 8;
  const out = new Uint8Array(headerLen + payload.length);
  const view = new DataView(out.buffer);
  view.setUint16(0, tag.group, true);
  view.setUint16(2, tag.element, true);
  out[4] = tag.vr.charCodeAt(0);
  out[5] = tag.vr.charCodeAt(1);

  if (isLong) {
    view.setUint16(6, 0, true);
    view.setUint32(8, payload.length, true);
  } else {
    view.setUint16(6, payload.length, true);
  }

  out.set(payload, headerLen);
  return out;
}

function concatUint8Arrays(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function buildDicomPart10(tags: RawTagDef[]): Uint8Array {
  const preamble = new Uint8Array(132);
  preamble[128] = 'D'.charCodeAt(0);
  preamble[129] = 'I'.charCodeAt(0);
  preamble[130] = 'C'.charCodeAt(0);
  preamble[131] = 'M'.charCodeAt(0);

  // Meta information group (0002,xxxx)
  const metaTransferSyntax = encodeTag({
    group: 0x0002,
    element: 0x0010,
    vr: 'UI',
    value: '1.2.840.10008.1.2.1', // Explicit VR Little Endian
  });
  const metaGroupLen = encodeTag({
    group: 0x0002,
    element: 0x0000,
    vr: 'UL',
    value: metaTransferSyntax.length,
  });

  const sortedTags = [...tags].sort((a, b) =>
    a.group !== b.group ? a.group - b.group : a.element - b.element
  );

  const encoded = sortedTags.map(encodeTag);
  return concatUint8Arrays([preamble, metaGroupLen, metaTransferSyntax, ...encoded]);
}

function pseudoNoise(x: number, y: number, seed: number): number {
  const n = Math.sin(x * 12.9898 + y * 78.233 + seed * 37.719) * 43758.5453;
  return n - Math.floor(n);
}

/**
 * 1) Moving-Image Echocardiography (US) Cine Loop — 28 frames, 320x240, 20 FPS
 * Includes realistic beating 4-chamber heart in ultrasound sector + simulated burned-in PHI strip at top!
 */
export function generateSyntheticEchoDicom(): Uint8Array {
  const width = 320;
  const height = 240;
  const frames = 28;
  const pixels = new Uint8Array(width * height * frames);

  const apexX = width / 2;
  const apexY = 34;

  for (let f = 0; f < frames; f++) {
    const phase = (f / frames) * Math.PI * 2;
    const systole = Math.pow(0.5 + 0.5 * Math.sin(phase), 1.6); // 0 = diastole, 1 = systole
    const frameOffset = f * width * height;

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        let val = 8;

        // Simulated burned-in ultrasound header bar (top 11%) so users can test pixel blackout!
        if (y >= 4 && y <= 22 && x >= 10 && x <= 310) {
          val = 22;
          // Synthetic white pixel glyphs representing burned-in name/date header
          if (y >= 8 && y <= 17) {
            const block = Math.floor((x - 16) / 6);
            const inGlyph = (x - 16) % 6 < 4;
            if (inGlyph && ((block >= 0 && block <= 18) || (block >= 32 && block <= 44))) {
              const pat = ((block * 7 + y * 3) % 5) !== 0;
              if (pat) val = 215;
            }
          }
          pixels[frameOffset + y * width + x] = val;
          continue;
        }

        const dx = x - apexX;
        const dy = y - apexY;
        const r = Math.hypot(dx, dy);
        const angle = Math.atan2(dx, dy);

        // Ultrasound sector cone
        if (dy > 4 && r < 194 && Math.abs(angle) < 0.72) {
          // Base acoustic speckle
          const speckle = pseudoNoise(x * 0.8, y * 0.8, f * 0.15) * 42;
          const depthAtten = 1 - r / 260;
          val = 24 + speckle * depthAtten;

          // Heart outer myocardial ellipse contracting in systole
          const heartCx = apexX;
          const heartCy = 128;
          const rx = 56 - systole * 10;
          const ry = 68 - systole * 9;
          const hNorm = Math.hypot((x - heartCx) / rx, (y - heartCy) / ry);

          // Left & Right Ventricle / Atrium dark blood pools
          const lv = Math.hypot((x - (heartCx + 15)) / (21 - systole * 6.5), (y - (heartCy - 18)) / (28 - systole * 5));
          const rv = Math.hypot((x - (heartCx - 17)) / (18 - systole * 4.5), (y - (heartCy - 16)) / (24 - systole * 4));
          const la = Math.hypot((x - (heartCx + 14)) / (18 + systole * 2.5), (y - (heartCy + 26)) / (18 + systole * 2));
          const ra = Math.hypot((x - (heartCx - 16)) / (16 + systole * 2), (y - (heartCy + 24)) / (17 + systole * 2));

          if (hNorm < 1.12 && hNorm > 0.84) {
            // Bright myocardium wall
            val += (135 + speckle * 0.9) * depthAtten;
          } else if (hNorm <= 0.84) {
            // Septum + valve plane
            const inBlood = lv < 1 || rv < 1 || la < 1 || ra < 1;
            if (inBlood) {
              val = 12 + speckle * 0.25;
            } else {
              // Interventricular septum & mitral/tricuspid valves
              val += (120 + speckle * 0.8) * depthAtten;
            }
          }

          // Animated mitral valve leaflets opening in diastole
          const valveAngle = 0.25 + (1 - systole) * 0.55;
          const vx = x - (heartCx + 14);
          const vy = y - (heartCy + 6);
          if (Math.abs(vx) < 16 && Math.abs(vy + Math.abs(vx) * valveAngle) < 2.2) {
            val = 215;
          }

          // Depth scale ticks on right edge of sector
          if (Math.abs(angle - 0.68) < 0.025 && Math.round(r) % 24 < 2) {
            val = 230;
          }
        }

        pixels[frameOffset + y * width + x] = Math.max(0, Math.min(255, Math.round(val)));
      }
    }
  }

  return buildDicomPart10([
    {group: 0x0008, element: 0x0005, vr: 'CS', value: 'ISO_IR 192'},
    {group: 0x0008, element: 0x0020, vr: 'DA', value: '20261114'},
    {group: 0x0008, element: 0x0030, vr: 'TM', value: '094218'},
    {group: 0x0008, element: 0x0060, vr: 'CS', value: 'US'},
    {group: 0x0008, element: 0x0070, vr: 'LO', value: 'GE Vivid E95'},
    {group: 0x0008, element: 0x0080, vr: 'LO', value: 'Universitätsklinikum Kardiologie'},
    {group: 0x0008, element: 0x1030, vr: 'LO', value: 'Transthorakale Echokardiographie'},
    {group: 0x0008, element: 0x103e, vr: 'LO', value: 'Apikaler 4-Kammer-Blick Cine'},
    {group: 0x0010, element: 0x0010, vr: 'PN', value: 'WEBER^STEFAN'},
    {group: 0x0010, element: 0x0020, vr: 'LO', value: 'UKM-2026-88412'},
    {group: 0x0010, element: 0x0030, vr: 'DA', value: '19680419'},
    {group: 0x0010, element: 0x0040, vr: 'CS', value: 'M'},
    {group: 0x0018, element: 0x0040, vr: 'IS', value: '20'},
    {group: 0x0020, element: 0x0010, vr: 'SH', value: 'ECHO-402'},
    {group: 0x0028, element: 0x0002, vr: 'US', value: 1},
    {group: 0x0028, element: 0x0004, vr: 'CS', value: 'MONOCHROME2'},
    {group: 0x0028, element: 0x0008, vr: 'IS', value: String(frames)},
    {group: 0x0028, element: 0x0010, vr: 'US', value: height},
    {group: 0x0028, element: 0x0011, vr: 'US', value: width},
    {group: 0x0028, element: 0x0100, vr: 'US', value: 8},
    {group: 0x0028, element: 0x0101, vr: 'US', value: 8},
    {group: 0x0028, element: 0x0102, vr: 'US', value: 7},
    {group: 0x0028, element: 0x0103, vr: 'US', value: 0},
    {group: 0x0028, element: 0x1050, vr: 'DS', value: '128'},
    {group: 0x0028, element: 0x1051, vr: 'DS', value: '255'},
    {group: 0x7fe0, element: 0x0010, vr: 'OB', value: pixels},
  ]);
}

/**
 * 2) Single-Image 16-bit CT Thorax Slice — 320x320 with real Hounsfield Unit (HU) scale!
 * RescaleIntercept = -1024 so switching between CT Lung (-600/1500), CT Soft Tissue (40/400),
 * and CT Bone (400/1800) produces authentic radiological contrast changes.
 */
export function generateSyntheticCtThoraxDicom(): Uint8Array {
  const size = 320;
  const rawBuffer = new Uint8Array(size * size * 2);
  const view = new DataView(rawBuffer.buffer);
  const cx = size / 2;
  const cy = size / 2;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let hu = -1000; // Air

      const dx = x - cx;
      const dy = y - cy;
      const body = Math.hypot(dx / 128, dy / 96);

      if (body <= 1.0) {
        // Subcutaneous fat & chest wall soft tissue
        hu = body > 0.9 ? -85 : 42;

        // Left & right lung fields (-740 HU with vascular markings)
        const leftLung = Math.hypot((dx + 48) / 48, (dy + 4) / 62);
        const rightLung = Math.hypot((dx - 48) / 48, (dy + 4) / 62);
        if (leftLung < 1.0 || rightLung < 1.0) {
          const vesselPattern =
            Math.sin(dx * 0.16) * Math.cos(dy * 0.16) +
            Math.sin((dx + dy) * 0.28) * 0.5;
          hu = -780 + (vesselPattern > 0.72 ? 420 : vesselPattern * 65);
          // Subtle pulmonary nodule in right lung for clinical inspection
          if (Math.hypot(dx - 54, dy + 12) < 6.5) {
            hu = -90;
          }
        }

        // Mediastinum & heart (+55 HU, contrast-enhanced aorta +240 HU)
        const heart = Math.hypot((dx + 8) / 34, (dy - 14) / 36);
        if (heart < 1.0) {
          hu = 55;
        }
        const aorta = Math.hypot(dx - 6, dy + 24);
        if (aorta < 11) {
          hu = 230;
        }
        const trachea = Math.hypot(dx, dy - 18);
        if (trachea < 9) {
          hu = -960;
        }

        // Thoracic vertebra (Bone +750 to +1050 HU)
        const spine = Math.hypot(dx / 18, (dy - 54) / 16);
        if (spine < 1.0) {
          const spinalCanal = Math.hypot(dx / 7, (dy - 58) / 6);
          hu = spinalCanal < 1.0 ? 25 : spine > 0.76 ? 1050 : 620;
        }

        // Sternum & ribs around chest wall
        const sternum = Math.hypot(dx / 12, (dy + 76) / 6);
        if (sternum < 1.0) hu = 780;

        if (body > 0.81 && body < 0.88) {
          const ribAngle = Math.atan2(dy, dx);
          if (Math.abs(Math.sin(ribAngle * 6)) > 0.75) {
            hu = 880;
          }
        }
      }

      // Add subtle realistic CT quantum noise
      hu += (pseudoNoise(x, y, 7) - 0.5) * 18;
      const stored = Math.max(0, Math.min(4095, Math.round(hu + 1024)));
      view.setUint16((y * size + x) * 2, stored, true);
    }
  }

  return buildDicomPart10([
    {group: 0x0008, element: 0x0005, vr: 'CS', value: 'ISO_IR 192'},
    {group: 0x0008, element: 0x0020, vr: 'DA', value: '20261119'},
    {group: 0x0008, element: 0x0030, vr: 'TM', value: '141502'},
    {group: 0x0008, element: 0x0060, vr: 'CS', value: 'CT'},
    {group: 0x0008, element: 0x0070, vr: 'LO', value: 'SIEMENS SOMATOM Force'},
    {group: 0x0008, element: 0x0080, vr: 'LO', value: 'Radiologie Zentrum Mitte'},
    {group: 0x0008, element: 0x1030, vr: 'LO', value: 'CT Thorax KM venös'},
    {group: 0x0008, element: 0x103e, vr: 'LO', value: 'Axial 1.5mm Lunge/Weichteil'},
    {group: 0x0010, element: 0x0010, vr: 'PN', value: 'SCHMIDT^CLARA'},
    {group: 0x0010, element: 0x0020, vr: 'LO', value: 'RAD-2026-51094'},
    {group: 0x0010, element: 0x0030, vr: 'DA', value: '19750912'},
    {group: 0x0010, element: 0x0040, vr: 'CS', value: 'F'},
    {group: 0x0020, element: 0x0010, vr: 'SH', value: 'CT-8891'},
    {group: 0x0028, element: 0x0002, vr: 'US', value: 1},
    {group: 0x0028, element: 0x0004, vr: 'CS', value: 'MONOCHROME2'},
    {group: 0x0028, element: 0x0008, vr: 'IS', value: '1'},
    {group: 0x0028, element: 0x0010, vr: 'US', value: size},
    {group: 0x0028, element: 0x0011, vr: 'US', value: size},
    {group: 0x0028, element: 0x0100, vr: 'US', value: 16},
    {group: 0x0028, element: 0x0101, vr: 'US', value: 12},
    {group: 0x0028, element: 0x0102, vr: 'US', value: 11},
    {group: 0x0028, element: 0x0103, vr: 'US', value: 0},
    {group: 0x0028, element: 0x1050, vr: 'DS', value: '-600'},
    {group: 0x0028, element: 0x1051, vr: 'DS', value: '1500'},
    {group: 0x0028, element: 0x1052, vr: 'DS', value: '-1024'},
    {group: 0x0028, element: 0x1053, vr: 'DS', value: '1'},
    {group: 0x7fe0, element: 0x0010, vr: 'OW', value: rawBuffer},
  ]);
}

/**
 * 3) Multi-Slice Axial T2 Brain MRI Stack — 20 frames, 256x256, 10 FPS
 */
export function generateSyntheticMrBrainDicom(): Uint8Array {
  const size = 256;
  const frames = 20;
  const rawBuffer = new Uint8Array(size * size * frames * 2);
  const view = new DataView(rawBuffer.buffer);
  const cx = size / 2;
  const cy = size / 2;

  for (let f = 0; f < frames; f++) {
    // Slice height progression from inferior to superior (-1 .. +1)
    const z = (f / (frames - 1)) * 2 - 1;
    const headScale = Math.sqrt(Math.max(0.32, 1 - z * z * 0.52));
    const framePixelOffset = f * size * size;

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const dx = (x - cx) / headScale;
        const dy = (y - cy) / headScale;
        let intensity = 20;

        const skullOuter = Math.hypot(dx / 86, dy / 104);
        const skullInner = Math.hypot(dx / 78, dy / 95);

        if (skullOuter <= 1.0) {
          if (skullInner > 1.0) {
            // Scalp bright, cortical bone dark on T2
            intensity = skullOuter > 0.94 ? 680 : 120;
          } else {
            // Brain parenchyma with sulcal/gyral cortical folds
            const folds =
              Math.sin(dx * 0.22 + z * 2) * Math.cos(dy * 0.22 - z * 2) +
              Math.sin((dx - dy) * 0.14);
            // Midline interhemispheric fissure (bright CSF on T2)
            const midline = Math.abs(dx) < 2.2 && Math.abs(dy) > 12;
            // Lateral ventricles prominent near z = 0
            const ventScale = Math.max(0, 1 - Math.abs(z) * 1.7);
            const leftVent =
              ventScale > 0.1 &&
              Math.hypot((dx + 14) / (10 * ventScale), (dy + 4) / (26 * ventScale)) < 1.0;
            const rightVent =
              ventScale > 0.1 &&
              Math.hypot((dx - 14) / (10 * ventScale), (dy + 4) / (26 * ventScale)) < 1.0;

            if (midline || leftVent || rightVent) {
              intensity = 1080; // Bright CSF on T2
            } else if (skullInner > 0.88) {
              // Cortical ribbon + CSF sulci
              intensity = folds > 0.55 ? 920 : 540;
            } else {
              // White matter slightly darker than gray matter on T2
              intensity = 380 + folds * 45;
            }
          }
        }

        intensity += (pseudoNoise(x, y, f + 20) - 0.5) * 32;
        const stored = Math.max(0, Math.min(2048, Math.round(intensity)));
        view.setUint16((framePixelOffset + y * size + x) * 2, stored, true);
      }
    }
  }

  return buildDicomPart10([
    {group: 0x0008, element: 0x0005, vr: 'CS', value: 'ISO_IR 192'},
    {group: 0x0008, element: 0x0020, vr: 'DA', value: '20261124'},
    {group: 0x0008, element: 0x0030, vr: 'TM', value: '112845'},
    {group: 0x0008, element: 0x0060, vr: 'CS', value: 'MR'},
    {group: 0x0008, element: 0x0070, vr: 'LO', value: 'Philips Ingenia 3.0T'},
    {group: 0x0008, element: 0x0080, vr: 'LO', value: 'Neurozentrum Süd'},
    {group: 0x0008, element: 0x1030, vr: 'LO', value: 'MRT Schädel nativ'},
    {group: 0x0008, element: 0x103e, vr: 'LO', value: 'T2 TSE Axial Stack'},
    {group: 0x0010, element: 0x0010, vr: 'PN', value: 'KRAUSE^MIRIAM'},
    {group: 0x0010, element: 0x0020, vr: 'LO', value: 'NEU-2026-30417'},
    {group: 0x0010, element: 0x0030, vr: 'DA', value: '19890207'},
    {group: 0x0010, element: 0x0040, vr: 'CS', value: 'F'},
    {group: 0x0018, element: 0x0040, vr: 'IS', value: '10'},
    {group: 0x0020, element: 0x0010, vr: 'SH', value: 'MR-219'},
    {group: 0x0028, element: 0x0002, vr: 'US', value: 1},
    {group: 0x0028, element: 0x0004, vr: 'CS', value: 'MONOCHROME2'},
    {group: 0x0028, element: 0x0008, vr: 'IS', value: String(frames)},
    {group: 0x0028, element: 0x0010, vr: 'US', value: size},
    {group: 0x0028, element: 0x0011, vr: 'US', value: size},
    {group: 0x0028, element: 0x0100, vr: 'US', value: 16},
    {group: 0x0028, element: 0x0101, vr: 'US', value: 12},
    {group: 0x0028, element: 0x0102, vr: 'US', value: 11},
    {group: 0x0028, element: 0x0103, vr: 'US', value: 0},
    {group: 0x0028, element: 0x1050, vr: 'DS', value: '600'},
    {group: 0x0028, element: 0x1051, vr: 'DS', value: '1200'},
    {group: 0x7fe0, element: 0x0010, vr: 'OW', value: rawBuffer},
  ]);
}

export interface DemoStudyFile {
  fileName: string;
  bytes: Uint8Array;
}

export function createDemoDicomFiles(): DemoStudyFile[] {
  return [
    {fileName: 'ECHO_APICAL_4CH.dcm', bytes: generateSyntheticEchoDicom()},
    {fileName: 'THORAX_CT_SLICE.dcm', bytes: generateSyntheticCtThoraxDicom()},
    {fileName: 'NEURO_MR_AXIAL.dcm', bytes: generateSyntheticMrBrainDicom()},
  ];
}
