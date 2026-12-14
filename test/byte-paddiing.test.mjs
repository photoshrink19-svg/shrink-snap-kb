import assert from "node:assert/strict";
import test from "node:test";
import { crc32, padJpegToMinBytes, padPngToMinBytes } from "../dist/index.js";

test("padJpegToMinBytes grows minimal JPEG cleanly before EOI marker", async () => {
  const minimalJpeg = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x02, 0xff, 0xd9])], {
    type: "image/jpeg",
  });
  const targetBytes = 25 * 1024;
  const padded = await padJpegToMinBytes(minimalJpeg, targetBytes);
  const out = new Uint8Array(await padded.arrayBuffer());

  assert.ok(out.length >= targetBytes, `expected >= ${targetBytes}, got ${out.length}`);
  assert.equal(out[0], 0xff);
  assert.equal(out[1], 0xd8);
  assert.equal(out[out.length - 2], 0xff);
  assert.equal(out[out.length - 1], 0xd9);
  assert.equal(out[6], 0xff);
  assert.equal(out[7], 0xfe, "expected COM marker (FF FE) inserted right before EOI");
});

test("padPngToMinBytes inserts valid tEXt chunk with CRC-32 before IEND", async () => {
  const signatureAndHead = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
  const iend = new Uint8Array([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
  const minimalPng = new Blob([signatureAndHead, iend], { type: "image/png" });

  const targetBytes = 20 * 1024;
  const padded = await padPngToMinBytes(minimalPng, targetBytes);
  const out = new Uint8Array(await padded.arrayBuffer());

  assert.ok(out.length >= targetBytes, `expected >= ${targetBytes}, got ${out.length}`);
  assert.equal(String.fromCharCode(out[16], out[17], out[18], out[19]), "tEXt");

  const view = new DataView(out.buffer);
  const dataLen = view.getUint32(12, false);
  const storedCrc = view.getUint32(12 + 8 + dataLen, false);
  const computedCrc = crc32(out.subarray(12 + 4, 12 + 8 + dataLen));
  assert.equal(storedCrc, computedCrc);

  const tailType = String.fromCharCode(
    out[out.length - 8],
    out[out.length - 7],
    out[out.length - 6],
    out[out.length - 5]
  );
  assert.equal(tailType, "IEND");
});
