import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeUrl } from "../src/renderer/url";

test("нормальные ссылки", () => {
  assert.equal(normalizeUrl("github.com"), "https://github.com/");
  assert.equal(normalizeUrl("  http://example.org/a?b=1 "), "http://example.org/a?b=1");
  assert.equal(normalizeUrl("localhost:3000"), "https://localhost:3000/");
  assert.equal(normalizeUrl("http://router"), "http://router/");
});
test("не ссылки отклоняются", () => {
  for (const s of ["", "   ", "not a link", "foo", "ftp://example.com", "javascript:alert(1)", "file:///etc/passwd", "https://exa mple.com", "http://"]) {
    assert.equal(normalizeUrl(s), null, JSON.stringify(s));
  }
});
