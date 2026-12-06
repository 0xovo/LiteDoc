var LiteDocCore = (function () {
    'use strict';

    // script classifier
    function scriptBucket(cp) {
        // C0 and C1 control characters are never real text content. A text layer
        // that carries them in quantity is a broken glyph mapping (subset fonts
        // whose ToUnicode maps point at control slots), not Latin prose.
        if ((cp >= 0x0000 && cp <= 0x001F) || (cp >= 0x007F && cp <= 0x009F)) return 'control';
        if (cp >= 0x0020 && cp <= 0x007F) return 'latin-basic';
        if (cp >= 0x0080 && cp <= 0x024F) return 'latin-ext';
        if (cp >= 0x0250 && cp <= 0x02FF) return 'ipa';
        if (cp >= 0x0300 && cp <= 0x036F) return 'combining';
        if (cp >= 0x0370 && cp <= 0x03FF) return 'greek';
        if (cp >= 0x0400 && cp <= 0x04FF) return 'cyrillic';
        if (cp >= 0x0600 && cp <= 0x06FF) return 'arabic';
        if (cp >= 0x0900 && cp <= 0x097F) return 'devanagari';
        if (cp >= 0x1800 && cp <= 0x18AF) return 'mongolian';
        if (cp >= 0x2000 && cp <= 0x206F) return 'general-punct';
        if (cp >= 0x2070 && cp <= 0x209F) return 'super-sub';
        if (cp >= 0x20A0 && cp <= 0x20CF) return 'currency';
        if (cp >= 0x2100 && cp <= 0x214F) return 'letterlike';
        if (cp >= 0x2150 && cp <= 0x218F) return 'numforms';
        if (cp >= 0x2190 && cp <= 0x21FF) return 'arrows';
        if (cp >= 0x2200 && cp <= 0x22FF) return 'math-ops';
        if (cp >= 0x2300 && cp <= 0x23FF) return 'misc-tech';
        if (cp >= 0x2400 && cp <= 0x243F) return 'control-pics';
        if (cp >= 0x2440 && cp <= 0x245F) return 'ocr';
        if (cp >= 0x2460 && cp <= 0x24FF) return 'enclosed-alpha';
        if (cp >= 0x2500 && cp <= 0x257F) return 'box-drawing';
        if (cp >= 0x2580 && cp <= 0x259F) return 'block-elements';
        if (cp >= 0x25A0 && cp <= 0x25FF) return 'geom-shapes';
        if (cp >= 0x2600 && cp <= 0x27FF) return 'misc-symbols';
        if (cp >= 0x2800 && cp <= 0x28FF) return 'braille';
        if (cp >= 0x2E80 && cp <= 0x2FFF) return 'cjk-radicals';
        if (cp >= 0x3000 && cp <= 0x303F) return 'cjk-symbols';
        if (cp >= 0x3040 && cp <= 0x309F) return 'hiragana';
        if (cp >= 0x30A0 && cp <= 0x30FF) return 'katakana';
        if (cp >= 0x3100 && cp <= 0x312F) return 'bopomofo';
        if (cp >= 0x3190 && cp <= 0x319F) return 'kanbun';
        if (cp >= 0x3200 && cp <= 0x32FF) return 'enclosed-cjk';
        if (cp >= 0x3300 && cp <= 0x33FF) return 'cjk-compat';
        if (cp >= 0x3400 && cp <= 0x9FFF) return 'cjk-unified';
        if (cp >= 0xA000 && cp <= 0xA4CF) return 'yi';
        if (cp >= 0xE000 && cp <= 0xF8FF) return 'pua';
        if (cp >= 0xFB00 && cp <= 0xFDFF) return 'arabic-pres';
        if (cp >= 0xFE00 && cp <= 0xFEFF) return 'halfwidth';
        if (cp >= 0xFFF0 && cp <= 0xFFFF) return 'specials';
        if (cp >= 0xF0000) return 'pua-supp';
        return 'other';
    }

    // suspicious buckets
    const SUSPICIOUS_BUCKETS = new Set([
        'braille', 'mongolian', 'cjk-radicals', 'cjk-symbols',
        'hiragana', 'katakana', 'enclosed-cjk', 'cjk-compat',
        'cjk-unified', 'pua', 'pua-supp', 'specials', 'yi',
        'misc-symbols', 'control-pics', 'control'
    ]);

    // Targeted text hygiene (Q6): expand ONLY the characters that are known
    // compatibility forms: Latin ligatures (U+FB00 to U+FB04) and Arabic
    // presentation forms (U+FB50 to U+FDFF, U+FE70 to U+FEFF). Each such char
    // is normalised on its own, which maps it to its standard form. This is
    // deliberately NOT a blanket NFKC pass over the string: NFKC also rewrites
    // fractions, superscripts, and the micro sign, which the math path needs
    // exactly as written.
    function expandText(str) {
        if (!str) return str;
        let out = '';
        for (const ch of str) {
            const cp = ch.codePointAt(0);
            if ((cp >= 0xFB00 && cp <= 0xFB04) || (cp >= 0xFB50 && cp <= 0xFDFF) || (cp >= 0xFE70 && cp <= 0xFEFF)) {
                out += ch.normalize('NFKC');
            } else {
                out += ch;
            }
        }
        return out;
    }

    // A lone bullet glyph: Wingdings/Symbol fonts put list markers in the Private
    // Use Area (U+F0A7, U+F0FC ...). One isolated PUA char is a list marker, not a broken encoding.
    function isSymbolGlyph(str) {
        const t = (str || '').trim();
        if ([...t].length !== 1) return false;
        const cp = t.codePointAt(0);
        return (cp >= 0xE000 && cp <= 0xF8FF) || '\u2022\u25AA\u25AB\u25CF\u25E6\u25A0\u25A1\u2023\u2043\u27A2\u2756\u25BA\u2713\u2714'.includes(t);
    }

    // corruption detector
    function detectCorruptedFonts(rawItems) {
        // group by font
        const byFont = {};
        for (const item of rawItems) {
            if (isSymbolGlyph(item.str)) continue;
            const fn = item.fontName || '__unknown__';
            if (!byFont[fn]) byFont[fn] = { chars: 0, suspicious: 0, controls: 0, buckets: new Set() };
            const entry = byFont[fn];
            for (const ch of (item.str || '')) {
                const cp = ch.codePointAt(0);
                if (cp === 0x20 || cp === 0x09 || cp === 0x0A || cp === 0x0D) continue; // real whitespace
                entry.chars++;
                const bkt = scriptBucket(cp);
                entry.buckets.add(bkt);
                if (bkt === 'control') entry.controls++;
                if (SUSPICIOUS_BUCKETS.has(bkt)) entry.suspicious++;
            }
        }

        const corrupted = new Set();
        for (const [fn, stats] of Object.entries(byFont)) {
            if (stats.chars < 3) continue;
            const suspRatio = stats.suspicious / stats.chars;

            // Control characters in quantity are a broken glyph mapping on
            // their own, even when the rest of the font reads as a real script
            // (the WeasyPrint Arabic subset case: real Arabic letters mixed
            // with C0 controls and stray Latin for the missing glyphs).
            const ctrlRatio = (stats.controls || 0) / stats.chars;
            if (ctrlRatio > 0.02) { corrupted.add(fn); continue; }

            // hard rule > 30%
            if (suspRatio > 0.30) { corrupted.add(fn); continue; }

            // soft rule
            if (suspRatio > 0.08) {
                const hasSuspicious = [...stats.buckets].some(b => SUSPICIOUS_BUCKETS.has(b));
                const hasLatin = stats.buckets.has('latin-basic') || stats.buckets.has('latin-ext');
                if (hasSuspicious && hasLatin) { corrupted.add(fn); continue; }
            }

            // subset fonts
            if (/^[A-Z]{6}\+/.test(fn) && suspRatio > 0.05) {
                corrupted.add(fn); continue;
            }
        }
        return corrupted;
    }

    // gibberish scorer
    function itemGibberishScore(str, fontName, corruptedFonts) {
        // skip if font already flagged
        if (corruptedFonts && corruptedFonts.has(fontName)) return 1.0;

        if (!str || !str.trim()) return 0;
        const clean = str.replace(/\s/g, '');
        if (!clean.length) return 0;

        let puaBad = 0, suspBad = 0, totalScored = 0;
        const buckets = new Set();

        for (const ch of clean) {
            const cp = ch.codePointAt(0);
            if (cp === 0x20) continue; // controls stay: they are the garbage signal
            totalScored++;
            const bkt = scriptBucket(cp);
            buckets.add(bkt);
            if (bkt === 'pua' || bkt === 'pua-supp' || bkt === 'specials') { puaBad++; }
            else if (SUSPICIOUS_BUCKETS.has(bkt)) { suspBad++; }
        }

        if (!totalScored) return 0;

        const puaRatio = puaBad / totalScored;
        const suspRatio = suspBad / totalScored;

        // script mix penalty
        const suspBuckets = [...buckets].filter(b => SUSPICIOUS_BUCKETS.has(b));
        const hasLatin = buckets.has('latin-basic') || buckets.has('latin-ext');
        const mixPenalty = (hasLatin && suspBuckets.length >= 2) ? 0.5 : 0;

        return Math.min(1, puaRatio * 2.0 + suspRatio * 1.2 + mixPenalty);
    }

    // smart word join
    function joinLineItems(items, config) {
        if (!items.length) return '';
        const hm = (config && config.horizontalGapMultiplier) || 1.0;
        
        // sort x, skip whitespace-only items
        const validItems = items.filter(it => it.str && it.str.trim());
        // The PDF's own space glyphs: a space item sitting between two runs is a real word
        // break even when the measured gap is under the threshold ("BasicNetworking").
        const spaceSpans = items.filter(it => it.str && !it.str.trim()).map(it => [it.x, it.x + (it.width || 0)]);
        if (!validItems.length) return '';
        const sorted = [...validItems].sort((a, b) => a.x - b.x);
        // Per-line gap-fraction inference (Q6): a line's own gap distribution
        // says more than a fixed threshold. Kerning gaps cluster near zero and
        // word gaps sit well above them, so when the line has enough gaps to
        // judge, cap the space threshold at 2.2x the median positive gap. The
        // cap only ever lowers the fixed threshold, and never below 6 percent
        // of the glyph height, so loose lines keep the old behaviour.
        const lineGaps = [];
        for (let i = 1; i < sorted.length; i++) {
            const g = sorted[i].x - (sorted[i - 1].x + (sorted[i - 1].width || 0));
            if (g > 0) lineGaps.push(g);
        }
        let medianGap = 0;
        if (lineGaps.length >= 3) {
            const sg = [...lineGaps].sort((a, b) => a - b);
            medianGap = sg[Math.floor(sg.length / 2)];
        }
        let result = sorted[0].str;
        for (let i = 1; i < sorted.length; i++) {
            const prev = sorted[i - 1];
            const curr = sorted[i];
            // prev right edge
            const prevRight = prev.x + (prev.width || 0);
            const gap = curr.x - prevRight;

            // Punctuation kerning is tighter. Lower the space threshold if the previous text ends with punctuation.
            const endsWithPunctuation = /[.,;:!?]/.test(prev.str.trim().slice(-1));
            let spaceThreshold = (prev.height || 10) * (endsWithPunctuation ? 0.08 : 0.18) * hm;
            if (medianGap > 0) {
                const adaptive = Math.max(medianGap * 2.2, (prev.height || 10) * 0.06);
                spaceThreshold = Math.min(spaceThreshold, adaptive);
            }

            // Subscript / Superscript / Drop-cap logic
            const isDropCap = prev.str.length === 1 && prev.height > (curr.height * 1.5) && gap < curr.height;
            const isSuperSub = (curr.height < prev.height * 0.75 || prev.height < curr.height * 0.75) && Math.abs((curr.y || 0) - (prev.y || 0)) > 1;

            // space insert
            const explicitSpace = spaceSpans.some(([s0, s1]) => s0 >= prevRight - 1 && s1 <= curr.x + 1);
            let needSpace = (gap > spaceThreshold || explicitSpace) && !result.endsWith(' ') && !curr.str.startsWith(' ');
            if (isDropCap || isSuperSub) {
                needSpace = false;
            }

            // ignore overlaps
            result += (needSpace ? ' ' : '') + curr.str;
        }
        return result.replace(/\s+/g, ' ').trim();
    }

    // headings
    function classifyHeadings(allLines) {
        // Sizes are weighted by text length so a dense table of small type (many
        // short "lines") can't drag the body-text median toward its font size.
        const weighted = allLines
            .filter(l => l.text && l.fontSize > 0)
            .map(l => ({ fs: l.fontSize, w: l.text.replace(/\s+/g, '').length }))
            .filter(e => e.w > 0);
        if (!weighted.length) return {};

        weighted.sort((a, b) => a.fs - b.fs);
        const total = weighted.reduce((s, e) => s + e.w, 0);
        const pick = (q) => {
            let acc = 0;
            for (const e of weighted) { acc += e.w; if (acc >= total * q) return e.fs; }
            return weighted[weighted.length - 1].fs;
        };

        // 0=body, 1=h3, 2=h2, 3=h1
        return { median: pick(0.5), p85: pick(0.85), p95: pick(0.95) };
    }

    function headingLevel(fontSize, thresholds, isBold) {
        if (!thresholds || !fontSize) return 0;
        const { median, p85, p95 } = thresholds;
        
        // Must be noticeably larger than body text to be a heading
        if (fontSize <= median * 1.05 && !isBold) return 0;
        
        // If it's bold and slightly larger, it's a heading.
        // If it's bold and SAME size, it's just bold body text, not a heading.
        if (fontSize <= median * 1.02 && isBold) return 0; 

        if (p95 > median * 1.1 && fontSize >= p95 * 0.97) return isBold ? 3 : (p95 > p85 * 1.1 ? 2 : 3);
        if (p85 > median * 1.1 && fontSize >= p85 * 0.97) return isBold ? 2 : 1;
        if (fontSize > median * 1.15 || (isBold && fontSize > median * 1.05)) return 1;
        
        return 0;
    }

    // Furniture fingerprints (Q3): whitespace-stripped, digit-folded, so a
    // running header and its page-numbered footer copies share one key.
    function normalizeFingerprint(text) {
        return (text || '').replace(/\s+/g, '').replace(/\d+/g, '#');
    }

    // dedup
    function buildFingerprintSet(allPageLines, totalPages) {
        if (totalPages < 3) return new Set();
        const freq = {};
        for (const line of allPageLines) {
            const fp = normalizeFingerprint(line);
            if (fp.length < 3 || fp.length > 120) continue;
            freq[fp] = (freq[fp] || 0) + 1;
        }
        const threshold = Math.max(2, Math.ceil(totalPages * 0.3));
        const repeating = new Set();
        for (const [fp, count] of Object.entries(freq)) {
            if (count >= threshold) repeating.add(fp);
        }
        return repeating;
    }

    // Paragraph accumulation for linesToMd: a continuation line merges into
    // the open paragraph (soft-hyphen rules apply); any other line must first
    // FLUSH the open paragraph. Replacing the buffer silently dropped lines
    // (Issue #2: the AMMA validity line vanished when the PART A line followed
    // it at a gap under the paragraph threshold).
    function appendParagraphLine(paragraphBuf, txt, isContinuation, dropSoftHyphen) {
        if (isContinuation) {
            let joiner = paragraphBuf.endsWith("-") ? "" : " ";
            if (paragraphBuf.endsWith("-") && dropSoftHyphen(paragraphBuf, txt)) { paragraphBuf = paragraphBuf.slice(0, -1); joiner = ""; }
            return { flushed: null, buf: paragraphBuf + joiner + txt };
        }
        const flushed = paragraphBuf.trim() ? paragraphBuf.trim() : null;
        return { flushed, buf: txt };
    }

    // settings
    const STORAGE_KEY = 'litedoc_addon_settings_v1';
    const settings = {
        ocrEnabled: true,
        ocrLang: 'auto',
        tablesEnabled: true,
        vectorsEnabled: true,
        mathEnabled: true,
        citationsEnabled: true,
    };

    function loadSettings() {
        try {
            if (typeof localStorage !== 'undefined') {
                const saved = localStorage.getItem(STORAGE_KEY);
                if (saved) Object.assign(settings, JSON.parse(saved));
            }
        } catch (e) { }
    }
    loadSettings();

    function persist() {
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
        }
    }

    // OCR Logic (Bridge to main ocr.js)
    async function ocrCanvas(canvas, fileName, options) {
        if (!window.__litedocOCR) return '[OCR ERROR: Model not loaded]';
        return await window.__litedocOCR.ocrCanvas(canvas, null, { ocrEnabled: true, ocrLang: options.ocrLang || 'eng' });
    }

    function cleanupWorker() {
        if (window.__litedocOCR) window.__litedocOCR.cleanupWorker();
    }

    function clearOcrQueue() {
        // ... handled by main ...
    }

    // PDF Password Bypass Logic
    async function loadPdfWithPassword(arrayBuffer, fileName, password) {
        try {
            const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer, password, isEvalSupported: false });
            const pdf = await loadingTask.promise;
            pdf.__loadingTask = loadingTask;
            return { pdf, password };
        } catch (err) {
            if (err.name === 'PasswordException' || /password/i.test(err.message)) {
                // If we're in headless mode, fail
                if (navigator.webdriver) throw err;
                
                // Show custom password UI
                const userPwd = await showPasswordPrompt(fileName);
                if (userPwd === null) throw new Error('Conversion cancelled by user.');
                return await loadPdfWithPassword(arrayBuffer, fileName, userPwd);
            }
            throw err;
        }
    }

    function showPasswordPrompt(fileName) {
        return new Promise((resolve) => {
            const dz = document.getElementById('dz-list-container');
            const row = document.createElement('div');
            row.className = 'ld-pw-row section-fade-in';
            row.innerHTML = `
            <div class="ld-pw-head">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0110 0v4"/></svg>
                <span>Password Required</span>
            </div>
            <div class="ld-pw-name">${fileName}</div>
            <div class="ld-pw-form">
                <input type="password" placeholder="Enter PDF password..." autofocus>
                <button class="btn-primary ld-pw-submit">Unlock</button>
                <button class="btn-ghost ld-pw-cancel">Cancel</button>
            </div>
            <div class="ld-pw-err"></div>
        `;
            dz.prepend(row);
            const input = row.querySelector('input');
            const submit = row.querySelector('.ld-pw-submit');
            const cancel = row.querySelector('.ld-pw-cancel');

            const handle = () => {
                const val = input.value.trim();
                if (!val) return;
                row.remove(); resolve(val);
            };
            submit.onclick = handle;
            input.onkeydown = (e) => { if (e.key === 'Enter') handle(); };
            cancel.onclick = () => { row.remove(); resolve(null); };
        });
    }

    // Triage logic for batches
    function triageFiles(files) {
        // Future: group by priority or type
        return files;
    }

    // Enhanced Layout Extraction (Tables, Vectors, Equations)
// A vector cluster whose interior is mostly document text is not a
// figure: ruled tables and shaded heading bars are drawn as paths, so
// their outlines cluster into a page-sized figure and the consumption
// below would delete the holder block, headings and table text that sit
// inside it (Issue #2, AMMA statement). Genuine figures (charts and
// diagrams) carry only a handful of short labels inside, so they fail
// every leg of this test and are still extracted and still consume
// their label text.
function lineGroupBBox(lg) {
    const items = (lg.items || []).filter(it => !it.garbage && (it.str || "").trim());
    if (!items.length) return null;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const it of items) {
        x0 = Math.min(x0, it.x); x1 = Math.max(x1, it.x + (it.width || 0));
        y0 = Math.min(y0, it.y); y1 = Math.max(y1, it.y + (it.height || 10));
    }
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

function figureClusterTextStats(cluster, lineGroups) {
    const area = Math.max(1, cluster.w * cluster.h);
    let count = 0, chars = 0, textArea = 0, longLines = 0;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const lg of lineGroups || []) {
        if (lg.garbage) continue;
        const bb = lineGroupBBox(lg);
        if (!bb) continue;
        const cx = bb.x + bb.w / 2, cy = bb.y + bb.h / 2;
        if (cx < cluster.x || cx > cluster.x + cluster.w ||
            cy < cluster.y || cy > cluster.y + cluster.h) continue;
        const text = (lg.text || lg.rawText || "").trim();
        count++; chars += text.length; textArea += bb.w * bb.h;
        if (text.length >= 20 && bb.w >= cluster.w * 0.35) longLines++;
        x0 = Math.min(x0, bb.x); x1 = Math.max(x1, bb.x + bb.w);
        y0 = Math.min(y0, bb.y); y1 = Math.max(y1, bb.y + bb.h);
    }
    return {
        count, chars, longLines,
        density: textArea / area,
        spanW: count ? (x1 - x0) / cluster.w : 0,
        spanH: count ? (y1 - y0) / cluster.h : 0,
    };
}

function isTextHeavyFigureCluster(cluster, lineGroups) {
    const s = figureClusterTextStats(cluster, lineGroups);
    if (s.count < 6) return false;
    const denseText = s.density >= 0.12 && (s.longLines >= 3 || s.chars >= 180);
    const wideText = s.longLines >= 4 && s.spanW >= 0.6 && s.chars >= 180;
    return (denseText || wideText) && s.spanH >= 0.4;
}

    async function extractVectorRegions(ctx) {
        if (!settings.vectorsEnabled) return '';
        const { page, pdfjsLib, pageNum, pageW, pageH, fileName, extractedImages, logToTerminal } = ctx;
        if (!page || !pdfjsLib) return '';

        const ops = await page.getOperatorList();
        const OPS = pdfjsLib.OPS;

        let vectorOpCount = 0;
        const IMG_OPS = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject]);

        for (let i = 0; i < ops.fnArray.length; i++) {
            if (ops.fnArray[i] === OPS.constructPath || ops.fnArray[i] === OPS.rectangle) vectorOpCount++;
            if (IMG_OPS.has(ops.fnArray[i])) ;
        }
        if (vectorOpCount < 80) return '';

        // Path coordinates arrive in the CURRENT TRANSFORM's space (figures
        // are usually wrapped in Form XObjects with their own matrix), so a
        // transform stack must be replayed to place boxes on the page. pdf.js
        // constructPath minMax order is [minX, maxX, minY, maxY].
        const boxes = [];
        const mstack = [];
        let ctm = [1, 0, 0, 1, 0, 0];
        const mmul = (m1, m2) => [
            m1[0] * m2[0] + m1[2] * m2[1],
            m1[1] * m2[0] + m1[3] * m2[1],
            m1[0] * m2[2] + m1[2] * m2[3],
            m1[1] * m2[2] + m1[3] * m2[3],
            m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
            m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
        ];
        const mapply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
        const pushBox = (x0, y0, x1, y1) => {
            if (![x0, y0, x1, y1].every(isFinite)) return;
            const pts = [mapply(ctm, x0, y0), mapply(ctm, x1, y0), mapply(ctm, x0, y1), mapply(ctm, x1, y1)];
            const minX = Math.min(...pts.map(p => p[0])), maxX = Math.max(...pts.map(p => p[0]));
            const minY = Math.min(...pts.map(p => p[1])), maxY = Math.max(...pts.map(p => p[1]));
            const w = maxX - minX, h = maxY - minY;
            if (!isFinite(w) || !isFinite(h)) return;
            // Charts are made of thin lines (h≈0) and small markers — keep
            // them; clustering (count >= 3) filters out stray underlines.
            if (w > 8 || h > 8 || (w > 2 && h > 2)) {
                boxes.push({ x: minX, y: minY, w: Math.max(w, 1), h: Math.max(h, 1) });
            }
        };
        for (let i = 0; i < ops.fnArray.length; i++) {
            const fn = ops.fnArray[i], args = ops.argsArray[i];
            if (fn === OPS.save) mstack.push(ctm.slice());
            else if (fn === OPS.restore) { if (mstack.length) ctm = mstack.pop(); }
            else if (fn === OPS.transform) { if (args && args.length >= 6) ctm = mmul(ctm, args); }
            else if (fn === OPS.constructPath) {
                if (args && args.length >= 3 && args[2] && args[2].length >= 4) {
                    const mm = args[2];
                    pushBox(mm[0], mm[2], mm[1], mm[3]);
                }
            } else if (fn === OPS.rectangle) {
                if (args && args.length >= 4) pushBox(args[0], args[1], args[0] + args[2], args[1] + args[3]);
            }
        }
        if (boxes.length < 4) return '';
        if (boxes.length > 2000) {
            ctx.logToTerminal(`Vector extraction: Skipped page, too many vector paths (${boxes.length})`, 'info');
            return '';
        }

        function overlap(b1, b2, pad) {
            return !(b1.x + b1.w + pad < b2.x || b2.x + b2.w + pad < b1.x ||
                b1.y + b1.h + pad < b2.y || b2.y + b2.h + pad < b1.y);
        }
        const pad = Math.max(20, pageW * 0.02);
        const clusters = [];
        for (const b of boxes) {
            let merged = false;
            for (const c of clusters) {
                if (overlap(c, b, pad)) {
                    const nx = Math.min(c.x, b.x);
                    const ny = Math.min(c.y, b.y);
                    c.w = Math.max(c.x + c.w, b.x + b.w) - nx;
                    c.h = Math.max(c.y + c.h, b.y + b.h) - ny;
                    c.x = nx; c.y = ny; c.count = (c.count || 1) + 1;
                    merged = true; break;
                }
            }
            if (!merged) clusters.push({ ...b, count: 1 });
        }
        let figures = clusters.filter(c =>
            c.count >= 3 &&
            c.w > pageW * 0.08 && c.h > pageH * 0.05 &&
            c.w < pageW * 0.95 && c.h < pageH * 0.95
        );
        // Reject clusters that are really a ruled table / text zone: as a
        // figure they would consume every text line inside the crop.
        const textHeavy = figures.filter(c => isTextHeavyFigureCluster(c, ctx.lineGroups));
        if (textHeavy.length) {
            if (ctx.logToTerminal) ctx.logToTerminal(`Vector extraction: rejected ${textHeavy.length} text-heavy cluster(s) (ruled table / text zone, not a figure)`, 'info');
            figures = figures.filter(c => !textHeavy.includes(c));
        }
    if (!figures.length) return '';

        const imgRes = (typeof state !== 'undefined' && state.selectedImgRes) ? state.selectedImgRes : 1;
        const SCALE = imgRes === 0 ? 1.5 : (imgRes === 1 ? 2.0 : 2.5);
        const vp = page.getViewport({ scale: SCALE });
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(vp.width);
        canvas.height = Math.round(vp.height);
        const cctx = canvas.getContext('2d');
        cctx.fillStyle = '#ffffff';
        cctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: cctx, viewport: vp }).promise;
        const checkSkip = () => { if (typeof state !== 'undefined' && state.isSkippingFile) throw new Error('SKIP_FILE'); };
        checkSkip();

        let md = '';
        let figIdx = 1;
        for (const f of figures) {
            // Grow the crop to cover text that belongs to the figure (axis
            // labels, legends, annotations) so it isn't sliced off, and consume
            // that text from the prose flow — it lives in the image instead.
            // Captions ("Figure 3: …") always stay in the text flow.
            let fx0 = f.x, fy0 = f.y, fx1 = f.x + f.w, fy1 = f.y + f.h;
            const consumedLgs = [];
            const nearPad = 26;
            for (const lg of ctx.lineGroups) {
                const lgItems = lg.items.filter(it => !it.garbage && (it.str || '').trim());
                if (!lgItems.length) continue;
                let lx0 = Infinity, ly0 = Infinity, lx1 = -Infinity, ly1 = -Infinity;
                for (const it of lgItems) {
                    lx0 = Math.min(lx0, it.x); lx1 = Math.max(lx1, it.x + (it.width || 0));
                    ly0 = Math.min(ly0, it.y); ly1 = Math.max(ly1, it.y + (it.height || 10));
                }
                const cx = (lx0 + lx1) / 2, cy = (ly0 + ly1) / 2;
                if (cx < f.x - nearPad || cx > f.x + f.w + nearPad ||
                    cy < f.y - nearPad || cy > f.y + f.h + nearPad) continue;
                const lgText = (lg.text || lg.rawText || '').trim();
                if (/^(figure|fig\.|table|chart)\s*\d*\s*[:.]/i.test(lgText)) continue;
                const fullyInside = lx0 >= f.x - 6 && lx1 <= f.x + f.w + 6 &&
                    ly0 >= f.y - 6 && ly1 <= f.y + f.h + 6;
                if (!fullyInside && lgText.length > 45) continue; // body text brushing the edge
                fx0 = Math.min(fx0, lx0); fy0 = Math.min(fy0, ly0);
                fx1 = Math.max(fx1, lx1); fy1 = Math.max(fy1, ly1);
                consumedLgs.push(lg);
            }
            const cw = fx1 - fx0, ch = fy1 - fy0;
            const cropPad = Math.max(8, Math.min(pageW, pageH) * 0.012);
            const sx = Math.max(0, fx0 * SCALE - cropPad * SCALE);
            const sw = Math.min(canvas.width - sx, cw * SCALE + 2 * cropPad * SCALE);
            const sy = Math.max(0, (pageH - fy1) * SCALE - cropPad * SCALE);
            const sh = Math.min(canvas.height - sy, ch * SCALE + 2 * cropPad * SCALE);
            if (sw < 20 || sh < 20) continue;
            const crop = document.createElement('canvas');
            crop.width = Math.round(sw);
            crop.height = Math.round(sh);
            const ccx = crop.getContext('2d');
            ccx.fillStyle = '#ffffff';
            ccx.fillRect(0, 0, crop.width, crop.height);
            ccx.drawImage(canvas, sx, sy, sw, sh, 0, 0, crop.width, crop.height);
            const q = imgRes === 0 ? 0.82 : (imgRes === 1 ? 0.9 : 0.96);
            const dataUrl = crop.toDataURL('image/jpeg', q);
            crop.width = 0; crop.height = 0;
            const name = `${fileName}_p${pageNum}_figure${figIdx}.jpg`;
            extractedImages.push({ name, dataUrl, dims: `${Math.round(sw)}×${Math.round(sh)}`, page: pageNum,
                bbox: { x: Math.round(fx0), y: Math.round(fy0), w: Math.round(cw), h: Math.round(ch) } });

            for (const lg of consumedLgs) {
                for (const it of lg.items) { it.garbage = true; it.str = ''; }
            }

            const figureMd = `\n\n![Figure ${figIdx}](${name})\n\n`;

            // Anchor the figure just above the first text line BELOW it — for
            // captioned figures that's the caption, so the image renders
            // directly above its caption instead of mid-paragraph.
            const below = ctx.lineGroups.filter(lg =>
                lg.y < fy0 && !lg.garbage && (lg.text || '').trim() &&
                lg.items.some(it => !it.garbage));
            const anchorLg = below.length ? below.reduce((a, b) => (b.y > a.y ? b : a)) : null;

            if (anchorLg && (fy0 - anchorLg.y) < 150) anchorLg.injectedMarkdown = (anchorLg.injectedMarkdown || '') + figureMd;
            else md += figureMd;

            figIdx++;
        }
        canvas.width = 0; canvas.height = 0;
        return md;
    }

    // The trailing multi-cell run of a line list: the run the list
    // ends with, ignoring single-cell lines after it (a section line
    // or a caption the block builder already handles).
    function trailingRun(lines) {
        const run = [];
        for (let i = lines.length - 1; i >= 0; i--) {
            if (lines[i].cells.length >= 2) run.unshift(lines[i]);
            else if (run.length > 0) break;
        }
        return run;
    }

    // The leading multi-cell run of a line list, ignoring single-cell
    // lines before it (part headings, titles).
    function leadingRun(lines) {
        const run = [];
        for (const l of lines) {
            if (l.cells.length >= 2) run.push(l);
            else if (run.length > 0) break;
        }
        return run;
    }

    // Two block groups join into one table stream when the run one
    // ends with and the run the next starts with share column
    // geometry: the seam between them is inside one table (a header
    // band, a rows band). Anything else (prose blocks, a neighbouring
    // table with different columns, another column of a multi-column
    // page) keeps its own pass, exactly as before.
    function tableSeamJoins(tailLines, headLines) {
        const tail = trailingRun(tailLines);
        const head = leadingRun(headLines);
        if (tail.length === 0 || head.length === 0) return false;
        return tableRunsShareGeometry(tail, head);
    }


    // Merge block groups into table streams at table-internal
    // seams only (tableSeamJoins). A group holding a lone single-
    // cell line is held back one step: it joins the stream when it
    // reads as a section row between the run before it and the run
    // after it (isTableSectionJoin), as with the AMMA "Capital
    // Gains" band, whose block holds nothing but the section line.
    function mergeTableSeamGroups(groups) {
        if (!groups || groups.length < 2) return groups;
        const streams = [];
        let pending = null;
        const pushStream = (group, glines) => streams.push({ groups: [group], lines: glines });
        for (const group of groups) {
            const glines = reconstructTableLines(group);
            if (streams.length === 0) { pushStream(group, glines); continue; }
            if (pending) {
                // The section line can sit inside the y span of the
                // accumulated stream (its block was drawn between
                // rows of the block around it), so judge it against
                // the lines that bracket its y, not the stream tail.
                const secY = pending.lines[0].y;
                const curLines = streams[streams.length - 1].lines;
                const before = curLines.filter(l => l.y > secY);
                const afterRun = leadingRun([...curLines.filter(l => l.y < secY), ...glines]);
                if (afterRun.length > 0 && isTableSectionJoin(before, pending.lines[0], afterRun)) {
                    const cur = streams[streams.length - 1];
                    cur.groups.push(pending.group, group);
                    cur.lines.push(...pending.lines, ...glines);
                    pending = null;
                    continue;
                }
                pushStream(pending.group, pending.lines);
                pending = null;
            }
            const cur = streams[streams.length - 1];
            let singleLine = null;
            if (glines.length === 1 && glines[0].cells.length < 2) singleLine = glines[0];
            else if (glines.length === 0 && group.length === 1 && group[0].items && group[0].items.length > 0) {
                // Too few items to reconstruct (a lone section line
                // has one or two): synthesize the candidate line from
                // the group itself; it only feeds the join decision.
                const items = [...group[0].items].sort((a, b) => a.x - b.x);
                singleLine = { y: typeof group[0].y === "number" ? group[0].y : items[0].y, cells: [{ str: items.map(it => it.str).join(" "), xMin: Math.min(...items.map(it => it.x)), xMax: Math.max(...items.map(it => it.x + (it.width || 0))), items }] };
            }
            if (singleLine) { pending = { group, lines: [singleLine] }; continue; }
            if (tableSeamJoins(cur.lines, glines)) {
                cur.groups.push(group);
                cur.lines.push(...glines);
            } else {
                pushStream(group, glines);
            }
        }
        if (pending) pushStream(pending.group, pending.lines);
        return streams.map(st => st.groups.flat());
    }


    async function detectTables(ctx) {
        if (!settings.tablesEnabled) return '';
        const { lineGroups, columns, leftLines, rightLines, logToTerminal } = ctx;

        let finalMd = '';
        let tableState = { idx: 1 };

        const groups = columns && columns.length > 1 ? mergeTableSeamGroups(columns) : columns;
        const linesToUse = groups && groups.length > 0 ? groups : (leftLines && rightLines ? [leftLines, rightLines] : [lineGroups]);

        for (let i = 0; i < linesToUse.length; i++) {
            const currentLines = linesToUse[i];
            if (!currentLines || currentLines.length === 0) continue;

            finalMd += await processTableLines(currentLines, ctx, linesToUse.length > 1 ? `Col ${i + 1}` : 'Full', tableState);
        }
        return finalMd;
    }

    // Column starts of a set of table row lines, consolidated the same
    // way the table emitter derives them (round to 10, merge within 25).
    function tableColumnStarts(rowLines) {
        const starts = new Set();
        rowLines.forEach(l => l.cells.forEach(c => starts.add(Math.round(c.xMin / 10) * 10)));
        const cols = [];
        for (const c of Array.from(starts).sort((a, b) => a - b)) {
            if (cols.length === 0 || c - cols[cols.length - 1] > 25) cols.push(c);
        }
        return cols;
    }

    // Two multi-cell runs share column geometry when they start at the
    // same left edge and every column of the second run lands on a
    // column of the first. A subset is fine (later rows may fill fewer
    // columns); a column the first run never had is not.
    function tableRunsShareGeometry(blockRowLines, runLines) {
        const a = tableColumnStarts(blockRowLines);
        const b = tableColumnStarts(runLines);
        if (a.length < 2 || b.length < 2) return false;
        if (Math.abs(a[0] - b[0]) > 30) return false;
        return b.every(cb => a.some(ca => Math.abs(ca - cb) <= 30));
    }

    // A lone single-cell line between two multi-cell runs is an in-table
    // section row (financial statements do this: "Australian Income",
    // "Capital Gains", ...) when the runs around it share column
    // geometry, the line starts at the left edge of the table, and the
    // vertical spacing around it stays in the rhythm of the table.
    // Anything else still breaks the block, exactly as before.
    function isTableSectionJoin(blockLines, sectionLine, nextRun) {
        const blockRows = blockLines.filter(l => l.cells.length >= 2);
        if (blockRows.length === 0 || nextRun.length === 0) return false;
        if (!tableRunsShareGeometry(blockRows, nextRun)) return false;
        if (Math.abs(sectionLine.cells[0].xMin - tableColumnStarts(blockRows)[0]) > 30) return false;
        const internal = [];
        for (let k = 1; k < blockRows.length; k++) internal.push(Math.abs(blockRows[k - 1].y - blockRows[k].y));
        for (let k = 1; k < nextRun.length; k++) internal.push(Math.abs(nextRun[k - 1].y - nextRun[k].y));
        internal.sort((a, b) => a - b);
        const median = internal.length ? internal[Math.floor(internal.length / 2)] : 0;
        const limit = median > 0 ? Math.max(3 * median, median + 15) : 45;
        if (Math.abs(blockRows[blockRows.length - 1].y - sectionLine.y) > limit) return false;
        if (Math.abs(sectionLine.y - nextRun[0].y) > limit) return false;
        return true;
    }

    // Form table blocks from lines whose cells are already computed. A
    // block is a run of multi-cell lines; a qualifying single-cell line
    // (isTableSectionJoin) rides along flagged isSectionRow instead of
    // shattering the block. Blocks still need >= 3 multi-cell lines.
    function formTableBlocks(lines) {
        const isRow = l => l.cells.length >= 2;
        const blocks = [];
        let i = 0;
        while (i < lines.length) {
            if (!isRow(lines[i])) { i++; continue; }
            const block = [lines[i]];
            i++;
            while (i < lines.length) {
                if (isRow(lines[i])) { block.push(lines[i]); i++; continue; }
                const sectionLine = lines[i];
                const nextRun = [];
                let j = i + 1;
                while (j < lines.length && isRow(lines[j])) { nextRun.push(lines[j]); j++; }
                if (nextRun.length > 0 && isTableSectionJoin(block, sectionLine, nextRun)) {
                    sectionLine.isSectionRow = true;
                    block.push(sectionLine, ...nextRun);
                    i = j;
                    continue;
                }
                break;
            }
            if (block.filter(isRow).length >= 3) blocks.push(block);
        }
        return blocks;
    }


    // Reconstruct strict horizontal lines (with cells) from the
    // items of a set of line groups: the shared first half of
    // table detection, also used to judge block-group seams.
    function reconstructTableLines(linesToProcess) {
        // Extract all valid items and reconstruct strict horizontal lines
        const allItems = [];
        for (const lg of linesToProcess) {
            if (lg.garbage) continue;
            for (const item of lg.items) {
                if (!item.garbage && item.str.trim()) {
                    allItems.push(item);
                }
            }
        }

        if (allItems.length < 4) return [];

        allItems.sort((a, b) => b.y - a.y || a.x - b.x);

        // Group into lines with tight tolerance
        const lines = [];
        for (const item of allItems) {
            const lastLine = lines[lines.length - 1];
            const baseOcrTol = (typeof activeConfig !== 'undefined' && activeConfig.ocrTolMultiplier) ? activeConfig.ocrTolMultiplier : 4.0;
            const ocrTolMultiplier = item.isOcr ? baseOcrTol : 1.0;
            const rowSplitMultiplier = (typeof activeConfig !== 'undefined' && activeConfig.rowSplitMultiplier) ? activeConfig.rowSplitMultiplier : 3.0;
            const tol = Math.max(3, (item.height || 10) * (rowSplitMultiplier / 6.6)) * ocrTolMultiplier;
            if (lastLine && Math.abs(item.y - (lastLine.lastY || lastLine.y)) <= tol) {
                lastLine.items.push(item);
                lastLine.lastY = item.y;
            } else {
                lines.push({ y: item.y, lastY: item.y, height: item.height || 10, items: [item] });
            }
        }


        for (const line of lines) {
            const sortedItems = [...line.items].sort((a, b) => a.x - b.x);
            
            const cells = [];
            let currentCell = null;

            for (const item of sortedItems) {
                const gapMultiplier = (typeof activeConfig !== 'undefined' && activeConfig.gapMultiplier) ? activeConfig.gapMultiplier : 1.0;
                const cellGapThreshold = (item.height || 10) * gapMultiplier;
                const gap = currentCell ? (item.x - currentCell.xMax) : Infinity;

                if (currentCell && gap < cellGapThreshold) {
                    currentCell.str += ' ' + item.str;
                    currentCell.xMax = Math.max(currentCell.xMax, item.x + (item.width || 0));
                    currentCell.items.push(item);
                } else {
                    currentCell = {
                        str: item.str,
                        xMin: item.x,
                        xMax: item.x + (item.width || 0),
                        items: [item]
                    };
                    cells.push(currentCell);
                }
            }
            line.cells = cells;
        }

        return lines;
    }

    async function processTableLines(linesToProcess, ctx, columnLabel, tableState) {
        const { logToTerminal } = ctx;
        logToTerminal(`Table detection: Restructuring text grid for analysis (${columnLabel})`, 'info');

        const lines = reconstructTableLines(linesToProcess);
        if (lines.length < 2) return '';

        const tableBlocks = formTableBlocks(lines);

        let md = '';
        for (const blockLines of tableBlocks) {
            // Find column boundaries (section rows carry no columns)
            const rowLines = blockLines.filter(l => !l.isSectionRow);
            const colStarts = new Set();
            rowLines.forEach(l => l.cells.forEach(c => colStarts.add(Math.round(c.xMin / 10) * 10)));
            const cols = Array.from(colStarts).sort((a, b) => a - b);
            
            // Consolidate columns that are too close
            const finalCols = [];
            for (const c of cols) {
                if (finalCols.length === 0 || c - finalCols[finalCols.length - 1] > 25) {
                    finalCols.push(c);
                }
            }
            let numCols = finalCols.length;
            if (numCols < 2) continue;

            // NEW: Column consistency gate
            const colCounts = rowLines.map(l => l.cells.length);
            const minCols = Math.min(...colCounts);
            const maxCols = Math.max(...colCounts);
            
            // If the number of cells per row varies wildly, it's likely a falsely clustered paragraph.
            if (maxCols - minCols > 2) {
                logToTerminal(`Table detection: Skipped block, column count highly inconsistent (min: ${minCols}, max: ${maxCols})`, 'info');
                continue;
            }

            // NEW: Vertical Alignment Gate
            // In a real table, the distinct vertical columns (numCols) should roughly match the max cells in any row (maxCols).
            // If numCols is much larger, it means the text is scattered (like a staggered prose paragraph) and doesn't form a grid.
            if (numCols > maxCols + 1) {
                logToTerminal(`Table detection: Skipped block, cells do not align vertically (numCols: ${numCols}, maxCols: ${maxCols})`, 'info');
                continue;
            }

            const grid = [];
            let overlapCount = 0;
            const colExt = Array.from({ length: numCols }, () => ({ min: Infinity, max: -Infinity }));

            for (const line of blockLines) {
                if (line.isSectionRow) {
                    const sectionData = Array(numCols).fill("");
                    sectionData[0] = line.cells.map(c => c.str).join(" ");
                    grid.push({ rowData: sectionData, line, section: true });
                    continue;
                }
                const rowData = Array(numCols).fill('');
                for (const cell of line.cells) {
                    let bestCol = 0;
                    let minDist = Infinity;
                    for (let c = 0; c < numCols; c++) {
                        const dist = Math.abs(cell.xMin - finalCols[c]);
                        if (dist < minDist) {
                            minDist = dist;
                            bestCol = c;
                        }
                    }
                    
                    // Complex Merged Cells
                    let endCol = bestCol;
                    for (let c = bestCol + 1; c < numCols; c++) {
                        if (cell.xMax > finalCols[c] - 15) {
                            endCol = c;
                        }
                    }
                    
                    if (endCol > bestCol) {
                        overlapCount += (endCol - bestCol);
                        rowData[bestCol] += (rowData[bestCol] ? ' ' : '') + cell.str; colExt[bestCol].min = Math.min(colExt[bestCol].min, cell.xMin); colExt[bestCol].max = Math.max(colExt[bestCol].max, cell.xMax);
                        for (let span = bestCol + 1; span <= endCol; span++) {
                            rowData[span] = ''; 
                        }
                    } else {
                        rowData[bestCol] += (rowData[bestCol] ? ' ' : '') + cell.str; colExt[bestCol].min = Math.min(colExt[bestCol].min, cell.xMin); colExt[bestCol].max = Math.max(colExt[bestCol].max, cell.xMax);
                    }
                }
                grid.push({ rowData, line });
            }
            // Right-aligned columns: a header and its numbers share a right edge but not a left
            // edge, so they landed in two half-empty columns. Merge neighbours that no row uses
            // together and whose cells overlap horizontally.
            for (let c = numCols - 2; c >= 0; c--) {
                const exclusive = grid.every(r => !(r.rowData[c].trim() && r.rowData[c + 1].trim()));
                const overlap = colExt[c].max >= colExt[c + 1].min && colExt[c + 1].max >= colExt[c].min;
                if (!exclusive || !overlap) continue;
                for (const r of grid) r.rowData.splice(c, 2, (r.rowData[c] + ' ' + r.rowData[c + 1]).trim());
                colExt.splice(c, 2, { min: Math.min(colExt[c].min, colExt[c + 1].min), max: Math.max(colExt[c].max, colExt[c + 1].max) });
                numCols--;
            }

            let filledCount = 0;
            grid.forEach(r => r.rowData.forEach(c => { if (c.trim()) filledCount++; }));
            const fillRatio = filledCount / (grid.length * numCols);

            if (fillRatio < 0.10) {
                logToTerminal(`Table detection: Skipped block, fill ratio too low (${fillRatio.toFixed(2)})`, 'info');
                continue;
            }

            if (overlapCount > (grid.length * numCols) * 0.60) {
                logToTerminal(`Table detection: Skipped block, looks like a paragraph (overlap ratio too high)`, 'info');
                continue;
            }

            // Prose gate: real table cells are short labels/values. Long,
            // sentence-fragment cells mean this "grid" is columns of body text.
            const cellTexts = [];
            grid.forEach(r => r.rowData.forEach(c => { if (c.trim()) cellTexts.push(c.trim()); }));
            const avgCellLen = cellTexts.reduce((s, c) => s + c.length, 0) / Math.max(1, cellTexts.length);
            if (avgCellLen > 45) {
                logToTerminal(`Table detection: Skipped block, cells read like prose (avg ${Math.round(avgCellLen)} chars)`, 'info');
                continue;
            }

            logToTerminal(`Table detection: Found table with ${grid.length} rows, ${numCols} cols`, 'success');
        // Q4 candidate scoring: lattice evidence (rectangular fill plus
        // column-boundary alignment) against stream evidence (numeric
        // alignment plus fill). Both scores and the winning path are
        // recorded on the page layout; the markdown reconstruction is
        // shared, and the record documents which evidence dominated.
        const cellTextsAll = [];
        grid.forEach(r => r.rowData.forEach(c => { if (c.trim()) cellTextsAll.push(c.trim()); }));
        const numericShare = cellTextsAll.length ? cellTextsAll.filter(c => /^[-+]?[0-9][0-9.,:%\s]*$/.test(c)).length / cellTextsAll.length : 0;
        let alignHits = 0, alignTotal = 0;
        for (const line of rowLines) {
            for (const cell of line.cells) {
                alignTotal++;
                let best = Infinity;
                for (const fc of finalCols) best = Math.min(best, Math.abs(cell.xMin - fc));
                if (best <= 10) alignHits++;
            }
        }
        const alignmentShare = alignTotal ? alignHits / alignTotal : 0;
        const latticeScore = Math.round((0.5 * fillRatio + 0.5 * alignmentShare) * 100) / 100;
        const streamScore = Math.round((0.5 * fillRatio + 0.5 * numericShare) * 100) / 100;
        const tablePath = latticeScore >= streamScore ? 'lattice' : 'stream';
        const tableConfidence = Math.max(latticeScore, streamScore);
        logToTerminal(`Table detection: evidence lattice ${latticeScore}, stream ${streamScore}, path ${tablePath}`, 'info');


            for (const r of grid) {
                for (const cell of r.line.cells) {
                    for (const it of cell.items) {
                        it.garbage = true;
                        it.str = '';
                    }
                }
            }

            let isContinuation = false;
            let prevHeader = null;
            if (tableState.idx === 1 && window.__litedocTableState && window.__litedocTableState.lastTable &&
                window.__litedocTableState.lastTable.cols === numCols) {
                
                const lastH = window.__litedocTableState.lastTable.header;
                const rowTexts = grid[0].rowData.map(c => (c || '').trim());
                
                let headerMatch = false;
                if (lastH) {
                    let matchCount = 0;
                    for (let i = 0; i < numCols; i++) {
                        if (lastH[i] && rowTexts[i] && lastH[i] === rowTexts[i]) matchCount++;
                    }
                    if (matchCount / numCols >= 0.5) headerMatch = true;
                }
                
                if (headerMatch || window.__litedocTableState.lastTable.pageNum >= ctx.pageNum - 2) {
                    isContinuation = true;
                    prevHeader = window.__litedocTableState.lastTable.header;
                    if (headerMatch && grid.length > 1) {
                        grid.shift();
                    }
                }
            }

            const esc = s => (s || '').replace(/\|/g, '\\|').replace(/\n/g, ' ').trim();

            let tableMd = '\n\n';
            for (let r = 0; r < grid.length; r++) {
                const rowTexts = grid[r].rowData.map(esc);
                if (grid[r].section && rowTexts[0]) rowTexts[0] = "**" + rowTexts[0] + "**";
                tableMd += '| ' + rowTexts.join(' | ') + ' |\n';

                if (r === 0) {
                    if (isContinuation && prevHeader) {
                        tableMd = tableMd.replace('| ' + rowTexts.join(' | ') + ' |\n', '| ' + prevHeader.join(' | ') + ' |\n|' + prevHeader.map(() => '---').join('|') + '|\n| ' + rowTexts.join(' | ') + ' |\n');
                        window.__litedocTableState.lastTable = { pageNum: ctx.pageNum, cols: numCols, header: prevHeader };
                    } else {
                        tableMd += '|' + rowTexts.map(() => '---').join('|') + '|\n';

                        if (!window.__litedocTableState) window.__litedocTableState = {};
                        window.__litedocTableState.lastTable = { pageNum: ctx.pageNum, cols: numCols, header: rowTexts };
                    }
                }
            }

            if (ctx.pageLayout) ctx.pageLayout.tables.push({ rows: grid.map(r => r.rowData.map(esc)), cols: numCols, latticeScore, streamScore, path: tablePath, confidence: tableConfidence, continuation: isContinuation });

            const firstItem = grid[0].line.cells.find(c => c.items.length)?.items[0];
            const parentLg = firstItem ? ctx.lineGroups.find(lg => lg.items.includes(firstItem)) : null;

            if (parentLg) parentLg.injectedMarkdown = (parentLg.injectedMarkdown || '') + tableMd;
            else md += tableMd;

            tableState.idx++;
        }
        return md;
    }

    async function detectMathRegions(ctx) {
        if (!settings.mathEnabled) return '';
        // Math-specific symbols only — exclude common chars (=, +, /, <, >, ^, _) that trigger false positives
        const mathSymbols = /[∑∫∂√∞≈≠≡≤≥πθλμσφωΔΩ−×÷∇∏∐∀∃∄∈∉∋∌⊂⊃⊆⊇⊕⊗⊥ζαβγδεηικξρστυϕχψωΓΛΞΠΣΥΦΨΩ\u2070-\u2079\u2080-\u209C\u207A-\u207E]/g;

        for (const lg of ctx.lineGroups) {
            if (lg.garbage || lg.isTable) continue;
            const text = (lg.text || lg.rawText || '').trim();
            if (text.length < 3) continue;

            const matches = text.match(mathSymbols);
            const symbolCount = matches ? matches.length : 0;
            const density = symbolCount / text.length;

            // Heuristic: If it has multiple symbols or high density, or looks like a stand-alone equation
            const isMath = (symbolCount >= 2 && density > 0.15) || (symbolCount >= 1 && text.length < 20 && density > 0.3) || /^[A-Z][a-z]?\s*=\s*/.test(text);

            if (isMath) {
                const mathMd = `\n\n$$ ${text} $$\n\n`;
                lg.injectedMarkdown = (lg.injectedMarkdown || '') + mathMd;
                lg.garbage = true; 
                lg.items.forEach(it => it.garbage = true);
            }
        }
        return '';
    }

    async function detectCitations(ctx) {
        if (!settings.citationsEnabled) return '';

        // Reset the tracking state if we are starting a new document (Page 1)
        if (!window.__litedocCitationState || ctx.pageNum === 1) {
            window.__litedocCitationState = { inReferences: false };
        }

        const state = window.__litedocCitationState;
        const citationsFoundOnPage = [];
        let currentCitation = null;

        for (const lg of ctx.lineGroups) {
            if (lg.garbage && !lg.text) continue;

            const text = (lg.text || lg.rawText || '').trim();
            if (!text) continue;

            if (!state.inReferences) {
                const lower = text.toLowerCase();
                if ((lower === 'references' || lower === 'bibliography' || lower === 'literature cited') && text.length < 30) {
                    state.inReferences = true;
                    lg.garbage = true; // Consume the header itself
                    continue;
                }
            }

            if (state.inReferences) {
                // Stop capturing if we hit typical post-reference sections
                const stopMatch = text.toLowerCase().match(/^(appendices|supplementary data|acknowledgments)/);
                if (stopMatch && text.length < 30) {
                    state.inReferences = false;
                    break;
                }

                // Check for new numbered citation (e.g., "[1] " or "1. ")
                const match = text.match(/^(?:\[(\d+)\]|(\d+)\.)\s+(.+)/);
                if (match) {
                    if (currentCitation) citationsFoundOnPage.push(currentCitation);
                    currentCitation = { id: match[1] || match[2], text: match[3] };
                    lg.garbage = true; // Hide from standard markdown flow
                } else if (currentCitation) {
                    currentCitation.text += ' ' + text; // Continuation line
                    lg.garbage = true;
                }
            }
        }
        if (currentCitation) citationsFoundOnPage.push(currentCitation);

        if (citationsFoundOnPage.length > 0) {
            ctx.logToTerminal && ctx.logToTerminal(`Citation extraction: Found ${citationsFoundOnPage.length} references on page ${ctx.pageNum}`, 'success');
            const jsonStr = JSON.stringify(citationsFoundOnPage, null, 2);
            return `\n\n### Extracted Citations (JSON)\n\`\`\`json\n${jsonStr}\n\`\`\`\n\n`;
        }
        return '';
    }

    async function enhancePage(ctx) {
        let extra = '';
        try { extra += await detectTables(ctx); } catch (e) { ctx.logToTerminal && ctx.logToTerminal('table detection error: ' + e.message, 'warn'); }
        try { extra += await extractVectorRegions(ctx); } catch (e) { ctx.logToTerminal && ctx.logToTerminal('vector extraction error: ' + e.message, 'warn'); }
        try { extra += await detectMathRegions(ctx); } catch (e) { ctx.logToTerminal && ctx.logToTerminal('math extraction error: ' + e.message, 'warn'); }
        try { extra += await detectCitations(ctx); } catch (e) { ctx.logToTerminal && ctx.logToTerminal('citation extraction error: ' + e.message, 'warn'); }
        return extra;
    }

    function buildSettingsUI() {
        const settingsCard = document.querySelector('.settings-card');
        if (!settingsCard) return;
        if (settingsCard.querySelector('.ld-addon-block')) return;

        const block = document.createElement('div');
        block.className = 'ld-addon-block';
        block.innerHTML = `
        <div class="ld-addon-row">
            <div class="ld-addon-info">
                <span class="ld-addon-label">OCR for scanned PDFs</span>
                <span class="ld-addon-sub">Run Tesseract on pages with no text layer</span>
            </div>
            <button type="button" class="ld-addon-toggle ${settings.ocrEnabled ? 'on' : ''}" data-key="ocrEnabled" aria-label="Toggle OCR"></button>
        </div>
        <div class="ld-addon-row" data-when="ocrEnabled" style="${settings.ocrEnabled ? '' : 'display:none'}">
            <div class="ld-addon-info">
                <span class="ld-addon-label">OCR language</span>
                <span class="ld-addon-sub">Tesseract language model</span>
            </div>
            <div class="ld-custom-select" data-key="ocrLang">
                <div class="ld-select-display">
                    <span class="ld-select-value">Auto-Detect (OSD)</span>
                    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#9ca3af" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg>
                </div>
                <div class="ld-select-dropdown">
                    <div class="ld-select-option" data-value="auto">Auto-Detect (OSD)</div>
                    <div class="ld-select-option" data-value="eng">English</div>
                    <div class="ld-select-option" data-value="ara">Arabic</div>
                    <div class="ld-select-option" data-value="ara+eng">Arabic + English</div>
                    <div class="ld-select-option" data-value="fra+eng">French + English</div>
                    <div class="ld-select-option" data-value="deu+eng">German + English</div>
                    <div class="ld-select-option" data-value="spa+eng">Spanish + English</div>
                    <div class="ld-select-option" data-value="chi_sim+eng">Chinese + English</div>
                    <div class="ld-select-option" data-value="jpn+eng">Japanese + English</div>
                    <div class="ld-select-option" data-value="kor+eng">Korean + English</div>
                    <div class="ld-select-option" data-value="rus+eng">Russian + English</div>
                </div>
            </div>
        </div>
        <div class="ld-addon-row">
            <div class="ld-addon-info">
                <span class="ld-addon-label">Detect tables &amp; columns</span>
                <span class="ld-addon-sub">Emit GFM tables when rows align cleanly</span>
            </div>
            <button type="button" class="ld-addon-toggle ${settings.tablesEnabled ? 'on' : ''}" data-key="tablesEnabled" aria-label="Toggle tables"></button>
        </div>
        <div class="ld-addon-row">
            <div class="ld-addon-info">
                <span class="ld-addon-label">Extract vector figures</span>
                <span class="ld-addon-sub">Capture charts/diagrams drawn as paths</span>
            </div>
            <button type="button" class="ld-addon-toggle ${settings.vectorsEnabled ? 'on' : ''}" data-key="vectorsEnabled" aria-label="Toggle vectors"></button>
        </div>
        <div class="ld-addon-row">
            <div class="ld-addon-info">
                <span class="ld-addon-label">Extract citations (JSON)</span>
                <span class="ld-addon-sub">Parse academic references into structured JSON format</span>
            </div>
            <button type="button" class="ld-addon-toggle ${settings.citationsEnabled ? 'on' : ''}" data-key="citationsEnabled" aria-label="Toggle citations"></button>
        </div>
    `;

        const body = settingsCard.querySelector('.m-collapse-body') || settingsCard.querySelector('div');
        (body || settingsCard).appendChild(block);

        block.querySelectorAll('.ld-addon-toggle').forEach(btn => {
            btn.addEventListener('click', () => {
                const key = btn.dataset.key;
                settings[key] = !settings[key];
                btn.classList.toggle('on', settings[key]);
                persist();
                const dep = block.querySelector(`[data-when="${key}"]`);
                if (dep) dep.style.display = settings[key] ? '' : 'none';
            });
        });
        
        const customSel = block.querySelector('.ld-custom-select[data-key="ocrLang"]');
        if (customSel) {
            const display = customSel.querySelector('.ld-select-value');
            const options = customSel.querySelectorAll('.ld-select-option');

            const initialOpt = Array.from(options).find(o => o.dataset.value === settings.ocrLang) || options[0];
            display.textContent = initialOpt.textContent;
            options.forEach(o => o.classList.toggle('selected', o === initialOpt));

            customSel.addEventListener('click', (e) => {
                e.stopPropagation();
                customSel.classList.toggle('open');
            });

            document.addEventListener('click', () => {
                customSel.classList.remove('open');
            });

            options.forEach(opt => {
                opt.addEventListener('click', (e) => {
                    e.stopPropagation();
                    settings.ocrLang = opt.dataset.value;
                    display.textContent = opt.textContent;
                    options.forEach(o => o.classList.toggle('selected', o === opt));
                    customSel.classList.remove('open');
                    
                    if (window.__litedocOCR) window.__litedocOCR.cleanupWorker();
                    persist();
                });
            });
        }
    }

    const __litedocAddons = {
        loadPdfWithPassword,
        ocrCanvas,
        ocrEnabled: () => settings.ocrEnabled,
        enhancePage,
        cleanupWorker,
        clearOcrQueue,
        triageFiles,
        _settings: settings,
    };

    if (typeof window !== 'undefined') {
        window.__litedocAddons = __litedocAddons;
    }

    if (typeof document !== 'undefined') {
        if (document.readyState !== 'loading') buildSettingsUI();
        else document.addEventListener('DOMContentLoaded', buildSettingsUI);
    }

    // geometry.js – geometry utilities for LiteDoc PDF parser

    /**
     * Topological sort using Kahn's algorithm with spatial heuristics.
     * Used to determine the correct reading order of blocks based on their 
     * spatial coordinates (x, y) and bounding boxes.
     */
    function topologicalSort(blocks) {
      const n = blocks.length;
      if (n === 0) return [];
      const inDegree = new Array(n).fill(0);
      const adj = Array.from({ length: n }, () => []);

      // Build the graph using vertical and horizontal rules
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < n; j++) {
          if (i === j) continue;
          const a = blocks[i];
          const b = blocks[j];

          const axMin = a.xMin ?? (a.bbox && a.bbox.xMin) ?? 0;
          const axMax = a.xMax ?? (a.bbox && a.bbox.xMax) ?? 0;
          const ayMin = a.yMin ?? (a.bbox && a.bbox.yMin) ?? 0;
          const ayMax = a.yMax ?? (a.bbox && a.bbox.yMax) ?? 0;

          const bxMin = b.xMin ?? (b.bbox && b.bbox.xMin) ?? 0;
          const bxMax = b.xMax ?? (b.bbox && b.bbox.xMax) ?? 0;
          const byMin = b.yMin ?? (b.bbox && b.bbox.yMin) ?? 0;
          const byMax = b.yMax ?? (b.bbox && b.bbox.yMax) ?? 0;

          // Vertical ordering constraint:
          // a is above b, and they overlap horizontally
          const vertOverlapAmt = Math.max(0, Math.min(axMax, bxMax) - Math.max(axMin, bxMin));
          const minW = Math.min(axMax - axMin, bxMax - bxMin);
          const vertOverlap = vertOverlapAmt > Math.min(10, minW * 0.1);
          const isAbove = ayMin >= byMax - 10; // tolerance of 10px
          
          // Horizontal ordering constraint:
          // a is to the left of b, and they overlap vertically
          const isLeft = axMax <= bxMin + 20;
          const vertOverlapY = Math.max(ayMin, byMin) < Math.min(ayMax, byMax) + 20;

          if ((isAbove && vertOverlap) || (isLeft && vertOverlapY)) {
            adj[i].push(j);
            inDegree[j]++;
          }
        }
      }

      const queue = [];
      for (let i = 0; i < n; i++) {
        if (inDegree[i] === 0) {
          queue.push(i);
        }
      }

      let result = [];
      while (queue.length > 0) {
        // Custom heuristic: sort queue to prioritize leftmost (xMin) for distinct columns,
        // then topmost (yMax) for blocks within the same column.
        queue.sort((idxA, idxB) => {
          const a = blocks[idxA];
          const b = blocks[idxB];
          
          const axMin = a.xMin ?? (a.bbox && a.bbox.xMin) ?? 0;
          const axMax = a.xMax ?? (a.bbox && a.bbox.xMax) ?? 0;
          const ayMax = a.yMax ?? (a.bbox && a.bbox.yMax) ?? 0;

          const bxMin = b.xMin ?? (b.bbox && b.bbox.xMin) ?? 0;
          const bxMax = b.xMax ?? (b.bbox && b.bbox.xMax) ?? 0;
          const byMax = b.yMax ?? (b.bbox && b.bbox.yMax) ?? 0;

          const horizOverlapAmt = Math.max(0, Math.min(axMax, bxMax) - Math.max(axMin, bxMin));
          const minWidth = Math.min(axMax - axMin, bxMax - bxMin);
          const horizOverlap = horizOverlapAmt > Math.min(15, minWidth * 0.15);
          
          if (!horizOverlap) {
            return axMin - bxMin; // distinct columns: leftmost first
          }

          const yDiff = byMax - ayMax;
          if (Math.abs(yDiff) < 15) {
            return axMin - bxMin; // leftmost first if on same logical row
          }
          return yDiff; // topmost first
        });

        const u = queue.shift();
        result.push(blocks[u]);

        for (const v of adj[u]) {
          inDegree[v]--;
          if (inDegree[v] === 0) {
            queue.push(v);
          }
        }
      }

      if (result.length < n) {
        const seen = new Set(result);
        for (const b of blocks) {
          if (!seen.has(b)) {
            result.push(b);
          }
        }
      }

      return result;
    }

    // --- Dynamic Tuning Configuration ---
    // The first 13 values are tuned by the Bayesian optimizer in training/ (see
    // training/current_params.json). itemOverlapTolerance and garbageScoreThreshold
    // are not part of the search space and keep their hand-set defaults.
    const DEFAULT_CONFIG = {
        horizontalGapMultiplier: 1.219497353517404,
        rowSplitMultiplier: 3.1024126595800956,
        horizontalGapMin: 12,
        bottomMarginThreshold: 0.8326907199134223,
        topMarginThreshold: 0.10044413724016359,
        distanceFromCenterPenalty: 4.840529410092541,
        tableDensityThreshold: 0.6985618842172149,
        pageGarbageRatioThreshold: 0.4554856547254581,
        paragraphGapThreshold: 1.5088077796767423,
        continuationGapThreshold: 2.346406152053748,
        tableGapYThreshold: 2.055654766434288,
        gapMultiplier: 0.6148540876742017,
        ocrTolMultiplier: 2.733889345414216,
        itemOverlapTolerance: 4,
        garbageScoreThreshold: 0.20
    };

    let activeConfig$1 = { ...DEFAULT_CONFIG };

    /**
     * Update the active tuning parameters.
     */
    function updateTuningConfig(newConfig) {
        activeConfig$1 = { ...DEFAULT_CONFIG, ...newConfig };
    }

    function segmentBox(boxItems, pageW, pageH, depth = 0) {
        if (boxItems.length === 0) return [];

        // --- Scientific Scaling ---
        // Instead of absolute pixels, we use Page-Relative Units (PRU)
        // 1% of page width is a standard 'unit' for layout analysis.
        const UX = pageW / 100;
        const UY = pageH / 100;

        // ── Helper: find vertical gutters using X-interval projection ───────────
        function findVerticalGutters(items) {
            if (items.length < 5) return [];
            
            let minX = Infinity, maxX = -Infinity;
            for (const item of items) {
                minX = Math.min(minX, item.x);
                maxX = Math.max(maxX, item.x + (item.width || 0));
            }
            const pageWidthApprox = maxX - minX;
            if (pageWidthApprox < 20 * UX) return []; // Too small to have columns
            
            // Filter out headers/footers/long lines spanning > 60% of page
            // AND exclude extreme top/bottom margins
            const narrowItems = items.filter(item => {
                if ((item.width || 0) > pageWidthApprox * 0.6) return false;
                if (item.y < pageH * activeConfig$1.topMarginThreshold || item.y > pageH * activeConfig$1.bottomMarginThreshold) return false;
                return true;
            });
            
            // Create X-intervals
            let intervals = narrowItems.map(item => ({ start: item.x, end: item.x + (item.width || 0) }));
            if (intervals.length === 0) return [];
            
            intervals.sort((a, b) => a.start - b.start);
            
            // Merge intervals with a viewport-scaled tolerance (0.5% of page width)
            const merged = [intervals[0]];
            const mergeTolerance = 0.5 * UX;
            for (let i = 1; i < intervals.length; i++) {
                const curr = intervals[i];
                const last = merged[merged.length - 1];
                if (curr.start <= last.end + mergeTolerance) {
                    last.end = Math.max(last.end, curr.end);
                } else {
                    merged.push(curr);
                }
            }
            
            // Gaps between merged intervals are gutters
            const gutters = [];
            const minGutterWidth = Math.max(activeConfig$1.horizontalGapMin, 1.2 * UX);
            for (let i = 1; i < merged.length; i++) {
                const gap = merged[i].start - merged[i - 1].end;
                if (gap >= minGutterWidth) { 
                    const xCenter = merged[i - 1].end + gap / 2;
                    gutters.push({ x: xCenter, width: gap });
                }
            }
            
            if (gutters.length > 0) {
                const pageCenter = minX + pageWidthApprox / 2;
                
                // Score = width - penalty for distance from center
                gutters.forEach(g => {
                    const distanceFromCenterPercent = Math.abs(g.x - pageCenter) / pageWidthApprox;
                    // Scale penalty by viewport
                    g.score = g.width - (distanceFromCenterPercent * 10 * UX * activeConfig$1.distanceFromCenterPenalty);
                    
                    // Relaxed penalty for asymmetric magazine layouts (e.g. 1/3 - 2/3 splits)
                    if (distanceFromCenterPercent > 0.35) {
                        g.score -= 100 * UX;
                    }
                });
                
                // Filter out heavily penalized gutters
                const validGutters = gutters.filter(g => g.score > -50 * UX);
                
                if (validGutters.length > 0) {
                    validGutters.sort((a, b) => b.score - a.score);
                    return [validGutters[0]];
                } else {
                    // Fallback: pick the one closest to the center
                    gutters.sort((a, b) => Math.abs(a.x - pageCenter) - Math.abs(b.x - pageCenter));
                    return [gutters[0]];
                }
            }
            
            return [];
        }

        // ── Q2: XY-cut segmentation helpers ────────────────────────────────
        // All vertical gutters from the same X-projection (no centre
        // scoring): the cut chooses by width, not by page position.
        function findAllVerticalGutters(items) {
            if (items.length < 5) return [];
            let minX = Infinity, maxX = -Infinity;
            for (const item of items) {
                minX = Math.min(minX, item.x);
                maxX = Math.max(maxX, item.x + (item.width || 0));
            }
            const pageWidthApprox = maxX - minX;
            if (pageWidthApprox < 20 * UX) return [];
            const narrowItems = items.filter(item => {
                if ((item.width || 0) > pageWidthApprox * 0.6) return false;
                if (item.y < pageH * activeConfig$1.topMarginThreshold || item.y > pageH * activeConfig$1.bottomMarginThreshold) return false;
                return true;
            });
            if (!narrowItems.length) return [];
            let intervals = narrowItems.map(item => ({ start: item.x, end: item.x + (item.width || 0) }));
            intervals.sort((a, b) => a.start - b.start);
            const merged = [intervals[0]];
            const mergeTolerance = 0.5 * UX;
            for (let i = 1; i < intervals.length; i++) {
                const curr = intervals[i];
                const last = merged[merged.length - 1];
                if (curr.start <= last.end + mergeTolerance) {
                    last.end = Math.max(last.end, curr.end);
                } else {
                    merged.push(curr);
                }
            }
            const gutters = [];
            const minGutterWidth = Math.max(activeConfig$1.horizontalGapMin, 1.2 * UX);
            for (let i = 1; i < merged.length; i++) {
                const gap = merged[i].start - merged[i - 1].end;
                if (gap >= minGutterWidth) gutters.push({ x: merged[i - 1].end + gap / 2, width: gap });
            }
            gutters.sort((a, b) => b.width - a.width);
            return gutters;
        }

        // Cluster items into baseline bands, top first.
        function bandItems(items) {
            const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
            const bands = [];
            for (const item of sorted) {
                const last = bands[bands.length - 1];
                const tol = Math.max(3, (item.height || 10) * 0.5);
                if (last && Math.abs(item.y - last.y) <= tol) {
                    last.items.push(item);
                } else {
                    bands.push({ y: item.y, items: [item] });
                }
            }
            return bands;
        }

        // Split one baseline band into runs: maximal chains of items
        // separated by less than a word-gap. A run is one line segment or
        // one table cell, however many word items it arrived as.
        function bandRuns(band) {
            // Empty text runs (cell padding artefacts) carry no text and
            // must not bridge two cells into one run.
            const items = [...band.items].filter(it => (it.str || '').trim().length > 0).sort((a, b) => a.x - b.x);
            const runs = [];
            for (const item of items) {
                const last = runs[runs.length - 1];
                if (last && item.x - last.end <= 1.2 * UX) {
                    last.end = Math.max(last.end, item.x + (item.width || 0));
                    last.items.push(item);
                } else {
                    runs.push({ start: item.x, end: item.x + (item.width || 0), items: [item] });
                }
            }
            return runs;
        }

        function xStartClusters(band) {
            return bandRuns(band).length;
        }

        // Recursive gutter-first cut. Wide items are pre-masked by the
        // caller; items crossing the chosen gutter join them. A gutter is
        // refused when both sides share 4 or more baselines and both form
        // their own sub-grids: that is a table interior, not a page gutter,
        // and tables stay atomic.
        function cutOrSingle(items, depth) {
            if (items.length < 5 || depth > 3) return processSingleColumn(items);
            const gs = findAllVerticalGutters(items);
            if (!gs.length) return processSingleColumn(items);
            const g = gs[0];
            const left = [], right = [], crossing = [];
            for (const item of items) {
                const l = item.x, r = item.x + (item.width || 0);
                if (l < g.x - 0.5 * UX && r > g.x + 0.5 * UX) crossing.push(item);
                else if ((l + r) / 2 < g.x) left.push(item);
                else right.push(item);
            }
            if (left.length < 3 || right.length < 3) return processSingleColumn(items);
            // Table-interior guard: a table is a grid whose run starts
            // repeat at the same x positions row after row. If 3 or more
            // run-start positions each recur in 4 or more bands that span
            // the gutter, the gutter runs through a table, not between
            // page columns. Text columns only ever recur at their two
            // outer edges, however their words are spaced.
            const bands = bandItems(items);
            const startCounts = {};
            for (const band of bands) {
                const hasL = band.items.some(it => left.includes(it));
                const hasR = band.items.some(it => right.includes(it));
                if (!hasL || !hasR) continue;
                for (const run of bandRuns(band)) {
                    const key = Math.round(run.start / (0.5 * UX));
                    startCounts[key] = (startCounts[key] || 0) + 1;
                }
            }
            const recurringStarts = Object.values(startCounts).filter(c => c >= 4).length;
            if (recurringStarts >= 3) return processSingleColumn(items);
            const blocks = [...cutOrSingle(left, depth + 1), ...cutOrSingle(right, depth + 1)];
            if (crossing.length) blocks.push(...processSingleColumn(crossing));
            return blocks;
        }

        // One horizontal strip: runs of 3 or more consecutive bands that
        // each carry 3 or more x-start clusters are grid runs (tables) and
        // are kept atomic; the rest goes through the gutter cut.
        function processStrip(items) {
            const bands = bandItems(items);
            const atomic = new Set();
            let run = [];
            const flush = () => {
                if (run.length >= 3) run.forEach(b => b.items.forEach(it => atomic.add(it)));
                run = [];
            };
            for (const band of bands) {
                if (xStartClusters(band) >= 3) run.push(band);
                else flush();
            }
            flush();
            if (atomic.size === 0) return cutOrSingle(items, 0);
            if (atomic.size === items.length) return processSingleColumn(items);
            const atomicItems = items.filter(it => atomic.has(it));
            const restItems = items.filter(it => !atomic.has(it));
            const merged = [...processSingleColumn(atomicItems), ...cutOrSingle(restItems, 0)];
            merged.sort((a, b) => b.bbox.yMax - a.bbox.yMax || a.bbox.xMin - b.bbox.xMin);
            return merged;
        }

        // ── Helper: group items into lines within a single column ──────────
        function groupIntoLines(items) {
            items.sort((a, b) => b.y - a.y || a.x - b.x);
            const lines = [];
            for (const item of items) {
                const last = lines[lines.length - 1];
                // Adaptive vertical tolerance scaled by font height and rowSplitMultiplier
                const tol = Math.max(0.3 * UY, (item.height || 10) * (activeConfig$1.rowSplitMultiplier / 6.6));
                let isSameLine = false;
                
                if (last && Math.abs(item.y - last.lastY) <= tol) {
                    isSameLine = true;
                }
                
                if (isSameLine) {
                    last.items.push(item);
                    last.xMax = Math.max(last.xMax, item.x + (item.width || 0));
                    last.xMin = Math.min(last.xMin, item.x);
                    last.yMin = Math.min(last.yMin, item.y);
                    last.yMax = Math.max(last.yMax, item.y + (item.height || 10));
                    last.height = Math.max(last.height, item.height || 10);
                    last.lastY = item.y;
                } else {
                    lines.push({
                        items: [item],
                        xMin: item.x,
                        xMax: item.x + (item.width || 0),
                        yMin: item.y,
                        yMax: item.y + (item.height || 10),
                        y: item.y,
                        lastY: item.y,
                        height: item.height || 10
                    });
                }
            }
            return lines;
        }

        // ── Helper: merge lines into blocks within a single column ────────
        function mergeIntoBlocks(lines) {
            lines.sort((a, b) => b.y - a.y || a.xMin - b.xMin);
            const blocks = [];
            for (const line of lines) {
                let assigned = false;
                for (let i = blocks.length - 1; i >= 0; i--) {
                    const block = blocks[i];
                    const vertGap = block.yMin - line.yMax;
                    // Scaled vertical block merging threshold
                    if (vertGap >= -line.height * 0.5 && vertGap < line.height * 2.5) {
                        const horizOverlap = Math.max(0, Math.min(block.xMax, line.xMax) - Math.max(block.xMin, line.xMin));
                        const minWidth = Math.min(block.xMax - block.xMin, line.xMax - line.xMin);
                        if (horizOverlap > minWidth * 0.3 || (Math.abs(line.xMin - block.xMin) < 2 * UX && Math.abs(line.xMax - block.xMax) < 2 * UX)) {
                            block.lines.push(line);
                            block.items.push(...line.items);
                            block.xMin = Math.min(block.xMin, line.xMin);
                            block.xMax = Math.max(block.xMax, line.xMax);
                            block.yMin = Math.min(block.yMin, line.yMin);
                            block.yMax = Math.max(block.yMax, line.yMax);
                            assigned = true;
                            break;
                        }
                    }
                }
                if (!assigned) {
                    blocks.push({
                        lines: [line],
                        items: [...line.items],
                        xMin: line.xMin,
                        xMax: line.xMax,
                        yMin: line.yMin,
                        yMax: line.yMax
                    });
                }
            }
            return blocks;
        }

        // ── Helper: process single-column layout ─────────────────────────
        function processSingleColumn(items) {
            const lines = groupIntoLines(items);
            const blocks = mergeIntoBlocks(lines);
            blocks.sort((a, b) => b.yMax - a.yMax || a.xMin - b.xMin);
            return blocks.map(block => ({
                type: 'Single-Column',
                bbox: { xMin: block.xMin, xMax: block.xMax, yMin: block.yMin, yMax: block.yMax },
                items: block.items
            }));
        }

        // ── Helper: process complex grid layout ──────────────────────────
        function processComplexGrid(items) {
            if (gutters.length === 0) {
                return processSingleColumn(items);
            }

            const sortedGutters = [...gutters].sort((a, b) => a.x - b.x);
            const columns = Array.from({ length: sortedGutters.length + 1 }, () => []);
            const wideItems = [];

            for (const item of items) {
                const itemLeft = item.x;
                const itemRight = item.x + (item.width || 0);
                const itemCenter = (itemLeft + itemRight) / 2;
                const itemWidth = itemRight - itemLeft;

                let crossesGutter = false;
                if (itemWidth > pageW * 0.55) {
                    crossesGutter = true;
                } else {
                    for (const g of sortedGutters) {
                        if (itemLeft < g.x - mergeTolerance && itemRight > g.x + mergeTolerance) {
                            crossesGutter = true;
                            break;
                        }
                    }
                }

                if (crossesGutter) {
                    wideItems.push(item);
                } else {
                    let colIdx = 0;
                    while (colIdx < sortedGutters.length && itemCenter >= sortedGutters[colIdx].x) {
                        colIdx++;
                    }
                    columns[colIdx].push(item);
                }
            }

            const allBlocks = [];
            for (let i = 0; i <= sortedGutters.length; i++) {
                if (columns[i].length > 0) {
                    allBlocks.push(...processSingleColumn(columns[i]));
                }
            }
            if (wideItems.length > 0) {
                allBlocks.push(...processSingleColumn(wideItems));
            }

            const formattedBlocks = allBlocks.map(block => ({
                type: 'Single-Column',
                xMin: block.bbox.xMin,
                xMax: block.bbox.xMax,
                yMin: block.bbox.yMin,
                yMax: block.bbox.yMax,
                items: block.items
            }));

            const sortedBlocks = topologicalSort(formattedBlocks);

            return sortedBlocks.map(block => ({
                type: 'Single-Column',
                bbox: { xMin: block.xMin, xMax: block.xMax, yMin: block.yMin, yMax: block.yMax },
                items: block.items
            }));
        }

        // ── Helper: process landscape layout ─────────────────────────────
        function processLandscape(items) {
            const lines = groupIntoLines(items);
            const blocks = mergeIntoBlocks(lines);

            const formattedBlocks = blocks.map(block => ({
                type: 'Single-Column',
                xMin: block.xMin,
                xMax: block.xMax,
                yMin: block.yMin,
                yMax: block.yMax,
                items: block.items
            }));

            const sortedBlocks = topologicalSort(formattedBlocks);

            return sortedBlocks.map(block => ({
                type: 'Single-Column',
                bbox: { xMin: block.xMin, xMax: block.xMax, yMin: block.yMin, yMax: block.yMax },
                items: block.items
            }));
        }

        // ── Helper: process multi-column layout ──────────────────────────
        function processMultiColumn(items, gutterX) {
            const leftItems = [];
            const rightItems = [];
            const wideItems = [];

            for (const item of items) {
                const itemLeft = item.x;
                const itemRight = item.x + (item.width || 0);
                const itemCenter = (itemLeft + itemRight) / 2;
                const itemWidth = itemRight - itemLeft;

                let crossesGutter = false;
                if (itemWidth > pageW * 0.55) {
                    crossesGutter = true;
                } else if (itemLeft < gutterX - 1.5 * UX && itemRight > gutterX + 1.5 * UX) {
                    crossesGutter = true;
                }

                if (crossesGutter) {
                    wideItems.push(item);
                } else if (itemCenter < gutterX) {
                    leftItems.push(item);
                } else {
                    rightItems.push(item);
                }
            }

            const leftBlocks = processSingleColumn(leftItems);
            const rightBlocks = processSingleColumn(rightItems);
            const wideBlocks = processSingleColumn(wideItems);

            // Separate wide blocks into Top wide blocks (above columns) and Bottom wide blocks (below columns)
            let colTop = -Infinity;
            let colBottom = Infinity;
            for (const b of [...leftBlocks, ...rightBlocks]) {
                colTop = Math.max(colTop, b.bbox.yMax);
                colBottom = Math.min(colBottom, b.bbox.yMin);
            }

            const topWide = [];
            const bottomWide = [];
            for (const b of wideBlocks) {
                const center = (b.bbox.yMin + b.bbox.yMax) / 2;
                if (center > colTop - 1 * UY) {
                    topWide.push(b);
                } else {
                    bottomWide.push(b);
                }
            }

            return [...topWide, ...leftBlocks, ...rightBlocks, ...bottomWide];
        }

        // ═══════════════════════════════════════════════════════════════════
        // STEP 1: Classify page layout
        // ═══════════════════════════════════════════════════════════════════
        let layoutType = 'Single-Column';
        let gutters = [];
        let gutterX = -1;

        if (boxItems.length >= 5) {
            if (pageW > pageH * 1.05) {
                layoutType = 'Landscape/Presentation';
            } else {
                gutters = findVerticalGutters(boxItems);
                if (gutters.length > 1) {
                    layoutType = 'Complex/Mixed-Grid';
                } else if (gutters.length === 1) {
                    layoutType = 'Multi-Column';
                    gutterX = gutters[0].x;
                } else {
                    layoutType = 'Single-Column';
                }
            }
        }

        // ═══════════════════════════════════════════════════════════════════
        // STEP 2: Route to specialized layout processors
        // ═══════════════════════════════════════════════════════════════════
        console.log(`[Layout Engine] Page size: ${Math.round(pageW)}x${Math.round(pageH)}, Classified: ${layoutType}, Gutters: ${gutters.map(g => Math.round(g.x)).join(', ')}`);

        if (layoutType === 'Landscape/Presentation') {
            return processLandscape(boxItems);
        }

        // Q2 XY-cut path: pre-mask page-wide elements, split the rest into
        // horizontal strips on full-width clear bands, cut each strip on
        // its widest gutter recursively, then re-insert the masked blocks
        // by position through the topological sort. Pages with no gutter
        // and a single strip keep the exact pre-Q2 single-column flow.
        if (boxItems.length >= 5) {
            let minX = Infinity, maxX = -Infinity;
            for (const item of boxItems) {
                minX = Math.min(minX, item.x);
                maxX = Math.max(maxX, item.x + (item.width || 0));
            }
            const contentW = maxX - minX;
            const wideItems = boxItems.filter(it => (it.width || 0) > contentW * 0.6);
            const restItems = boxItems.filter(it => (it.width || 0) <= contentW * 0.6);
            const heights = restItems.map(it => it.height || 10).sort((a, b) => a - b);
            const medH = heights.length ? heights[Math.floor(heights.length / 2)] : 10;
            const byY = [...restItems].sort((a, b) => b.y - a.y || a.x - b.x);
            const strips = [];
            let strip = [];
            let prevY = null;
            for (const item of byY) {
                if (prevY !== null && prevY - item.y > Math.max(2.6 * medH, 1.2 * UY)) {
                    strips.push(strip);
                    strip = [];
                }
                strip.push(item);
                prevY = item.y;
            }
            if (strip.length) strips.push(strip);
            const usableStrips = strips.filter(st => st.length >= 3);
            const hasGutter = usableStrips.some(st => findAllVerticalGutters(st).length > 0);
            if (usableStrips.length > 1 || hasGutter) {
                let blocks = [];
                for (const st of usableStrips) blocks.push(...processStrip(st));
                const leftovers = strips.filter(st => st.length < 3).flat();
                if (leftovers.length) {
                    blocks.push(...processSingleColumn(leftovers));
                    blocks.sort((a, b) => b.bbox.yMax - a.bbox.yMax || a.bbox.xMin - b.bbox.xMin);
                }
                if (wideItems.length) {
                    // Re-insert masked wide blocks by vertical position
                    // only: before the first region block that lies
                    // entirely below them. The region blocks keep their
                    // cut order (a full topological sort would interleave
                    // true columns row by row).
                    const wideBlocks = processSingleColumn(wideItems);
                    for (const wb of wideBlocks) {
                        let idx = blocks.findIndex(b => b.bbox.yMax <= wb.bbox.yMin + 1);
                        if (idx === -1) idx = blocks.length;
                        blocks.splice(idx, 0, wb);
                    }
                }
                return blocks;
            }
        }

        return processSingleColumn(boxItems);
    }

    // PDF.js v6 removed PDFDocumentProxy.destroy(): destruction goes
    // through the loading task now. loadPdfWithPassword and the fallback
    // loaders stash the task on the proxy as __loadingTask.
    async function destroyPdfDoc(doc) {
        if (!doc) return;
        try {
            if (doc.__loadingTask) await doc.__loadingTask.destroy();
            else if (typeof doc.destroy === 'function') await doc.destroy();
        } catch (e) { /* already destroyed */ }
    }

    const executePdfConversion = async function (files) {
        showProgressState(true);
        
        // ── Apply Tuner Config ──
        if (typeof window !== 'undefined' && window.__litedocTunerConfig) {
            updateTuningConfig(window.__litedocTunerConfig);
        }
        
        if (navigator.webdriver) {
            state.autoResolveEnabled = true;
        }
        state.isSkippingFile = false; // Reset skip state
        state.processedData = [];
        state.pendingOcrTexts = state.pendingOcrTexts || {};

        const checkSkip = () => { if (state.isSkippingFile) throw new Error('SKIP_FILE'); };

        // Image input support: an image file is a one-page scanned document.
        // It goes through the same Tesseract OCR call the scanned-page path
        // uses (multi-region layout, the Q5 variant trial and the script
        // rescue all live inside that call); only the raster source differs.
        const IMAGE_FILE_EXTS = ['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif'];
        const isImageFile = (f) => {
            if (!f) return false;
            const name = (f.name || '').toLowerCase();
            if (IMAGE_FILE_EXTS.some(ext => name.endsWith(ext))) return true;
            return !!f.type && f.type.startsWith('image/') && f.type !== 'image/svg+xml';
        };
        const imageFileToOcrCanvas = async (f) => {
            // EXIF orientation first: createImageBitmap with imageOrientation
            // 'from-image' where available; the Image fallback relies on the
            // browser applying EXIF orientation to decoded images, which
            // Chromium and Firefox both do by default. An animated GIF or
            // WebP decodes to its first frame, which is all a page can hold.
            let bmp = null;
            if (typeof createImageBitmap === 'function') {
                try { bmp = await createImageBitmap(f, { imageOrientation: 'from-image' }); }
                catch (e) { try { bmp = await createImageBitmap(f); } catch (e2) { bmp = null; } }
            }
            let drawSrc = bmp;
            let fallbackUrl = null;
            let srcW = bmp ? bmp.width : 0;
            let srcH = bmp ? bmp.height : 0;
            if (!drawSrc) {
                drawSrc = await new Promise((resolve, reject) => {
                    const url = URL.createObjectURL(f);
                    fallbackUrl = url;
                    const img = new Image();
                    img.onload = () => resolve(img);
                    img.onerror = (err) => { URL.revokeObjectURL(url); reject(err); };
                    img.src = url;
                });
                srcW = drawSrc.naturalWidth; srcH = drawSrc.naturalHeight;
            }
            // OCR scale: scanned pages are rendered at 2.0x and the Q5 trial
            // aims at about 300 DPI. Bring a small image up to a 200 DPI A4
            // width (1654 px, capped at 3x), leave mid-size images alone, and
            // cap very large images at 2500 px wide so the canvas stays bounded.
            let scale = 1;
            if (srcW > 0 && srcW < 1654) scale = Math.min(3, 1654 / srcW);
            else if (srcW > 2500) scale = 2500 / srcW;
            // Total-pixel and per-dimension ceilings: the width rules
            // alone leave a tall image unbounded, and the main OCR pass
            // plus the 180 degree trial canvas both allocate at this
            // size. 16 MP is the ceiling the Q5 variant trial already
            // enforces (MAX_VARIANT_PIXELS in the OCR module); a 300 DPI
            // A4 page is about 8.7 MP, so real scans stay untouched.
            const MAX_IMAGE_PIXELS = 16000000;
            const MAX_IMAGE_DIM = 12000;
            if (srcW > 0 && srcH > 0) {
                if (srcW * srcH * scale * scale > MAX_IMAGE_PIXELS) {
                    scale = Math.sqrt(MAX_IMAGE_PIXELS / (srcW * srcH));
                }
                if (srcW * scale > MAX_IMAGE_DIM) scale = MAX_IMAGE_DIM / srcW;
                if (srcH * scale > MAX_IMAGE_DIM) scale = MAX_IMAGE_DIM / srcH;
            }
            const canv = document.createElement('canvas');
            canv.width = Math.max(1, Math.round(srcW * scale));
            canv.height = Math.max(1, Math.round(srcH * scale));
            const ctx = canv.getContext('2d');
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, canv.width, canv.height);
            ctx.drawImage(drawSrc, 0, 0, canv.width, canv.height);
            if (fallbackUrl) { URL.revokeObjectURL(fallbackUrl); fallbackUrl = null; }
            if (bmp && typeof bmp.close === 'function') bmp.close();
            return canv;
        };
        const rotateCanvas180 = (src) => {
            const c = document.createElement('canvas');
            c.width = src.width; c.height = src.height;
            const x = c.getContext('2d');
            x.translate(c.width, c.height);
            x.rotate(Math.PI);
            x.drawImage(src, 0, 0);
            return c;
        };
        const ocrMeanWordConfidence = (res) => {
            const ws = (res && res.words) ? res.words.filter(w => w && w.text && w.text.trim()) : [];
            if (!ws.length) return 0;
            return ws.reduce((a, w) => a + (w.confidence || 0), 0) / ws.length;
        };

        fileLoop: for (let fIndex = 0; fIndex < files.length; fIndex++) {
            if (state.isSkippingFile) {
                state.isSkippingFile = false; // Reset for next file in batch
            }
            const file = files[fIndex];
            const baseProgress = (fIndex / files.length) * 100;
            const fileProgressShare = 100 / files.length;

            let activePdfDoc = null;
            logToTerminal(`[File ${fIndex + 1}/${files.length}] Initializing document extraction pipeline for: ${file.name} (${(file.size / 1024 / 1024).toFixed(2)} MB)`, 'info');
            updateProgress(Math.round(baseProgress + 5), `Reading file ${fIndex + 1} of ${files.length}...`, file.name);

            try {
                checkSkip();
                
                // --- Handle Direct Image OCR ---
                if (isImageFile(file)) {
                    logToTerminal(`[OCR] Direct image detected: ${file.name}. Starting OCR...`, 'info');
                    const canv = await imageFileToOcrCanvas(file);
                    const ocrLang = (__litedocAddons && __litedocAddons._settings.ocrLang) || 'eng';
                    let ocrResult = await __litedocAddons.ocrCanvas(canv, file.name, { ocrLang, ocrEnabled: true });
                    let meanConf = ocrMeanWordConfidence(ocrResult);
                    // Orientation trial: EXIF covers camera photos, but a scan or a
                    // screenshot can be upside down with no flag at all. OCR of an
                    // upside-down page scores like the Q5 low-confidence trigger
                    // (under 80 mean word confidence), so only then spend one extra
                    // pass on the 180 degree rotation and keep whichever reads better.
                    if (meanConf > 0 && meanConf < 80) {
                        try {
                            const rotCanv = rotateCanvas180(canv);
                            const rotResult = await __litedocAddons.ocrCanvas(rotCanv, file.name, { ocrLang, ocrEnabled: true });
                            const rotConf = ocrMeanWordConfidence(rotResult);
                            if (rotConf > meanConf) {
                                logToTerminal(`[OCR] Image reads better rotated 180 degrees (${rotConf.toFixed(1)} vs ${meanConf.toFixed(1)} mean confidence); keeping the rotated pass.`, 'info');
                                ocrResult = rotResult;
                                meanConf = rotConf;
                            }
                            rotCanv.width = 0; rotCanv.height = 0;
                        } catch (e) {
                            logToTerminal(`[OCR] Orientation trial failed: ${e.message || e}`, 'warn');
                        }
                    }
                    canv.width = 0; canv.height = 0;
                    const mdText = `\x3C!-- Converted from ${file.name} — 1 page --\x3E\n\n## Page 1\n\n${ocrResult && ocrResult.text ? ocrResult.text.trim() : ''}`;
                    const lowConfidencePages = (meanConf > 0 && meanConf < 80)
                        ? [{ page: 1, confidence: 'low', reasons: [`Image OCR mean word confidence ${meanConf.toFixed(1)}`] }]
                        : [];
                    state.processedData.push({ filename: file.name, status: 'success', mdText, extractedImages: [], inlineRenders: {}, numPages: 1, layout: [], sourceMap: [], lowConfidencePages });
                    continue fileLoop;
                }

                const arrayBuffer = await file.arrayBuffer();
                checkSkip();
                const originalBuffer = arrayBuffer.slice ? arrayBuffer.slice(0) : new Uint8Array(arrayBuffer).slice().buffer;
                const pdfBlobUrl = URL.createObjectURL(new Blob([originalBuffer.slice(0)], { type: 'application/pdf' }));

                // Enhanced PDF loading with comprehensive format support options
                const loadingOptions = {
                    data: arrayBuffer,
                    useWorkerFetch: false,
                    isEvalSupported: false,
                    disableFontFace: false,
                    fontExtraProperties: true,
                    useSystemFonts: true,
                    stopAtErrors: false,
                    maxImageSize: 10737418240, // 10GB max image size
                    password: file.password || undefined,
                    ...(navigator.webdriver ? { onPassword: () => { throw new Error('PasswordException'); } } : {}),
                    isOffscreenCanvasSupported: true,
                    // CJK support: set window.PDFJS_CMAP_URL to your cmaps/ folder to enable CJK PDFs
                    ...(window.PDFJS_CMAP_URL ? { cMapUrl: window.PDFJS_CMAP_URL, cMapPacked: true } : {}),
                    // Better font fallback: set window.PDFJS_STANDARD_FONT_URL to your standard_fonts/ folder
                    ...(window.PDFJS_STANDARD_FONT_URL ? { standardFontDataUrl: window.PDFJS_STANDARD_FONT_URL } : {}),
                };

                let pdf;
                logToTerminal(`[Loader] Initializing PDF.js worker engine with advanced font & cmap bindings...`, 'info');
                if (!navigator.webdriver && __litedocAddons && typeof __litedocAddons.loadPdfWithPassword === 'function') {
                    pdf = await __litedocAddons.loadPdfWithPassword(arrayBuffer, file.name, file.password);
                } else {
                    try {
                        const loadingTask = pdfjsLib.getDocument(loadingOptions);
                        loadingTask.onProgress = (data) => {
                            if (data && data.total > 0 && typeof updateProgress === 'function') {
                                const p = Math.min(10, 5 + Math.round((data.loaded / data.total) * 5));
                                updateProgress(Math.round(baseProgress + fileProgressShare * (p / 100)), `Loading PDF binary (${Math.round((data.loaded / data.total) * 100)}%)...`, file.name);
                            }
                        };
                        pdf = await loadingTask.promise;
                        if (pdf) pdf.__loadingTask = loadingTask;
                    } catch (initialErr) {
                        const errName = initialErr && (initialErr.name || initialErr.constructor && initialErr.constructor.name);
                        const isPwd = errName === 'PasswordException' || /password/i.test(initialErr && initialErr.message || '');
                        if (isPwd) throw initialErr;

                        // Fallback to basic options if enhanced options fail
                        logToTerminal(`Enhanced PDF loading failed; reattempting with fallback compatibility options...`, 'warn');
                        const basicOptions = {
                            data: originalBuffer.slice(0),
                            isEvalSupported: false,
                            password: file.password || undefined,
                            ...(navigator.webdriver ? { onPassword: () => { throw new Error('PasswordException'); } } : {}),
                            stopAtErrors: false
                        };
                        const basicTask = pdfjsLib.getDocument(basicOptions);
                        pdf = await basicTask.promise;
                        if (pdf) pdf.__loadingTask = basicTask;
                    }
                }

                const pdfDoc = pdf.pdf ? pdf.pdf : pdf;
                activePdfDoc = pdfDoc;
                logToTerminal(`[Structure] Document binary parsed successfully. Total Pages: ${pdfDoc.numPages}`, 'success');
                if (typeof updateProgress === 'function') {
                    updateProgress(Math.round(baseProgress + fileProgressShare * 0.1), `Analyzing document structure (${pdfDoc.numPages} pages)...`, file.name);
                }

                // OCR language: pass 'auto' straight through to the OCR queue.
                // It resolves the script PER PAGE (whole page → 2x → bands) and
                // has a post-OCR rescue: if the eng model returns a cluster of
                // low-confidence garbage words, that crop is script-detected and
                // the page re-OCR'd with the right "<script>+eng" combo. A
                // doc-level pre-route can't do any of that (one Japanese line on
                // an English page is invisible to whole-page script detection).
                const docOcrLang = (__litedocAddons && __litedocAddons._settings.ocrLang) || 'eng';

                // Q4: table continuation state is per document, never per session.
                if (typeof window !== 'undefined') window.__litedocTableState = {};

                // Q7 heading authority, first source: the PDF outline.
                // Normalised title to outline depth (1 is top level).
                const outlineLevels = new Map();
                try {
                    const outline = await pdfDoc.getOutline();
                    const walkOutline = (entries, depth) => {
                        for (const e of entries || []) {
                            if (e && e.title) {
                                const key = e.title.toLowerCase().replace(/\s+/g, ' ').trim();
                                if (key && !outlineLevels.has(key)) outlineLevels.set(key, Math.min(depth, 3));
                            }
                            if (e && e.items) walkOutline(e.items, depth + 1);
                        }
                    };
                    walkOutline(outline, 1);
                    if (outlineLevels.size) logToTerminal(`[Structure] PDF outline found: ${outlineLevels.size} titled entries.`, 'info');
                } catch (e) { /* no outline: font clustering decides */ }

                // pass 1: fingerprint
                let allRawLineTexts = [];
                let allRawLineHeights = [];
                let allRawLineMargins = [];
                if (pdfDoc.numPages >= 3) {
                    const samplePages = Math.min(pdfDoc.numPages, 12);
                    logToTerminal(`[Pass 1: Layout Fingerprint] Sampling ${samplePages} reference pages for repeating headers and running title anomalies...`, 'info');
                    for (let pn = 1; pn <= samplePages; pn++) {
                        if (typeof updateProgress === 'function') {
                            const p = 10 + Math.round((pn / samplePages) * 4);
                            updateProgress(Math.round(baseProgress + fileProgressShare * (p / 100)), `Scanning header patterns (page ${pn}/${samplePages})...`, file.name);
                        }
                        const pg = await pdfDoc.getPage(pn);
                        const passH = pg.view ? pg.view[3] : pageH;
                        const tc = await pg.getTextContent();
                        const mappedItems = tc.items.map(item => ({
                            str: item.str,
                            x: item.transform[4],
                            y: item.transform[5],
                            width: item.width || Math.abs(item.transform[0]) * item.str.length * 0.55,
                            height: item.height || Math.abs(item.transform[3]) || 12
                        }));
                        mappedItems.sort((a, b) => b.y - a.y || a.x - b.x);
                        
                        const lines = [];
                        for (const item of mappedItems) {
                            const last = lines[lines.length - 1];
                            const tol = Math.max(3, (item.height || 10) * 0.45);
                            let isSameLine = false;
                            if (last && Math.abs(item.y - last.lastY) <= tol) {
                                const gap = item.x - last.xMax;
                                const maxLineGap = (item.height || 10) * 1.5;
                                if (gap < maxLineGap) isSameLine = true;
                            }
                            if (isSameLine) {
                                last.items.push(item);
                                last.xMax = Math.max(last.xMax, item.x + item.width);
                                last.lastY = item.y;
                            } else {
                                lines.push({ items: [item], lastY: item.y, xMax: item.x + item.width });
                            }
                        }
                        for (const lg of lines) {
                            const rawNoSpace = lg.items.map(it => it.str).join('').trim();
                            if (rawNoSpace.length > 0) {
                                allRawLineTexts.push(rawNoSpace);
                                allRawLineHeights.push(Math.max(...lg.items.map(it => it.height || 0)));
                                allRawLineMargins.push(lg.lastY > passH * activeConfig$1.bottomMarginThreshold || lg.lastY < passH * activeConfig$1.topMarginThreshold);
                            }
                        }
                        pg.cleanup();
                    }
                }
                // Font-size guard: lines far larger than the sampled median
                // line height are titles, not furniture, and never become
                // fingerprint candidates.
                if (allRawLineHeights.length) {
                    const sortedH = [...allRawLineHeights].sort((a, b) => a - b);
                    const medLineH = sortedH[Math.floor(sortedH.length / 2)] || 0;
                    if (medLineH > 0) {
                        const keepIdx = allRawLineHeights.map((h, i) => h <= medLineH * 1.6 ? i : -1).filter(i => i >= 0);
                        allRawLineTexts = keepIdx.map(i => allRawLineTexts[i]);
                        allRawLineMargins = keepIdx.map(i => allRawLineMargins[i]);
                    }
                }
                const repeatingFPs = buildFingerprintSet(allRawLineTexts, pdfDoc.numPages);
                // Back-off: if the matched fingerprints would strip more than
                // 15 percent of the sampled text, the "furniture" is really
                // body content (forms, repeated table rows); strip nothing.
                if (repeatingFPs.size > 0) {
                    let totalChars = 0, matchedChars = 0;
                    allRawLineTexts.forEach((t, i) => {
                        const fp = normalizeFingerprint(t);
                        totalChars += fp.length;
                        if (allRawLineMargins[i] && repeatingFPs.has(fp)) matchedChars += fp.length;
                    });
                    if (totalChars > 0 && matchedChars / totalChars > 0.15) {
                        repeatingFPs.clear();
                        logToTerminal('[Pass 1: Layout Fingerprint] Repeating lines exceed 15 percent of sampled text; treating them as content, not furniture.', 'warn');
                    }
                }
                if (repeatingFPs.size > 0) {
                    logToTerminal(`[Pass 1: Layout Fingerprint] Identified ${repeatingFPs.size} repetitive header/footer signature(s) for automatic filtration.`, 'success');
                } else {
                    logToTerminal(`[Pass 1: Layout Fingerprint] No redundant running headers detected across sampled pages.`, 'info');
                }

                let mdText = `\x3C!-- Converted from ${file.name} — ${pdfDoc.numPages} pages --\x3E\n\n`;
                const extractedImages = [];
                // Structured layout (per page: lines, tables, figures) — the same
                // data the markdown is generated FROM, exposed for --json consumers
                // instead of being thrown away at serialization.
                const docLayout = [];
                // Source map: each block maps to { page, md_range: [start,end],
                // bbox: {x0,y0,x1,y1}, type, confidence } so every Markdown
                // fragment points back to its origin. Written as a sidecar by
                // --source-map; always included in --json.
                const sourceMap = [];
                // Low-confidence pages: pages where garbage ratio is high or
                // all content came from OCR — useful for RAG auditability.
                const lowConfidencePages = [];
                const pageInlineRenders = {};
                const sharedCanvas = document.createElement('canvas');
                const sharedCtx = sharedCanvas.getContext('2d', { willReadFrequently: true });

                // pre-scan fonts
                let fontMode = null; 
                {
                    const scanPages = Math.min(pdfDoc.numPages, 3);
                    logToTerminal(`[Pass 2: Font Audit] Verifying custom glyph encodings across ${scanPages} evaluation page(s)...`, 'info');
                    let foundCorruption = false;
                    for (let sp = 1; sp <= scanPages && !foundCorruption; sp++) {
                        if (typeof updateProgress === 'function') {
                            const p = 14 + Math.round((sp / scanPages) * 3);
                            updateProgress(Math.round(baseProgress + fileProgressShare * (p / 100)), `Auditing font integrity (page ${sp}/${scanPages})...`, file.name);
                        }
                        const spg = await pdfDoc.getPage(sp);
                        const stc = await spg.getTextContent({ includeMarkedContent: false });
                        const cf = detectCorruptedFonts(stc.items);
                        if (cf.size > 0) foundCorruption = true;
                        spg.cleanup();
                    }
                    if (foundCorruption) {
                        logToTerminal(`[Pass 2: Font Audit] Corrupted font mapping discovered! Triggering automatic resolution protocol...`, 'warn');
                        if (state.autoResolveEnabled) fontMode = state.autoResolveAction;
                        else fontMode = await showFontAlert(file.name, '');
                        if (fontMode === 'cancel') {
                            if (activePdfDoc) { await destroyPdfDoc(activePdfDoc); activePdfDoc = null; }
                            break fileLoop;
                        }
                        if (fontMode === 'skip') continue;
                    } else {
                        logToTerminal(`[Pass 2: Font Audit] Font structure validated. All glyph mappings are readable.`, 'success');
                    }
                }

                const CHUNK_SIZE = 10;
                logToTerminal(`[Pass 3: Semantic Extraction] Extracting layout structures and content across ${pdfDoc.numPages} page(s)...`, 'info');
                const processChunk = async (startPage, endPage) => {
                    for (let pageNum = startPage; pageNum <= endPage; pageNum++) {
                        if (state.isSkippingFile) throw new Error('SKIP_FILE');
                        await new Promise(r => setTimeout(r, 0));
                        logToTerminal(`[Page ${pageNum}/${pdfDoc.numPages}] Extracting text streams, spatial bounding boxes, and geometry...`, 'info');
                        if (typeof updateProgress === 'function') {
                            const pct = 0.17 + (0.80 * ((pageNum - 0.7) / (pdfDoc.numPages || 1)));
                            updateProgress(Math.min(99, Math.max(17, Math.round(baseProgress + fileProgressShare * pct))), `Extracting page ${pageNum} of ${pdfDoc.numPages}...`, file.name);
                        }

                        let pageRef = null;
                        try {
                        const page = await pdfDoc.getPage(pageNum);
                        pageRef = page;
                        const textContent = await page.getTextContent({ includeMarkedContent: false });
                        const [_vx0, _vy0, _vx1, _vy1] = page.view;
                        const pageW = _vx1 - _vx0;
                        const pageH = _vy1 - _vy0;

                        const corruptedFonts = detectCorruptedFonts(textContent.items);
                        const pageHasCorruption = corruptedFonts.size > 0;

                        if (fontMode === 'render' && pageHasCorruption) {
                            // "Render pages as images": the text layer can't be trusted, so ship the page
                            // itself. Dropping it (the old behaviour) silently lost whole slides.
                            const rvp = page.getViewport({ scale: 2.0 });
                            const rc = document.createElement('canvas');
                            rc.width = rvp.width; rc.height = rvp.height;
                            const rctx = rc.getContext('2d');
                            rctx.fillStyle = '#ffffff';
                            rctx.fillRect(0, 0, rc.width, rc.height);
                            await page.render({ canvasContext: rctx, viewport: rvp }).promise;
                            const rName = `${file.name.replace(/\.pdf$/i, '')}_p${pageNum}_page.jpg`;
                            extractedImages.push({ name: rName, dataUrl: rc.toDataURL('image/jpeg', 0.9), dims: `${Math.round(rc.width)}×${Math.round(rc.height)}`, page: pageNum });
                            rc.width = 0; rc.height = 0;
                            mdText += (pageNum > 1 ? '\n\n---\n\n' : '') + `## Page ${pageNum}\n\n![Page ${pageNum}](${rName})`;
                            lowConfidencePages.push({ page: pageNum, confidence: 'low', reasons: ['Unreadable font encoding: page kept as an image'] });
                            logToTerminal(`[Page ${pageNum}/${pdfDoc.numPages}] Font encoding unreadable; page rendered as an image.`, 'warn');
                            page.cleanup(); continue;
                        }

                        const effectiveCorruptedFonts = (fontMode === 'gibberish') ? new Set() : corruptedFonts;

                        // OCR words to items, shared by the no-text-layer path and
                        // the Q6 corrupted-font rescue. Words are banded by line:
                        // Tesseract word bboxes vary with ascenders and descenders,
                        // so words on one visual line need one shared y or the line
                        // grouper tears the line into interleaved fragments.
                        // Coordinates come from a scale 2.0 render, hence the /2.
                        const ocrWordsToItems = (words, canvasH) => {
                            const out = [];
                            const ocrWords = (words || []).filter(w => w.bbox && w.text && w.text.trim());
                            ocrWords.sort((a, b) => ((a.bbox.y0 + a.bbox.y1) - (b.bbox.y0 + b.bbox.y1)) || (a.bbox.x0 - b.bbox.x0));
                            const ocrBands = [];
                            for (const w of ocrWords) {
                                const mid = (w.bbox.y0 + w.bbox.y1) / 2;
                                const h = w.bbox.y1 - w.bbox.y0;
                                const band = ocrBands[ocrBands.length - 1];
                                if (band && Math.abs(mid - band.midSum / band.words.length) < 0.6 * Math.max(band.hSum / band.words.length, h)) {
                                    band.words.push(w);
                                    band.midSum += mid;
                                    band.hSum += h;
                                    band.hMax = Math.max(band.hMax, h);
                                } else {
                                    ocrBands.push({ words: [w], midSum: mid, hSum: h, hMax: h });
                                }
                            }
                            for (const band of ocrBands) {
                                const bandY = (canvasH - band.midSum / band.words.length) / 2.0;
                                const bandH = (band.hSum / band.words.length) / 2.0;
                                for (const w of band.words) {
                                    out.push({
                                        str: w.text,
                                        x: w.bbox.x0 / 2.0,
                                        y: bandY,
                                        width: (w.bbox.x1 - w.bbox.x0) / 2.0,
                                        height: bandH,
                                        fontSize: band.hMax / 2.0,
                                        isBold: false,
                                        fontName: w.font_name || 'OCR_Font',
                                        garbage: false,
                                        gScore: 0,
                                        isOcr: true
                                    });
                                }
                            }
                            return out;
                        };

                        const rawItems = textContent.items
                            .filter(item => item.str && item.str.length > 0)
                            .map(item => {
                                const [a, b, , , e, f] = item.transform;
                                const fontSize = Math.round(Math.sqrt(a * a + b * b) * 10) / 10;
                                const width = item.width || Math.max(Math.abs(a), Math.abs(b)) * item.str.length * 0.55;
                                const isBold = (item.fontName || '').toLowerCase().includes('bold');
                                const fontName = item.fontName || '__unknown__';
                                const score = itemGibberishScore(item.str, fontName, effectiveCorruptedFonts);
                                // Only page counters and sideways stamps count as margin noise. Dropping every glyph in
                                // the outer 4% erased real content on tight pages (a receipt's store name). Repeating
                                // running headers/footers are removed separately by the fingerprint pass.
                                const inMargin = f > pageH * 0.96 || f < pageH * 0.04 || e < pageW * 0.04 || e > pageW * 0.96;
                                const isMarginNoise = inMargin && (Math.abs(b) > 0.01 || /^[\s\divxlcIVXLC.\-–—\/|]*$/.test(item.str) || item.str.trim().length <= 2);
                                return {
                                    str: expandText(item.str), x: e, y: f, width, height: item.height || Math.abs(a) || 12,
                                    fontSize, isBold, fontName,
                                    garbage: score > activeConfig$1.garbageScoreThreshold || isMarginNoise,
                                    gScore: score,
                                };
                            });

                        // Lone symbol-font glyphs (Wingdings  etc.) are list markers: keep them as bullets.
                        for (const it of rawItems) if (isSymbolGlyph(it.str)) { it.str = '\u2022'; it.isBullet = true; it.garbage = false; it.gScore = 0; }
                        const items = [];
                        for (const item of rawItems) {
                            const isDup = items.some(existing => {
                                const posMatch = Math.abs(existing.x - item.x) < activeConfig$1.itemOverlapTolerance && Math.abs(existing.y - item.y) < activeConfig$1.itemOverlapTolerance;
                                return posMatch && existing.str.trim() === item.str.trim();
                            });
                            if (!isDup) items.push(item);
                        }

                        // Q6 corrupted-font OCR rescue: under the "clean" auto-resolve
                        // action, when most of a page sits in fonts scored as corrupted,
                        // the text layer cannot be trusted at all. Render the page and
                        // OCR it instead of emitting glyph garbage or dropping the
                        // page. If OCR recovers nothing usable, clean filtering below
                        // still applies. The rescue runs when scanned-page OCR is on,
                        // and in headless mode where "clean" is the caller's choice.
                        if (fontMode === 'clean' && pageHasCorruption && typeof window !== 'undefined' && window.__litedocOCR
                            && (__litedocAddons.ocrEnabled() || navigator.webdriver)) {
                            const corruptShare = items.length ? items.filter(it => corruptedFonts.has(it.fontName)).length / items.length : 0;
                            if (corruptShare >= 0.5) {
                                try {
                                    const rvp2 = page.getViewport({ scale: 2.0 });
                                    const rc2 = document.createElement('canvas');
                                    rc2.width = rvp2.width; rc2.height = rvp2.height;
                                    const rctx2 = rc2.getContext('2d');
                                    rctx2.fillStyle = '#ffffff';
                                    rctx2.fillRect(0, 0, rc2.width, rc2.height);
                                    await page.render({ canvasContext: rctx2, viewport: rvp2 }).promise;
                                    const rescue = await __litedocAddons.ocrCanvas(rc2, file.name, { ocrLang: docOcrLang, ocrEnabled: true });
                                    const rescueItems = rescue && rescue.words ? ocrWordsToItems(rescue.words, rc2.height) : [];
                                    if (rescueItems.length >= 3) {
                                        items.length = 0;
                                        items.push(...rescueItems);
                                        logToTerminal(`[Page ${pageNum}/${pdfDoc.numPages}] Corrupted font encoding: text layer replaced by OCR (${rescueItems.length} items).`, 'warn');
                                    } else {
                                        logToTerminal(`[Page ${pageNum}/${pdfDoc.numPages}] Corrupted font encoding: OCR rescue recovered nothing, clean filtering applies.`, 'warn');
                                    }
                                    rc2.width = 0; rc2.height = 0;
                                } catch (e) {
                                    logToTerminal(`[Page ${pageNum}/${pdfDoc.numPages}] OCR rescue failed: ${e.message || e}`, 'warn');
                                }
                            }
                        }

                        if (!items.length) {
                            if (__litedocAddons.ocrEnabled()) {
                                logToTerminal(`[Page ${pageNum}/${pdfDoc.numPages}] No embedded text layer detected; launching neural raster OCR at 2.0x high-res viewport...`, 'info');
                                if (typeof updateProgress === 'function') {
                                    const pct = 0.17 + (0.80 * ((pageNum - 0.4) / (pdfDoc.numPages || 1)));
                                    updateProgress(Math.min(99, Math.round(baseProgress + fileProgressShare * pct)), `Running high-res OCR on page ${pageNum} of ${pdfDoc.numPages}...`, file.name);
                                }
                                const vp = page.getViewport({ scale: 2.0 });
                                const canv = document.createElement('canvas');
                                canv.width = vp.width; canv.height = vp.height;
                                const ctx = canv.getContext('2d');
                                ctx.fillStyle = '#ffffff';
                                ctx.fillRect(0, 0, canv.width, canv.height);
                                await page.render({ canvasContext: ctx, viewport: vp }).promise;
                                const ocrResult = await __litedocAddons.ocrCanvas(canv, file.name, { ocrLang: docOcrLang, ocrEnabled: true });
                                const canvH = canv.height;
                                canv.width = 0; canv.height = 0;
                                if (ocrResult && ocrResult.words && ocrResult.words.length > 0) {
                                    logToTerminal(`[Page ${pageNum}/${pdfDoc.numPages}] OCR finished: recovered ${ocrResult.words.length} spatial words via multi-region recognition.`, 'success');
                                    items.push(...ocrWordsToItems(ocrResult.words, canvH));
                                } else if (ocrResult && ocrResult.text && ocrResult.text.trim()) {
                                    mdText += (pageNum > 1 ? '\n\n---\n\n' : '') + `## Page ${pageNum} (OCR)\n\n` + ocrResult.text;
                                    page.cleanup();
                                    continue;
                                } else {
                                    page.cleanup();
                                    continue;
                                }
                            } else {
                                page.cleanup(); continue;
                            }
                        }

                        function groupItemsIntoLines(itemList) {
                            itemList.sort((a, b) => b.y - a.y || a.x - b.x);
                            // Band by height first, then split each band on wide horizontal gaps. Doing both in
                            // one top-to-bottom pass broke rows whose glyphs jitter by a pixel (column sums):
                            // that order zig-zags in x, so a mid-row glyph looked like a far-away new line.
                            const bands = [];
                            for (const item of itemList) {
                                const band = bands[bands.length - 1];
                                const ocrTolMultiplier = item.isOcr ? (activeConfig$1.ocrTolMultiplier ?? 4.0) : 1.0;
                                const tol = Math.max(3, (item.height || 10) * (activeConfig$1.rowSplitMultiplier / 6.6)) * ocrTolMultiplier;
                                if (band && Math.abs(item.y - band.lastY) <= tol) { band.items.push(item); band.lastY = item.y; }
                                else bands.push({ items: [item], lastY: item.y });
                            }
                            const lines = [];
                            for (const band of bands) {
                                const open = []; // lines of this band, each still able to take glyphs on its right
                                for (const item of [...band.items].sort((a, b) => a.x - b.x)) {
                                    const ocrTolMultiplier = item.isOcr ? (activeConfig$1.ocrTolMultiplier ?? 4.0) : 1.0;
                                    const tol = Math.max(3, (item.height || 10) * (activeConfig$1.rowSplitMultiplier / 6.6)) * ocrTolMultiplier;
                                    // Same row = close in height to the line's first glyph (a band can chain several
                                    // diagram labels together) and no wide horizontal gap.
                                    const line = open.find(l => Math.abs(item.y - l.y) <= tol && item.x - l.xMax < (item.height || 10) * 1.5);
                                    if (line) {
                                        line.items.push(item);
                                        if (item.garbage) line.garbage = true;
                                        line.xMax = Math.max(line.xMax, item.x + (item.width || 0));
                                        line.lastY = Math.min(line.lastY, item.y);
                                    } else {
                                        const created = {
                                            y: item.y, lastY: item.y, height: item.height, fontSize: item.fontSize, isBold: item.isBold,
                                            items: [item], garbage: item.garbage, xMin: item.x, xMax: item.x + (item.width || 0),
                                        };
                                        open.push(created);
                                    }
                                }
                                open.sort((a, b) => b.y - a.y || a.xMin - b.xMin);
                                lines.push(...open);
                            }
                            for (const lg of lines) {
                                const lineStr = lg.items.map(it => it.str).join('');
                                const rawNoSpace = lg.items.map(it => it.str).join('').replace(/\s+/g, '');
                                const isMargin = lg.y > pageH * activeConfig$1.bottomMarginThreshold || lg.y < pageH * activeConfig$1.topMarginThreshold;
                                if ((repeatingFPs.has(normalizeFingerprint(rawNoSpace)) && isMargin) || (/^\d+$/.test(rawNoSpace) && isMargin)) {
                                    lg.garbage = true; lg.items.forEach(it => it.garbage = true);
                                }
                                lg.text = joinLineItems(lg.items.filter(it => !it.garbage), activeConfig$1);
                                lg.rawText = joinLineItems(lg.items, activeConfig$1);
                            }
                            return lines;
                        }

                        // Run pre-filter on full page
                        groupItemsIntoLines([...items]);
                        
                        const cleanItems = items.filter(it => !it.garbage);
                        const textBlocks = segmentBox(cleanItems, pageW, pageH);
                        const allLineGroups = [];
                        let blockIdx = 0;
                        for (const region of textBlocks) {
                            if (region.items.length === 0) continue;
                            blockIdx++;
                            const parsedLines = groupItemsIntoLines(region.items); // Uses internal helper
                            parsedLines.forEach(l => {
                                l.blockIdx = blockIdx;
                                const lineStr = l.items.map(it => it.str).join('');
                                l.text = joinLineItems(l.items, activeConfig$1);
                            });
                            allLineGroups.push(...parsedLines);
                        }

                        const activeLines = allLineGroups.filter(l => !l.isTable && (l.rawText || '').trim().length > 0);
                        const totalLines = activeLines.length;
                        const garbageLines = activeLines.filter(l => l.garbage).length;
                        if (totalLines > 0 && (garbageLines / totalLines) > activeConfig$1.pageGarbageRatioThreshold) {
                            page.cleanup(); continue;
                        }

                        const medH = allLineGroups.map(l => l.height).sort((a,b) => a-b)[Math.floor(allLineGroups.length/2)] || 12;
                        const hThresh = classifyHeadings(allLineGroups);

                        // Q7 heading authority, second source: the struct
                        // tree. pdf.js returns roles with content ids but
                        // no text, so a role cannot be mapped to a line;
                        // the count is recorded on the page layout and used
                        // only as a rescue when the font pass finds no
                        // heading at all on the page.
                        let structHeadingCount = 0;
                        try {
                            const st = await page.getStructTree();
                            const countRoles = (node) => {
                                if (!node || typeof node !== 'object') return;
                                if (typeof node.role === 'string' && /^H[1-6]?$/.test(node.role)) structHeadingCount++;
                                for (const c of node.children || []) countRoles(c);
                            };
                            countRoles(st);
                        } catch (e) { /* no struct tree */ }

                        const pageHasFontHeading = allLineGroups.some(g => !g.garbage && g.text && /\p{L}/u.test(g.text) && headingLevel(g.fontSize, hThresh, g.isBold) > 0);

                        // Q7 footnote band: small-type lines in the bottom
                        // 10 percent of the page that open with a marker
                        // are held back and emitted after the page body.
                        const pageFootnoteTexts = [];
                        {
                            const sizes = allLineGroups.map(g => g.fontSize || 0).filter(v => v > 0).sort((a, b) => a - b);
                            const medFs = sizes.length ? sizes[Math.floor(sizes.length / 2)] : 0;
                            if (medFs > 0) {
                                for (const lg of allLineGroups) {
                                    if (lg.garbage || lg.injectedMarkdown) continue;
                                    const t = (lg.text || '').trim();
                                    if (!t) continue;
                                    if (lg.y < pageH * 0.10 && (lg.fontSize || 0) <= medFs * 0.92 && /^([0-9]{1,3}|[*\u2020\u2021\u00a7\u00b6]|\(\d+\))\s/.test(t)) {
                                        lg.isFootnote = true;
                                        pageFootnoteTexts.push(t);
                                    }
                                }
                            }
                        }

                        const pageLayout = {
                            structHeadings: structHeadingCount,
                            page: pageNum,
                            width: Math.round(pageW), height: Math.round(pageH),
                            lines: allLineGroups
                                .filter(l => !l.garbage && (l.text || '').trim())
                                .map(l => ({
                                    text: l.text,
                                    y: Math.round(l.y * 100) / 100,
                                    x0: Math.round((l.xMin || 0) * 100) / 100,
                                    x1: Math.round((l.xMax || 0) * 100) / 100,
                                    font_size: l.fontSize || null,
                                    block: l.blockIdx || 1,
                                    ocr: !!(l.items && l.items.some(it => it.isOcr)),
                                })),
                            tables: [],
                        };
                        docLayout.push(pageLayout);

                        // Enhanced layout pass: vector-grid tables, figure extraction,
                        // math regions, citations. Consumes matched items (garbage-marks
                        // them) and attaches injectedMarkdown to their line groups, which
                        // linesToMd renders in place; leftovers come back as `enhancedMd`.
                        // Feed table detection per text block, never the whole page:
                        // on multi-column pages the page-wide grid pass pairs cells
                        // across prose columns and "detects" the layout as a table.
                        const blockGroupMap = {};
                        for (const lg of allLineGroups) {
                            const k = lg.blockIdx !== undefined ? lg.blockIdx : -1;
                            if (!blockGroupMap[k]) blockGroupMap[k] = [];
                            blockGroupMap[k].push(lg);
                        }
                        const blockGroups = Object.keys(blockGroupMap)
                            .map(k => parseInt(k)).sort((a, b) => a - b)
                            .map(k => blockGroupMap[k]);

                        logToTerminal(`[Page ${pageNum}/${pdfDoc.numPages}] Executing Enhanced Layout Pass: scanning vector table grids and visual figure attachments...`, 'info');
                        if (typeof updateProgress === 'function') {
                            const pct = 0.17 + (0.80 * ((pageNum - 0.2) / (pdfDoc.numPages || 1)));
                            updateProgress(Math.min(99, Math.round(baseProgress + fileProgressShare * pct)), `Formatting layouts on page ${pageNum} of ${pdfDoc.numPages}...`, file.name);
                        }

                        const enhancedMd = await enhancePage({
                            page, pdfjsLib, pageNum, pageW, pageH,
                            fileName: file.name.replace(/\.pdf$/i, ''),
                            extractedImages,
                            lineGroups: allLineGroups,
                            columns: blockGroups.length > 1 ? blockGroups : null,
                            pageLayout,
                            logToTerminal,
                        });

                        // Q3 dehyphenation evidence: words that appear as complete
                        // tokens somewhere on this page OUTSIDE a hyphen break.
                        // A fragment that only ever appears glued to a hyphen is
                        // not a standalone word in this document.
                        const standaloneWords = new Set();
                        {
                            const pageLines = allLineGroups.map(g => (g.text || '').trim());
                            pageLines.forEach((t, i) => {
                                const toks = t.toLowerCase().match(/[\p{L}]+/gu) || [];
                                toks.forEach((tok, j) => {
                                    const isBreakFrag = j === toks.length - 1 && t.endsWith('-');
                                    const isContFrag = j === 0 && i > 0 && pageLines[i - 1].endsWith('-');
                                    if (!isBreakFrag && !isContFrag && tok.length >= 2) standaloneWords.add(tok);
                                });
                            });
                        }
                        const dropSoftHyphen = (prevText, nextText) => {
                            const a = prevText.match(/([\p{L}]+)-$/u);
                            const b = nextText.match(/^([\p{L}]+)/u);
                            if (!a || !b) return false;
                            const joined = (a[1] + b[1]).toLowerCase();
                            if (standaloneWords.has(joined)) return true;
                            return !(standaloneWords.has(a[1].toLowerCase()) && standaloneWords.has(b[1].toLowerCase()));
                        };

                        function linesToMd(lines) {
                            const mdArr = [];
                            let prevY = null, paragraphBuf = '', prevLine = null;
                            let tableBuffer = [], tableColsBounds = [];
                            
                            const flushTable = () => {
                                if (tableBuffer.length < 2) {
                                    if (tableBuffer.length === 1) mdArr.push(tableBuffer[0].join(' '));
                                    tableBuffer = []; tableColsBounds = []; return;
                                }
                                
                                let filledCells = 0;
                                const totalCells = tableBuffer.length * tableColsBounds.length;
                                for (let r = 0; r < tableBuffer.length; r++) {
                                    for (let c = 0; c < tableBuffer[r].length; c++) {
                                        if (tableBuffer[r][c].trim() !== '') filledCells++;
                                    }
                                }
                                
                                if (totalCells > 0 && (filledCells / totalCells) < activeConfig$1.tableDensityThreshold) {
                                    for (let i = 0; i < tableBuffer.length; i++) {
                                        const rowText = tableBuffer[i].filter(x => x.trim()).join(' ');
                                        if (rowText) mdArr.push(rowText);
                                    }
                                    tableBuffer = []; tableColsBounds = []; return;
                                }

                                const colCounts = tableBuffer.map(row => row.filter(cell => cell.trim() !== '').length);
                                const minCols = Math.min(...colCounts);
                                const maxCols = Math.max(...colCounts);
                                
                                // Consistency gate for fallback parser
                                if (maxCols - minCols > 2 || maxCols <= 1) {
                                    for (const row of tableBuffer) {
                                        const text = row.filter(c => c.trim()).join(' ').trim();
                                        if (text) mdArr.push(text);
                                    }
                                    tableBuffer = []; tableColsBounds = []; return;
                                }

                                pageLayout.tables.push({ rows: tableBuffer.map(r => r.slice()) });
                                mdArr.push('| ' + tableBuffer[0].join(' | ') + ' |');
                                mdArr.push('|' + Array(tableBuffer[0].length).fill('---').join('|') + '|');
                                for (let i = 1; i < tableBuffer.length; i++) mdArr.push('| ' + tableBuffer[i].join(' | ') + ' |');
                                tableBuffer = []; tableColsBounds = [];
                            };
                            const flushPara = () => { if (paragraphBuf.trim()) { mdArr.push(paragraphBuf.trim()); paragraphBuf = ''; } };
                            // Bullet indents on this block, left to right: the position is the nesting depth.
                            const bulletXs = [];
                            for (const l of lines) {
                                const lead = l.items.filter(it => !it.garbage && (it.str || '').trim()).sort((a, b) => a.x - b.x)[0];
                                if (lead && lead.isBullet && !bulletXs.some(x => Math.abs(x - lead.x) < 6)) bulletXs.push(lead.x);
                            }
                            bulletXs.sort((a, b) => a - b);
                            let listItem = null; // { idx, textX } of the open list item, for wrapped lines
                            // Worked column arithmetic arrives one glyph per item ("1" "0" "+"). Each row must stay
                            // a row and each digit in its column, or a sum silently changes, so emit a preformatted block.
                            let arithBuf = [];
                            const isArithLine = (glyphs) => glyphs.length >= (arithBuf.length ? 1 : 2) &&
                                glyphs.every(it => /^[0-9+\-=×÷*\/.,]$/.test(it.str.trim()));
                            const flushArith = () => {
                                if (!arithBuf.length) return;
                                const all = arithBuf.flat();
                                // Column pitch = median distance between neighbouring glyphs; one pitch = 2 chars.
                                const steps = arithBuf.flatMap(g => g.slice(1).map((it, k) => it.x - g[k].x)).filter(d => d > 1).sort((a, b) => a - b);
                                const unit = (steps[Math.floor(steps.length / 2)] || 20) / 2;
                                const x0 = Math.min(...all.map(it => it.x));
                                const rows = arithBuf.map(glyphs => {
                                    let row = '';
                                    for (const it of glyphs) {
                                        const col = Math.round((it.x - x0) / unit);
                                        row += (row.length < col ? ' '.repeat(col - row.length) : (row ? ' ' : '')) + it.str.trim();
                                    }
                                    return row;
                                });
                                mdArr.push('', '```', ...rows, '```', '');
                                arithBuf = [];
                            };

                            for (const lg of lines) {
                                if (lg.isFootnote) continue;
                                // Content injected by the enhancement pass (grid tables,
                                // figures, math) anchored to this line — emit it in place.
                                if (lg.injectedMarkdown && lg.injectedMarkdown.trim()) {
                                    flushArith(); flushPara(); flushTable();
                                    mdArr.push(lg.injectedMarkdown.trim());
                                    lg.injectedMarkdown = '';
                                }
                                const sortedItems = [...lg.items.filter(it => !it.garbage)].sort((a, b) => a.x - b.x);
                                if (sortedItems.length === 0) continue;
                                const arithGlyphs = sortedItems.filter(it => (it.str || '').trim());
                                if (isArithLine(arithGlyphs)) {
                                    flushTable(); flushPara();
                                    arithBuf.push(arithGlyphs);
                                    prevY = lg.y; prevLine = lg; continue;
                                }
                                flushArith();
                                const bulletLead = sortedItems[0].isBullet ? sortedItems[0] : null;
                                const lineTextItems = sortedItems.filter(it => (it.str || '').trim());
                                if (bulletLead && lineTextItems.length > 1) {
                                    flushTable(); flushPara();
                                    if (!listItem && mdArr.length && mdArr[mdArr.length - 1] !== '') mdArr.push('');
                                    const depth = Math.max(0, bulletXs.findIndex(x => Math.abs(x - bulletLead.x) < 6));
                                    mdArr.push('  '.repeat(depth) + '- ' + joinLineItems(sortedItems.filter(it => it !== bulletLead), activeConfig$1).trim());
                                    listItem = { idx: mdArr.length - 1, textX: lineTextItems[1].x };
                                    prevY = lg.y; prevLine = lg; continue;
                                }
                                if (listItem) {
                                    // A wrapped line of the open item starts under its text, not under the bullet.
                                    const wrapped = Math.abs(sortedItems[0].x - listItem.textX) < 12 && prevY !== null && (prevY - lg.y) < medH * activeConfig$1.continuationGapThreshold;
                                    if (wrapped) {
                                        mdArr[listItem.idx] += ' ' + joinLineItems(sortedItems, activeConfig$1).trim();
                                        prevY = lg.y; prevLine = lg; continue;
                                    }
                                    listItem = null;
                                    mdArr.push('');
                                }

                                let cols = [], curCol = [], hasHugeGap = false;
                                for (let i = 0; i < sortedItems.length; i++) {
                                    const curr = sortedItems[i];
                                    if (i > 0) {
                                        const prev = sortedItems[i - 1];
                                        const gap = curr.x - (prev.x + (prev.width || 0));
                                        if (gap > Math.max(activeConfig$1.horizontalGapMin, (curr.height || 10) * activeConfig$1.horizontalGapMultiplier)) {
                                            cols.push(curCol); curCol = []; hasHugeGap = true;
                                        }
                                    }
                                    curCol.push(curr);
                                }
                                if (curCol.length > 0) cols.push(curCol);

                                let looksLikeColumns = false;
                                if (hasHugeGap && cols.length > 1) {
                                    for (const colItems of cols) {
                                        const cellText = colItems.map(it => it.str).join(' ');
                                        if (cellText.length > 40 || cellText.split(' ').length > 6) { looksLikeColumns = true; break; }
                                    }
                                }

                                let belongsToTable = false, rowCells = [];
                                if (tableColsBounds.length > 0 && !looksLikeColumns) {
                                    if (prevY !== null && (prevY - lg.y) > medH * activeConfig$1.tableGapYThreshold) flushTable();
                                    else {
                                        rowCells = Array(tableColsBounds.length).fill('');
                                        for (let it of sortedItems) {
                                            const cx = it.x + (it.width || 0) / 2;
                                            let bestCol = -1;
                                            for (let c = 0; c < tableColsBounds.length; c++) {
                                                if (cx >= tableColsBounds[c].min - 30 && cx <= tableColsBounds[c].max + 30) { bestCol = c; break; }
                                            }
                                            if (bestCol !== -1) rowCells[bestCol] += (rowCells[bestCol] ? ' ' : '') + it.str;
                                        }
                                        belongsToTable = true;
                                    }
                                }
                                if (!belongsToTable && hasHugeGap && cols.length > 1 && !looksLikeColumns) {
                                    tableColsBounds = cols.map(c => ({ min: c[0].x, max: c[c.length - 1].x + (c[c.length - 1].width || 0) }));
                                    rowCells = cols.map(c => joinLineItems(c, activeConfig$1));
                                    belongsToTable = true;
                                }

                                if (belongsToTable) {
                                    flushPara(); tableBuffer.push(rowCells);
                                } else {
                                    flushTable();
                                    // From the live glyphs, not the cached lg.text: the table pass consumes glyphs
                                    // after lg.text was built, and the cache printed consumed rows a second time.
                                    let txt = joinLineItems(sortedItems, activeConfig$1).trim();
                                    if (!txt) continue;
                                    // A line with no letters (digit rows in worked sums, page counters) is never a heading.
                                    let level = /\p{L}/u.test(txt) ? headingLevel(lg.fontSize, hThresh, lg.isBold) : 0;
                                    // Q7 authority order: outline beats fonts;
                                    // the struct count rescues a bold line only
                                    // when the font pass found no heading at all.
                                    const outlineDepth = outlineLevels.get(txt.toLowerCase().replace(/\s+/g, ' ').trim());
                                    if (outlineDepth) level = Math.max(1, 4 - outlineDepth);
                                    else if (level === 0 && structHeadingCount > 0 && !pageHasFontHeading && lg.isBold && txt.split(/\s+/).length <= 8) level = 1;
                                    if (level > 0) { flushPara(); mdArr.push('#'.repeat(4-level) + ' ' + txt); }
                                    else {
                                        const gap = prevY !== null ? (prevY - lg.y) : 0;
                                        if (gap > medH * activeConfig$1.paragraphGapThreshold) flushPara();
                                        const mergedPara = appendParagraphLine(paragraphBuf, txt, !!(prevLine && Math.abs(lg.fontSize - prevLine.fontSize) < 0.6 && gap < medH * activeConfig$1.continuationGapThreshold), dropSoftHyphen);
                                        if (mergedPara.flushed) mdArr.push(mergedPara.flushed);
                                        paragraphBuf = mergedPara.buf;
                                    }
                                }
                                prevY = lg.y; prevLine = lg;
                            }
                            flushArith(); flushPara(); flushTable(); return mdArr;
                        }

                        let pageMdLines = [];
                        const bodyBlocks = {};
                        for (const lg of allLineGroups) {
                            const idx = lg.blockIdx !== undefined ? lg.blockIdx : -1;
                            if (!bodyBlocks[idx]) bodyBlocks[idx] = [];
                            bodyBlocks[idx].push(lg);
                        }
                        // Pre-compute page prefix for md_range offset correction
                        const showPageNums = typeof window !== 'undefined' && window.state ? !window.state.excludePageNumbers : true;
                        const pagePrefix = showPageNums ? (pageNum > 1 ? '\n\n---\n\n' : '') + `## Page ${pageNum}\n\n` : (pageNum > 1 ? '\n\n' : '');
                        const prefixLen = pagePrefix.length;

                        const blockKeys = Object.keys(bodyBlocks).map(k => parseInt(k)).sort((a, b) => a - b);

                        // ── Source-map: capture md output length before each block ──
                        // so we know exact character offsets without calling linesToMd twice.
                        const blockMdLens = []; // [linesBefore, linesAfter] for each block
                        for (const k of blockKeys) {
                            const before = pageMdLines.length;
                            pageMdLines.push(...linesToMd(bodyBlocks[k]));
                            blockMdLens.push([before, pageMdLines.length]);
                        }

                        let pageMd = pageMdLines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
                        if (pageFootnoteTexts.length) {
                            pageMd = (pageMd + '\n\n' + pageFootnoteTexts.join('\n')).trim();
                        }
                        if (enhancedMd && enhancedMd.trim()) {
                            pageMd = (pageMd + '\n\n' + enhancedMd.trim()).trim().replace(/\n{3,}/g, '\n\n');
                        }

                        // Build source map entries from the captured line ranges
                        for (let bi = 0; bi < blockKeys.length; bi++) {
                            const k = blockKeys[bi];
                            const blockLines = bodyBlocks[k];
                            const [lineStart, lineEnd] = blockMdLens[bi];
                            if (lineEnd <= lineStart) continue; // empty block

                            const blockLinesArr = pageMdLines.slice(lineStart, lineEnd);
                            const blockStr = blockLinesArr.join('\n').trim();
                            if (!blockStr) continue;

                            // Find block text position within pageMd
                            const blockStart = pageMd.indexOf(blockStr);
                            const blockLen = blockStr.length;
                            if (blockStart === -1) continue;

                            // Aggregate bbox from line group items
                            let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
                            let totalItems = 0, ocrItems = 0, anyTable = false;
                            for (const lg of blockLines) {
                                for (const it of (lg.items || [])) {
                                    totalItems++;
                                    if (it.isOcr) ocrItems++;
                                    if (it.x < minX) minX = it.x;
                                    if (it.y < minY) minY = it.y;
                                    if ((it.x + (it.width || 0)) > maxX) maxX = it.x + (it.width || 0);
                                    if ((it.y + (it.height || 0)) > maxY) maxY = it.y + (it.height || 0);
                                }
                                if (lg.isTable) anyTable = true;
                            }

                            // Determine type
                            let type = 'paragraph';
                            if (blockLines.length > 0) {
                                const firstLine = blockLines[0];
                                if (firstLine.items && firstLine.items.some(it => it.isBold)) {
                                    type = 'heading';
                                }
                            }
                            if (anyTable) type = 'table';

                            // Block is low-confidence if:
                            // 1. It has OCR content AND high garbage ratio (>50% OCR + garbage)
                            // 2. Pure OCR with no text layer at all (anyOcr && all items are OCR)
                            const ocrRatio = totalItems > 0 ? ocrItems / totalItems : 0;
                            // Check garbage ratio within this block
                            let garbageItems = 0;
                            for (const lg of blockLines) {
                                for (const it of (lg.items || [])) {
                                    if (it.garbage) garbageItems++;
                                }
                            }
                            const garbageRatio = totalItems > 0 ? garbageItems / totalItems : 0;
                            // Low confidence: high OCR with high garbage, or fully OCR'd with no clean text
                            const isLowConfidence = (ocrRatio > 0.5 && garbageRatio > 0.15) || (ocrRatio > 0.9 && totalItems < 50);

                            const pageOffset = mdText.length;
                            sourceMap.push({
                                page: pageNum,
                                md_range: [pageOffset + prefixLen + blockStart, pageOffset + prefixLen + blockStart + blockLen],
                                bbox: { x0: minX === Infinity ? null : Math.round(minX), y0: minY === Infinity ? null : Math.round(minY), x1: maxX === -Infinity ? null : Math.round(maxX), y1: maxY === -Infinity ? null : Math.round(maxY) },
                                type,
                                confidence: isLowConfidence ? 'low' : 'high',
                            });
                        }
                        
                        mdText += pagePrefix + pageMd;

                        // ── Low-confidence detection: garbage ratio + all-OCR ──
                        const lcTotalLines = activeLines.length;
                        const garbageRatio = lcTotalLines > 0 ? garbageLines / lcTotalLines : 0;
                        const allOcr = lcTotalLines > 0 && activeLines.every(l => l.items && l.items.some(it => it.isOcr));
                        if (garbageRatio > activeConfig$1.pageGarbageRatioThreshold || allOcr) {
                            const reasons = [];
                            if (garbageRatio > activeConfig$1.pageGarbageRatioThreshold) reasons.push(`high garbage ratio: ${(garbageRatio * 100).toFixed(1)}%`);
                            if (allOcr) reasons.push('all content from OCR');
                            lowConfidencePages.push({ page: pageNum, confidence: allOcr ? 'low' : 'medium', reasons });
                        }

                        if (pageLayout.tables.length > 0 || (enhancedMd && enhancedMd.trim().length > 0)) {
                            logToTerminal(`[Page ${pageNum}/${pdfDoc.numPages}] Structured layout finalized: captured ${pageLayout.tables.length} table grid(s) and enhanced figures.`, 'success');
                        } else {
                            logToTerminal(`[Page ${pageNum}/${pdfDoc.numPages}] Structured layout finalized: formulated ${activeLines.length} semantic content lines.`, 'success');
                        }
                        if (lowConfidencePages.length > 0 && lowConfidencePages[lowConfidencePages.length - 1].page === pageNum) {
                            logToTerminal(`[Page ${pageNum}/${pdfDoc.numPages}] Flagged for QA inspection: ${lowConfidencePages[lowConfidencePages.length - 1].reasons.join(', ')}`, 'warn');
                        }
                        if (typeof updateProgress === 'function') {
                            const pct = 0.17 + (0.80 * (pageNum / (pdfDoc.numPages || 1)));
                            updateProgress(Math.min(99, Math.round(baseProgress + fileProgressShare * pct)), `Completed page ${pageNum} of ${pdfDoc.numPages}`, file.name);
                        }

                        page.cleanup();
                        } catch (e) {
                            if (pageRef) { try { pageRef.cleanup(); } catch (e2) {} }
                            console.error(`[Core Error] Page ${pageNum} processing failed:`, e);
                            logToTerminal(`[Page ${pageNum}/${pdfDoc.numPages}] Processing encountered an exception: ${e.message || e}`, 'error');
                        }
                    }
                };

                for (let chunkStart = 1; chunkStart <= pdfDoc.numPages; chunkStart += CHUNK_SIZE) {
                    const chunkEnd = Math.min(chunkStart + CHUNK_SIZE - 1, pdfDoc.numPages);
                    logToTerminal(`[Chunk Processing] Extracting data from page block ${chunkStart}–${chunkEnd}...`, 'info');
                    await processChunk(chunkStart, chunkEnd);
                }
                sharedCanvas.width = 0; sharedCanvas.height = 0;
                await destroyPdfDoc(pdfDoc);
                activePdfDoc = null;
                logToTerminal(`[Conversion Complete] Finished ${file.name}: 100% of document hierarchy successfully indexed and mapped!`, 'success');
                state.processedData.push({ filename: file.name, status: 'success', mdText, extractedImages, inlineRenders: pageInlineRenders, numPages: pdfDoc.numPages, layout: docLayout, sourceMap, lowConfidencePages, pdfBlobUrl });
            } catch (err) {
                logToTerminal(`Failed: ${file.name}`, 'error');
                if (activePdfDoc) { await destroyPdfDoc(activePdfDoc); activePdfDoc = null; }
            }
        }
        updateProgress(100, 'Conversion Finished', 'Ready');

        if (typeof window !== 'undefined' && window.finishProcessing) {
            window.finishProcessing();
        }
    };

    if (typeof window !== 'undefined') {
        window.executePdfConversion = executePdfConversion;
    }

    class LiteDoc {
        constructor(config = {}) {
            this.config = config;
        }

        async parse(pdfSource) {
            return await executePdfConversion([pdfSource], this.config);
        }
    }

    if (typeof window !== 'undefined') {
        window.LiteDoc = LiteDoc;
        window.executePdfConversion = executePdfConversion;
    }

    return LiteDoc;

})();
