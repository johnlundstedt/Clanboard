import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = pathDirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, "..");

async function run(): Promise<void> {
  const sql = (await readFile(join(repoRoot, "sql", "demo-reset.sql"), "utf8")).trim();
  const output = [`export const DEMO_RESET_SQL = ${JSON.stringify(sql)};`, ""];
  await writeFile(join(repoRoot, "src", "db", "demo-reset-sql.ts"), output.join("\n"));
  console.log(`demo-reset-sql.ts written (${sql.length} chars from sql/demo-reset.sql)`);
}

function pathDirname(p: string): string {
  let i = p.lastIndexOf("/");
  if (i === -1) i = p.lastIndexOf("\\");
  return p.slice(0, i);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
