// Tests for the figure-cluster text rejection in
// src/core/extraction/addons.js (Issue #2: the vector figure pass on the
// AMMA statement clustered the ruled tables into one giant "figure" and
// consumed every text line inside its crop). The shipped engine in
// src/js/litedoc-core.js carries the same isTextHeavyFigureCluster logic.
// Run: node --test tests/js/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isTextHeavyFigureCluster, figureClusterTextStats } from '../../src/core/extraction/addons.js';

// One line group per printed line, the shape extractVectorRegions sees:
// items carry the geometry, text is the joined line.
const lg = (text, x, y, width, height = 10) => ({
    text,
    y,
    items: [{ str: text, x, y, width, height }],
});

// The AMMA figure-1 shape: a page-wide cluster over the holder block, the
// title and a ruled table — long printed lines stacked through most of it.
const textZoneCluster = { x: 50, y: 100, w: 508, h: 466, count: 40 };
const textZoneLines = () => {
    const lines = [];
    const rows = [
        'MR JOHN DOE', '<SUPER A/C>', '1 LONG ROAD', 'SYDNEY NSW 2000',
        'Holder Identification Number (HIN) X 0123456789',
        'ATTRIBUTION MANAGED INVESTMENT TRUST MEMBER ANNUAL TAX STATEMENT',
        'The following tax return items are valid for Australian residents only.',
        'PART A - SUMMARY OF 2023 TAX RETURN (SUPPLEMENTARY SECTION) ITEMS',
        'Item Tax Return Label Amount',
    ];
    rows.forEach((t, i) => lines.push(lg(t, 60, 520 - i * 16, 470)));
    for (let i = 0; i < 12; i++) {
        lines.push(lg(`Share of net income from trusts row ${i} 13U $3,606.42`, 60, 360 - i * 16, 470));
    }
    return lines;
};

test('isTextHeavyFigureCluster: a vector cluster over a text/table zone is rejected', () => {
    const lines = textZoneLines();
    const stats = figureClusterTextStats(textZoneCluster, lines);
    assert.ok(stats.count >= 20, `expected most lines inside, got ${stats.count}`);
    assert.ok(stats.density > 0.12, `expected dense text, got ${stats.density}`);
    assert.ok(isTextHeavyFigureCluster(textZoneCluster, lines));
});

test('isTextHeavyFigureCluster: a genuine figure cluster is still extracted', () => {
    // Scatter-chart shape (tests/fixtures/figtest.pdf): a handful of short
    // axis labels and tick marks inside the plot area, nothing else.
    const cluster = { x: 100, y: 100, w: 400, h: 300, count: 30 };
    const labels = [
        lg('TPS', 105, 360, 30),
        lg('0', 120, 140, 12), lg('50', 115, 200, 18), lg('100', 110, 260, 22),
        lg('150', 110, 320, 22), lg('200', 110, 380, 22),
        lg('Q1 Q2 Q3 Q4', 200, 115, 140),
        lg('Quarter (2025-2026)', 210, 100, 150),
    ];
    const stats = figureClusterTextStats(cluster, labels);
    assert.equal(stats.longLines, 0);
    assert.ok(!isTextHeavyFigureCluster(cluster, labels));
});

test('isTextHeavyFigureCluster: few interior lines never reject, however long', () => {
    const lines = [
        lg('One very long line of body text that happens to cross the plot area of a chart', 60, 300, 470),
        lg('A second long line of body text sitting right underneath the first one here', 60, 280, 470),
    ];
    assert.ok(!isTextHeavyFigureCluster(textZoneCluster, lines));
});

test('isTextHeavyFigureCluster: text outside the cluster does not count', () => {
    const lines = textZoneLines().map(l => ({
        ...l,
        y: l.y + 2000,
        items: l.items.map(it => ({ ...it, y: it.y + 2000 })),
    }));
    const stats = figureClusterTextStats(textZoneCluster, lines);
    assert.equal(stats.count, 0);
    assert.ok(!isTextHeavyFigureCluster(textZoneCluster, lines));
});

test('isTextHeavyFigureCluster: garbage and empty lines are ignored', () => {
    const lines = textZoneLines();
    for (const l of lines) l.items[0].garbage = true;
    const stats = figureClusterTextStats(textZoneCluster, lines);
    assert.equal(stats.count, 0);
    assert.ok(!isTextHeavyFigureCluster(textZoneCluster, lines));
    assert.ok(!isTextHeavyFigureCluster(textZoneCluster, []));
    assert.ok(!isTextHeavyFigureCluster(textZoneCluster, undefined));
});
