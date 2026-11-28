import fs from "node:fs";
import path from "node:path";

export const RUNTIME_DATA_DEFAULTS: Readonly<Record<string, string>> = Object.freeze({
  "welcomed_users.json": "[]\n",
  "delivered_emails_sent.json": "[]\n",
  "order_reviews.json": "{}\n",
  "rider_assignments.json": "{}\n",
});

export interface EnsureRuntimeDataFilesResult {
  created: string[];
  existing: string[];
  errors: Array<{ file: string; message: string }>;
}

/**
 * Ensures the runtime data directory and untracked runtime JSON files exist at startup.
 * Uses exclusive-create (`wx`) so pre-existing files are never overwritten or truncated.
 * Does not touch tracked configuration files like `fee-settings.json`.
 */
export function ensureRuntimeDataFiles(dataDir: string): EnsureRuntimeDataFilesResult {
  const result: EnsureRuntimeDataFilesResult = {
    created: [],
    existing: [],
    errors: [],
  };

  try {
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
  } catch (err: any) {
    result.errors.push({
      file: dataDir,
      message: err?.message || String(err),
    });
    return result;
  }

  for (const [fileName, defaultContent] of Object.entries(RUNTIME_DATA_DEFAULTS)) {
    const filePath = path.join(dataDir, fileName);
    try {
      fs.writeFileSync(filePath, defaultContent, { encoding: "utf-8", flag: "wx" });
      result.created.push(fileName);
    } catch (err: any) {
      if (err && err.code === "EEXIST") {
        result.existing.push(fileName);
      } else {
        result.errors.push({
          file: fileName,
          message: err?.message || String(err),
        });
      }
    }
  }

  return result;
}
