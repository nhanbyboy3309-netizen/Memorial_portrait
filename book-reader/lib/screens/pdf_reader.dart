import 'dart:async';
import 'dart:ui' as ui;

import 'package:material_ui/material_ui.dart';
import 'package:pdfrx/pdfrx.dart';

import '../app.dart';
import '../models/annotation.dart';
import '../models/book.dart';
import '../services/library_store.dart';
import '../widgets/annotation_dialogs.dart';
import 'reader_screen.dart';

/// Trình đọc PDF: lưu trang đang đọc, đánh dấu trang, bôi dòng, ghi chú.
class PdfReaderScreen extends StatefulWidget {
  const PdfReaderScreen({super.key, required this.book, this.jumpTo});
  final Book book;
  final int? jumpTo;

  @override
  State<PdfReaderScreen> createState() => _PdfReaderScreenState();
}

class _PdfReaderScreenState extends State<PdfReaderScreen> {
  final _controller = PdfViewerController();
  int _page = 1;
  int _pageCount = 0;
  bool _chrome = true;
  List<TocItem> _toc = const [];
  List<Annotation> _anns = const [];

  /// Chữ của từng trang (để vẽ vùng bôi dòng đúng vị trí).
  final Map<int, PdfPageText> _pageText = {};
  final Set<int> _loadingText = {};

  /// Vùng đã vẽ của từng đoạn bôi dòng (toạ độ tài liệu) để bấm vào sửa/xoá.
  final Map<String, List<Rect>> _hitRects = {};

  Book get book => widget.book;
  late LibraryStore _store;

  @override
  void initState() {
    super.initState();
    _page = widget.jumpTo ?? (book.position > 0 ? book.position : 1);
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _store = AppScope.of(context).store;
    _store.removeListener(_onStore);
    _store.addListener(_onStore);
    _anns = _store.annotationsFor(book.id);
  }

  void _onStore() {
    if (!mounted) return;
    setState(() => _anns = _store.annotationsFor(book.id));
    if (_controller.isReady) _controller.invalidate();
  }

  @override
  void dispose() {
    _store.removeListener(_onStore);
    super.dispose();
  }

  void _onReady(PdfDocument doc, PdfViewerController c) async {
    setState(() => _pageCount = doc.pages.length);
    final target = _page.clamp(1, doc.pages.length);
    if (target > 1) await c.goToPage(pageNumber: target, duration: Duration.zero);
    try {
      final outline = await doc.loadOutline();
      final items = <TocItem>[];
      void walk(List<PdfOutlineNode> nodes, int level) {
        for (final n in nodes) {
          final p = n.dest?.pageNumber;
          if (p != null) items.add(TocItem(n.title.trim(), p, level: level.clamp(0, 3)));
          walk(n.children, level + 1);
        }
      }

      walk(outline, 0);
      if (mounted) setState(() => _toc = items);
    } catch (_) {}
  }

  void _onPageChanged(int? n) {
    if (n == null || _pageCount == 0) return;
    setState(() => _page = n);
    AppScope.of(context).store
        .savePosition(book, position: n, total: _pageCount, progress: _pageCount <= 1 ? 1 : (n - 1) / (_pageCount - 1));
  }

  // ------------------------------------------------------------- vẽ bôi dòng

  void _paint(ui.Canvas canvas, Rect pageRect, PdfPage page) {
    final pn = page.pageNumber;
    final onPage = _anns.where((a) => a.section == pn).toList();
    if (onPage.isEmpty) return;

    final text = _pageText[pn];
    if (text == null && onPage.any((a) => a.hasRange)) {
      if (_loadingText.add(pn)) {
        page.loadStructuredText().then(
          (t) {
            _pageText[pn] = t;
            _loadingText.remove(pn);
            if (mounted) _controller.invalidate();
          },
          onError: (Object _) {
            _loadingText.remove(pn);
          },
        );
      }
    }

    for (final a in onPage) {
      if (a.kind == AnnotationKind.bookmark) {
        // Dải ruy-băng ở góc phải trên của trang.
        final w = pageRect.width * 0.05;
        final x = pageRect.right - w * 2;
        final path = Path()
          ..moveTo(x, pageRect.top)
          ..lineTo(x + w, pageRect.top)
          ..lineTo(x + w, pageRect.top + w * 2)
          ..lineTo(x + w / 2, pageRect.top + w * 1.5)
          ..lineTo(x, pageRect.top + w * 2)
          ..close();
        canvas.drawPath(path, Paint()..color = const Color(0xDDE53935));
        continue;
      }
      if (!a.hasRange || text == null) {
        if (a.kind == AnnotationKind.note && !a.hasRange) {
          final r = Rect.fromLTWH(pageRect.left + 6, pageRect.top + 6, 22, 22);
          canvas.drawRRect(RRect.fromRectAndRadius(r, const Radius.circular(4)), Paint()..color = Color(a.color));
          _hitRects[a.id] = [r];
        }
        continue;
      }
      final rects = _lineRects(text, a.start!, a.end!, page, pageRect);
      _hitRects[a.id] = rects;
      final paint = Paint()
        ..color = Color(a.color).withValues(alpha: 0.38)
        ..blendMode = BlendMode.multiply;
      for (final r in rects) {
        canvas.drawRect(r, paint);
      }
      if (a.note.isNotEmpty && rects.isNotEmpty) {
        final last = rects.last;
        final s = last.height * 0.7;
        canvas.drawCircle(
          Offset(last.right + s * 0.6, last.top + s * 0.4),
          s * 0.45,
          Paint()..color = Color(a.color).withValues(alpha: 1),
        );
      }
    }
  }

  /// Gộp khung từng ký tự thành khung từng dòng.
  List<Rect> _lineRects(PdfPageText text, int start, int end, PdfPage page, Rect pageRect) {
    final out = <Rect>[];
    final s = start.clamp(0, text.charRects.length);
    final e = end.clamp(0, text.charRects.length);
    Rect? cur;
    for (var i = s; i < e; i++) {
      final r = text.charRects[i].toRectInDocument(page: page, pageRect: pageRect);
      if (r.isEmpty) continue;
      if (cur != null && (r.center.dy - cur.center.dy).abs() < cur.height * 0.6 && r.left >= cur.left - 2) {
        cur = cur.expandToInclude(r);
      } else {
        if (cur != null) out.add(cur);
        cur = r;
      }
    }
    if (cur != null) out.add(cur);
    return out;
  }

  Annotation? _hit(Offset docPos) {
    for (final a in _anns) {
      final rects = _hitRects[a.id];
      if (rects == null) continue;
      if (rects.any((r) => r.inflate(3).contains(docPos))) return a;
    }
    return null;
  }

  // ------------------------------------------------------------- thao tác

  Future<void> _addFromSelection(PdfViewerContextMenuBuilderParams params, {required bool withNote}) async {
    final store = AppScope.of(context).store;
    final ranges = await params.textSelectionDelegate.getSelectedTextRanges();
    params.dismissContextMenu();
    if (ranges.isEmpty) return;
    final quote = ranges.map((r) => r.text).join(' ').replaceAll(RegExp(r'\s+'), ' ').trim();
    var note = '';
    var color = Annotation.defaultColor;
    if (withNote) {
      if (!mounted) return;
      final r = await showNoteDialog(context, quote: quote);
      if (r == null) return;
      note = r.note;
      color = r.color;
    }
    for (final r in ranges) {
      store.addAnnotation(
        book: book,
        kind: AnnotationKind.highlight,
        section: r.pageNumber,
        start: r.start,
        end: r.end,
        text: r.text.replaceAll(RegExp(r'\s+'), ' ').trim(),
        note: note,
        color: color,
      );
      note = ''; // chỉ gắn ghi chú vào đoạn đầu nếu chọn nhiều trang
    }
    await params.textSelectionDelegate.clearTextSelection();
  }

  Annotation? get _bookmarkHere =>
      _anns.where((a) => a.kind == AnnotationKind.bookmark && a.section == _page).firstOrNull;

  void _toggleBookmark() {
    final store = AppScope.of(context).store;
    final existing = _bookmarkHere;
    if (existing != null) {
      store.deleteAnnotation(existing);
    } else {
      store.addAnnotation(book: book, kind: AnnotationKind.bookmark, section: _page, text: 'Trang $_page');
    }
  }

  Future<void> _addPageNote() async {
    final r = await showNoteDialog(context, title: 'Ghi chú trang $_page');
    if (r == null || r.note.isEmpty || !mounted) return;
    AppScope.of(context).store.addAnnotation(
      book: book,
      kind: AnnotationKind.note,
      section: _page,
      text: 'Trang $_page',
      note: r.note,
      color: r.color,
    );
  }

  void _openNavigator(int tab) {
    showReaderNavigator(
      context,
      book: book,
      toc: _toc,
      initialTab: tab,
      currentSection: _page,
      sectionLabel: (p) => 'Tr. $p',
      onJump: (p) => _controller.goToPage(pageNumber: p),
    );
  }

  Future<void> _goToPageDialog() async {
    final ctrl = TextEditingController(text: '$_page');
    final v = await showDialog<int>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Đến trang'),
        content: TextField(
          controller: ctrl,
          autofocus: true,
          keyboardType: TextInputType.number,
          decoration: InputDecoration(suffixText: '/ $_pageCount'),
          onSubmitted: (s) => Navigator.pop(context, int.tryParse(s)),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context), child: const Text('Huỷ')),
          FilledButton(onPressed: () => Navigator.pop(context, int.tryParse(ctrl.text)), child: const Text('Đi')),
        ],
      ),
    );
    if (v != null) await _controller.goToPage(pageNumber: v.clamp(1, _pageCount));
  }

  @override
  Widget build(BuildContext context) {
    final store = AppScope.of(context).store;
    final scheme = Theme.of(context).colorScheme;
    final marked = _bookmarkHere != null;
    return Scaffold(
      appBar: _chrome
          ? AppBar(
              title: Text(book.title, maxLines: 1, overflow: TextOverflow.ellipsis),
              actions: [
                IconButton(
                  tooltip: marked ? 'Bỏ đánh dấu trang' : 'Đánh dấu trang',
                  icon: Icon(marked ? Icons.bookmark : Icons.bookmark_border, color: marked ? Colors.redAccent : null),
                  onPressed: _toggleBookmark,
                ),
                IconButton(
                  tooltip: 'Ghi chú cho trang này',
                  icon: const Icon(Icons.note_add_outlined),
                  onPressed: _addPageNote,
                ),
                IconButton(
                  tooltip: 'Mục lục & ghi chú',
                  icon: const Icon(Icons.toc),
                  onPressed: () => _openNavigator(0),
                ),
              ],
            )
          : null,
      body: Stack(
        children: [
          PdfViewer.file(
            store.fileFor(book).path,
            controller: _controller,
            params: PdfViewerParams(
              backgroundColor: scheme.surfaceContainerHighest,
              onViewerReady: _onReady,
              onPageChanged: _onPageChanged,
              pagePaintCallbacks: [_paint],
              textSelectionParams: const PdfTextSelectionParams(),
              customizeContextMenuItems: (params, items) {
                if (!params.textSelectionDelegate.hasSelectedText) return;
                items.insertAll(0, [
                  ContextMenuButtonItem(label: 'Bôi dòng', onPressed: () => _addFromSelection(params, withNote: false)),
                  ContextMenuButtonItem(label: 'Ghi chú', onPressed: () => _addFromSelection(params, withNote: true)),
                ]);
              },
              onGeneralTap: (context, controller, details) {
                if (details.type != PdfViewerGeneralTapType.tap) return false;
                final a = _hit(details.documentPosition);
                if (a != null) {
                  showAnnotationActions(context, a);
                  return true;
                }
                if (details.tapOn == PdfViewerPart.background || details.tapOn == PdfViewerPart.nonSelectedText) {
                  setState(() => _chrome = !_chrome);
                }
                return false;
              },
              viewerOverlayBuilder: (context, size, handleLinkTap) => [
                PdfViewerScrollThumb(
                  controller: _controller,
                  orientation: ScrollbarOrientation.right,
                  thumbSize: const Size(44, 26),
                  thumbBuilder: (context, thumbSize, pageNumber, controller) => Container(
                    decoration: BoxDecoration(color: Colors.black54, borderRadius: BorderRadius.circular(6)),
                    alignment: Alignment.center,
                    child: Text('${pageNumber ?? ''}', style: const TextStyle(color: Colors.white, fontSize: 12)),
                  ),
                ),
              ],
              loadingBannerBuilder: (context, bytesDownloaded, totalBytes) =>
                  const Center(child: CircularProgressIndicator()),
              errorBannerBuilder: (context, error, stackTrace, documentRef) => Center(
                child: Padding(padding: const EdgeInsets.all(24), child: Text('Không mở được PDF: $error')),
              ),
            ),
          ),
        ],
      ),
      bottomNavigationBar: _chrome && _pageCount > 0
          ? SafeArea(
              child: Container(
                height: 56,
                padding: const EdgeInsets.fromLTRB(8, 0, 8, 4),
                child: Row(
                  children: [
                    TextButton(onPressed: _goToPageDialog, child: Text('$_page / $_pageCount')),
                    Expanded(
                      child: Slider(
                        value: _page.clamp(1, _pageCount).toDouble(),
                        min: 1,
                        max: _pageCount.toDouble().clamp(1.0001, double.infinity),
                        onChanged: (v) => setState(() => _page = v.round()),
                        onChangeEnd: (v) => _controller.goToPage(pageNumber: v.round()),
                      ),
                    ),
                    IconButton(
                      tooltip: 'Ghi chú trong sách',
                      icon: Badge(
                        isLabelVisible: _anns.isNotEmpty,
                        label: Text('${_anns.length}'),
                        child: const Icon(Icons.edit_note),
                      ),
                      onPressed: () => _openNavigator(2),
                    ),
                  ],
                ),
              ),
            )
          : null,
    );
  }
}
