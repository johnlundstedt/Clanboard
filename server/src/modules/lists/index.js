import { Hono } from "hono";
import { notifyList } from "../../web/events.js";
import { getContainerDb } from "../../core/container-db.js";
import { getDb, getScope, numParam, readJson, requireScopeCap, respond } from "../../web/helpers.js";
import { ensureListItemsColumns } from "./list-items-columns.js";
import * as core from "../../core/lists.js";

async function migrate(db) {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS lists (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS list_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      list_id INTEGER NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
      text TEXT NOT NULL,
      checked INTEGER NOT NULL DEFAULT 0,
      added_by TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  await ensureListItemsColumns(db);

  // Seed a default "Groceries" list if none exist yet
  const count = (await db.prepare("SELECT COUNT(*) AS c FROM lists").get()).c;
  if (count === 0) {
    await db.prepare("INSERT INTO lists (name) VALUES ('Groceries')").run();
  }
}

const app = new Hono();

app.get("/", (c) => respond(c, () => core.listLists(getDb(c), getScope(c).clanId)));

app.post("/:listId/items", requireScopeCap("lists", "add_items"), (c) =>
  respond(c, async () => {
    const body = await readJson(c);
    const item = await core.addItem(getDb(c), numParam(c, "listId"), body.text, getScope(c).clanId);
    notifyList(getScope(c).clanId);
    return item;
  }, { status: 201 })
);

app.patch("/items/:itemId", requireScopeCap("lists", "complete_items"), (c) =>
  respond(c, async () => {
    const body = await readJson(c);
    const out = await core.toggleItem(getDb(c), numParam(c, "itemId"), body.checked, getScope(c).clanId);
    notifyList(getScope(c).clanId);
    return out;
  })
);

// Edit an item's text (same people who can add items can correct them)
app.patch("/items/:itemId/text", requireScopeCap("lists", "add_items"), (c) =>
  respond(c, async () => {
    const body = await readJson(c);
    const out = await core.updateItem(getDb(c), numParam(c, "itemId"), body.text, getScope(c).clanId);
    notifyList(getScope(c).clanId);
    return out;
  })
);

// Move an item to a different list (same people who can edit can relocate)
app.patch("/items/:itemId/move", requireScopeCap("lists", "add_items"), (c) =>
  respond(c, async () => {
    const body = await readJson(c);
    const out = await core.moveItem(getDb(c), numParam(c, "itemId"), Number(body.list_id), getScope(c).clanId);
    notifyList(getScope(c).clanId);
    return out;
  })
);

app.delete("/items/:itemId", requireScopeCap("lists", "remove_items"), (c) =>
  respond(c, async () => {
    await core.removeItem(getDb(c), numParam(c, "itemId"), getScope(c).clanId);
    notifyList(getScope(c).clanId);
    return null;
  }, { status: 204 })
);

app.post("/", requireScopeCap("lists", "create_lists"), (c) =>
  respond(c, async () => {
    const body = await readJson(c);
    const list = await core.createList(getDb(c), body.name, getScope(c).clanId);
    notifyList(getScope(c).clanId);
    return list;
  }, { status: 201 })
);

app.delete("/:listId", requireScopeCap("lists", "delete_lists"), (c) =>
  respond(c, async () => {
    await core.deleteList(getDb(c), numParam(c, "listId"), getScope(c).clanId);
    notifyList(getScope(c).clanId);
    return null;
  }, { status: 204 })
);

export default {
  name: "lists",
  navLabel: "Lists",
  migrate,
  app,
  jobs: [
    {
      name: "auto-delete-checked-items",
      intervalMs: 60 * 60 * 1000,
      run: async (clanId) => {
        const removed = await core.autoDeleteCheckedItems(getContainerDb(), clanId);
        if (removed > 0) notifyList(clanId);
      },
    },
  ],
};