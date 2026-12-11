// ID Booth (CEP) - ExtendScript side, runs inside Photoshop.
// Offline companion of the ID Photo Booth web app: open the shot, crop to the ID ratio,
// replace the background, run Actions, export the finished photo, build the 13x18 cm
// print sheet and open Photoshop's Print dialog.
// Every function returns a string: JSON on success, "ERR:<message>" on failure.
// Kept ASCII-only so ExtendScript reads it correctly whatever the file encoding.

function idb_json(v) {
    if (v === null || v === undefined) return 'null';
    var t = typeof v;
    if (t === 'number') return isFinite(v) ? String(v) : 'null';
    if (t === 'boolean') return String(v);
    if (t === 'string') {
        var s = '"';
        for (var i = 0; i < v.length; i++) {
            var c = v.charAt(i), code = v.charCodeAt(i);
            if (c === '"' || c === '\\') s += '\\' + c;
            else if (code < 32 || code > 126) {
                var h = code.toString(16);
                while (h.length < 4) h = '0' + h;
                s += '\\u' + h;
            } else s += c;
        }
        return s + '"';
    }
    if (v instanceof Array) {
        var a = [];
        for (var j = 0; j < v.length; j++) a.push(idb_json(v[j]));
        return '[' + a.join(',') + ']';
    }
    var o = [];
    for (var k in v) if (v.hasOwnProperty(k)) o.push(idb_json(k) + ':' + idb_json(v[k]));
    return '{' + o.join(',') + '}';
}

function idb_err(e) {
    return 'ERR:' + (e && e.message ? e.message : String(e)) + (e && e.line ? ' (line ' + e.line + ')' : '');
}

// Run fn with ruler units in pixels and no dialogs, restoring the user's preferences afterwards.
function idb_px(fn) {
    var oldUnits = app.preferences.rulerUnits;
    var oldDlg = app.displayDialogs;
    app.preferences.rulerUnits = Units.PIXELS;
    app.displayDialogs = DialogModes.NO;
    try { return fn(); } finally {
        app.preferences.rulerUnits = oldUnits;
        app.displayDialogs = oldDlg;
    }
}

function idb_ping() {
    return idb_json({ ok: true, version: app.version });
}

// Photoshop's own id of the active document (stable while it stays open), and its name.
function idb_docInfo() {
    try {
        if (!app.documents.length) return idb_json({ hasDoc: false });
        var ref = new ActionReference();
        ref.putProperty(charIDToTypeID('Prpr'), stringIDToTypeID('documentID'));
        ref.putEnumerated(charIDToTypeID('Dcmn'), charIDToTypeID('Ordn'), charIDToTypeID('Trgt'));
        var id = executeActionGet(ref).getInteger(stringIDToTypeID('documentID'));
        return idb_json({ hasDoc: true, id: id, name: app.activeDocument.name });
    } catch (e) { return idb_err(e); }
}

// Action sets and their actions: [{ name, actions: [names] }]
function idb_listActions() {
    try {
        var sets = [];
        var ASet = charIDToTypeID('ASet'), Actn = charIDToTypeID('Actn');
        var Nm = charIDToTypeID('Nm  '), NmbC = charIDToTypeID('NmbC');
        for (var i = 1; ; i++) {
            var ref = new ActionReference();
            ref.putIndex(ASet, i);
            var desc;
            try { desc = executeActionGet(ref); } catch (e) { break; }
            var count = desc.hasKey(NmbC) ? desc.getInteger(NmbC) : 0;
            var acts = [];
            for (var j = 1; j <= count; j++) {
                var r2 = new ActionReference();
                r2.putIndex(Actn, j);
                r2.putIndex(ASet, i);
                acts.push(executeActionGet(r2).getString(Nm));
            }
            sets.push({ name: desc.getString(Nm), actions: acts });
        }
        return idb_json(sets);
    } catch (e) { return idb_err(e); }
}

// ----------------------------- FRAME + CROP -----------------------------

// Largest rectangle of the given ratio (w/h), times scale, centred on (cx, cy), inside the image.
function idb_ratioRect(docW, docH, ratio, scale, cx, cy, maxW) {
    var w = Math.min(docW, maxW || docW);
    var h = w / ratio;
    if (h > docH) { h = docH; w = h * ratio; }
    w *= scale; h *= scale;
    var left = Math.min(Math.max(cx - w / 2, 0), docW - w);
    var top = Math.min(Math.max(cy - h / 2, 0), docH - h);
    return { left: left, top: top, right: left + w, bottom: top + h };
}

function idb_selectRect(doc, r) {
    var l = Math.round(r.left), t = Math.round(r.top), rt = Math.round(r.right), b = Math.round(r.bottom);
    doc.selection.select([[l, t], [rt, t], [rt, b], [l, b]]);
}

function idb_marqueeTool() {
    // Rectangular Marquee: dragging inside the selection moves the frame.
    try {
        var d = new ActionDescriptor();
        var ref = new ActionReference();
        ref.putClass(stringIDToTypeID('marqueeRectTool'));
        d.putReference(charIDToTypeID('null'), ref);
        executeAction(charIDToTypeID('slct'), d, DialogModes.NO);
    } catch (e) { /* convenience only */ }
}

// anchor: vertical position of the frame, 0 = top edge, 0.5 = centred, 1 = bottom edge.
function idb_placeFrame(doc, ratio, scale, anchor) {
    var W = doc.width.as('px'), H = doc.height.as('px');
    var r = idb_ratioRect(W, H, ratio, scale, W / 2, H / 2);
    if (anchor !== null && anchor !== undefined) {
        var h = r.bottom - r.top;
        r.top = (H - h) * anchor;
        r.bottom = r.top + h;
    }
    idb_selectRect(doc, r);
    idb_marqueeTool();
}

// Open a photo and put a frame of the ID ratio in the middle.
function idb_open(path, ratio, scale, anchor) {
    try {
        var f = new File(path);
        if (!f.exists) return 'ERR:File not found: ' + path;
        var doc;
        idb_px(function () {
            doc = app.open(f);
            idb_placeFrame(doc, ratio, scale, anchor);
        });
        return idb_json({ name: doc.name, width: doc.width.as('px'), height: doc.height.as('px') });
    } catch (e) { return idb_err(e); }
}

function idb_frame(ratio, scale, anchor) {
    try {
        if (!app.documents.length) return 'ERR:NO_DOC';
        var doc = app.activeDocument;
        idb_px(function () { idb_placeFrame(doc, ratio, scale, anchor); });
        return idb_json({ ok: true });
    } catch (e) { return idb_err(e); }
}

// Crop to the current selection, corrected to the exact ratio (frame centred where the user put it).
function idb_cropToRatio(doc, ratio) {
    var W = doc.width.as('px'), H = doc.height.as('px');
    var sel = null;
    try {
        var b = doc.selection.bounds;
        sel = { left: b[0].as('px'), top: b[1].as('px'), right: b[2].as('px'), bottom: b[3].as('px') };
    } catch (e) { sel = null; }
    var r = (sel && sel.right > sel.left)
        ? idb_ratioRect(W, H, ratio, 1, (sel.left + sel.right) / 2, (sel.top + sel.bottom) / 2, sel.right - sel.left)
        : idb_ratioRect(W, H, ratio, 1, W / 2, H / 2);
    doc.selection.deselect();
    doc.crop([UnitValue(Math.round(r.left), 'px'), UnitValue(Math.round(r.top), 'px'),
        UnitValue(Math.round(r.right), 'px'), UnitValue(Math.round(r.bottom), 'px')]);
}

// ----------------------------- BACKGROUND -----------------------------

function idb_hexToRgb(hex) {
    var h = String(hex || '#ffffff').replace('#', '');
    if (h.length === 3) h = h.charAt(0) + h.charAt(0) + h.charAt(1) + h.charAt(1) + h.charAt(2) + h.charAt(2);
    var n = parseInt(h, 16);
    if (isNaN(n)) n = 0xffffff;
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

// Built-in, offline background replacement: Select Subject -> layer mask -> solid colour layer below.
// Leaves the layers in place so the mask can still be refined by hand.
function idb_replaceBackground(doc, hex) {
    var layer = doc.layers[doc.layers.length - 1];
    doc.activeLayer = layer;
    if (layer.isBackgroundLayer) layer.isBackgroundLayer = false;
    layer.name = 'Nguoi';

    // Select Subject (Photoshop 2020+, runs on the computer).
    var sd = new ActionDescriptor();
    sd.putBoolean(stringIDToTypeID('sampleAllLayers'), false);
    executeAction(stringIDToTypeID('autoCutout'), sd, DialogModes.NO);

    // Mask: reveal the selection.
    var md = new ActionDescriptor();
    md.putClass(charIDToTypeID('Nw  '), charIDToTypeID('Chnl'));
    var mr = new ActionReference();
    mr.putEnumerated(charIDToTypeID('Chnl'), charIDToTypeID('Chnl'), charIDToTypeID('Msk '));
    md.putReference(charIDToTypeID('At  '), mr);
    md.putEnumerated(charIDToTypeID('Usng'), charIDToTypeID('UsrM'), charIDToTypeID('RvlS'));
    executeAction(charIDToTypeID('Mk  '), md, DialogModes.NO);
    try { doc.selection.deselect(); } catch (e) { }

    // Solid colour fill layer.
    var c = idb_hexToRgb(hex);
    var fd = new ActionDescriptor();
    var fr = new ActionReference();
    fr.putClass(stringIDToTypeID('contentLayer'));
    fd.putReference(charIDToTypeID('null'), fr);
    var ld = new ActionDescriptor();
    ld.putString(charIDToTypeID('Nm  '), 'Nen');
    var scd = new ActionDescriptor();
    var cd = new ActionDescriptor();
    cd.putDouble(charIDToTypeID('Rd  '), c.r);
    cd.putDouble(charIDToTypeID('Grn '), c.g);
    cd.putDouble(charIDToTypeID('Bl  '), c.b);
    scd.putObject(charIDToTypeID('Clr '), charIDToTypeID('RGBC'), cd);
    ld.putObject(charIDToTypeID('Type'), stringIDToTypeID('solidColorLayer'), scd);
    fd.putObject(charIDToTypeID('Usng'), stringIDToTypeID('contentLayer'), ld);
    executeAction(charIDToTypeID('Mk  '), fd, DialogModes.NO);

    doc.activeLayer.move(layer, ElementPlacement.PLACEAFTER);
    doc.activeLayer = layer;
}

// ----------------------------- LAYERS -----------------------------

function idb_findTop(doc, name) {
    for (var i = 0; i < doc.layers.length; i++) if (doc.layers[i].name === name) return doc.layers[i];
    return null;
}

// Add a mask to the active layer/group: 'RvlA' reveal all, 'HdAl' hide all, 'RvlS' reveal selection.
function idb_addMask(how) {
    var md = new ActionDescriptor();
    md.putClass(charIDToTypeID('Nw  '), charIDToTypeID('Chnl'));
    var mr = new ActionReference();
    mr.putEnumerated(charIDToTypeID('Chnl'), charIDToTypeID('Chnl'), charIDToTypeID('Msk '));
    md.putReference(charIDToTypeID('At  '), mr);
    md.putEnumerated(charIDToTypeID('Usng'), charIDToTypeID('UsrM'), charIDToTypeID(how));
    executeAction(charIDToTypeID('Mk  '), md, DialogModes.NO);
}

// ----------------------------- COLOUR & LIGHT (adjustment layers) -----------------------------

// v = { brightness -100..100, contrast -50..100, vibrance -100..100, saturation -100..100, warmth -50..50 }
var IDB_COLOR = [
    { name: 'Mau - Sang & tuong phan', keys: ['brightness', 'contrast'], build: function (v) {
        var t = new ActionDescriptor();
        t.putInteger(charIDToTypeID('Brgh'), Math.round(v.brightness || 0));
        t.putInteger(charIDToTypeID('Cntr'), Math.round(v.contrast || 0));
        t.putBoolean(stringIDToTypeID('useLegacy'), false);
        return [charIDToTypeID('BrgC'), t];
    } },
    { name: 'Mau - Ruc mau & bao hoa', keys: ['vibrance', 'saturation'], build: function (v) {
        var t = new ActionDescriptor();
        t.putInteger(stringIDToTypeID('vibrance'), Math.round(v.vibrance || 0));
        t.putInteger(charIDToTypeID('Strt'), Math.round(v.saturation || 0));
        return [stringIDToTypeID('vibrance'), t];
    } },
    { name: 'Mau - Am & lanh', keys: ['warmth'], build: function (v) {
        // Warm = more red and yellow in the midtones, cool = more cyan and blue.
        var w = Math.round(v.warmth || 0);
        var t = new ActionDescriptor();
        var zero = new ActionList();
        zero.putInteger(0); zero.putInteger(0); zero.putInteger(0);
        var mid = new ActionList();
        mid.putInteger(Math.round(w * 0.6)); mid.putInteger(0); mid.putInteger(-w);
        t.putList(charIDToTypeID('ShdL'), zero);
        t.putList(charIDToTypeID('MdtL'), mid);
        t.putList(charIDToTypeID('HghL'), zero);
        t.putBoolean(charIDToTypeID('PrsL'), true);
        return [charIDToTypeID('ClrB'), t];
    } }
];

// Create or update the colour adjustment layers at the top of the document.
// A layer is only created once one of its values is not zero; existing ones are always updated.
function idb_colorOn(doc, v) {
    var changed = 0;
    var keep = doc.activeLayer;
    for (var i = 0; i < IDB_COLOR.length; i++) {
        var def = IDB_COLOR[i];
        var nonZero = false;
        for (var k = 0; k < def.keys.length; k++) if (Math.round(v[def.keys[k]] || 0) !== 0) nonZero = true;
        var layer = idb_findTop(doc, def.name);
        if (!layer && !nonZero) continue;
        var spec = def.build(v);
        if (layer) {
            doc.activeLayer = layer;
            var sd = new ActionDescriptor();
            var sr = new ActionReference();
            sr.putEnumerated(charIDToTypeID('AdjL'), charIDToTypeID('Ordn'), charIDToTypeID('Trgt'));
            sd.putReference(charIDToTypeID('null'), sr);
            sd.putObject(charIDToTypeID('T   '), spec[0], spec[1]);
            executeAction(charIDToTypeID('setd'), sd, DialogModes.NO);
        } else {
            doc.activeLayer = doc.layers[0];
            var d = new ActionDescriptor();
            var r = new ActionReference();
            r.putClass(charIDToTypeID('AdjL'));
            d.putReference(charIDToTypeID('null'), r);
            var l = new ActionDescriptor();
            l.putString(charIDToTypeID('Nm  '), def.name);
            l.putObject(charIDToTypeID('Type'), spec[0], spec[1]);
            d.putObject(charIDToTypeID('Usng'), charIDToTypeID('AdjL'), l);
            executeAction(charIDToTypeID('Mk  '), d, DialogModes.NO);
        }
        changed++;
    }
    try { if (keep) doc.activeLayer = keep; } catch (e) { }
    return changed;
}

function idb_color(v) {
    try {
        if (!app.documents.length) return 'ERR:NO_DOC';
        var doc = app.activeDocument;
        var n = idb_px(function () { return idb_colorOn(doc, v); });
        return idb_json({ ok: true, layers: n });
    } catch (e) { return idb_err(e); }
}

// ----------------------------- SKIN RETOUCH (painted by hand) -----------------------------

// Builds the retouch layers in a group "Lam dep da" whose mask hides everything, then hands
// the user a white brush: the effect only appears where they paint over the skin.
//  - "Xoa mun": merged copy + Dust & Scratches (removes small spots),
//  - "Lam min da": inverted High Pass in Vivid Light (smooths, keeps skin texture).
// smooth, blemish: 0-100. Radii follow the image size. Running it again replaces the group.
function idb_beautyOn(doc, smooth, blemish) {
    smooth = Math.max(0, Math.min(100, smooth || 0));
    blemish = Math.max(0, Math.min(100, blemish || 0));
    if (!smooth && !blemish) return { ran: false };
    var W = Math.min(doc.width.as('px'), doc.height.as('px'));
    try { doc.selection.deselect(); } catch (e) { }

    var old = idb_findTop(doc, 'Lam dep da');
    if (old) old.remove();

    // Colour layers stay above the retouch so the sliders keep working on the painted skin:
    // hide them while taking the merged copy.
    var colorLayers = [];
    for (var c = 0; c < IDB_COLOR.length; c++) {
        var cl = idb_findTop(doc, IDB_COLOR[c].name);
        if (cl && cl.visible) { cl.visible = false; colorLayers.push(cl); }
    }

    doc.activeLayer = doc.layers[0];
    var sd = new ActionDescriptor();
    sd.putBoolean(charIDToTypeID('Dplc'), true);
    executeAction(charIDToTypeID('MrgV'), sd, DialogModes.NO);
    var base = doc.activeLayer;
    base.name = 'Xoa mun';
    for (var h = 0; h < colorLayers.length; h++) colorLayers[h].visible = true;

    if (blemish > 0) {
        var r = Math.max(1, Math.round(W / 300 * (0.5 + blemish / 100)));
        var th = Math.max(2, Math.round(24 - blemish / 100 * 20));
        base.applyDustAndScratches(r, th);
    }

    var top = base;
    if (smooth > 0) {
        var hp = base.duplicate();
        hp.name = 'Lam min da';
        doc.activeLayer = hp;
        hp.invert();
        hp.blendMode = BlendMode.VIVIDLIGHT;
        var hpR = Math.max(2, W / 70);
        hp.applyHighPass(hpR);
        hp.applyGaussianBlur(Math.max(0.6, hpR / 3.5));
        hp.opacity = Math.round(30 + smooth * 0.6);
        top = hp;
    }

    var group = doc.layerSets.add();
    group.name = 'Lam dep da';
    group.move(top, ElementPlacement.PLACEBEFORE);
    base.move(group, ElementPlacement.INSIDE);
    if (top !== base) top.move(group, ElementPlacement.INSIDE);
    // Below the colour layers.
    // doc.layers runs top to bottom: the last colour layer met is the lowest one.
    var lowest = null;
    for (var q = 0; q < doc.layers.length; q++) {
        for (var z = 0; z < IDB_COLOR.length; z++) if (doc.layers[q].name === IDB_COLOR[z].name) lowest = doc.layers[q];
    }
    if (lowest) group.move(lowest, ElementPlacement.PLACEAFTER);

    doc.activeLayer = group;
    idb_addMask('HdAl'); // black mask: nothing changes until the user paints

    // White soft brush on the mask.
    var white = new SolidColor();
    white.rgb.red = 255; white.rgb.green = 255; white.rgb.blue = 255;
    var black = new SolidColor();
    black.rgb.red = 0; black.rgb.green = 0; black.rgb.blue = 0;
    app.foregroundColor = white;
    app.backgroundColor = black;
    idb_selectTool('paintbrushTool');
    return { ran: true };
}

function idb_beauty(smooth, blemish) {
    try {
        if (!app.documents.length) return 'ERR:NO_DOC';
        var doc = app.activeDocument;
        var r = idb_px(function () { return idb_beautyOn(doc, smooth, blemish); });
        return idb_json({ ok: true, ran: r.ran });
    } catch (e) { return idb_err(e); }
}

function idb_selectTool(stringId) {
    var d = new ActionDescriptor();
    var ref = new ActionReference();
    ref.putClass(stringIDToTypeID(stringId));
    d.putReference(charIDToTypeID('null'), ref);
    executeAction(charIDToTypeID('slct'), d, DialogModes.NO);
}

// Switch to a Photoshop tool, e.g. the Spot Healing Brush for big spots.
function idb_tool(stringId) {
    try {
        idb_selectTool(stringId);
        return idb_json({ ok: true });
    } catch (e) { return idb_err(e); }
}

// ----------------------------- PROCESS -----------------------------

// o = { ratio, w, h, dpi, bg: { mode: 'action'|'auto'|'none', set, name, hex },
//       color: { brightness, contrast, vibrance, saturation, warmth } | null,
//       beauty: { smooth, blemish } | null, general: { set, name } }
// Order: crop -> (built-in background) -> resize -> background action -> colour layers
//        -> skin retouch layers (hidden until painted) -> general action.
function idb_process(o) {
    try {
        if (!app.documents.length) return 'ERR:NO_DOC';
        var doc = app.activeDocument;
        var ran = [];
        idb_px(function () {
            idb_cropToRatio(doc, o.ratio);
            if (o.bg && o.bg.mode === 'auto') {
                idb_replaceBackground(doc, o.bg.hex);
                ran.push('Select Subject');
            }
            doc.resizeImage(UnitValue(o.w, 'px'), UnitValue(o.h, 'px'), o.dpi, ResampleMethod.BICUBIC);
        });
        if (o.bg && o.bg.mode === 'action' && o.bg.set && o.bg.name) {
            app.doAction(o.bg.name, o.bg.set);
            ran.push(o.bg.name);
        }
        if (o.color) {
            var n = idb_px(function () { return idb_colorOn(doc, o.color); });
            if (n) ran.push('Mau & anh sang');
        }
        if (o.beauty && (o.beauty.smooth || o.beauty.blemish)) {
            var br = idb_px(function () { return idb_beautyOn(doc, o.beauty.smooth, o.beauty.blemish); });
            if (br.ran) ran.push('Lop lam dep da');
        }
        if (o.general && o.general.set && o.general.name) {
            app.doAction(o.general.name, o.general.set);
            ran.push(o.general.name);
        }
        return idb_json({ ok: true, ran: ran });
    } catch (e) { return idb_err(e); }
}

// ----------------------------- EXPORT -----------------------------

// Flattened 8-bit RGB copy of a document, run through fn, then closed.
function idb_withFlatCopy(src, fn) {
    var dup = src.duplicate('idbooth_copy', true);
    try {
        if (dup.bitsPerChannel !== BitsPerChannelType.EIGHT) dup.bitsPerChannel = BitsPerChannelType.EIGHT;
        if (dup.mode !== DocumentMode.RGB) dup.changeMode(ChangeMode.RGB);
        return fn(dup);
    } finally {
        dup.close(SaveOptions.DONOTSAVECHANGES);
        app.activeDocument = src;
    }
}

// Save the finished photo (active document) as PNG to path.
function idb_exportPng(path) {
    try {
        if (!app.documents.length) return 'ERR:NO_DOC';
        var src = app.activeDocument;
        var size = idb_px(function () {
            return idb_withFlatCopy(src, function (dup) {
                var opts = new PNGSaveOptions();
                opts.compression = 6;
                opts.interlaced = false;
                dup.saveAs(new File(path), opts, true, Extension.LOWERCASE);
                return { w: dup.width.as('px'), h: dup.height.as('px') };
            });
        });
        return idb_json({ ok: true, path: path, width: size.w, height: size.h });
    } catch (e) { return idb_err(e); }
}

// ----------------------------- PRINT SHEET -----------------------------

// Open an image as an 8-bit RGB document (logo, QR, finished photo).
function idb_openRgb(path) {
    var d = app.open(new File(path));
    if (d.mode !== DocumentMode.RGB) d.changeMode(ChangeMode.RGB);
    if (d.bitsPerChannel !== BitsPerChannelType.EIGHT) d.bitsPerChannel = BitsPerChannelType.EIGHT;
    if (d.layers.length > 1) d.mergeVisibleLayers();
    return d;
}

// Copy the only layer of src into sheet, with its top-left corner at (x, y).
function idb_placeLayer(src, sheet, x, y) {
    app.activeDocument = src;
    var dup = src.activeLayer.duplicate(sheet, ElementPlacement.PLACEATBEGINNING);
    app.activeDocument = sheet;
    var b = dup.bounds;
    dup.translate(UnitValue(Math.round(x) - b[0].as('px'), 'px'), UnitValue(Math.round(y) - b[1].as('px'), 'px'));
    return dup;
}

function idb_strokeRect(sheet, x, y, w, h, hex, width) {
    var layer = sheet.artLayers.add();
    idb_selectRect(sheet, { left: x, top: y, right: x + w, bottom: y + h });
    var c = idb_hexToRgb(hex);
    var col = new SolidColor();
    col.rgb.red = c.r; col.rgb.green = c.g; col.rgb.blue = c.b;
    sheet.selection.stroke(col, width, StrokeLocation.INSIDE, ColorBlendMode.NORMAL, 100, false);
    sheet.selection.deselect();
    return layer;
}

// Print sheets 130 x 180 mm at 300 DPI in the web app's style, several sizes on one sheet.
// The panel packs the rows; this places them. Footer (15 mm): black rule, logo left, QRs right.
// o = { items: [{ photoPath, cols, cellW_mm, cellH_mm, rotated }],
//       sheets: [{ name, rows: [{ item, count, y_mm }] }],
//       qrPaths: [paths], logoPath, outDir }
function idb_buildSheets(o) {
    try {
        var made = [];
        idb_px(function () {
            var DPI = 300, MM = DPI / 25.4;
            var SW = Math.ceil(130 * MM), SH = Math.ceil(180 * MM);
            var footerY = SH - 15 * MM;
            var opened = [];
            try {
                // Each photo sized (and turned) once to fit its cell.
                var photos = [];
                for (var i = 0; i < o.items.length; i++) {
                    var it = o.items[i];
                    var d = idb_openRgb(it.photoPath);
                    opened.push(d);
                    d.flatten();
                    if (it.rotated) d.rotateCanvas(-90);
                    d.resizeImage(UnitValue(Math.round(it.cellW_mm * MM), 'px'),
                        UnitValue(Math.round(it.cellH_mm * MM), 'px'), DPI, ResampleMethod.BICUBIC);
                    photos.push(d);
                }
                var logo = null;
                if (o.logoPath) {
                    logo = idb_openRgb(o.logoPath);
                    opened.push(logo);
                    var lh = Math.round(10 * MM);
                    var lw = Math.round(logo.width.as('px') * lh / logo.height.as('px'));
                    logo.resizeImage(UnitValue(lw, 'px'), UnitValue(lh, 'px'), DPI, ResampleMethod.BICUBIC);
                }
                var qrs = [];
                var qs = Math.round(12 * MM);
                for (var q = 0; q < (o.qrPaths || []).length; q++) {
                    if (!o.qrPaths[q]) continue;
                    var qd = idb_openRgb(o.qrPaths[q]);
                    opened.push(qd);
                    qd.resizeImage(UnitValue(qs, 'px'), UnitValue(qs, 'px'), DPI, ResampleMethod.NEARESTNEIGHBOR);
                    qrs.push(qd);
                }

                for (var s = 0; s < o.sheets.length; s++) {
                    var sh = o.sheets[s];
                    var sheet = app.documents.add(UnitValue(SW, 'px'), UnitValue(SH, 'px'), DPI, sh.name,
                        NewDocumentMode.RGB, DocumentFill.WHITE);
                    var placed = 0;
                    for (var r = 0; r < sh.rows.length; r++) {
                        var row = sh.rows[r];
                        var item = o.items[row.item];
                        var cw = item.cellW_mm * MM, ch = item.cellH_mm * MM;
                        var startX = (SW - item.cols * cw) / 2;
                        var y = row.y_mm * MM;
                        for (var c = 0; c < row.count; c++) {
                            var x = startX + c * cw;
                            idb_placeLayer(photos[row.item], sheet, x, y);
                            idb_strokeRect(sheet, Math.round(x), Math.round(y), Math.round(cw), Math.round(ch), '#d1d5db', 2);
                            placed++;
                        }
                    }

                    idb_selectRect(sheet, { left: 0, top: Math.round(footerY), right: SW, bottom: Math.round(footerY) + 2 });
                    sheet.artLayers.add();
                    var black = new SolidColor();
                    black.rgb.red = 0; black.rgb.green = 0; black.rgb.blue = 0;
                    sheet.selection.fill(black);
                    sheet.selection.deselect();
                    if (logo) idb_placeLayer(logo, sheet, 5 * MM, footerY + 2.5 * MM);
                    // QRs side by side from the right edge, first photo leftmost.
                    for (var k = 0; k < qrs.length; k++) {
                        idb_placeLayer(qrs[k], sheet, SW - 17 * MM - (qrs.length - 1 - k) * 14 * MM, footerY + 1.5 * MM);
                    }

                    app.activeDocument = sheet;
                    sheet.flatten();
                    var saved = '';
                    if (o.outDir) {
                        var f = new File(o.outDir + '/' + sh.name + '.jpg');
                        var jo = new JPEGSaveOptions();
                        jo.quality = 12;
                        jo.embedColorProfile = true;
                        sheet.saveAs(f, jo, true, Extension.LOWERCASE);
                        saved = f.fsName;
                    }
                    made.push({ name: sh.name, count: placed, saved: saved });
                }
            } finally {
                for (var z = 0; z < opened.length; z++) {
                    try { opened[z].close(SaveOptions.DONOTSAVECHANGES); } catch (e) { }
                }
            }
            for (var m = 0; m < app.documents.length; m++) {
                if (made.length && app.documents[m].name === made[0].name) { app.activeDocument = app.documents[m]; break; }
            }
        });
        return idb_json({ ok: true, sheets: made });
    } catch (e) { return idb_err(e); }
}

// Photoshop's Print dialog for the active document: choose the printer there.
function idb_print() {
    try {
        if (!app.documents.length) return 'ERR:NO_DOC';
        // Same as File > Print... (Ctrl+P). An empty descriptor sent to the Print event makes
        // some Photoshop builds fail with "program error", so open it as the menu command.
        try {
            app.runMenuItem(charIDToTypeID('Prnt'));
        } catch (e) {
            var msg = String(e);
            if (msg.indexOf('cancel') >= 0 || e.number === 8007) return idb_json({ ok: true, cancelled: true });
            // Older builds: play the Print event without arguments.
            try {
                executeAction(charIDToTypeID('Prnt'), undefined, DialogModes.ALL);
            } catch (e2) {
                if (String(e2).indexOf('cancel') < 0 && e2.number !== 8007) throw e2;
            }
        }
        return idb_json({ ok: true });
    } catch (e) { return idb_err(e); }
}
