const test = require("node:test"), assert = require("node:assert/strict");
const { planPages, findRasterCut } = require("../descriptive-review/pdf-export.js");

function intact(pages, ranges, height, capacity) {
  assert.equal(pages[0].start, 0);
  assert.equal(pages.at(-1).end, height);
  pages.forEach((page, index) => {
    assert(page.end > page.start && page.end - page.start <= capacity);
    if (index) assert.equal(page.start, pages[index - 1].end, "No source pixels are lost or repeated");
    assert(!ranges.some(range => range.start < page.end && range.end > page.end), "A page boundary cannot cross a protected line");
  });
}

test("PDF pages end before a text line instead of clipping its top and bottom", () => {
  const lines = [{ start: 95, end: 110 }, { start: 180, end: 196 }];
  const pages = planPages(250, 100, lines);
  intact(pages, lines, 250, 100);
  assert.equal(pages[0].end, 95);
});
test("a heading and its first answer line move together while a long answer continues", () => {
  const lines = Array.from({ length: 25 }, (_, i) => ({ start: 10 + 20 * i, end: 25 + 20 * i }));
  const heading = { start: 70, end: 125 }, ranges = lines.concat(heading);
  const pages = planPages(520, 140, ranges);
  intact(pages, ranges, 520, 140);
  assert.equal(pages[0].end, 130);
  assert(pages.some(page => page.start > 130 && page.start < 500), "A question longer than a page must flow");
});
test("combined reports preserve deliberate student boundaries without blank pages", () => {
  const pages = planPages(300, 100, [{ start: 40, end: 60 }], [0, 150, 150, 300]);
  assert.deepEqual(pages, [{ start: 0, end: 100 }, { start: 100, end: 150 }, { start: 150, end: 250 }, { start: 250, end: 300 }]);
});
test("a deliberate page break inside a line moves before that line without a tiny extra page", () => {
  assert.deepEqual(planPages(240, 100, [{ start: 140, end: 160 }], [150]),
    [{ start: 0, end: 100 }, { start: 100, end: 140 }, { start: 140, end: 240 }]);
});
test("the last line's safety padding never creates an empty final page", () => {
  assert.deepEqual(planPages(200, 100, [{ start: 190, end: 202 }]),
    [{ start: 0, end: 100 }, { start: 100, end: 200 }]);
});
test("rendered dark text is avoided even when a DOM text box missed the glyph", () => {
  const bitmap = { width: 4, height: 120, data: new Uint8ClampedArray(4 * 120 * 4).fill(255) };
  for (let y = 94; y <= 104; y++) {
    const p = (y * bitmap.width + 1) * 4;
    bitmap.data[p] = bitmap.data[p + 1] = bitmap.data[p + 2] = 20;
  }
  const cut = findRasterCut(bitmap, 0, 100, 60);
  assert(cut <= 92 && cut >= 85, "The cut leaves a clear raster margin around the complete glyph");
});
test("the blue answer-box accent does not prevent flowing text to another page", () => {
  const bitmap = { width: 2, height: 120, data: new Uint8ClampedArray(2 * 120 * 4).fill(255) };
  for (let y = 0; y < 120; y++) bitmap.data.set([57, 119, 168, 255], y * bitmap.width * 4);
  assert.equal(findRasterCut(bitmap, 0, 100, 60), 100);
});
test("a raster adjustment of a student separator does not make a sliver page", () => {
  const pages = planPages(240, 100, [], [150], position => position === 150 ? 147 : position);
  assert.deepEqual(pages, [{ start: 0, end: 100 }, { start: 100, end: 147 }, { start: 147, end: 240 }]);
});
test("overlapping inline text and label ranges are treated as one protected unit", () => {
  const ranges = [{ start: 70, end: 95 }, { start: 90, end: 115 }, { start: 110, end: 130 }];
  const pages = planPages(180, 100, ranges);
  intact(pages, ranges, 180, 100);
  assert.equal(pages[0].end, 70);
});
test("PDF pagination refuses an impossible text layout rather than silently clipping it", () => {
  assert.throws(() => planPages(250, 100, [{ start: 0, end: 150 }]), /too tall/);
  assert.throws(() => planPages(0, 100, []), /printable/);
});
test("many varying line and heading positions remain complete and within A4 capacity", () => {
  for (let offset = 0; offset < 75; offset++) {
    const lines = Array.from({ length: 120 }, (_, i) => ({ start: offset + 21 * i, end: offset + 21 * i + 16 }));
    const ranges = lines.concat([{ start: offset + 21 * 20, end: offset + 21 * 22 + 16 }]);
    const height = offset + 21 * 120;
    intact(planPages(height, 317, ranges), ranges, height, 317);
  }
});
