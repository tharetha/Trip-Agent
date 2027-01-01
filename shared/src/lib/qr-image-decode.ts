import type { BrowserQRCodeReader } from "@zxing/browser";

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas 2D context unavailable");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  return [c, ctx];
}

function boostContrast(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;
  // Convert to grayscale and stretch contrast around midpoint to fight glare & dim lighting
  let sum = 0;
  const n = w * h;
  const lum = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const g = Math.round(0.299 * d[o]! + 0.587 * d[o + 1]! + 0.114 * d[o + 2]!);
    lum[i] = g;
    sum += g;
  }
  const mean = sum / Math.max(1, n);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const stretched = Math.max(0, Math.min(255, Math.round((lum[i]! - mean) * 2.1 + 128)));
    d[o] = stretched;
    d[o + 1] = stretched;
    d[o + 2] = stretched;
  }
  ctx.putImageData(imgData, 0, 0);
}

async function tryBarcodeDetector(source: ImageBitmapSource): Promise<string | null> {
  const winAny = window as unknown as {
    BarcodeDetector?: new (opts: { formats: string[] }) => {
      detect: (src: ImageBitmapSource) => Promise<{ rawValue: string }[]>;
    };
  };
  if (!winAny.BarcodeDetector) return null;
  try {
    const found = await new winAny.BarcodeDetector({ formats: ["qr_code"] }).detect(source);
    return found[0]?.rawValue?.trim() || null;
  } catch {
    return null;
  }
}

function tryZxingCanvas(reader: BrowserQRCodeReader, canvas: HTMLCanvasElement): string | null {
  try {
    const res = reader.decodeFromCanvas(canvas);
    return res?.getText()?.trim() || null;
  } catch {
    return null;
  }
}

/**
 * Multi-pass QR decoder designed for high-resolution mobile camera photos over HTTP or HTTPS.
 * Handles EXIF rotation, large 12MP+ photos, glare/shadows, and dense Trip Agent sealed QR payloads.
 */
export async function decodeQrFromImageFile(file: File): Promise<string | null> {
  let bitmap: ImageBitmap | null = null;
  let fallbackImg: HTMLImageElement | null = null;
  let objectUrl: string | null = null;

  try {
    if (typeof createImageBitmap === "function") {
      try {
        bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      } catch {
        bitmap = await createImageBitmap(file);
      }
    }

    let src: CanvasImageSource & ImageBitmapSource;
    let srcW: number;
    let srcH: number;

    if (bitmap) {
      src = bitmap;
      srcW = bitmap.width;
      srcH = bitmap.height;
    } else {
      objectUrl = URL.createObjectURL(file);
      fallbackImg = new Image();
      fallbackImg.src = objectUrl;
      await fallbackImg.decode();
      src = fallbackImg;
      srcW = fallbackImg.naturalWidth || fallbackImg.width;
      srcH = fallbackImg.naturalHeight || fallbackImg.height;
    }

    // Fast path: native BarcodeDetector on full image
    const nativeFull = await tryBarcodeDetector(src);
    if (nativeFull) return nativeFull;

    // Configure ZXing reader with TRY_HARDER when available
    const zxingBrowser = await import("@zxing/browser");
    const reader = new zxingBrowser.BrowserQRCodeReader(undefined, {
      delayBetweenScanAttempts: 100,
    });
    // Try setting TRY_HARDER hint via @zxing/library if bundled
    try {
      // @ts-expect-error optional transitive export
      const lib = await import("@zxing/library");
      if (lib?.DecodeHintType && lib?.BarcodeFormat) {
        const hints = new Map();
        hints.set(lib.DecodeHintType.TRY_HARDER, true);
        hints.set(lib.DecodeHintType.POSSIBLE_FORMATS, [lib.BarcodeFormat.QR_CODE]);
        (reader as unknown as { hints?: Map<unknown, unknown> }).hints = hints;
      }
    } catch {
      // Continue with default reader options
    }

    const passes: { scaleMax: number; crop?: number; contrast?: boolean; invert?: boolean }[] = [
      { scaleMax: 1600 },
      { scaleMax: 1024 },
      { scaleMax: 1400, contrast: true },
      { scaleMax: 1200, crop: 0.65 },
      { scaleMax: 1200, crop: 0.65, contrast: true },
      { scaleMax: 720, contrast: true },
    ];

    for (const pass of passes) {
      const crop = pass.crop ?? 1;
      const cw = Math.round(srcW * crop);
      const ch = Math.round(srcH * crop);
      const sx = Math.round((srcW - cw) / 2);
      const sy = Math.round((srcH - ch) / 2);
      const maxDim = Math.max(cw, ch);
      const ratio = maxDim > pass.scaleMax ? pass.scaleMax / maxDim : 1;
      const tw = Math.max(120, Math.round(cw * ratio));
      const th = Math.max(120, Math.round(ch * ratio));

      const [canvas, ctx] = makeCanvas(tw, th);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, tw, th);
      ctx.drawImage(src, sx, sy, cw, ch, 0, 0, tw, th);

      if (pass.contrast) {
        boostContrast(ctx, tw, th);
      }

      const bd = await tryBarcodeDetector(canvas);
      if (bd) return bd;

      const zx = tryZxingCanvas(reader, canvas);
      if (zx) return zx;
    }

    // Final fallback: direct decodeFromImageUrl
    if (!objectUrl) {
      objectUrl = URL.createObjectURL(file);
    }
    try {
      const direct = await reader.decodeFromImageUrl(objectUrl);
      if (direct?.getText()?.trim()) return direct.getText().trim();
    } catch {
      // Nothing found
    }

    return null;
  } finally {
    bitmap?.close?.();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}
