// Tests for table block formation with in-table section rows in
// src/core/extraction/addons.js (Issue #2: single-cell section lines
// such as "Australian Income" shattered the AMMA Part B table into
// fragments that re-derived their own columns and lost the real
// header). The shipped engine in src/js/litedoc-core.js carries the
// same formTableBlocks / isTableSectionJoin logic.
// Run: node --test tests/js/
import { test } from "node:test";
import assert from "node:assert/strict";
import { formTableBlocks, tableRunsShareGeometry, mergeTableSeamGroups } from "../../src/core/extraction/addons.js";

// Lines as processTableLines sees them after cell reconstruction:
// y in reading order (descending), cells carry x geometry only.
const cell = (str, xMin, xMax) => ({ str, xMin, xMax, items: [] });
const line = (y, cells) => ({ y, cells });
const section = (text, y) => line(y, [cell(text, 57, 200)]);

// Part B geometry, from the AMMA statement itself: label column at
// x=57, amounts right-aligned to 385 / 454 / 539, header cells at
// 57 / 330 / 413 / 505 (left edges drift from the right-aligned data).
const header = y => line(y, [
    cell("Item", 57, 70), cell("Cash Distribution", 330, 385),
    cell("Tax Paid/Offsets", 413, 465), cell("Attribution", 505, 539),
]);
const dataRow = (y, cashX = 356, withTax = false) => {
    const cells = [cell("Some distribution row", 57, 200), cell("$1,000.00", cashX, 385)];
    if (withTax) cells.push(cell("$7,069.35", 425, 454));
    cells.push(cell("$2,000.00", 510, 539));
    return line(y, cells);
};

test("formTableBlocks: interior section lines keep one table with its real header", () => {
    const lines = [
        header(1000),
        section("Australian Income", 990),
        dataRow(980, 352), dataRow(970), dataRow(960, 369), dataRow(950, 361, true),
        section("Capital Gains", 940),
        dataRow(930), dataRow(920, 369), dataRow(910),
    ];
    const blocks = formTableBlocks(lines);
    assert.equal(blocks.length, 1, "Part B shape must stay a single table block");
    const block = blocks[0];
    assert.equal(block[0].cells[0].str, "Item", "the real header row leads the block");
    const sections = block.filter(l => l.isSectionRow);
    assert.deepEqual(sections.map(l => l.cells[0].str), ["Australian Income", "Capital Gains"]);
    assert.equal(block.filter(l => l.cells.length >= 2).length, 8, "header plus 7 data rows");
});

test("formTableBlocks: a following run on a subset of the columns still joins", () => {
    const lines = [
        header(1000),
        section("Foreign Income", 990),
        dataRow(980, 352), dataRow(970), dataRow(960),
    ];
    // Rows after the section fill only label + cash + attribution; then
    // a second section whose rows fill only label + cash.
    lines.push(section("Other Amounts", 950));
    lines.push(line(940, [cell("Net exempt income", 57, 200), cell("$0.00", 369, 385)]));
    lines.push(line(930, [cell("Other amounts", 57, 200), cell("$0.00", 369, 385)]));
    lines.push(line(920, [cell("Gross Amount", 57, 200), cell("$23,053.38", 352, 385)]));
    const blocks = formTableBlocks(lines);
    assert.equal(blocks.length, 1);
    assert.equal(blocks[0].filter(l => l.isSectionRow).length, 2);
});

test("formTableBlocks: two tables with different geometry stay separate across a section-like line", () => {
    const otherRow = y => line(y, [
        cell("Other table row", 57, 140), cell("Alpha", 150, 200), cell("Beta", 260, 320),
    ]);
    const lines = [
        dataRow(1000), dataRow(990), dataRow(980), dataRow(970),
        section("A caption between tables", 960),
        otherRow(950), otherRow(940), otherRow(930), otherRow(920),
    ];
    assert.equal(tableRunsShareGeometry(lines.slice(0, 4), lines.slice(5)), false);
    const blocks = formTableBlocks(lines);
    assert.equal(blocks.length, 2, "different column geometry must not merge");
    assert.ok(blocks.every(b => b.every(l => !l.isSectionRow)), "the caption stays prose");
});

test("formTableBlocks: a normal paragraph line still breaks a table", () => {
    const prose = (text, y) => line(y, [cell(text, 57, 500)]);
    const lines = [
        dataRow(1000), dataRow(990), dataRow(980), dataRow(970),
        prose("This is an ordinary paragraph line sitting under the table.", 960),
        prose("It continues here with more prose and no grid at all.", 950),
        prose("A third prose line, still not a table.", 940),
    ];
    const blocks = formTableBlocks(lines);
    assert.equal(blocks.length, 1);
    assert.equal(blocks[0].length, 4, "only the four data rows form the block");
});

test("formTableBlocks: shared geometry across a wide gap still breaks (spacing guard)", () => {
    const lines = [
        dataRow(1000), dataRow(990), dataRow(980), dataRow(970),
        section("Detached heading", 900),
        dataRow(890), dataRow(880), dataRow(870), dataRow(860),
    ];
    const blocks = formTableBlocks(lines);
    assert.equal(blocks.length, 2, "a 70pt gap is not table rhythm, however well the columns align");
    assert.ok(blocks.every(b => b.every(l => !l.isSectionRow)));
});

// Block groups: table detection is fed one text block at a time, and
// a table can span several blocks (a header band, a rows band, a
// section-only band). mergeTableSeamGroups stitches groups at
// table-internal seams only. Fake line groups: one per visual line,
// items carry the cell geometry.
const item = (str, x, y, w) => ({ str, x, y, width: w, height: 10 });
const lgLine = (y, cells) => ({ items: cells.map(c => item(c[0], c[1], y, c[2])) });
const headerGroup = () => [
    lgLine(1000, [["Item", 57, 13], ["Cash Distribution", 330, 55], ["Tax Paid/Offsets", 413, 52], ["Attribution", 505, 34]]),
    lgLine(990, [["Australian Income", 57, 60]]),
];
const rowsGroup = (n, y0) => {
    const out = [];
    for (let i = 0; i < n; i++) out.push(lgLine(y0 - i * 10, [["Row label", 57, 80], ["$1.00", 352, 33], ["$2.00", 510, 29]]));
    return out;
};

test("mergeTableSeamGroups: header band, rows band and a section-only band form one stream", () => {
    const groups = [headerGroup(), rowsGroup(4, 980), [lgLine(940, [["Capital Gains", 57, 45]])], rowsGroup(3, 930)];
    const streams = mergeTableSeamGroups(groups);
    assert.equal(streams.length, 1, "the whole Part B shape must reach table formation as one stream");
    assert.equal(streams[0].length, 10, "all line groups of all four bands");
});

test("mergeTableSeamGroups: a neighbouring table with different geometry keeps its own stream", () => {
    const other = [];
    for (let i = 0; i < 4; i++) other.push(lgLine(980 - i * 10, [["Other row", 57, 80], ["Alpha", 150, 40], ["Beta", 260, 40]]));
    const streams = mergeTableSeamGroups([rowsGroup(4, 980), other]);
    assert.equal(streams.length, 2);
});

test("mergeTableSeamGroups: Part A rows do not swallow the Part B header band", () => {
    const partA = [];
    for (let i = 0; i < 4; i++) partA.push(lgLine(1000 - i * 10, [["Label", 57, 100], ["13U", 373, 12], ["$1.00", 515, 24]]));
    const streams = mergeTableSeamGroups([partA, headerGroup()]);
    assert.equal(streams.length, 2, "the Part B header columns (330/410) land on no Part A column");
});

test("mergeTableSeamGroups: prose blocks never seam-join", () => {
    const proseA = [lgLine(1000, [["Left column text", 57, 200]]), lgLine(990, [["more text", 57, 150]])];
    const proseB = [lgLine(980, [["Right column text", 310, 200]]), lgLine(970, [["more text", 310, 150]])];
    const streams = mergeTableSeamGroups([proseA, proseB]);
    assert.equal(streams.length, 2);
});

test("mergeTableSeamGroups: a section band drawn inside the y span of the rows band still joins", () => {
    // The real AMMA Capital Gains case: the rows block contains rows
    // above AND below the section line, which arrives as its own
    // later block; the seam judgement must use the bracketing rows.
    const spanning = [...rowsGroup(3, 980), ...rowsGroup(3, 930)];
    const groups = [headerGroup(), spanning, [lgLine(940, [["Capital Gains", 57, 45]])], rowsGroup(2, 900)];
    const streams = mergeTableSeamGroups(groups);
    assert.equal(streams.length, 1);
    assert.equal(streams[0].length, 11, "2 header-band + 6 spanning + 1 section + 2 rows line groups");
});
