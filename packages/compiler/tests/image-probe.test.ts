import { describe, expect, test } from "bun:test";
import { probeAudioBuffer, probeImageBuffer } from "../src/media/image-probe.ts";

function makePng(width: number, height: number): Buffer {
  const buf = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write("IHDR", 12, "ascii");
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

function makeWebpVP8X(width: number, height: number): Buffer {
  const buf = Buffer.alloc(30);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(22, 4);
  buf.write("WEBP", 8, "ascii");
  buf.write("VP8X", 12, "ascii");
  buf.writeUInt32LE(10, 16);
  buf.writeUIntLE(width - 1, 24, 3);
  buf.writeUIntLE(height - 1, 27, 3);
  return buf;
}

function makeWebpVP8L(width: number, height: number): Buffer {
  const buf = Buffer.alloc(30);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(22, 4);
  buf.write("WEBP", 8, "ascii");
  buf.write("VP8L", 12, "ascii");
  buf[20] = 0x2f;
  const w = width - 1;
  const h = height - 1;
  buf[21] = w & 0xff;
  buf[22] = ((w >> 8) & 0x3f) | ((h & 0x03) << 6);
  buf[23] = (h >> 2) & 0xff;
  buf[24] = (h >> 10) & 0x0f;
  return buf;
}

function makeWebpVP8(width: number, height: number): Buffer {
  const buf = Buffer.alloc(30);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(22, 4);
  buf.write("WEBP", 8, "ascii");
  buf.write("VP8 ", 12, "ascii");
  buf[23] = 0x9d;
  buf[24] = 0x01;
  buf[25] = 0x2a;
  buf.writeUInt16LE(width, 26);
  buf.writeUInt16LE(height, 28);
  return buf;
}

function makeJpeg(width: number, height: number, sofMarker: 0xc0 | 0xc2 = 0xc0): Buffer {
  // SOI + APP0 (length 6) + SOFn (length 9) + EOI
  const buf = Buffer.alloc(2 + 2 + 6 + 2 + 9 + 2);
  let i = 0;
  buf[i++] = 0xff;
  buf[i++] = 0xd8;
  // APP0
  buf[i++] = 0xff;
  buf[i++] = 0xe0;
  buf.writeUInt16BE(6, i);
  i += 6;
  // SOFn
  buf[i++] = 0xff;
  buf[i++] = sofMarker;
  buf.writeUInt16BE(9, i);
  i += 2;
  buf[i++] = 8; // precision
  buf.writeUInt16BE(height, i);
  i += 2;
  buf.writeUInt16BE(width, i);
  i += 2;
  buf[i++] = 3; // components
  buf[i++] = 0;
  buf[i++] = 0xff;
  buf[i++] = 0xd9;
  return buf;
}

describe("image-probe", () => {
  test("probes PNG IHDR dimensions", () => {
    const res = probeImageBuffer(makePng(512, 512), "png");
    expect(res.format).toBe("png");
    expect(res.width).toBe(512);
    expect(res.height).toBe(512);
  });

  test("probes WebP VP8, VP8L, and VP8X dimensions", () => {
    expect(probeImageBuffer(makeWebpVP8(320, 240), "webp")).toMatchObject({
      format: "webp",
      width: 320,
      height: 240,
    });
    expect(probeImageBuffer(makeWebpVP8L(640, 640), "webp")).toMatchObject({
      format: "webp",
      width: 640,
      height: 640,
    });
    expect(probeImageBuffer(makeWebpVP8X(1024, 1024), "webp")).toMatchObject({
      format: "webp",
      width: 1024,
      height: 1024,
    });
  });

  test("probes JPEG skipping APPn markers for SOF0 and SOF2", () => {
    expect(probeImageBuffer(makeJpeg(800, 600, 0xc0), "jpeg")).toMatchObject({
      format: "jpeg",
      width: 800,
      height: 600,
    });
    expect(probeImageBuffer(makeJpeg(1080, 1080, 0xc2), "jpeg")).toMatchObject({
      format: "jpeg",
      width: 1080,
      height: 1080,
    });
  });

  test("rejects corrupt, zero-dimension, and oversized headers", () => {
    expect(() => probeImageBuffer(Buffer.alloc(0), "png")).toThrow(/empty/);
    expect(() => probeImageBuffer(makePng(0, 100), "png")).toThrow(/corrupt/);
    expect(() => probeImageBuffer(Buffer.from("not an image"), "webp")).toThrow(/corrupt/);
    expect(() => probeImageBuffer(makePng(5000, 100), "png", { maxDimension: 4096 })).toThrow(
      /maxImageDimension/,
    );
    expect(() => probeImageBuffer(makePng(1000, 1000), "png", { maxPixels: 500_000 })).toThrow(
      /maxImagePixels/,
    );
  });

  test("probes audio magic bytes for mp3, ogg, and wav", () => {
    expect(probeAudioBuffer(Buffer.from("ID3\x03\x00\x00\x00"), "mp3").format).toBe("mp3");
    expect(probeAudioBuffer(Buffer.from([0xff, 0xfb, 0x90, 0x00]), "mp3").format).toBe("mp3");
    expect(probeAudioBuffer(Buffer.from("OggS\x00\x02\x00\x00"), "ogg").format).toBe("ogg");
    expect(probeAudioBuffer(Buffer.from("RIFF\x24\x00\x00\x00WAVEfmt "), "wav").format).toBe("wav");

    expect(() => probeAudioBuffer(Buffer.from("NOPE"), "mp3")).toThrow(/Invalid MP3/);
    expect(() => probeAudioBuffer(Buffer.from("NOPE"), "ogg")).toThrow(/Invalid OGG/);
    expect(() => probeAudioBuffer(Buffer.from("RIFF\x00\x00\x00\x00AVI "), "wav")).toThrow(
      /Invalid WAV/,
    );
  });
});
