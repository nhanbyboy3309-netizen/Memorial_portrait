// ID Booth (CEP) - ExtendScript side. Runs inside Photoshop.
// Every function returns a string: JSON on success, "ERR:<message>" on failure.
// Kept ASCII-only so ExtendScript reads it correctly whatever the file encoding.

function idb_json(v) {
    if (v === null || v === undefined) return 'null';
    var t = typeof v;
    if (t === 'number' || t === 'boolean') return String(v);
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

// Run fn with ruler units set to pixels, restoring the user's units afterwards.
function idb_px(fn) {
    var old = app.preferences.rulerUnits;
    app.preferences.rulerUnits = Units.PIXELS;
    try { return fn(); } finally { app.preferences.rulerUnits = old; }
}

function idb_ping() {
    return idb_json({ ok: true, version: app.version });
}

function idb_hasDoc() {
    return idb_json({ hasDoc: app.documents.length > 0 });
}

// List of action sets: [{ name, actions: [names] }]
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

// Largest rectangle of the given ratio, times scale, centred on (cx, cy), kept inside the image.
function idb_ratioRect(docW, docH, ratio, scale, cx, cy, maxW) {
    var w = Math.min(docW, maxW || docW);
    var h = w / ratio;
    if (h > docH) { h = docH; w = h * ratio; }
    w *= scale; h *= scale;
    var left = Math.min(Math.max(cx - w / 2, 0), docW - w);
    var top = Math.min(Math.max(cy - h / 2, 0), docH - h);
    return { left: left, top: top, right: left + w, bottom: top + h };
}

function idb_select(doc, r) {
    var l = Math.round(r.left), t = Math.round(r.top), rt = Math.round(r.right), b = Math.round(r.bottom);
    doc.selection.select([[l, t], [rt, t], [rt, b], [l, b]]);
    // Rectangular Marquee tool: dragging inside the selection moves the frame.
    try {
        var d = new ActionDescriptor();
        var ref = new ActionReference();
        ref.putClass(stringIDToTypeID('marqueeRectTool'));
        d.putReference(charIDToTypeID('null'), ref);
        executeAction(charIDToTypeID('slct'), d, DialogModes.NO);
    } catch (e) { /* tool switch is a convenience only */ }
}

function idb_placeFrame(doc, ratio, scale) {
    var W = doc.width.as('px'), H = doc.height.as('px');
    idb_select(doc, idb_ratioRect(W, H, ratio, scale, W / 2, H / 2));
}

// Open a photo and put a frame of the right ratio in the middle.
function idb_open(path, ratio, scale) {
    try {
        var f = new File(path);
        if (!f.exists) return 'ERR:File not found: ' + path;
        var oldDlg = app.displayDialogs;
        app.displayDialogs = DialogModes.NO;
        var doc;
        try { doc = app.open(f); } finally { app.displayDialogs = oldDlg; }
        idb_px(function () { idb_placeFrame(doc, ratio, scale); });
        return idb_json({ name: doc.name, width: doc.width.as('px'), height: doc.height.as('px') });
    } catch (e) { return idb_err(e); }
}

function idb_frame(ratio, scale) {
    try {
        if (!app.documents.length) return 'ERR:NO_DOC';
        var doc = app.activeDocument;
        idb_px(function () { idb_placeFrame(doc, ratio, scale); });
        return idb_json({ ok: true });
    } catch (e) { return idb_err(e); }
}

// Crop to the selection (corrected to the exact ratio), resize to w x h px at dpi, run the action.
function idb_process(ratio, w, h, dpi, actionSet, actionName) {
    try {
        if (!app.documents.length) return 'ERR:NO_DOC';
        var doc = app.activeDocument;
        idb_px(function () {
            var W = doc.width.as('px'), H = doc.height.as('px');
            var sel = null;
            try {
                var b = doc.selection.bounds;
                sel = { left: b[0].as('px'), top: b[1].as('px'), right: b[2].as('px'), bottom: b[3].as('px') };
            } catch (e) { sel = null; }
            var r;
            if (sel && sel.right > sel.left) {
                r = idb_ratioRect(W, H, ratio, 1,
                    (sel.left + sel.right) / 2, (sel.top + sel.bottom) / 2, sel.right - sel.left);
            } else {
                r = idb_ratioRect(W, H, ratio, 1, W / 2, H / 2);
            }
            doc.selection.deselect();
            doc.crop([UnitValue(Math.round(r.left), 'px'), UnitValue(Math.round(r.top), 'px'),
                UnitValue(Math.round(r.right), 'px'), UnitValue(Math.round(r.bottom), 'px')]);
            doc.resizeImage(UnitValue(w, 'px'), UnitValue(h, 'px'), dpi, ResampleMethod.BICUBIC);
        });
        var ran = '';
        if (actionSet && actionName) {
            app.doAction(actionName, actionSet);
            ran = actionName;
        }
        return idb_json({ ok: true, action: ran });
    } catch (e) { return idb_err(e); }
}

// Save a flattened 8-bit RGB JPEG copy of the active document to path.
function idb_exportJpeg(path, quality) {
    try {
        if (!app.documents.length) return 'ERR:NO_DOC';
        var src = app.activeDocument;
        var dup = src.duplicate('idbooth_export', true); // merged copy
        try {
            if (dup.bitsPerChannel !== BitsPerChannelType.EIGHT) dup.bitsPerChannel = BitsPerChannelType.EIGHT;
            if (dup.mode !== DocumentMode.RGB) dup.changeMode(ChangeMode.RGB);
            var opts = new JPEGSaveOptions();
            opts.quality = quality;
            opts.embedColorProfile = true;
            opts.formatOptions = FormatOptions.STANDARDBASELINE;
            opts.matte = MatteType.NONE;
            dup.saveAs(new File(path), opts, true, Extension.LOWERCASE);
        } finally {
            dup.close(SaveOptions.DONOTSAVECHANGES);
            app.activeDocument = src;
        }
        return idb_json({ ok: true, path: path });
    } catch (e) { return idb_err(e); }
}
