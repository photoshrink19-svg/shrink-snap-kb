# shrink-snap-kb

> Zero-upload browser-side exact-KB image compression, Min–Max byte-range solving, and standards-compliant JPEG `COM` / PNG `tEXt` padding in TypeScript.

Extracted from **[Shrink Snap](https://shrinksnaps.com)** — the 100% on-device exact-KB image compressor & pixel resizer.

## Why?

Standard web image compressors only accept a blind quality slider (`70%`), forcing trial-and-error when government portals, job boards, visa forms, or KYC flows enforce strict byte bounds such as:
- **Maximum ceiling:** strictly `<= 50 KB`, `<= 100 KB`, `<= 200 KB`, or `<= 240 KB`
- **Min–Max range:** strictly `20–50 KB` or `100–200 KB`
- **Minimum floor:** grow a small scan cleanly without altering pixel dimensions

`shrink-snap-kb` solves all three directly inside browser memory (`0 KB` uploaded to external servers) while keeping original pixel `width × height` strictly locked.

## How It Works

1. **9-step binary quality search (`compressLossyToTarget`):** Converges on the highest JPEG/WebP/AVIF quality whose encoded output stays `<= targetBytes`.
2. **Standards-compliant byte padding (`padJpegToMinBytes` / `padPngToMinBytes`):**
   - **JPEG:** Inserts valid `COM` (`0xFF 0xFE`) segments right before `EOI` (`0xFF 0xD9`).
   - **PNG:** Inserts a valid `tEXt` (`Comment`) chunk with IEEE 802.3 CRC-32 right before `IEND`.
   - Zero pixel resampling or aspect distortion.

## Quick Usage

```ts
import { compressImageToTarget } from "shrink-snap-kb";

const result = await compressImageToTarget(file, {
  mode: "max", // "max" | "range" | "increase"
  targetBytes: 50 * 1024,
  outputFormat: "image/jpeg",
});

console.log({
  outputBytes: result.outputBytes,
  hitsTarget: result.hitsTarget,
  dimensions: `${result.width}x${result.height}`,
});
```

### Min–Max Range Mode (`20–50 KB`)

```ts
const rangeResult = await compressImageToTarget(file, {
  mode: "range",
  minBytes: 20 * 1024,
  targetBytes: 50 * 1024,
  outputFormat: "image/jpeg",
});
```

## Full Hosted App (Zero Setup)

Need bulk ZIP downloads, iPhone HEIC local decoding, 4× split before/after inspection, PNG palette quantization (`UPNG`), or Pixel / `%` resizing?

- **Online Compressor (50 KB, 20–50 KB Range, 240 KB Passport):** https://shrinksnaps.com/compress-image
- **Pixel & `%` Resizer (Contain, No-Crop Pad, Crop):** https://shrinksnaps.com/resize-image
- **Indonesian & German Editions:** https://shrinksnaps.com/id · https://shrinksnaps.com/de

## Development & Tests

```bash
npm run build
npm test
```

## License

MIT © [Shrink Snap](https://shrinksnaps.com)
