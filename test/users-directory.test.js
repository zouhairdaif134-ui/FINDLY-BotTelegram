import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("users API enriches Telegram accounts with bot membership and Mini App visits", async () => {
  const route = await read("../src/routes/users.js");
  assert.match(route, /from\(["']user_bots["']\)/);
  assert.match(route, /from\(["']analytics_events["']\)/);
  assert.match(route, /miniapp_opened/);
  assert.match(route, /message", "callback_query/);
  assert.match(route, /select\("user_id, bot_id, event_type, created_at"\)/);
  assert.match(route, /\.in\("user_id", userIds\)/);
  assert.match(route, /master_interacted/);
  assert.match(route, /watch_interacted/);
  assert.match(route, /\.range\(eventOffset, eventOffset \+ MINIAPP_EVENT_PAGE_SIZE - 1\)/);
  assert.match(route, /eventOffset \+= MINIAPP_EVENT_PAGE_SIZE/);
  assert.match(route, /bot_slugs/);
  assert.match(route, /miniapp_last_seen_at/);
});

test("admin users directory supports search and separates bot membership from actual interaction", async () => {
  const dashboard = await read("../dashboard/src/App.jsx");
  assert.match(dashboard, /ابحث بالاسم أو Username أو Telegram ID/);
  assert.match(dashboard, /Master Bot/);
  assert.match(dashboard, /Watch Bot/);
  assert.match(dashboard, /Mini App/);
  assert.match(dashboard, /miniapp_visited/);
  assert.match(dashboard, /master_interacted/);
  assert.match(dashboard, /watch_interacted/);
  assert.match(dashboard, /bot_slugs\?\.includes\("findly"\)/);
  assert.match(dashboard, /bot_slugs\?\.includes\("movies"\)/);
  assert.match(dashboard, /مرتبط/);
});
