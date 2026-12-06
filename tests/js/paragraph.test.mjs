// Tests for the paragraph buffer used by linesToMd, via the exported
// appendParagraphLine helper in src/core/utils/utils.js (Issue #2: the
// AMMA validity line "The following tax return items are valid for
// Australian resident individual unitholders only." was silently lost
// when the PART A line followed it as a non-continuation line at a gap
// under the paragraph threshold — the buffer was REPLACED, not flushed).
// The shipped engine in src/js/litedoc-core.js carries the same helper
// and the same linesToMd wiring.
// Run: node --test tests/js/
import { test } from "node:test";
import assert from "node:assert/strict";
import { appendParagraphLine } from "../../src/core/utils/utils.js";

const noDrop = () => false;

// Minimal linesToMd paragraph flow: feed lines through the helper the
// way linesToMd does, collect flushed paragraphs, flush at the end.
function renderParagraphs(feeds) {
    const out = [];
    let buf = "";
    for (const f of feeds) {
        const r = appendParagraphLine(buf, f.txt, !!f.cont, f.drop || noDrop);
        if (r.flushed) out.push(r.flushed);
        buf = r.buf;
    }
    if (buf.trim()) out.push(buf.trim());
    return out;
}

test("appendParagraphLine: a plain line followed by a non-continuation line keeps BOTH lines", () => {
    const out = renderParagraphs([
        { txt: "The following tax return items are valid for Australian resident individual unitholders only.", cont: false },
        { txt: "PART A - SUMMARY OF 2023 TAX RETURN ITEMS", cont: false },
    ]);
    assert.deepEqual(out, [
        "The following tax return items are valid for Australian resident individual unitholders only.",
        "PART A - SUMMARY OF 2023 TAX RETURN ITEMS",
    ]);
});

test("appendParagraphLine: true continuation lines still merge into one paragraph", () => {
    const out = renderParagraphs([
        { txt: "This is a wrapped prose line that", cont: false },
        { txt: "continues on the next printed line", cont: true },
        { txt: "and wraps once more before ending.", cont: true },
    ]);
    assert.deepEqual(out, ["This is a wrapped prose line that continues on the next printed line and wraps once more before ending."]);
});

test("appendParagraphLine: a non-continuation line after a merged paragraph flushes the whole paragraph", () => {
    const out = renderParagraphs([
        { txt: "First paragraph line one", cont: false },
        { txt: "line two of the same paragraph.", cont: true },
        { txt: "A new paragraph starts here.", cont: false },
        { txt: "And continues here.", cont: true },
    ]);
    assert.deepEqual(out, [
        "First paragraph line one line two of the same paragraph.",
        "A new paragraph starts here. And continues here.",
    ]);
});

test("appendParagraphLine: soft-hyphen continuation behaviour is unchanged", () => {
    const dropped = appendParagraphLine("infor-", "mation is key.", true, () => true);
    assert.equal(dropped.flushed, null);
    assert.equal(dropped.buf, "information is key.");
    const kept = appendParagraphLine("infor-", "mation is key.", true, () => false);
    assert.equal(kept.flushed, null);
    assert.equal(kept.buf, "infor-mation is key.");
});

test("appendParagraphLine: non-continuation with an empty buffer flushes nothing", () => {
    const r = appendParagraphLine("", "First line of a block.", false, noDrop);
    assert.equal(r.flushed, null);
    assert.equal(r.buf, "First line of a block.");
});
