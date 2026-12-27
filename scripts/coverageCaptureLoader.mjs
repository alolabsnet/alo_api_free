/**
 * Coverage capture loader (used by `npm run test:unit:coverage`).
 *
 * tsx transpiles each module before execution, so raw V8 coverage offsets
 * refer to tsx's generated code — which cannot be reproduced byte-for-byte
 * outside the loader. This loader delegates to tsx's `load` hook and, when
 * ALO_COVERAGE_CAPTURE_DIR is set, saves the exact executed source (which
 * carries tsx's inline source map) per module URL. scripts/check-coverage.mjs
 * then remaps V8 ranges through those inline maps to original .ts lines.
 */
import fs from "fs";
import path from "path";
import { load as tsxLoad } from "tsx/esm";

const captureDir = process.env.ALO_COVERAGE_CAPTURE_DIR;

export async function load(url, context, nextLoad) {
  const result = await tsxLoad(url, context, nextLoad);
  try {
    const source = result && result.source;
    if (captureDir && typeof source === "string" && url.startsWith("file://")) {
      const safe = url.replace(/[^A-Za-z0-9_.-]/g, "_");
      fs.mkdirSync(captureDir, { recursive: true });
      fs.writeFileSync(path.join(captureDir, safe + ".txt"), source);
    }
  } catch {
    // Capture is best-effort diagnostics for the coverage gate; never break loading.
  }
  return result;
}
