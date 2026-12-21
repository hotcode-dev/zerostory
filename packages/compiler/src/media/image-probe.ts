export type ProbedImageFormat = "png" | "webp" | "jpeg";
export type ProbedAudioFormat = "mp3" | "ogg" | "wav";

export interface ImageProbeLimits {
  maxBytes?: number;
  maxDimension?: number;
  maxPixels?: number;
}

export interface ImageProbeResult {
  format: ProbedImageFormat;
  width: number;
  height: number;
  bytes: number;
}

export interface AudioProbeResult {
  format: ProbedAudioFormat;
  bytes: number;
}

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function probePng(buf: Buffer): { width: number; height: number } | null {
  if (buf.byteLength < 24) return null;
  if (!buf.subarray(0, 8).equals(PNG_MAGIC)) return null;
  if (buf.subarray(12, 16).toString("ascii") !== "IHDR") return null;
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (width <= 0 || height <= 0) return null;
  return { width, height };
}

function probeWebp(buf: Buffer): { width: number; height: number } | null {
  if (buf.byteLength < 30) return null;
  if (buf.subarray(0, 4).toString("ascii") !== "RIFF") return null;
  if (buf.subarray(8, 12).toString("ascii") !== "WEBP") return null;
  const chunkType = buf.subarray(12, 16).toString("ascii");

  if (chunkType === "VP8X") {
    const width = 1 + buf.readUIntLE(24, 3);
    const height = 1 + buf.readUIntLE(27, 3);
    return width > 0 && height > 0 ? { width, height } : null;
  }
  if (chunkType === "VP8L") {
    if (buf[20] !== 0x2f) return null;
    const b0 = buf[21] ?? 0;
    const b1 = buf[22] ?? 0;
    const b2 = buf[23] ?? 0;
    const b3 = buf[24] ?? 0;
    const width = 1 + (((b1 & 0x3f) << 8) | b0);
    const height = 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6));
    return width > 0 && height > 0 ? { width, height } : null;
  }
  if (chunkType === "VP8 ") {
    if (buf[23] !== 0x9d || buf[24] !== 0x01 || buf[25] !== 0x2a) return null;
    const width = buf.readUInt16LE(26) & 0x3fff;
    const height = buf.readUInt16LE(28) & 0x3fff;
    return width > 0 && height > 0 ? { width, height } : null;
  }
  return null;
}

function probeJpeg(buf: Buffer): { width: number; height: number } | null {
  if (buf.byteLength < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;

  let offset = 2;
  while (offset < buf.byteLength) {
    // Skip any 0xFF padding bytes
    while (offset < buf.byteLength && buf[offset] === 0xff) {
      offset++;
    }
    if (offset >= buf.byteLength) return null;
    const marker = buf[offset];
    if (marker === undefined) return null;
    offset++;

    // Stop at SOS (0xDA) or EOI (0xD9)
    if (marker === 0xda || marker === 0xd9) return null;
    // Standalone markers without length field (TEM, RST0..RST7)
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;

    if (offset + 2 > buf.byteLength) return null;
    const segLen = buf.readUInt16BE(offset);
    if (segLen < 2 || offset + segLen > buf.byteLength) return null;

    // SOF0 (0xC0), SOF1 (0xC1), SOF2 (0xC2)
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (segLen < 7) return null;
      const height = buf.readUInt16BE(offset + 3);
      const width = buf.readUInt16BE(offset + 5);
      if (width <= 0 || height <= 0) return null;
      return { width, height };
    }

    offset += segLen;
  }
  return null;
}

export function probeImageBuffer(
  buf: Buffer,
  expectedExt: ProbedImageFormat,
  limits: ImageProbeLimits = {},
): ImageProbeResult {
  const maxBytes = limits.maxBytes ?? 524_288;
  const maxDimension = limits.maxDimension ?? 4_096;
  const maxPixels = limits.maxPixels ?? 16_777_216;

  if (buf.byteLength === 0) {
    throw new Error("Image file is empty.");
  }
  if (buf.byteLength > maxBytes) {
    throw new Error(`Image exceeds ${maxBytes} byte limit (${buf.byteLength} bytes).`);
  }

  let dims: { width: number; height: number } | null = null;
  if (expectedExt === "png") dims = probePng(buf);
  else if (expectedExt === "webp") dims = probeWebp(buf);
  else if (expectedExt === "jpeg") dims = probeJpeg(buf);

  if (!dims) {
    throw new Error(`Invalid or corrupt ${expectedExt.toUpperCase()} binary header.`);
  }
  if (dims.width > maxDimension || dims.height > maxDimension) {
    throw new Error(
      `Image dimensions ${dims.width}x${dims.height} exceed maxImageDimension (${maxDimension}).`,
    );
  }
  if (dims.width * dims.height > maxPixels) {
    throw new Error(
      `Image pixel count (${dims.width * dims.height}) exceeds maxImagePixels (${maxPixels}).`,
    );
  }

  return {
    format: expectedExt,
    width: dims.width,
    height: dims.height,
    bytes: buf.byteLength,
  };
}

export function probeAudioBuffer(
  buf: Buffer,
  expectedExt: ProbedAudioFormat,
  maxBytes = 5_242_880,
): AudioProbeResult {
  if (buf.byteLength === 0) {
    throw new Error("Audio file is empty.");
  }
  if (buf.byteLength > maxBytes) {
    throw new Error(`Audio exceeds ${maxBytes} byte limit (${buf.byteLength} bytes).`);
  }

  if (expectedExt === "mp3") {
    const isId3 = buf.byteLength >= 3 && buf.subarray(0, 3).toString("ascii") === "ID3";
    const isMpegSync =
      buf.byteLength >= 2 &&
      buf[0] === 0xff &&
      (buf[1] === 0xfb || buf[1] === 0xf3 || buf[1] === 0xf2);
    if (!isId3 && !isMpegSync) {
      throw new Error("Invalid MP3 header (expected ID3 tag or MPEG frame sync).");
    }
  } else if (expectedExt === "ogg") {
    if (buf.byteLength < 4 || buf.subarray(0, 4).toString("ascii") !== "OggS") {
      throw new Error("Invalid OGG header (expected OggS magic bytes).");
    }
  } else if (expectedExt === "wav") {
    if (
      buf.byteLength < 12 ||
      buf.subarray(0, 4).toString("ascii") !== "RIFF" ||
      buf.subarray(8, 12).toString("ascii") !== "WAVE"
    ) {
      throw new Error("Invalid WAV header (expected RIFF/WAVE magic bytes).");
    }
  }

  return { format: expectedExt, bytes: buf.byteLength };
}
