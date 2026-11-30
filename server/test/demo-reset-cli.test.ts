import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import Database from "better-sqlite3";
import { expect, it } from "vitest";

const run = promisify(execFile);

it("restores a temporary SQLite database after visitor-like edits", async () => {
  const dir = await mkdtemp(join(tmpdir(), "clanboard-demo-reset-"));
  const tsx = join(process.cwd(), "node_modules", ".bin", "tsx");
  const script = join(process.cwd(), "src", "db", "reset-demo-sqlite.ts");
  const env = { ...process.env, DATA_DIR: dir };
  try {
    await run(tsx, [script], { env, cwd: process.cwd() });

    {
      const db = new Database(join(dir, "clanboard.db"));
      db.prepare("UPDATE list_items SET text = ? WHERE id = 1").run("Visitor cereal");
      db.prepare("DELETE FROM tasks WHERE id = 3").run();
      db.close();
    }

    await run(tsx, [script], { env, cwd: process.cwd() });

    const db = new Database(join(dir, "clanboard.db"));
    expect(db.prepare("SELECT text FROM list_items WHERE id = 1").get()).toEqual({
      text: "Whole milk",
    });
    expect(db.prepare("SELECT COUNT(*) AS c FROM tasks WHERE id = 3").get()).toEqual({ c: 1 });
    expect(db.prepare("SELECT name FROM clans ORDER BY id").all()).toEqual([{ name: "Fraser" }]);
    db.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
