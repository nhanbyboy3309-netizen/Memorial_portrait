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
    var where = '';
    try {
        var st = String($.stack || '').replace(/\s+/g, ' ');
        if (st) where = ' [' + st.substr(Math.max(0, st.length - 160)) + ']';
    } catch (x) { }
    return 'ERR:' + (e && e.message ? e.message : String(e)) + (e && e.line ? ' (line ' + e.line + ')' : '') + where;
}

// Run fn with ruler units in pixels and no dialogs, restoring the user's preferences afterwards.
// Work on the image itself, not on a layer mask the user was painting on
// (some commands fail or act on the mask while it is the target).
function idb_targetComposite() {
    try {
        if (!app.documents.length) return;
        var d = new ActionDescriptor();
        var r = new ActionReference();
        r.putEnumerated(charIDToTypeID('Chnl'), charIDToTypeID('Chnl'), charIDToTypeID('RGB '));
        d.putReference(charIDToTypeID('null'), r);
        executeAction(charIDToTypeID('slct'), d, DialogModes.NO);
    } catch (e) { }
}

// ExtendScript can lose a value returned from inside try...finally: keep it in a variable
// and return it after the finally block.
function idb_px(fn) {
    idb_targetComposite();
    // Some Photoshop installs refuse to change preferences ("General Photoshop error"):
    // carry on with the current units instead of failing the whole step.
    var oldUnits = null, oldDlg = null;
    try { oldUnits = app.preferences.rulerUnits; app.preferences.rulerUnits = Units.PIXELS; } catch (e1) { oldUnits = null; }
    try { oldDlg = app.displayDialogs; app.displayDialogs = DialogModes.NO; } catch (e2) { oldDlg = null; }
    var result;
    try { result = fn(); } finally {
        try { if (oldUnits !== null) app.preferences.rulerUnits = oldUnits; } catch (e3) { }
        try { if (oldDlg !== null) app.displayDialogs = oldDlg; } catch (e4) { }
    }
    return result;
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
    var px = function (v) { return UnitValue(v, 'px'); };
    doc.selection.select([[px(l), px(t)], [px(rt), px(t)], [px(rt), px(b)], [px(l), px(b)]]);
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
// Colour of a solid colour fill layer.
function idb_setFillColor(layer, hex) {
    var c = idb_hexToRgb(hex);
    app.activeDocument.activeLayer = layer;
    var d = new ActionDescriptor();
    var r = new ActionReference();
    r.putEnumerated(stringIDToTypeID('contentLayer'), charIDToTypeID('Ordn'), charIDToTypeID('Trgt'));
    d.putReference(charIDToTypeID('null'), r);
    var scd = new ActionDescriptor();
    var cd = new ActionDescriptor();
    cd.putDouble(charIDToTypeID('Rd  '), c.r);
    cd.putDouble(charIDToTypeID('Grn '), c.g);
    cd.putDouble(charIDToTypeID('Bl  '), c.b);
    scd.putObject(charIDToTypeID('Clr '), charIDToTypeID('RGBC'), cd);
    d.putObject(charIDToTypeID('T   '), stringIDToTypeID('solidColorLayer'), scd);
    executeAction(charIDToTypeID('setd'), d, DialogModes.NO);
}

function idb_replaceBackground(doc, hex) {
    // Photo already cut out by the panel (layered PSD of the large size): just recolour "Nen".
    var fill = idb_findTop(doc, 'Nen');
    if (fill && fill.kind === LayerKind.SOLIDFILL) {
        idb_setFillColor(fill, hex);
        return;
    }
    var layer = doc.layers[doc.layers.length - 1];
    doc.activeLayer = layer;
    if (layer.isBackgroundLayer) layer.isBackgroundLayer = false;
    layer.name = 'Nguoi';

    // Select Subject (Photoshop 2020+, runs on the computer).
    var sd = new ActionDescriptor();
    sd.putBoolean(stringIDToTypeID('sampleAllLayers'), false);
    executeAction(stringIDToTypeID('autoCutout'), sd, DialogModes.NO);
    // Clean the edge like Select and Mask would: smart radius for hair, a little smoothing and
    // contrast, and pulled in slightly so the old background colour does not show as a halo.
    idb_refineEdge(Math.min(doc.width.as('px'), doc.height.as('px')));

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
    idb_personGroup(doc);
    doc.activeLayer = layer;
}

// Select and Mask on the current selection, without the dialog. W: short side of the image (px).
function idb_refineEdge(W) {
    try {
        var d = new ActionDescriptor();
        var prc = charIDToTypeID('#Prc'), px = charIDToTypeID('#Pxl');
        d.putUnitDouble(stringIDToTypeID('refineEdgeBorderRadius'), px, Math.max(2, Math.round(W / 350)));
        d.putUnitDouble(stringIDToTypeID('refineEdgeBorderContrast'), prc, 10);
        d.putInteger(stringIDToTypeID('refineEdgeSmooth'), 2);
        d.putUnitDouble(stringIDToTypeID('refineEdgeFeatherRadius'), px, Math.max(0.5, W / 2000));
        d.putUnitDouble(stringIDToTypeID('refineEdgeChoke'), prc, -15);
        d.putBoolean(stringIDToTypeID('refineEdgeAutoRadius'), true);
        d.putBoolean(stringIDToTypeID('refineEdgeDecontaminate'), false);
        d.putEnumerated(stringIDToTypeID('refineEdgeOutput'), stringIDToTypeID('refineEdgeOutput'),
            stringIDToTypeID('selectionOutputToSelection'));
        executeAction(stringIDToTypeID('refineSelectionEdge'), d, DialogModes.NO);
    } catch (e) { } // keep the plain Select Subject result
}

// Open Photoshop's Select and Mask workspace on the mask of the cut-out person ("Nguoi"),
// for the user to fix the edge by hand (Refine Edge Brush on hair). Waits until it is closed.
function idb_editMask() {
    try {
        if (!app.documents.length) return 'ERR:NO_DOC';
        var doc = app.activeDocument;
        var layer = idb_find(doc, 'Nguoi');
        if (!layer) return 'ERR:Anh nay chua tach nen bang panel (khong co lop Nguoi).';
        doc.activeLayer = layer;
        if (!idb_layerHasMask()) return 'ERR:Lop Nguoi khong co mat na.';
        idb_targetMask();
        try {
            executeAction(stringIDToTypeID('refineSelectionEdge'), undefined, DialogModes.ALL);
        } catch (e) {
            if (String(e).indexOf('cancel') < 0 && String(e).indexOf('8007') < 0) throw e;
        }
        idb_targetComposite();
        return idb_json({ ok: true });
    } catch (e) { return idb_err(e); }
}

// ----------------------------- LAYERS -----------------------------

function idb_findTop(doc, name) {
    for (var i = 0; i < doc.layers.length; i++) if (doc.layers[i].name === name) return doc.layers[i];
    return null;
}

// The person and everything that edits it live in one group "Chinh nguoi" with blend mode
// NORMAL, so colour / Curves / Levels / Selective Color layers inside it change ONLY the
// person, never the background ("Nen" stays outside, below the group).
var IDB_PERSON = 'Chinh nguoi';

// A layer at the top level or inside the person group.
function idb_find(doc, name) {
    var l = idb_findTop(doc, name);
    if (l) return l;
    var g = idb_findTop(doc, IDB_PERSON);
    if (g && g.typename === 'LayerSet') {
        for (var i = 0; i < g.layers.length; i++) if (g.layers[i].name === name) return g.layers[i];
    }
    return null;
}

// Returns the person group, making it if the photo was cut out by the panel ("Nguoi" layer).
// null when the background was done another way (then edits stay at the top level).
function idb_personGroup(doc) {
    var g = idb_findTop(doc, IDB_PERSON);
    if (g && g.typename === 'LayerSet') return g;
    var person = idb_findTop(doc, 'Nguoi');
    if (!person) return null;
    var keep = doc.activeLayer;
    g = doc.layerSets.add();
    g.name = IDB_PERSON;
    g.blendMode = BlendMode.NORMAL;
    g.move(person, ElementPlacement.PLACEBEFORE);
    person.move(g, ElementPlacement.INSIDE);
    // Edits made before the group existed: skin layer, then colour layers (bottom to top).
    var skin = idb_findTop(doc, IDB_SKIN);
    if (skin) skin.move(g, ElementPlacement.INSIDE);
    var cols = [];
    for (var i = 0; i < doc.layers.length; i++) {
        for (var c = 0; c < IDB_COLOR.length; c++) if (doc.layers[i].name === IDB_COLOR[c].name) cols.push(doc.layers[i]);
    }
    for (var j = cols.length - 1; j >= 0; j--) cols[j].move(g, ElementPlacement.INSIDE);
    try { doc.activeLayer = keep; } catch (e) { }
    return g;
}

// Where a new adjustment layer should go: on top of the person group, else on top of the document.
function idb_activateTopForAdjust(doc) {
    var g = idb_personGroup(doc);
    doc.activeLayer = g ? g.layers[0] : doc.layers[0];
}

function idb_makeAdjust(name, cls, typeDesc) {
    var d = new ActionDescriptor();
    var r = new ActionReference();
    r.putClass(charIDToTypeID('AdjL'));
    d.putReference(charIDToTypeID('null'), r);
    var l = new ActionDescriptor();
    l.putString(charIDToTypeID('Nm  '), name);
    l.putObject(charIDToTypeID('Type'), cls, typeDesc);
    d.putObject(charIDToTypeID('Usng'), charIDToTypeID('AdjL'), l);
    executeAction(charIDToTypeID('Mk  '), d, DialogModes.NO);
}

// Add a Curves / Levels / Selective Color layer that only changes the person; the user then
// adjusts it in the Properties panel.
function idb_addAdjust(kind) {
    try {
        if (!app.documents.length) return 'ERR:NO_DOC';
        var doc = app.activeDocument;
        var name = '';
        idb_px(function () {
            idb_activateTopForAdjust(doc);
            var t = new ActionDescriptor();
            t.putEnumerated(stringIDToTypeID('presetKind'), stringIDToTypeID('presetKindType'), stringIDToTypeID('presetKindDefault'));
            if (kind === 'curves') { name = 'Curves'; idb_makeAdjust(name, charIDToTypeID('Crvs'), t); }
            else if (kind === 'levels') { name = 'Levels'; idb_makeAdjust(name, charIDToTypeID('Lvls'), t); }
            else if (kind === 'selectiveColor') {
                name = 'Selective Color';
                t.putEnumerated(charIDToTypeID('Mthd'), charIDToTypeID('CrcM'), charIDToTypeID('Rltv'));
                idb_makeAdjust(name, charIDToTypeID('SlcC'), t);
            } else throw new Error('Unknown adjustment: ' + kind);
        });
        return idb_json({ ok: true, name: name, person: !!idb_findTop(doc, IDB_PERSON) });
    } catch (e) { return idb_err(e); }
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
function idb_cmpsRef() {
    var r = new ActionReference();
    r.putEnumerated(charIDToTypeID('Chnl'), charIDToTypeID('Chnl'), charIDToTypeID('Cmps'));
    return r;
}

// Order = stacking order when made in one go (later ones end up on top).
var IDB_COLOR = [
    { name: 'Mau - Levels', keys: ['levelsBlack', 'levelsWhite', 'levelsGamma'], build: function (v) {
        // levelsBlack 0..60: input black point; levelsWhite 0..60: input white = 255 - v;
        // levelsGamma -50..50: gamma 1 + v/100 (above 0 = brighter midtones).
        var t = new ActionDescriptor();
        t.putEnumerated(stringIDToTypeID('presetKind'), stringIDToTypeID('presetKindType'), stringIDToTypeID('presetKindCustom'));
        var a = new ActionDescriptor();
        a.putReference(charIDToTypeID('Chnl'), idb_cmpsRef());
        var inp = new ActionList();
        inp.putInteger(Math.max(0, Math.min(100, Math.round(v.levelsBlack || 0))));
        inp.putInteger(255 - Math.max(0, Math.min(100, Math.round(v.levelsWhite || 0))));
        a.putList(charIDToTypeID('Inpt'), inp);
        a.putDouble(charIDToTypeID('Gmm '), Math.max(0.3, 1 + (v.levelsGamma || 0) / 100));
        var l = new ActionList();
        l.putObject(charIDToTypeID('LvlA'), a);
        t.putList(charIDToTypeID('Adjs'), l);
        return [charIDToTypeID('Lvls'), t];
    } },
    { name: 'Mau - Curves', keys: ['curveMid', 'curveS'], build: function (v) {
        // curveMid -40..40 lifts / lowers the midtones; curveS -30..30 adds an S (contrast) curve.
        var m = Math.round(v.curveMid || 0), k = Math.round(v.curveS || 0);
        var pts = [[0, 0], [64, 64 - k + m * 0.6], [128, 128 + m], [192, 192 + k + m * 0.6], [255, 255]];
        var t = new ActionDescriptor();
        t.putEnumerated(stringIDToTypeID('presetKind'), stringIDToTypeID('presetKindType'), stringIDToTypeID('presetKindCustom'));
        var a = new ActionDescriptor();
        a.putReference(charIDToTypeID('Chnl'), idb_cmpsRef());
        var cl = new ActionList();
        for (var i = 0; i < pts.length; i++) {
            var p = new ActionDescriptor();
            p.putDouble(charIDToTypeID('Hrzn'), pts[i][0]);
            p.putDouble(charIDToTypeID('Vrtc'), Math.max(0, Math.min(255, Math.round(pts[i][1]))));
            cl.putObject(charIDToTypeID('Pnt '), p);
        }
        a.putList(charIDToTypeID('Crv '), cl);
        var l = new ActionList();
        l.putObject(charIDToTypeID('CrvA'), a);
        t.putList(charIDToTypeID('Adjs'), l);
        return [charIDToTypeID('Crvs'), t];
    } },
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
    } },
    { name: 'Mau - Selective Color', keys: ['scRedC', 'scRedM', 'scRedY', 'scRedK', 'scYelC', 'scYelM', 'scYelY', 'scYelK'], build: function (v) {
        // Skin tones live in Reds and Yellows (relative method, -100..100 %).
        var t = new ActionDescriptor();
        t.putEnumerated(stringIDToTypeID('presetKind'), stringIDToTypeID('presetKindType'), stringIDToTypeID('presetKindCustom'));
        var l = new ActionList();
        var rows = [['Rds ', 'scRed'], ['Ylws', 'scYel']];
        for (var i = 0; i < rows.length; i++) {
            var p = rows[i][1];
            var d = new ActionDescriptor();
            d.putEnumerated(charIDToTypeID('Clrs'), charIDToTypeID('Clrs'), charIDToTypeID(rows[i][0]));
            d.putUnitDouble(charIDToTypeID('Cyn '), charIDToTypeID('#Prc'), Math.round(v[p + 'C'] || 0));
            d.putUnitDouble(charIDToTypeID('Mgnt'), charIDToTypeID('#Prc'), Math.round(v[p + 'M'] || 0));
            d.putUnitDouble(charIDToTypeID('Ylw '), charIDToTypeID('#Prc'), Math.round(v[p + 'Y'] || 0));
            d.putUnitDouble(charIDToTypeID('Blck'), charIDToTypeID('#Prc'), Math.round(v[p + 'K'] || 0));
            l.putObject(charIDToTypeID('ClrC'), d);
        }
        t.putList(charIDToTypeID('ClrC'), l);
        t.putEnumerated(charIDToTypeID('Mthd'), charIDToTypeID('CrcM'), charIDToTypeID('Rltv'));
        return [charIDToTypeID('SlcC'), t];
    } }
];

// Create or update the colour adjustment layers at the top of the document.
// A layer is only created once one of its values is not zero; existing ones are always updated.
var IDB_COLOR_ERRORS = [];

function idb_colorOn(doc, v) {
    var changed = 0;
    IDB_COLOR_ERRORS = [];
    var keep = doc.activeLayer;
    for (var i = 0; i < IDB_COLOR.length; i++) {
        var def = IDB_COLOR[i];
        var nonZero = false;
        for (var k = 0; k < def.keys.length; k++) if (Math.round(v[def.keys[k]] || 0) !== 0) nonZero = true;
        var layer = idb_find(doc, def.name);
        if (!layer && !nonZero) continue;
        try {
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
                idb_activateTopForAdjust(doc);
                idb_makeAdjust(def.name, spec[0], spec[1]);
            }
            changed++;
        } catch (e) {
            // One adjustment failing must not stop the others.
            IDB_COLOR_ERRORS.push(def.name + ': ' + (e.message || e));
        }
    }
    try { if (keep) doc.activeLayer = keep; } catch (e) { }
    return changed;
}

function idb_color(v) {
    try {
        if (!app.documents.length) return 'ERR:NO_DOC';
        var doc = app.activeDocument;
        var n = idb_px(function () { return idb_colorOn(doc, v); });
        return idb_json({ ok: true, layers: n, errors: IDB_COLOR_ERRORS });
    } catch (e) { return idb_err(e); }
}

// ----------------------------- SKIN RETOUCH (painted by hand) -----------------------------

// smooth, blemish: 0-100. Radii follow the image size. Running it again replaces the layer.
var IDB_SKIN = 'Lam dep da';

function idb_layerHasMask() {
    var r = new ActionReference();
    r.putEnumerated(charIDToTypeID('Lyr '), charIDToTypeID('Ordn'), charIDToTypeID('Trgt'));
    var d = executeActionGet(r);
    var k = stringIDToTypeID('hasUserMask');
    return d.hasKey(k) && d.getBoolean(k);
}

// Target the layer mask of the active layer (so painting goes on the mask, not on the pixels).
function idb_targetMask() {
    var d = new ActionDescriptor();
    var r = new ActionReference();
    r.putEnumerated(charIDToTypeID('Chnl'), charIDToTypeID('Chnl'), charIDToTypeID('Msk '));
    d.putReference(charIDToTypeID('null'), r);
    d.putBoolean(charIDToTypeID('MkVs'), false);
    executeAction(charIDToTypeID('slct'), d, DialogModes.NO);
}

// Soft round brush of the given diameter (px), hardness 0.
function idb_brush(size) {
    var d = new ActionDescriptor();
    var r = new ActionReference();
    r.putEnumerated(charIDToTypeID('Brsh'), charIDToTypeID('Ordn'), charIDToTypeID('Trgt'));
    d.putReference(charIDToTypeID('null'), r);
    var b = new ActionDescriptor();
    b.putUnitDouble(charIDToTypeID('Dmtr'), charIDToTypeID('#Pxl'), size);
    b.putUnitDouble(charIDToTypeID('Hrdn'), charIDToTypeID('#Prc'), 0);
    d.putObject(charIDToTypeID('T   '), charIDToTypeID('Brsh'), b);
    executeAction(charIDToTypeID('setd'), d, DialogModes.NO);
}

function idb_setColors(paint) {
    var w = new SolidColor();
    w.rgb.red = 255; w.rgb.green = 255; w.rgb.blue = 255;
    var k = new SolidColor();
    k.rgb.red = 0; k.rgb.green = 0; k.rgb.blue = 0;
    app.foregroundColor = paint ? w : k;
    app.backgroundColor = paint ? k : w;
}

// Skin retouch: ONE layer "Lam dep da" (blemish removal + skin smoothing baked in) with a
// BLACK mask, so the photo is unchanged until the user paints white on the skin. Eyes, brows,
// hair, lips keep all their detail because they are never painted.
function idb_beautyOn(doc, smooth, blemish) {
    smooth = Math.max(0, Math.min(100, smooth || 0));
    blemish = Math.max(0, Math.min(100, blemish || 0));
    if (!smooth && !blemish) return { ran: false };
    var W = Math.min(doc.width.as('px'), doc.height.as('px'));
    try { doc.selection.deselect(); } catch (e) { }

    var group = idb_personGroup(doc);
    var old = idb_find(doc, IDB_SKIN);
    if (old) old.remove();

    // Merged copy of the photo without the colour layers (they stay on top and keep working).
    var colorLayers = [];
    for (var c = 0; c < IDB_COLOR.length; c++) {
        var cl = idb_find(doc, IDB_COLOR[c].name);
        if (cl && cl.visible) { cl.visible = false; colorLayers.push(cl); }
    }
    doc.activeLayer = group ? group.layers[0] : doc.layers[0];
    var sd = new ActionDescriptor();
    sd.putBoolean(charIDToTypeID('Dplc'), true);
    executeAction(charIDToTypeID('MrgV'), sd, DialogModes.NO);
    var base = doc.activeLayer;
    for (var h = 0; h < colorLayers.length; h++) colorLayers[h].visible = true;

    if (blemish > 0) {
        // Gentle: small radius, high threshold, so skin texture survives.
        var r = Math.max(1, Math.round(W / 250 * (0.5 + blemish / 100)));
        var th = Math.max(3, Math.round(30 - blemish * 0.25));
        base.applyDustAndScratches(r, th);
    }
    if (smooth > 0) {
        try {
            // Surface Blur: evens out the skin strongly but keeps edges (nose, jaw line).
            var sbd = new ActionDescriptor();
            sbd.putUnitDouble(charIDToTypeID('Rds '), charIDToTypeID('#Pxl'), Math.max(2, Math.round(W / 45 * (0.4 + smooth / 100))));
            sbd.putInteger(charIDToTypeID('Thsh'), Math.round(8 + smooth * 0.25));
            doc.activeLayer = base;
            executeAction(stringIDToTypeID('surfaceBlur'), sbd, DialogModes.NO);
        } catch (eSb) { }
        // "Invert high pass" on top: removes the remaining blotches.
        var hp = base.duplicate();
        doc.activeLayer = hp;
        hp.invert();
        hp.blendMode = BlendMode.VIVIDLIGHT;
        var hpR = Math.max(2, W / 70);
        hp.applyHighPass(hpR);
        hp.applyGaussianBlur(Math.max(0.5, hpR / 4));
        hp.opacity = Math.round(30 + smooth * 0.5);
        base = hp.merge();
    }
    base.name = IDB_SKIN;
    base.opacity = 100;

    var person = idb_find(doc, 'Nguoi');
    if (group && person) {
        // In the person group, right above the person: every adjustment above it applies on top.
        base.move(person, ElementPlacement.PLACEBEFORE);
    } else {
        // Below the colour layers (doc.layers runs top to bottom: the last colour layer met is the lowest).
        var lowest = null;
        for (var q = 0; q < doc.layers.length; q++) {
            for (var z = 0; z < IDB_COLOR.length; z++) if (doc.layers[q].name === IDB_COLOR[z].name) lowest = doc.layers[q];
        }
        if (lowest) base.move(lowest, ElementPlacement.PLACEAFTER);
    }

    doc.activeLayer = base;
    idb_addMask('HdAl');
    if (!idb_layerHasMask()) {
        base.remove();
        throw new Error('Khong tao duoc mat na cho lop lam dep da.');
    }
    idb_beginPaint(doc, true, Math.round(W / 12));
    return { ran: true, brush: Math.round(W / 12) };
}

// Select the retouch layer's mask, the brush tool and white (paint) or black (erase).
function idb_beginPaint(doc, paint, size) {
    var layer = idb_find(doc, IDB_SKIN);
    if (!layer) throw new Error('NO_SKIN_LAYER');
    layer.visible = true;
    doc.activeLayer = layer;
    idb_targetMask();
    idb_selectTool('paintbrushTool');
    if (size) { try { idb_brush(size); } catch (e) { } }
    idb_setColors(paint);
}

// o = { paint: true|false, size: px|0, strength: 0..100|undefined, compare: true|false|undefined }
function idb_skin(o) {
    try {
        if (!app.documents.length) return 'ERR:NO_DOC';
        var doc = app.activeDocument;
        var layer = idb_find(doc, IDB_SKIN);
        if (!layer) return 'ERR:Chua co lop lam dep da. Bam "Tao lop to da" truoc.';
        if (o.strength !== undefined) layer.opacity = Math.max(0, Math.min(100, o.strength));
        if (o.compare !== undefined) { layer.visible = !o.compare; return idb_json({ ok: true }); }
        if (o.paint !== undefined) idb_beginPaint(doc, o.paint, o.size || 0);
        else if (o.size) { try { idb_brush(o.size); } catch (e) { } }
        return idb_json({ ok: true, opacity: layer.opacity });
    } catch (e) { return idb_err(e); }
}

function idb_beauty(smooth, blemish) {
    try {
        if (!app.documents.length) return 'ERR:NO_DOC';
        var doc = app.activeDocument;
        var r = idb_px(function () { return idb_beautyOn(doc, smooth, blemish); });
        return idb_json({ ok: true, ran: r.ran, brush: r.brush || 0 });
    } catch (e) { return idb_err(e); }
}

function idb_selectTool(stringId) {
    var d = new ActionDescriptor();
    var ref = new ActionReference();
    ref.putClass(stringIDToTypeID(stringId));
    d.putReference(charIDToTypeID('null'), ref);
    executeAction(charIDToTypeID('slct'), d, DialogModes.NO);
}

// Spot Healing needs real pixels on the selected layer (an adjustment layer or a mask gives
// "not enough source pixels"). Make / reuse a pixel layer "Cham mun": a merged copy of the photo
// (colour layers hidden, they stay on top), masked to the person so the background can still be
// recoloured, placed above the skin layer. Then pick the Spot Healing Brush on its pixels.
var IDB_SPOT = 'Cham mun';

function idb_spotOn(doc) {
    var layer = idb_find(doc, IDB_SPOT);
    if (!layer) {
        var group = idb_personGroup(doc);
        try { doc.selection.deselect(); } catch (e) { }
        var hidden = [];
        for (var c = 0; c < IDB_COLOR.length; c++) {
            var cl = idb_find(doc, IDB_COLOR[c].name);
            if (cl && cl.visible) { cl.visible = false; hidden.push(cl); }
        }
        doc.activeLayer = group ? group.layers[0] : doc.layers[0];
        var sd = new ActionDescriptor();
        sd.putBoolean(charIDToTypeID('Dplc'), true);
        executeAction(charIDToTypeID('MrgV'), sd, DialogModes.NO);
        layer = doc.activeLayer;
        layer.name = IDB_SPOT;
        for (var h = 0; h < hidden.length; h++) hidden[h].visible = true;

        var skin = idb_find(doc, IDB_SKIN);
        var person = idb_find(doc, 'Nguoi');
        if (skin) layer.move(skin, ElementPlacement.PLACEBEFORE);
        else if (person) layer.move(person, ElementPlacement.PLACEBEFORE);
        else {
            var lowest = null;
            for (var q = 0; q < doc.layers.length; q++) {
                for (var z = 0; z < IDB_COLOR.length; z++) if (doc.layers[q].name === IDB_COLOR[z].name) lowest = doc.layers[q];
            }
            if (lowest) layer.move(lowest, ElementPlacement.PLACEAFTER);
        }
        if (person) {
            // Load the person's mask as the selection, then mask "Cham mun" with it.
            doc.activeLayer = person;
            if (idb_layerHasMask()) {
                var ld = new ActionDescriptor();
                var lr = new ActionReference();
                lr.putProperty(charIDToTypeID('Chnl'), charIDToTypeID('fsel'));
                ld.putReference(charIDToTypeID('null'), lr);
                var mr = new ActionReference();
                mr.putEnumerated(charIDToTypeID('Chnl'), charIDToTypeID('Chnl'), charIDToTypeID('Msk '));
                ld.putReference(charIDToTypeID('T   '), mr);
                executeAction(charIDToTypeID('setd'), ld, DialogModes.NO);
                doc.activeLayer = layer;
                idb_addMask('RvlS');
                try { doc.selection.deselect(); } catch (e) { }
            }
        }
    }
    layer.visible = true;
    doc.activeLayer = layer;
    idb_targetComposite(); // heal the pixels, not the mask
    idb_selectTool('spotHealingBrushTool');
}

function idb_spot() {
    try {
        if (!app.documents.length) return 'ERR:NO_DOC';
        var doc = app.activeDocument;
        idb_px(function () { idb_spotOn(doc); });
        return idb_json({ ok: true });
    } catch (e) { return idb_err(e); }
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
// Some Photoshop installs refuse Document.duplicate(name, true) ("General Photoshop error"),
// so try several ways to get a flattened copy.
function idb_flatDuplicate(src) {
    var errs = [];
    try { if (src.quickMaskMode) src.quickMaskMode = false; } catch (q) { }
    try { return src.duplicate('idbooth_copy', true); } catch (e1) { errs.push('merged: ' + e1.message); }
    try {
        app.activeDocument = src;
        var d = new ActionDescriptor();
        var r = new ActionReference();
        r.putEnumerated(charIDToTypeID('Dcmn'), charIDToTypeID('Ordn'), charIDToTypeID('Trgt'));
        d.putReference(charIDToTypeID('null'), r);
        d.putString(charIDToTypeID('Nm  '), 'idbooth_copy');
        executeAction(charIDToTypeID('Dplc'), d, DialogModes.NO);
        var c1 = app.activeDocument;
        if (c1 !== src) { c1.flatten(); return c1; }
        errs.push('AM: no new document');
    } catch (e2) { errs.push('AM: ' + e2.message); }
    try {
        app.activeDocument = src;
        var c2 = src.duplicate('idbooth_copy');
        try { c2.flatten(); } catch (f) { c2.mergeVisibleLayers(); }
        return c2;
    } catch (e3) { errs.push('full: ' + e3.message); }
    throw new Error('Khong tao duoc ban sao anh (' + errs.join(' | ') + ')');
}

function idb_withFlatCopy(src, fn) {
    var dup = idb_flatDuplicate(src);
    var result;
    try {
        if (dup.bitsPerChannel !== BitsPerChannelType.EIGHT) dup.bitsPerChannel = BitsPerChannelType.EIGHT;
        if (dup.mode !== DocumentMode.RGB) dup.changeMode(ChangeMode.RGB);
        result = fn(dup);
    } finally {
        dup.close(SaveOptions.DONOTSAVECHANGES);
        app.activeDocument = src;
    }
    return result;
}

// Save a flattened PNG copy of the active document with Action Manager only
// (no duplicate, no change of active document, no preference change).
function idb_amSavePng(path) {
    var png = new ActionDescriptor();
    png.putEnumerated(charIDToTypeID('PGIT'), charIDToTypeID('PGIT'), charIDToTypeID('PGIN'));
    png.putEnumerated(charIDToTypeID('PNGf'), charIDToTypeID('PNGf'), charIDToTypeID('PGAd'));
    png.putInteger(charIDToTypeID('Cmpr'), 6);
    var d = new ActionDescriptor();
    d.putObject(charIDToTypeID('As  '), charIDToTypeID('PNGF'), png);
    d.putPath(charIDToTypeID('In  '), new File(path));
    d.putBoolean(charIDToTypeID('Cpy '), true);
    executeAction(charIDToTypeID('save'), d, DialogModes.NO);
}

function idb_amSavePsd(path) {
    var psd = new ActionDescriptor();
    psd.putBoolean(stringIDToTypeID('maximizeCompatibility'), true);
    var d = new ActionDescriptor();
    d.putObject(charIDToTypeID('As  '), charIDToTypeID('Pht3'), psd);
    d.putPath(charIDToTypeID('In  '), new File(path));
    d.putBoolean(charIDToTypeID('Cpy '), true);
    d.putBoolean(charIDToTypeID('AlpC'), true);
    d.putBoolean(charIDToTypeID('LyrS'), true);
    executeAction(charIDToTypeID('save'), d, DialogModes.NO);
}

function idb_busyHint(errs) {
    return 'Photoshop dang o che do ban (dang dung cong cu, bien doi hoac hop thoai). ' +
        'Bam vao Photoshop, nhan Enter roi Esc, sau do bam Hoan tat lai. Chi tiet: ' + errs.join(' | ');
}

// Save the finished photo (active document) as PNG to path. The panel reads the size from the file.
function idb_exportPng(path) {
    if (!app.documents.length) return 'ERR:NO_DOC';
    var errs = [];
    var out = new File(path);
    idb_targetComposite();
    // 1. Action Manager "save a copy" as PNG: flattens on save, touches nothing else.
    try {
        var doc = app.activeDocument;
        var ok8 = true;
        try { ok8 = doc.mode === DocumentMode.RGB && doc.bitsPerChannel === BitsPerChannelType.EIGHT; } catch (m) { ok8 = true; }
        if (ok8) {
            idb_amSavePng(path);
            if (out.exists) return idb_json({ ok: true, path: out.fsName, method: 'am' });
            errs.push('am: khong thay file');
        } else errs.push('am: khong phai RGB 8-bit');
    } catch (e1) { errs.push('am: ' + e1.message); }
    // 2. Flattened 8-bit RGB duplicate, saved as PNG.
    try {
        var src = app.activeDocument;
        var opts = new PNGSaveOptions();
        opts.compression = 6;
        opts.interlaced = false;
        idb_px(function () {
            idb_withFlatCopy(src, function (dup) {
                dup.saveAs(new File(path), opts, true, Extension.LOWERCASE);
            });
        });
        if (out.exists) return idb_json({ ok: true, path: out.fsName, method: 'copy' });
        errs.push('copy: khong thay file');
    } catch (e2) { errs.push('copy: ' + e2.message); }
    return 'ERR:' + idb_busyHint(errs);
}

// Save the active document, with all its layers, as a PSD copy (the open document stays as it is).
function idb_savePsd(path) {
    if (!app.documents.length) return 'ERR:NO_DOC';
    idb_targetComposite();
    var errs = [];
    try {
        var o = new PhotoshopSaveOptions();
        o.layers = true;
        o.embedColorProfile = true;
        o.alphaChannels = true;
        app.activeDocument.saveAs(new File(path), o, true, Extension.LOWERCASE);
        return idb_json({ ok: true, path: path });
    } catch (e1) { errs.push('dom: ' + e1.message); }
    try {
        idb_amSavePsd(path);
        if (new File(path).exists) return idb_json({ ok: true, path: path, method: 'am' });
    } catch (e2) { errs.push('am: ' + e2.message); }
    return 'ERR:' + idb_busyHint(errs);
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


// All layers of the active document -> one smart object (layers kept inside it).
function idb_toSmartObject(doc) {
    var bottom = doc.layers[doc.layers.length - 1];
    if (bottom.isBackgroundLayer) bottom.isBackgroundLayer = false;
    var d = new ActionDescriptor();
    var r = new ActionReference();
    r.putEnumerated(charIDToTypeID('Lyr '), charIDToTypeID('Ordn'), charIDToTypeID('Trgt'));
    d.putReference(charIDToTypeID('null'), r);
    executeAction(stringIDToTypeID('selectAllLayers'), d, DialogModes.NO);
    executeAction(stringIDToTypeID('newPlacedLayer'), undefined, DialogModes.NO);
    return doc.activeLayer;
}

function idb_moveTo(layer, x, y) {
    var b = layer.bounds;
    layer.translate(UnitValue(Math.round(x) - b[0].as('px'), 'px'), UnitValue(Math.round(y) - b[1].as('px'), 'px'));
}

// Stroke a rectangle onto an existing layer (all cut lines share one layer).
function idb_strokeOn(sheet, layer, x, y, w, h, hex, width) {
    sheet.activeLayer = layer;
    idb_selectRect(sheet, { left: x, top: y, right: x + w, bottom: y + h });
    var c = idb_hexToRgb(hex);
    var col = new SolidColor();
    col.rgb.red = c.r; col.rgb.green = c.g; col.rgb.blue = c.b;
    sheet.selection.stroke(col, width, StrokeLocation.INSIDE, ColorBlendMode.NORMAL, 100, false);
    sheet.selection.deselect();
}

// Print sheets 130 x 180 mm at 300 DPI in the web app's style, several sizes on one sheet.
// The sheet keeps its layers: each photo is a smart object holding the edited layers (the copies
// of one size share it: edit one, all update), grouped per size; cut lines, logo and QR codes
// are separate layers. The panel packs the rows; this places them.
// o = { items: [{ photoPath, label, cols, cellW_mm, cellH_mm, rotated }],
//       sheets: [{ name, rows: [{ item, count, y_mm }] }],
//       qrPaths: [paths], qrLabels: [ids], logoPath, outDir }
function idb_buildSheets(o) {
    try {
        var made = [];
        idb_px(function () {
            var DPI = 300, MM = DPI / 25.4;
            var SW = Math.ceil(130 * MM), SH = Math.ceil(180 * MM);
            var footerY = SH - 15 * MM;
            var opened = [];
            try {
                // One smart object per photo, sized (and turned) to its cell.
                var sos = [];
                for (var i = 0; i < o.items.length; i++) {
                    var it = o.items[i];
                    // Open a private copy: the photo's own file may still be open for editing.
                    var src = new File(it.photoPath);
                    var ext = /\.[^.\/]+$/.exec(src.name);
                    var tmpf = new File(Folder.temp + '/idb_sheet_' + i + '_' + new Date().getTime() + (ext ? ext[0] : '.psd'));
                    if (!src.copy(tmpf)) tmpf = src;
                    var d = app.open(tmpf);
                    opened.push(d);
                    if (d.mode !== DocumentMode.RGB) d.changeMode(ChangeMode.RGB);
                    var so = idb_toSmartObject(d);
                    so.name = it.label;
                    if (it.rotated) so.rotate(-90, AnchorPosition.MIDDLECENTER);
                    var b = so.bounds;
                    var bw = b[2].as('px') - b[0].as('px'), bh = b[3].as('px') - b[1].as('px');
                    var tw = Math.round(it.cellW_mm * MM), th = Math.round(it.cellH_mm * MM);
                    if (Math.abs(bw - tw) > 1 || Math.abs(bh - th) > 1) so.resize(tw / bw * 100, th / bh * 100, AnchorPosition.MIDDLECENTER);
                    sos.push({ doc: d, layer: so });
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
                    qrs.push({ doc: qd, label: (o.qrLabels && o.qrLabels[q]) || '' });
                }

                for (var s = 0; s < o.sheets.length; s++) {
                    var sh = o.sheets[s];
                    var sheet = app.documents.add(UnitValue(SW, 'px'), UnitValue(SH, 'px'), DPI, sh.name,
                        NewDocumentMode.RGB, DocumentFill.WHITE);
                    var groups = {};
                    var firstOnSheet = {};
                    var placed = 0;
                    var cutLayer = null;
                    var cuts = [];

                    for (var r = 0; r < sh.rows.length; r++) {
                        var row = sh.rows[r];
                        var item = o.items[row.item];
                        var cw = item.cellW_mm * MM, ch = item.cellH_mm * MM;
                        var startX = (SW - item.cols * cw) / 2;
                        var y = row.y_mm * MM;
                        if (!groups[row.item]) {
                            app.activeDocument = sheet;
                            groups[row.item] = sheet.layerSets.add();
                            groups[row.item].name = 'Anh ' + item.label;
                        }
                        for (var c = 0; c < row.count; c++) {
                            var x = startX + c * cw;
                            var lay;
                            if (!firstOnSheet[row.item]) {
                                app.activeDocument = sos[row.item].doc;
                                lay = sos[row.item].layer.duplicate(sheet, ElementPlacement.PLACEATBEGINNING);
                                app.activeDocument = sheet;
                                firstOnSheet[row.item] = lay;
                            } else {
                                app.activeDocument = sheet;
                                lay = firstOnSheet[row.item].duplicate(); // same smart object contents
                            }
                            lay.move(groups[row.item], ElementPlacement.INSIDE);
                            lay.name = item.label + ' #' + (placed + 1);
                            idb_moveTo(lay, x, y);
                            cuts.push([Math.round(x), Math.round(y), Math.round(cw), Math.round(ch)]);
                            placed++;
                        }
                    }

                    app.activeDocument = sheet;
                    cutLayer = sheet.artLayers.add();
                    cutLayer.name = 'Duong cat';
                    for (var k = 0; k < cuts.length; k++) idb_strokeOn(sheet, cutLayer, cuts[k][0], cuts[k][1], cuts[k][2], cuts[k][3], '#d1d5db', 2);

                    // Footer: rule, logo left, QR codes right (first photo leftmost).
                    var footer = sheet.layerSets.add();
                    footer.name = 'Chan trang';
                    var rule = sheet.artLayers.add();
                    rule.name = 'Duong ke';
                    rule.move(footer, ElementPlacement.INSIDE);
                    sheet.activeLayer = rule;
                    idb_selectRect(sheet, { left: 0, top: Math.round(footerY), right: SW, bottom: Math.round(footerY) + 2 });
                    var black = new SolidColor();
                    black.rgb.red = 0; black.rgb.green = 0; black.rgb.blue = 0;
                    sheet.selection.fill(black);
                    sheet.selection.deselect();
                    if (logo) {
                        var ll = idb_placeLayer(logo, sheet, 5 * MM, footerY + 2.5 * MM);
                        ll.name = 'Logo';
                        ll.move(footer, ElementPlacement.INSIDE);
                    }
                    for (var z = 0; z < qrs.length; z++) {
                        var ql = idb_placeLayer(qrs[z].doc, sheet, SW - 17 * MM - (qrs.length - 1 - z) * 14 * MM, footerY + 1.5 * MM);
                        ql.name = 'QR ' + qrs[z].label;
                        ql.move(footer, ElementPlacement.INSIDE);
                    }

                    app.activeDocument = sheet;
                    var saved = '';
                    if (o.outDir) {
                        var po = new PhotoshopSaveOptions();
                        po.layers = true;
                        po.embedColorProfile = true;
                        sheet.saveAs(new File(o.outDir + '/' + sh.name + '.psd'), po, true, Extension.LOWERCASE);
                        var jo = new JPEGSaveOptions();
                        jo.quality = 12;
                        jo.embedColorProfile = true;
                        var jf = new File(o.outDir + '/' + sh.name + '.jpg');
                        sheet.saveAs(jf, jo, true, Extension.LOWERCASE);
                        saved = jf.fsName;
                    }
                    made.push({ name: sh.name, count: placed, saved: saved });
                }
            } finally {
                for (var m = 0; m < opened.length; m++) {
                    try { opened[m].close(SaveOptions.DONOTSAVECHANGES); } catch (e) { }
                }
            }
            for (var n = 0; n < app.documents.length; n++) {
                if (made.length && app.documents[n].name === made[0].name) { app.activeDocument = app.documents[n]; break; }
            }
        });
        return idb_json({ ok: true, sheets: made });
    } catch (e) { return idb_err(e); }
}

// Photoshop's Print dialog for the active document: choose the printer there.
// Before the panel presses Ctrl+P: nothing modal, the image (not a mask) targeted, screen up to date.
function idb_prepPrint() {
    try {
        if (!app.documents.length) return 'ERR:NO_DOC';
        try { app.activeDocument.selection.deselect(); } catch (e) { }
        idb_targetComposite();
        try { app.refresh(); } catch (e) { }
        return idb_json({ ok: true, name: app.activeDocument.name });
    } catch (e) { return idb_err(e); }
}

function idb_print() {
    try {
        if (!app.documents.length) return 'ERR:NO_DOC';
        // Same as File > Print... (Ctrl+P), opened as the menu command. When Photoshop reports
        // the menu item as unavailable (right after building the sheet), report it quietly so the
        // panel can retry: never fall back to a dialog-mode Print event, which pops up errors.
        idb_targetComposite();
        try { app.refresh(); } catch (eR) { }
        try {
            app.runMenuItem(charIDToTypeID('Prnt'));
        } catch (e) {
            var msg = String(e);
            if (msg.indexOf('cancel') >= 0 || e.number === 8007) return idb_json({ ok: true, cancelled: true });
            return idb_json({ ok: false, error: msg });
        }
        return idb_json({ ok: true });
    } catch (e) { return idb_err(e); }
}
