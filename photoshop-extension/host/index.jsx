/*
 * Memorial AI — ExtendScript side of the CEP extension (runs inside Photoshop).
 * Called from js/main.js with CSInterface-style evalScript. Every public function
 * takes one JSON-ish object literal and returns a JSON string ({ error } on failure).
 * Works with Photoshop CC 2019+ (tested target: Photoshop 2022 / v23).
 */

// ---------- tiny JSON serializer (ExtendScript has no JSON object) ----------
function mem__json(v) {
    if (v === null || v === undefined) return 'null';
    var t = typeof v;
    if (t === 'number') return isFinite(v) ? String(v) : 'null';
    if (t === 'boolean') return v ? 'true' : 'false';
    if (t === 'string') {
        return '"' + v.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r/g, '\\r')
            .replace(/\n/g, '\\n').replace(/\t/g, '\\t') + '"';
    }
    if (v instanceof Array) {
        var a = [];
        for (var i = 0; i < v.length; i++) a.push(mem__json(v[i]));
        return '[' + a.join(',') + ']';
    }
    var parts = [];
    for (var k in v) if (v.hasOwnProperty(k)) parts.push(mem__json(String(k)) + ':' + mem__json(v[k]));
    return '{' + parts.join(',') + '}';
}

function mem__run(fn) {
    var savedUnits = app.preferences.rulerUnits;
    var savedDialogs = app.displayDialogs;
    try {
        app.preferences.rulerUnits = Units.PIXELS;
        app.displayDialogs = DialogModes.NO;
        return mem__json(fn());
    } catch (e) {
        return mem__json({ error: String(e.message || e) + (e.line ? ' (dòng ' + e.line + ')' : '') });
    } finally {
        app.preferences.rulerUnits = savedUnits;
        app.displayDialogs = savedDialogs;
    }
}

// ---------- Action Manager helpers ----------
function mem__c(s) { return charIDToTypeID(s); }
function mem__s(s) { return stringIDToTypeID(s); }

function mem__activeDocId() {
    var ref = new ActionReference();
    ref.putProperty(mem__s('property'), mem__s('documentID'));
    ref.putEnumerated(mem__c('Dcmn'), mem__c('Ordn'), mem__c('Trgt'));
    return executeActionGet(ref).getInteger(mem__s('documentID'));
}

function mem__selectDoc(id) {
    if (app.documents.length && mem__activeDocId() === id) return app.activeDocument;
    var ref = new ActionReference();
    ref.putIdentifier(mem__c('Dcmn'), id);
    var d = new ActionDescriptor();
    d.putReference(mem__c('null'), ref);
    try { executeAction(mem__c('slct'), d, DialogModes.NO); } catch (e) { /* reported below */ }
    if (!app.documents.length || mem__activeDocId() !== id) throw new Error('Không tìm thấy tài liệu của phiên (có thể đã đóng).');
    return app.activeDocument;
}

function mem__activeLayerId() {
    var ref = new ActionReference();
    ref.putProperty(mem__s('property'), mem__s('layerID'));
    ref.putEnumerated(mem__c('Lyr '), mem__c('Ordn'), mem__c('Trgt'));
    return executeActionGet(ref).getInteger(mem__s('layerID'));
}

function mem__selectLayer(id) {
    var ref = new ActionReference();
    ref.putIdentifier(mem__c('Lyr '), id);
    var d = new ActionDescriptor();
    d.putReference(mem__c('null'), ref);
    d.putBoolean(mem__c('MkVs'), false);
    executeAction(mem__c('slct'), d, DialogModes.NO);
    return app.activeDocument.activeLayer;
}

function mem__selectedLayerCount() {
    var ref = new ActionReference();
    ref.putProperty(mem__s('property'), mem__s('targetLayers'));
    ref.putEnumerated(mem__c('Dcmn'), mem__c('Ordn'), mem__c('Trgt'));
    var desc = executeActionGet(ref);
    if (!desc.hasKey(mem__s('targetLayers'))) return 1; // only the Background layer is selected
    return desc.getList(mem__s('targetLayers')).count;
}

function mem__bounds(layer) {
    var b = layer.bounds;
    return { left: b[0].as('px'), top: b[1].as('px'), right: b[2].as('px'), bottom: b[3].as('px') };
}

// ---------- public API ----------

// State for the panel: active document and the single selected layer.
function mem_getState() {
    return mem__run(function () {
        if (!app.documents.length) return { hasDoc: false };
        var doc = app.activeDocument;
        var state = {
            hasDoc: true,
            docId: mem__activeDocId(),
            docName: doc.name,
            width: doc.width.as('px'),
            height: doc.height.as('px'),
            isRGB: doc.mode === DocumentMode.RGB,
            selectedCount: mem__selectedLayerCount()
        };
        if (state.selectedCount === 1) {
            var layer = doc.activeLayer;
            var b = mem__bounds(layer);
            state.layer = {
                id: mem__activeLayerId(),
                name: layer.name,
                isGroup: layer.typename === 'LayerSet',
                left: Math.max(0, Math.round(b.left)),
                top: Math.max(0, Math.round(b.top)),
                right: Math.min(state.width, Math.round(b.right)),
                bottom: Math.min(state.height, Math.round(b.bottom))
            };
        }
        return state;
    });
}

// IDs of all open documents, read by index without activating them.
function mem_listDocIds() {
    return mem__run(function () {
        var ids = [];
        for (var i = 1; i <= app.documents.length; i++) {
            var ref = new ActionReference();
            ref.putProperty(mem__s('property'), mem__s('documentID'));
            ref.putIndex(mem__c('Dcmn'), i);
            ids.push(executeActionGet(ref).getInteger(mem__s('documentID')));
        }
        return { ids: ids };
    });
}

// Old scans are often Grayscale/Indexed: the AI result (colourised) needs an RGB document.
function mem_ensureRGB(a) {
    return mem__run(function () {
        var doc = mem__selectDoc(a.docId);
        var converted = false;
        if (doc.mode !== DocumentMode.RGB) { doc.changeMode(ChangeMode.RGB); converted = true; }
        return { converted: converted };
    });
}

// Exports ONLY layer a.layerId: copied into a temporary document of the same canvas,
// trimmed to its pixels, flattened on white, long edge <= a.maxEdge, saved as PNG at a.path.
function mem_exportLayer(a) {
    return mem__run(function () {
        var doc = mem__selectDoc(a.docId);
        var layer = mem__selectLayer(a.layerId);
        var tmp = app.documents.add(doc.width, doc.height, doc.resolution, 'memorial_ai_tmp',
            NewDocumentMode.RGB, DocumentFill.TRANSPARENT);
        try {
            app.activeDocument = doc;
            var copy = layer.duplicate(tmp, ElementPlacement.PLACEATBEGINNING);
            app.activeDocument = tmp;
            copy.visible = true;
            if (copy.typename === 'ArtLayer' && !copy.isBackgroundLayer) copy.opacity = 100;
            try { tmp.trim(TrimType.TRANSPARENT, true, true, true, true); } catch (e) { /* nothing transparent to trim */ }
            tmp.flatten();
            if (tmp.bitsPerChannel !== BitsPerChannelType.EIGHT) tmp.bitsPerChannel = BitsPerChannelType.EIGHT;
            var w = tmp.width.as('px'), h = tmp.height.as('px');
            var scale = Math.min(1, a.maxEdge / Math.max(w, h));
            if (scale < 1) tmp.resizeImage(UnitValue(Math.round(w * scale), 'px'), UnitValue(Math.round(h * scale), 'px'), null, ResampleMethod.BICUBIC);
            var png = new PNGSaveOptions();
            png.interlaced = false;
            tmp.saveAs(new File(a.path), png, true, Extension.LOWERCASE);
            return { width: tmp.width.as('px'), height: tmp.height.as('px') };
        } finally {
            tmp.close(SaveOptions.DONOTSAVECHANGES);
            app.activeDocument = doc;
        }
    });
}

// Places the AI result (a.path) as a new layer right above layer a.layerId, fitted with the
// same proportions and centred into box a.left/top/right/bottom, rasterized, as ONE history step.
var mem__placeArgs = null, mem__placeResult = null;
function mem__placeInner() {
    var a = mem__placeArgs;
    var doc = app.activeDocument;
    var source = mem__selectLayer(a.layerId);

    var d = new ActionDescriptor();
    d.putPath(mem__c('null'), new File(a.path));
    d.putEnumerated(mem__c('FTcs'), mem__c('QCSt'), mem__c('Qcsa'));
    var off = new ActionDescriptor();
    off.putUnitDouble(mem__c('Hrzn'), mem__c('#Pxl'), 0);
    off.putUnitDouble(mem__c('Vrtc'), mem__c('#Pxl'), 0);
    d.putObject(mem__c('Ofst'), mem__c('Ofst'), off);
    executeAction(mem__c('Plc '), d, DialogModes.NO);

    var placed = doc.activeLayer;
    // The server marks the image corners with alpha 1/255, so these bounds are the whole image
    // even when the background is transparent.
    var b = mem__bounds(placed);
    var tw = a.right - a.left, th = a.bottom - a.top;
    var s = Math.min(tw / (b.right - b.left), th / (b.bottom - b.top)) * 100;
    placed.resize(s, s, AnchorPosition.MIDDLECENTER);
    b = mem__bounds(placed);
    placed.translate(
        UnitValue(Math.round((a.left + a.right) / 2 - (b.left + b.right) / 2), 'px'),
        UnitValue(Math.round((a.top + a.bottom) / 2 - (b.top + b.bottom) / 2), 'px'));
    placed.rasterize(RasterizeType.ENTIRELAYER);
    placed.name = a.label;
    if (a.hideSource) source.visible = false;
    doc.activeLayer = placed;
    mem__placeResult = { id: mem__activeLayerId(), name: placed.name };
}

function mem_placeResult(a) {
    return mem__run(function () {
        var doc = mem__selectDoc(a.docId);
        mem__placeArgs = a;
        mem__placeResult = null;
        doc.suspendHistory(a.label, 'mem__placeInner()');
        if (!mem__placeResult) throw new Error('Không thêm được layer kết quả.');
        return mem__placeResult;
    });
}

// "Tách nền bằng Action": Photoshop's own Select Subject on the layer, then a layer mask from the
// selection — applied (a.applyMask) so the background is really transparent, or kept to refine
// the edge. a.actionName/a.actionSet: run that recorded Action instead. a.duplicate: work on a
// copy of the layer named a.label (and hide the original if a.hideSource).
var mem__cutArgs = null, mem__cutResult = null, mem__cutError = null;
function mem__cutInner() {
    try {
        var a = mem__cutArgs;
        var doc = app.activeDocument;
        var layer = mem__selectLayer(a.layerId);
        if (layer.typename === 'LayerSet') throw new Error('Hãy chọn một layer ảnh (không phải nhóm layer).');
        if (a.duplicate) {
            var source = layer;
            layer = source.duplicate(source, ElementPlacement.PLACEBEFORE);
            doc.activeLayer = layer;
            layer.name = a.label;
            if (a.hideSource) source.visible = false;
        } else if (layer.isBackgroundLayer) {
            layer.isBackgroundLayer = false;
        }
        layer.visible = true;

        // The user's own recorded Action, run on the copy.
        if (a.actionName) {
            try { app.doAction(a.actionName, a.actionSet); } catch (eA) {
                throw new Error('Không chạy được Action "' + a.actionName + '" trong bộ "' + a.actionSet + '": ' + (eA.message || eA));
            }
            mem__cutResult = { id: mem__activeLayerId(), name: doc.activeLayer.name };
            return;
        }

        // Smart objects / text can't hold an applied mask: work on pixels.
        if (a.duplicate && layer.kind !== LayerKind.NORMAL) layer.rasterize(RasterizeType.ENTIRELAYER);

        // A layer can hold only one user mask: apply an existing one first (keeps the same look).
        var ref = new ActionReference();
        ref.putProperty(mem__s('property'), mem__s('hasUserMask'));
        ref.putIdentifier(mem__c('Lyr '), mem__activeLayerId());
        if (executeActionGet(ref).getBoolean(mem__s('hasUserMask'))) {
            var mr = new ActionReference();
            mr.putEnumerated(mem__c('Chnl'), mem__c('Chnl'), mem__c('Msk '));
            var md = new ActionDescriptor();
            md.putReference(mem__c('null'), mr);
            md.putBoolean(mem__c('Aply'), true);
            try { executeAction(mem__c('Dlt '), md, DialogModes.NO); } catch (e1) {
                throw new Error('Layer đã có mask và không áp dụng được (Smart Object?). Hãy Rasterize hoặc xoá mask rồi thử lại.');
            }
        }

        doc.selection.deselect();
        var sd = new ActionDescriptor();
        sd.putBoolean(mem__s('sampleAllLayers'), false);
        try { executeAction(mem__s('autoCutout'), sd, DialogModes.NO); } catch (e2) {
            throw new Error('Photoshop không chạy được "Select Subject": ' + (e2.message || e2));
        }
        var hasSelection = true;
        try { doc.selection.bounds; } catch (e3) { hasSelection = false; }
        if (!hasSelection) throw new Error('Photoshop không tìm thấy chủ thể trên layer này.');

        var nd = new ActionDescriptor();
        nd.putClass(mem__c('Nw  '), mem__c('Chnl'));
        var cr = new ActionReference();
        cr.putEnumerated(mem__c('Chnl'), mem__c('Chnl'), mem__c('Msk '));
        nd.putReference(mem__c('At  '), cr);
        nd.putEnumerated(mem__c('Usng'), mem__c('UsrM'), mem__c('RvlS'));
        executeAction(mem__c('Mk  '), nd, DialogModes.NO);
        doc.selection.deselect();
        if (a.applyMask) {
            // Apply the mask: the background pixels become really transparent.
            var ar = new ActionReference();
            ar.putEnumerated(mem__c('Chnl'), mem__c('Chnl'), mem__c('Msk '));
            var ad = new ActionDescriptor();
            ad.putReference(mem__c('null'), ar);
            ad.putBoolean(mem__c('Aply'), true);
            executeAction(mem__c('Dlt '), ad, DialogModes.NO);
        }
        mem__cutResult = { id: mem__activeLayerId(), name: layer.name };
    } catch (e) {
        mem__cutError = e;
    }
}

function mem_cutoutLayer(a) {
    return mem__run(function () {
        var doc = mem__selectDoc(a.docId);
        mem__cutArgs = a;
        mem__cutResult = null;
        mem__cutError = null;
        doc.suspendHistory(a.historyLabel || 'Memorial: tách nền', 'mem__cutInner()');
        if (mem__cutError) throw mem__cutError;
        if (!mem__cutResult) throw new Error('Không tách được nền.');
        return mem__cutResult;
    });
}

// Exports the whole document as currently visible (copy), long edge <= a.maxEdge, to a.path.
function mem_exportDocument(a) {
    return mem__run(function () {
        var doc = mem__selectDoc(a.docId);
        var copy = doc.duplicate('memorial_final', false);
        try {
            if (a.format === 'png') {
                try { copy.mergeVisibleLayers(); } catch (e) { /* single layer */ }
            } else {
                copy.flatten();
            }
            if (copy.mode !== DocumentMode.RGB) copy.changeMode(ChangeMode.RGB);
            if (copy.bitsPerChannel !== BitsPerChannelType.EIGHT) copy.bitsPerChannel = BitsPerChannelType.EIGHT;
            var w = copy.width.as('px'), h = copy.height.as('px');
            // maxEdge 0 = keep the document's exact pixel size (the layout is exported as designed).
            var scale = a.maxEdge ? Math.min(1, a.maxEdge / Math.max(w, h)) : 1;
            if (scale < 1) copy.resizeImage(UnitValue(Math.round(w * scale), 'px'), UnitValue(Math.round(h * scale), 'px'), null, ResampleMethod.BICUBIC);
            if (a.format === 'png') {
                var png = new PNGSaveOptions();
                png.interlaced = false;
                copy.saveAs(new File(a.path), png, true, Extension.LOWERCASE);
            } else {
                var jpg = new JPEGSaveOptions();
                jpg.quality = 11;
                jpg.embedColorProfile = true;
                jpg.matte = MatteType.WHITE;
                copy.saveAs(new File(a.path), jpg, true, Extension.LOWERCASE);
            }
            var folder = '';
            try { folder = doc.path.fsName; } catch (eP) { /* document never saved */ }
            return { width: copy.width.as('px'), height: copy.height.as('px'), resolution: copy.resolution, folder: folder };
        } finally {
            copy.close(SaveOptions.DONOTSAVECHANGES);
            app.activeDocument = doc;
        }
    });
}

// Saves a copy of the session document as PSD with every layer intact (the document itself is
// left untouched and keeps its own file name).
function mem_savePsdCopy(a) {
    return mem__run(function () {
        var doc = mem__selectDoc(a.docId);
        var opts = new PhotoshopSaveOptions();
        opts.layers = true;
        opts.embedColorProfile = true;
        opts.alphaChannels = true;
        opts.annotations = true;
        opts.spotColors = true;
        doc.saveAs(new File(a.path), opts, true, Extension.LOWERCASE);
        return { path: a.path };
    });
}

// Opens the Memorial print page (A4 PNG built by the panel) as a new document at 300 DPI
// (no resampling), so File › Print prints it at its real A4 size.
function mem_openPrintSheet(a) {
    return mem__run(function () {
        var doc = app.open(new File(a.path));
        if (Math.abs(doc.resolution - (a.dpi || 300)) > 0.01) {
            doc.resizeImage(undefined, undefined, a.dpi || 300, ResampleMethod.NONE);
        }
        return { name: doc.name, width: doc.width.as('px'), height: doc.height.as('px'), resolution: doc.resolution };
    });
}
