import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("frontend API client supports bearer auth and refresh", async () => {
  const source = await readFile(new URL("../lib/api.js", import.meta.url), "utf8");
  assert.match(source, /Authorization/);
  assert.match(source, /\/auth\/refresh/);
  assert.match(source, /NEXT_PUBLIC_API_URL/);
});

test("low-stock page uses backend inventory endpoint", async () => {
  const source = await readFile(new URL("../app/low-stock/page.js", import.meta.url), "utf8");
  assert.match(source, /\/products\/inventory\/low-stock/);
  assert.match(source, /adjust-stock/);
  assert.doesNotMatch(source, /Wireless Mouse|initialProducts/);
});
