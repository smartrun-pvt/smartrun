import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  ensureRuntimeDataFiles,
  RUNTIME_DATA_DEFAULTS,
} from "./runtimeDataStore";

test("ensureRuntimeDataFiles creates missing data directory and all runtime JSON files with valid empty structures", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "smartrun-data-"));
  const dataDir = path.join(tmpRoot, "nested", "data");

  try {
    const result = ensureRuntimeDataFiles(dataDir);
    assert.equal(result.errors.length, 0);
    assert.deepEqual(
      [...result.created].sort(),
      Object.keys(RUNTIME_DATA_DEFAULTS).sort()
    );
    assert.deepEqual(result.existing, []);

    assert.deepEqual(
      JSON.parse(fs.readFileSync(path.join(dataDir, "welcomed_users.json"), "utf-8")),
      []
    );
    assert.deepEqual(
      JSON.parse(fs.readFileSync(path.join(dataDir, "delivered_emails_sent.json"), "utf-8")),
      []
    );
    assert.deepEqual(
      JSON.parse(fs.readFileSync(path.join(dataDir, "order_reviews.json"), "utf-8")),
      {}
    );
    assert.deepEqual(
      JSON.parse(fs.readFileSync(path.join(dataDir, "rider_assignments.json"), "utf-8")),
      {}
    );
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("ensureRuntimeDataFiles never overwrites existing runtime files or fee-settings.json", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "smartrun-data-existing-"));
  try {
    const feeSettingsPath = path.join(tmpRoot, "fee-settings.json");
    const welcomedPath = path.join(tmpRoot, "welcomed_users.json");
    fs.writeFileSync(feeSettingsPath, '{"baseDeliveryFee":49}\n', "utf-8");
    fs.writeFileSync(welcomedPath, '["test@example.com"]\n', "utf-8");

    const result = ensureRuntimeDataFiles(tmpRoot);
    assert.equal(result.errors.length, 0);
    assert.deepEqual(result.existing, ["welcomed_users.json"]);
    assert.equal(result.created.length, 3);

    assert.deepEqual(
      JSON.parse(fs.readFileSync(welcomedPath, "utf-8")),
      ["test@example.com"]
    );
    assert.deepEqual(
      JSON.parse(fs.readFileSync(feeSettingsPath, "utf-8")),
      { baseDeliveryFee: 49 }
    );
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("ensureRuntimeDataFiles handles unwritable path gracefully without throwing", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "smartrun-data-blocker-"));
  const blockerFile = path.join(tmpRoot, "not-a-dir");
  try {
    fs.writeFileSync(blockerFile, "occupied", "utf-8");
    const result = ensureRuntimeDataFiles(path.join(blockerFile, "data"));
    assert.equal(result.created.length, 0);
    assert.ok(result.errors.length > 0);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
