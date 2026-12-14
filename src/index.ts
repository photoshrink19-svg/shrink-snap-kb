export type CompressionMode = "max" | "range" | "increase";
export type OutputFormat = "auto" | "image/jpeg" | "image/webp" | "image/png" | "image/avif";

export interface CompressOptions {
  mode?: CompressionMode;
  targetBytes: number;
  minBytes?: number;
  outputFormat?: OutputFormat;
}

export interface CompressResult {
  blob: Blob;
  originalBytes: number;
  outputBytes: number;
  width: number;
  height: number;
  mime: string;
  hitsTarget: boolean;
  qualityLabel: string;
  savingsPercent: number;
}

function resolveMime(
  fileType: string,
  requested: OutputFormat = "auto"
): "image/jpeg" | "image/webp" | "image/png" | "image/avif" {
  if (requested !== "auto") return requested;
  if (fileType === "image/png") return "image/png";
  if (fileType === "image/webp") return "image/webp";
  if (fileType === "image/avif") return "image/avif";
  return "image/jpeg";
}

async function decodeImage(file: Blob): Promise<{
  width: number;
  height: number;
  source: ImageBitmap | HTMLImageElement;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        width: bitmap.width,
        height: bitmap.height,
        source: bitmap,
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fallback to HTMLImageElement
    }
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not decode image."));
      el.src = objectUrl;
    });
    return {
      width: img.naturalWidth,
      height: img.naturalHeight,
      source: img,
      cleanup: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

function renderToCanvas(
  source: ImageBitmap | HTMLImageElement,
  width: number,
  height: number,
  opaqueBackground: boolean
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    throw new Error("Canvas 2D context is unavailable.");
  }
  if (opaqueBackground) {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
  }
  ctx.drawImage(source, 0, 0, width, height);
  return canvas;
}

export function canvasToBlob(
  canvas: HTMLCanvasElement,
  mime: string,
  quality?: number
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error(`Browser could not encode ${mime}.`));
          return;
        }
        resolve(blob);
      },
      mime,
      quality
    );
  });
}

export async function padJpegToMinBytes(blob: Blob, targetBytes: number): Promise<Blob> {
  if (blob.size >= targetBytes) return blob;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let eoiIndex = bytes.length - 2;
  if (bytes.length < 4 || bytes[eoiIndex] !== 0xff || bytes[eoiIndex + 1] !== 0xd9) {
    eoiIndex = bytes.length;
  }

  let needed = targetBytes - bytes.length;
  const segments: Uint8Array[] = [];
  while (needed > 0) {
    const payloadLen = Math.min(65531, Math.max(1, needed - 4));
    const segLen = payloadLen + 2;
    const seg = new Uint8Array(4 + payloadLen);
    seg[0] = 0xff;
    seg[1] = 0xfe;
    seg[2] = (segLen >> 8) & 0xff;
    seg[3] = segLen & 0xff;
    seg.fill(0x20, 4);
    segments.push(seg);
    needed -= seg.length;
  }

  const segTotal = segments.reduce((sum, s) => sum + s.length, 0);
  const out = new Uint8Array(new ArrayBuffer(bytes.length + segTotal));
  out.set(bytes.subarray(0, eoiIndex), 0);
  let offset = eoiIndex;
  for (const s of segments) {
    out.set(s, offset);
    offset += s.length;
  }
  out.set(bytes.subarray(eoiIndex), offset);
  return new Blob([out], { type: "image/jpeg" });
}

export function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

export async function padPngToMinBytes(blob: Blob, targetBytes: number): Promise<Blob> {
  if (blob.size >= targetBytes) return blob;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (bytes.length < 20) return blob;

  const iendStart = bytes.length - 12;
  const keyword = new TextEncoder().encode("Comment\0");
  const needed = Math.max(1, targetBytes - bytes.length - 12 - keyword.length);
  const data = new Uint8Array(keyword.length + needed);
  data.set(keyword, 0);
  data.fill(0x20, keyword.length);

  const chunk = new Uint8Array(12 + data.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length, false);
  chunk.set([0x74, 0x45, 0x58, 0x74], 4);
  chunk.set(data, 8);
  view.setUint32(8 + data.length, crc32(chunk.subarray(4, 8 + data.length)), false);

  const out = new Uint8Array(new ArrayBuffer(bytes.length + chunk.length));
  out.set(bytes.subarray(0, iendStart), 0);
  out.set(chunk, iendStart);
  out.set(bytes.subarray(iendStart), iendStart + chunk.length);
  return new Blob([out], { type: "image/png" });
}

export async function compressLossyToTarget(
  canvas: HTMLCanvasElement,
  mime: "image/jpeg" | "image/webp" | "image/avif",
  targetBytes: number
): Promise<{ blob: Blob; quality: number; hitsTarget: boolean }> {
  const highBlob = await canvasToBlob(canvas, mime, 0.95);
  if (highBlob.type !== mime && mime === "image/avif") {
    throw new Error("AVIF encoding is not supported in this browser.");
  }
  if (highBlob.size <= targetBytes) {
    return { blob: highBlob, quality: 0.95, hitsTarget: true };
  }

  const floorBlob = await canvasToBlob(canvas, mime, 0.02);
  if (floorBlob.size > targetBytes) {
    return { blob: floorBlob, quality: 0.02, hitsTarget: false };
  }

  let low = 0.02;
  let high = 0.95;
  let bestBlob = floorBlob;
  let bestQ = 0.02;

  for (let i = 0; i < 9; i++) {
    const mid = (low + high) / 2;
    const candidate = await canvasToBlob(canvas, mime, mid);
    if (candidate.size <= targetBytes) {
      bestBlob = candidate;
      bestQ = mid;
      low = mid;
    } else {
      high = mid;
    }
    if (high - low < 0.012) break;
  }

  return { blob: bestBlob, quality: bestQ, hitsTarget: true };
}

export async function compressImageToTarget(
  file: Blob,
  options: CompressOptions
): Promise<CompressResult> {
  const mode: CompressionMode = options.mode ?? "max";
  const decoded = await decodeImage(file);

  try {
    const { width, height, source } = decoded;
    let targetMime = resolveMime(file.type, options.outputFormat);
    if (mode === "increase" && (!options.outputFormat || options.outputFormat === "auto") && targetMime === "image/webp") {
      targetMime = "image/jpeg";
    }

    const canvas = renderToCanvas(source, width, height, targetMime === "image/jpeg");
    let finalBlob: Blob;
    let hitsTarget = false;
    let qualityLabel = "";

    if (mode === "increase") {
      if (targetMime === "image/png") {
        const lossless = await canvasToBlob(canvas, "image/png");
        finalBlob = lossless.size < options.targetBytes
          ? await padPngToMinBytes(lossless, options.targetBytes)
          : lossless;
        hitsTarget = finalBlob.size >= options.targetBytes;
        qualityLabel = "Lossless PNG";
      } else {
        const maxQ = await canvasToBlob(canvas, targetMime, 0.99);
        finalBlob = maxQ.size >= options.targetBytes
          ? maxQ
          : await padJpegToMinBytes(
              targetMime === "image/jpeg"
                ? maxQ
                : await canvasToBlob(renderToCanvas(source, width, height, true), "image/jpeg", 0.99),
              options.targetBytes
            );
        if (maxQ.size < options.targetBytes) targetMime = "image/jpeg";
        hitsTarget = finalBlob.size >= options.targetBytes;
        qualityLabel = "Quality 99%";
      }
    } else if (mode === "range") {
      const rawMin = options.minBytes ?? Math.round(options.targetBytes * 0.4);
      const maxBytes = Math.max(rawMin + 1024, options.targetBytes);
      const minBytes = Math.min(rawMin, maxBytes - 1024);

      if (targetMime === "image/png") {
        finalBlob = await canvasToBlob(canvas, "image/png");
        qualityLabel = "Lossless PNG";
      } else {
        const res = await compressLossyToTarget(canvas, targetMime, maxBytes);
        finalBlob = res.blob;
        qualityLabel = `Quality ${Math.round(res.quality * 100)}%`;
      }

      if (finalBlob.size < minBytes) {
        const aimBytes = Math.min(maxBytes - 512, Math.round((minBytes + maxBytes) / 2));
        finalBlob = targetMime === "image/png"
          ? await padPngToMinBytes(finalBlob, aimBytes)
          : await padJpegToMinBytes(finalBlob, aimBytes);
      }
      hitsTarget = finalBlob.size >= minBytes && finalBlob.size <= maxBytes;
    } else {
      if (targetMime === "image/png") {
        finalBlob = await canvasToBlob(canvas, "image/png");
        hitsTarget = finalBlob.size <= options.targetBytes;
        qualityLabel = "Lossless PNG";
      } else {
        const res = await compressLossyToTarget(canvas, targetMime, options.targetBytes);
        finalBlob = res.blob;
        hitsTarget = res.hitsTarget;
        qualityLabel = `Quality ${Math.round(res.quality * 100)}%`;
      }
    }

    const savingsPercent = file.size > 0 ? Math.round(((file.size - finalBlob.size) / file.size) * 100) : 0;
    return {
      blob: finalBlob,
      originalBytes: file.size,
      outputBytes: finalBlob.size,
      width,
      height,
      mime: targetMime,
      hitsTarget,
      qualityLabel,
      savingsPercent,
    };
  } finally {
    decoded.cleanup();
  }
}
