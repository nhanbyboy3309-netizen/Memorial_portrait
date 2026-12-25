import 'dart:async';

import 'package:flutter/gestures.dart';
import 'package:material_ui/material_ui.dart';
import 'package:scrollable_positioned_list/scrollable_positioned_list.dart';

import '../app.dart';
import '../models/annotation.dart';
import '../models/book.dart';
import '../services/library_store.dart';
import '../services/settings.dart';
import '../services/text_book.dart';
import '../widgets/annotation_dialogs.dart';
import 'reader_screen.dart';

/// Trình đọc sách chữ (EPUB, TXT, HTML) với cỡ chữ, màu nền tuỳ chỉnh.
class TextReaderScreen extends StatefulWidget {
  const TextReaderScreen({super.key, required this.book, this.jumpTo});
  final Book book;
  final int? jumpTo;

  @override
  State<TextReaderScreen> createState() => _TextReaderScreenState();
}

class _TextReaderScreenState extends State<TextReaderScreen> {
  final _scroll = ItemScrollController();
  final _positions = ItemPositionsListener.create();
  late LibraryStore _store;
  late AppSettings _settings;
  TextBook? _tb;
  Object? _error;
  bool _chrome = true;
  int _current = 0;
  int _lastVisible = 0;
  Timer? _saveTimer;
  Map<int, List<Annotation>> _byPara = const {};
  List<Annotation> _anns = const [];

  Book get book => widget.book;

  @override
  void initState() {
    super.initState();
    _current = widget.jumpTo ?? book.position;
    _positions.itemPositions.addListener(_onScroll);
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final s = AppScope.of(context);
    _store = s.store;
    _settings = s.settings;
    _store.removeListener(_onStore);
    _store.addListener(_onStore);
    _indexAnnotations();
    if (_tb == null && _error == null) _load();
  }

  Future<void> _load() async {
    try {
      final tb = await _store.loadTextBook(book);
      if (!mounted) return;
      setState(() {
        _tb = tb;
        _current = _current.clamp(0, tb.paragraphs.isEmpty ? 0 : tb.paragraphs.length - 1);
      });
    } catch (e) {
      if (mounted) setState(() => _error = e);
    }
  }

  void _onStore() {
    if (!mounted) return;
    setState(_indexAnnotations);
  }

  void _indexAnnotations() {
    _anns = _store.annotationsFor(book.id);
    final m = <int, List<Annotation>>{};
    for (final a in _anns) {
      if (a.kind == AnnotationKind.bookmark) continue;
      (m[a.section] ??= []).add(a);
    }
    _byPara = m;
  }

  void _onScroll() {
    final tb = _tb;
    if (tb == null || tb.paragraphs.isEmpty) return;
    final visible = _positions.itemPositions.value.where((p) => p.itemTrailingEdge > 0.02 && p.itemLeadingEdge < 0.98);
    if (visible.isEmpty) return;
    var first = visible.first;
    var last = visible.first.index;
    for (final p in visible) {
      if (p.index < first.index) first = p;
      if (p.index > last) last = p.index;
    }
    if (first.index != _current || last != _lastVisible) {
      setState(() {
        _current = first.index;
        _lastVisible = last;
      });
      _saveTimer?.cancel();
      _saveTimer = Timer(const Duration(milliseconds: 700), _savePosition);
    }
  }

  void _savePosition() {
    final tb = _tb;
    if (tb == null) return;
    final total = tb.paragraphs.length;
    final atEnd = _lastVisible >= total - 1;
    _store.savePosition(
      book,
      position: _current,
      total: total,
      progress: atEnd ? 1 : (total <= 1 ? 1 : _current / (total - 1)),
    );
  }

  @override
  void dispose() {
    _saveTimer?.cancel();
    if (_tb != null) _savePosition();
    _positions.itemPositions.removeListener(_onScroll);
    _store.removeListener(_onStore);
    super.dispose();
  }

  void _jump(int index) {
    final tb = _tb;
    if (tb == null || tb.paragraphs.isEmpty) return;
    _scroll.jumpTo(index: index.clamp(0, tb.paragraphs.length - 1));
  }

  // ------------------------------------------------------------- thao tác

  Annotation? get _bookmarkHere => _anns
      .where((a) => a.kind == AnnotationKind.bookmark && a.section >= _current && a.section <= _lastVisible)
      .firstOrNull;

  void _toggleBookmark() {
    final existing = _bookmarkHere;
    if (existing != null) {
      _store.deleteAnnotation(existing);
      return;
    }
    final tb = _tb!;
    final p = tb.paragraphs[_current].text;
    _store.addAnnotation(
      book: book,
      kind: AnnotationKind.bookmark,
      section: _current,
      text: p.length > 80 ? '${p.substring(0, 80)}…' : p,
    );
  }

  Future<void> _addNoteHere() async {
    final r = await showNoteDialog(context, title: 'Ghi chú tại đây');
    if (r == null || r.note.isEmpty) return;
    final p = _tb!.paragraphs[_current].text;
    _store.addAnnotation(
      book: book,
      kind: AnnotationKind.note,
      section: _current,
      text: p.length > 120 ? '${p.substring(0, 120)}…' : p,
      note: r.note,
      color: r.color,
    );
  }

  Future<void> _addHighlight(int para, TextSelection sel, {required bool withNote}) async {
    final text = _tb!.paragraphs[para].text;
    final start = sel.start.clamp(0, text.length);
    final end = sel.end.clamp(0, text.length);
    if (end <= start) return;
    final quote = text.substring(start, end).trim();
    var note = '';
    var color = Annotation.defaultColor;
    if (withNote) {
      final r = await showNoteDialog(context, quote: quote);
      if (r == null) return;
      note = r.note;
      color = r.color;
    }
    _store.addAnnotation(
      book: book,
      kind: AnnotationKind.highlight,
      section: para,
      start: start,
      end: end,
      text: quote,
      note: note,
      color: color,
    );
  }

  String _label(int para) {
    final tb = _tb;
    if (tb == null) return '';
    final pct = tb.paragraphs.length <= 1 ? 100 : (para * 100 / (tb.paragraphs.length - 1)).round();
    final ch = tb.chapterAt(para);
    return ch.isEmpty ? '$pct%' : '$pct% · ${ch.length > 28 ? '${ch.substring(0, 28)}…' : ch}';
  }

  void _openNavigator(int tab) {
    final tb = _tb;
    if (tb == null) return;
    showReaderNavigator(
      context,
      book: book,
      toc: [for (final t in tb.toc) TocItem(t.title, t.paragraph, level: t.level)],
      initialTab: tab,
      currentSection: _current,
      sectionLabel: (p) {
        final pct = tb.paragraphs.length <= 1 ? 100 : (p * 100 / (tb.paragraphs.length - 1)).round();
        return '$pct%';
      },
      onJump: _jump,
    );
  }

  void _showDisplaySettings() {
    showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      builder: (context) => ListenableBuilder(
        listenable: _settings,
        builder: (context, _) => SafeArea(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(20, 0, 20, 16),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('Cỡ chữ: ${_settings.fontSize.round()}'),
                Slider(
                  value: _settings.fontSize,
                  min: 12,
                  max: 34,
                  divisions: 22,
                  onChanged: (v) => _settings.fontSize = v,
                ),
                Text('Giãn dòng: ${_settings.lineHeight.toStringAsFixed(1)}'),
                Slider(
                  value: _settings.lineHeight,
                  min: 1.2,
                  max: 2.4,
                  divisions: 12,
                  onChanged: (v) => _settings.lineHeight = v,
                ),
                const SizedBox(height: 4),
                SegmentedButton<bool>(
                  segments: const [
                    ButtonSegment(value: true, label: Text('Chữ có chân')),
                    ButtonSegment(value: false, label: Text('Chữ không chân')),
                  ],
                  selected: {_settings.serif},
                  onSelectionChanged: (v) => _settings.serif = v.first,
                ),
                const SizedBox(height: 16),
                Wrap(
                  spacing: 10,
                  runSpacing: 10,
                  children: [
                    for (final t in ReaderTheme.values)
                      ChoiceChip(
                        label: Text(t.label, style: TextStyle(color: t.foreground)),
                        backgroundColor: t.background,
                        selectedColor: t.background,
                        selected: _settings.readerTheme == t,
                        onSelected: (_) => _settings.readerTheme = t,
                      ),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  // ------------------------------------------------------------- giao diện

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: _settings,
      builder: (context, _) {
        final theme = _settings.readerTheme;
        final tb = _tb;
        final marked = _bookmarkHere != null;
        final style = TextStyle(
          fontSize: _settings.fontSize,
          height: _settings.lineHeight,
          color: theme.foreground,
          fontFamily: _settings.serif ? 'serif' : null,
        );
        return Scaffold(
          backgroundColor: theme.background,
          appBar: _chrome
              ? AppBar(
                  backgroundColor: theme.background,
                  foregroundColor: theme.foreground,
                  title: Text(book.title, maxLines: 1, overflow: TextOverflow.ellipsis),
                  actions: [
                    IconButton(
                      tooltip: marked ? 'Bỏ đánh dấu trang' : 'Đánh dấu trang',
                      icon: Icon(
                        marked ? Icons.bookmark : Icons.bookmark_border,
                        color: marked ? Colors.redAccent : null,
                      ),
                      onPressed: tb == null ? null : _toggleBookmark,
                    ),
                    IconButton(
                      tooltip: 'Cỡ chữ & màu nền',
                      icon: const Icon(Icons.format_size),
                      onPressed: _showDisplaySettings,
                    ),
                    IconButton(
                      tooltip: 'Mục lục & ghi chú',
                      icon: const Icon(Icons.toc),
                      onPressed: tb == null ? null : () => _openNavigator(0),
                    ),
                  ],
                )
              : null,
          body: SafeArea(
            bottom: false,
            child: _error != null
                ? Center(
                    child: Padding(padding: const EdgeInsets.all(24), child: Text('Không mở được sách: $_error')),
                  )
                : tb == null
                ? const Center(child: CircularProgressIndicator())
                : tb.paragraphs.isEmpty
                ? const Center(child: Text('Sách không có nội dung chữ.'))
                : ScrollablePositionedList.builder(
                    itemScrollController: _scroll,
                    itemPositionsListener: _positions,
                    initialScrollIndex: _current.clamp(0, tb.paragraphs.length - 1),
                    padding: const EdgeInsets.fromLTRB(20, 12, 20, 80),
                    itemCount: tb.paragraphs.length,
                    itemBuilder: (context, i) => _ParagraphView(
                      key: ValueKey(i),
                      index: i,
                      paragraph: tb.paragraphs[i],
                      annotations: _byPara[i] ?? const [],
                      bookmarked: _anns.any((a) => a.kind == AnnotationKind.bookmark && a.section == i),
                      style: style,
                      theme: theme,
                      onToggleChrome: () => setState(() => _chrome = !_chrome),
                      onHighlight: (sel, withNote) => _addHighlight(i, sel, withNote: withNote),
                    ),
                  ),
          ),
          bottomNavigationBar: _chrome && tb != null && tb.paragraphs.isNotEmpty
              ? Material(
                  color: theme.background,
                  child: SafeArea(
                    child: Padding(
                      padding: const EdgeInsets.fromLTRB(12, 0, 4, 4),
                      child: Row(
                        children: [
                          Expanded(
                            child: Column(
                              mainAxisSize: MainAxisSize.min,
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                SliderTheme(
                                  data: SliderTheme.of(context).copyWith(trackHeight: 2),
                                  child: Slider(
                                    value: _current.toDouble().clamp(0, (tb.paragraphs.length - 1).toDouble()),
                                    max: (tb.paragraphs.length - 1).toDouble().clamp(1, double.infinity),
                                    onChanged: (v) => setState(() => _current = v.round()),
                                    onChangeEnd: (v) => _jump(v.round()),
                                  ),
                                ),
                                Padding(
                                  padding: const EdgeInsets.only(left: 12),
                                  child: Text(
                                    _label(_current),
                                    style: TextStyle(color: theme.foreground.withValues(alpha: 0.7), fontSize: 12),
                                  ),
                                ),
                              ],
                            ),
                          ),
                          IconButton(
                            tooltip: 'Ghi chú tại đây',
                            color: theme.foreground,
                            icon: const Icon(Icons.note_add_outlined),
                            onPressed: _addNoteHere,
                          ),
                          IconButton(
                            tooltip: 'Ghi chú trong sách',
                            color: theme.foreground,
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
                  ),
                )
              : null,
        );
      },
    );
  }
}

class _ParagraphView extends StatefulWidget {
  const _ParagraphView({
    super.key,
    required this.index,
    required this.paragraph,
    required this.annotations,
    required this.bookmarked,
    required this.style,
    required this.theme,
    required this.onToggleChrome,
    required this.onHighlight,
  });

  final int index;
  final TextParagraph paragraph;
  final List<Annotation> annotations;
  final bool bookmarked;
  final TextStyle style;
  final ReaderTheme theme;
  final VoidCallback onToggleChrome;
  final void Function(TextSelection selection, bool withNote) onHighlight;

  @override
  State<_ParagraphView> createState() => _ParagraphViewState();
}

class _ParagraphViewState extends State<_ParagraphView> {
  final List<TapGestureRecognizer> _recognizers = [];

  @override
  void dispose() {
    for (final r in _recognizers) {
      r.dispose();
    }
    super.dispose();
  }

  TextSpan _buildSpan(TextStyle base) {
    for (final r in _recognizers) {
      r.dispose();
    }
    _recognizers.clear();
    final text = widget.paragraph.text;
    final hl = widget.annotations.where((a) => a.hasRange).toList()..sort((a, b) => a.start!.compareTo(b.start!));
    if (hl.isEmpty) return TextSpan(text: text, style: base);
    final dark = widget.theme == ReaderTheme.dark;
    final children = <TextSpan>[];
    var pos = 0;
    for (final a in hl) {
      final s = a.start!.clamp(pos, text.length);
      final e = a.end!.clamp(s, text.length);
      if (s > pos) children.add(TextSpan(text: text.substring(pos, s)));
      if (e > s) {
        final rec = TapGestureRecognizer()..onTap = () => showAnnotationActions(context, a);
        _recognizers.add(rec);
        children.add(
          TextSpan(
            text: text.substring(s, e),
            recognizer: rec,
            style: TextStyle(
              backgroundColor: Color(a.color).withValues(alpha: dark ? 0.45 : 0.55),
              color: dark ? Colors.white : null,
              decoration: a.note.isNotEmpty ? TextDecoration.underline : null,
              decorationStyle: TextDecorationStyle.dotted,
              decorationThickness: 2,
            ),
          ),
        );
      }
      pos = e;
    }
    if (pos < text.length) children.add(TextSpan(text: text.substring(pos)));
    return TextSpan(style: base, children: children);
  }

  @override
  Widget build(BuildContext context) {
    final p = widget.paragraph;
    final base = p.heading == 0
        ? widget.style
        : widget.style.copyWith(
            fontSize:
                widget.style.fontSize! *
                (p.heading == 1
                    ? 1.5
                    : p.heading == 2
                    ? 1.3
                    : 1.12),
            fontWeight: FontWeight.w700,
            height: 1.3,
          );
    final notes = widget.annotations.where((a) => !a.hasRange && a.kind == AnnotationKind.note).toList();
    final selectable = SelectableText.rich(
      _buildSpan(base),
      textAlign: p.heading == 0 ? TextAlign.justify : TextAlign.start,
      onTap: widget.onToggleChrome,
      contextMenuBuilder: (context, editable) {
        final sel = editable.textEditingValue.selection;
        final items = <ContextMenuButtonItem>[
          if (!sel.isCollapsed) ...[
            ContextMenuButtonItem(
              label: 'Bôi dòng',
              onPressed: () {
                editable.hideToolbar();
                widget.onHighlight(sel, false);
                editable.userUpdateTextEditingValue(
                  editable.textEditingValue.copyWith(selection: TextSelection.collapsed(offset: sel.end)),
                  SelectionChangedCause.toolbar,
                );
              },
            ),
            ContextMenuButtonItem(
              label: 'Ghi chú',
              onPressed: () {
                editable.hideToolbar();
                widget.onHighlight(sel, true);
              },
            ),
          ],
          ...editable.contextMenuButtonItems,
        ];
        return AdaptiveTextSelectionToolbar.buttonItems(anchors: editable.contextMenuAnchors, buttonItems: items);
      },
    );
    return Padding(
      padding: EdgeInsets.only(
        top: p.heading > 0 ? widget.style.fontSize! * 1.2 : 0,
        bottom: widget.style.fontSize! * 0.7,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (widget.bookmarked)
            Align(
              alignment: Alignment.centerRight,
              child: Icon(Icons.bookmark, color: Colors.redAccent, size: widget.style.fontSize),
            ),
          selectable,
          for (final n in notes)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Material(
                color: Color(n.color).withValues(alpha: 0.25),
                borderRadius: BorderRadius.circular(8),
                child: InkWell(
                  borderRadius: BorderRadius.circular(8),
                  onTap: () => showAnnotationActions(context, n),
                  child: Padding(
                    padding: const EdgeInsets.all(10),
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Icon(Icons.sticky_note_2_outlined, size: 18, color: widget.theme.foreground),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Text(
                            n.note,
                            style: TextStyle(color: widget.theme.foreground, fontSize: widget.style.fontSize! * 0.85),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }
}
