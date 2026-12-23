import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("crawlers see the canonical URL and brand before JavaScript runs", () => {
  const html = readFileSync(new URL("./index.html", import.meta.url), "utf8");
  const head = html.split("</head>")[0];
  const canonical = head.match(/<link rel="canonical" href="([^"]+)"/)?.[1];
  assert.equal(canonical, "https://sing.huny.dev/");
  assert.equal(
    head.match(/property="og:url" content="([^"]+)"/)?.[1],
    canonical,
  );
  assert.match(head, /property="og:site_name" content="CHIMERA SING"/);
  assert.match(head, /property="og:type" content="website"/);
  assert.match(head, /<link rel="icon" href="[^"]+"/);
});
