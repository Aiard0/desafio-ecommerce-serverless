const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { describe, it } = require("node:test");

const projectRoot = path.resolve(__dirname, "../..");

describe("product image catalog", () => {
  it("uses local image assets for all ten seeded products", () => {
    const seed = fs.readFileSync(path.join(projectRoot, "scripts/seed-products.ts"), "utf8");
    const imageUrls = [...seed.matchAll(/imageUrl:\s*(?:\n\s*)?"([^"]+)"/g)].map(
      ([, imageUrl]) => imageUrl,
    );

    assert.equal(imageUrls.length, 10);
    for (const imageUrl of imageUrls) {
      assert.match(imageUrl, /^\/assets\/products\//);
      assert.ok(fs.existsSync(path.join(projectRoot, "frontend", imageUrl.slice(1))), imageUrl);
    }
  });
});
