import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildPage, toSkipTake } from "../src/utils/paginate.js";

describe("buildPage", () => {
  it("handles an empty result", () => {
    const page = buildPage([], 0, 1, 10);
    assert.equal(page.totalPages, 1);
    assert.equal(page.hasNextPage, false);
    assert.equal(page.hasPrevPage, false);
    assert.equal(page.prevPage, null);
    assert.equal(page.nextPage, null);
    assert.equal(page.pagingCounter, 1);
  });

  it("handles a middle page", () => {
    const page = buildPage(["x"], 25, 2, 10);
    assert.equal(page.totalPages, 3);
    assert.equal(page.prevPage, 1);
    assert.equal(page.nextPage, 3);
    assert.equal(page.pagingCounter, 11);
    assert.equal(page.hasPrevPage, true);
    assert.equal(page.hasNextPage, true);
  });

  it("handles the last page", () => {
    const page = buildPage(["x"], 25, 3, 10);
    assert.equal(page.hasNextPage, false);
    assert.equal(page.nextPage, null);
  });

  it("handles a page beyond the end", () => {
    const page = buildPage([], 5, 4, 10);
    assert.equal(page.totalPages, 1);
    assert.equal(page.hasPrevPage, true);
    assert.equal(page.prevPage, 3);
    assert.equal(page.nextPage, null);
  });

  it("keeps the plugin's key order", () => {
    assert.deepEqual(Object.keys(buildPage([], 0, 1, 10)), [
      "docs",
      "totalDocs",
      "limit",
      "page",
      "totalPages",
      "pagingCounter",
      "hasPrevPage",
      "hasNextPage",
      "prevPage",
      "nextPage",
    ]);
  });
});

describe("toSkipTake", () => {
  it("converts page and limit to skip and take", () => {
    assert.deepEqual(toSkipTake(3, 10), { skip: 20, take: 10 });
  });
});
