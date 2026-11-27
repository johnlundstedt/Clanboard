import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { contentTypeForKey, type StorageAdapter } from "./storage.js";

// Node-container storage backend: a directory on disk under the uploads root.
// Keys are treated as untrusted (they can come from /uploads/* URLs), so
// traversal segments are rejected before touching the filesystem.

function safeKey(root: string, key: string): string | null {
  const segments = key.split(/[\\/]/);
  if (segments.includes("..")) return null;
  const parts = segments.filter((part) => part && part !== ".");
  return join(root, ...parts);
}

export function createFsStorage(root: string): StorageAdapter {
  mkdirSync(root, { recursive: true });
  return {
    async put(key, bytes) {
      const file = safeKey(root, key);
      if (!file) return;
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, bytes);
    },
    async get(key) {
      const file = safeKey(root, key);
      if (!file || !existsSync(file)) return null;
      const data = readFileSync(file);
      return { bytes: new Uint8Array(data), contentType: contentTypeForKey(key) };
    },
    async delete(key) {
      const file = safeKey(root, key);
      if (file) rmSync(file, { force: true });
    },
  };
}
