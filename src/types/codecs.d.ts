declare module 'jpeg-lossless-decoder-js' {
  export class Decoder {
    numComp: number;
    numBytes: number;
    decode(buffer: ArrayBuffer, byteOffset?: number, length?: number): Uint8Array | Uint16Array;
    decompress(buffer: ArrayBuffer, byteOffset?: number, length?: number): ArrayBuffer;
  }
  const mod: {Decoder: typeof Decoder};
  export default mod;
}

declare module 'jpeg2000' {
  export interface JpxTile {
    left: number;
    top: number;
    width: number;
    height: number;
    items: Uint8Array | Uint16Array | Int16Array | Int32Array;
  }
  export class JpxImage {
    width: number;
    height: number;
    componentsCount: number;
    tiles: JpxTile[];
    parse(data: Uint8Array): void;
  }
  const mod: {JpxImage: typeof JpxImage};
  export default mod;
}

declare module 'jpeg-js' {
  export interface DecodeOptions {
    useTArray?: boolean;
    colorTransform?: boolean;
    formatAsRGBA?: boolean;
    tolerantDecoding?: boolean;
    maxResolutionInMP?: number;
    maxMemoryUsageInMB?: number;
  }
  export interface RawImageData {
    width: number;
    height: number;
    data: Uint8Array;
  }
  export function decode(jpegData: Uint8Array | ArrayBuffer, opts?: DecodeOptions): RawImageData;
  export function encode(imgData: RawImageData, quality?: number): {data: Uint8Array; width: number; height: number};
  const mod: {decode: typeof decode; encode: typeof encode};
  export default mod;
}
