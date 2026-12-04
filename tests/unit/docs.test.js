const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { describe, it } = require("node:test");

const projectRoot = path.resolve(__dirname, "../..");

describe("project documentation diagram", () => {
  it("embeds a valid PNG and keeps its editable SVG source", () => {
    const readme = fs.readFileSync(path.join(projectRoot, "README.md"), "utf8");
    const pngPath = path.join(projectRoot, "docs/architecture.png");
    const svgPath = path.join(projectRoot, "docs/architecture.svg");
    const png = fs.readFileSync(pngPath);

    assert.match(
      readme,
      /!\[Diagrama da arquitetura Commerce Serverless AWS\]\(docs\/architecture\.png\)/,
    );
    assert.deepEqual(png.subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    assert.ok(png.readUInt32BE(16) >= 1800);
    assert.ok(png.readUInt32BE(20) >= 1200);
    assert.ok(fs.readFileSync(svgPath, "utf8").includes("Arquitetura Commerce Serverless AWS"));
  });
});
