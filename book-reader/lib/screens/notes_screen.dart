import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../app.dart';
import '../models/annotation.dart';
import '../widgets/sync_button.dart';
import 'reader_screen.dart';

/// Tất cả bôi dòng, ghi chú và đánh dấu trang của mọi cuốn sách.
class NotesScreen extends StatefulWidget {
  const NotesScreen({super.key});

  @override
  State<NotesScreen> createState() => _NotesScreenState();
}

class _NotesScreenState extends State<NotesScreen> {
  final _search = TextEditingController();
  AnnotationKind? _kind;

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  String _location(Annotation a) {
    final b = AppScope.of(context).store.book(a.bookId);
    if (b == null) return '';
    if (b.isPdf) return 'Trang ${a.section}';
    if (b.totalUnits <= 1) return '';
    return '${(a.section * 100 / (b.totalUnits - 1)).round()}%';
  }

  void _export(List<Annotation> list) {
    final store = AppScope.of(context).store;
    final buf = StringBuffer();
    String? lastBook;
    for (final a in list) {
      final b = store.book(a.bookId)!;
      if (b.id != lastBook) {
        buf.writeln('\n# ${b.title}${b.author.isNotEmpty ? ' — ${b.author}' : ''}\n');
        lastBook = b.id;
      }
      final loc = _location(a);
      if (a.text.isNotEmpty) buf.writeln('> ${a.text}');
      if (a.note.isNotEmpty) buf.writeln('Ghi chú: ${a.note}');
      if (loc.isNotEmpty) buf.writeln('($loc)');
      buf.writeln();
    }
    Clipboard.setData(ClipboardData(text: buf.toString().trim()));
    ScaffoldMessenger.of(context)
        .showSnackBar(SnackBar(content: Text('Đã sao chép ${list.length} mục vào bộ nhớ tạm.')));
  }

  @override
  Widget build(BuildContext context) {
    final store = AppScope.of(context).store;
    return ListenableBuilder(
      listenable: store,
      builder: (context, _) {
        final q = _search.text.trim().toLowerCase();
        final list =
            store.allAnnotations.where((a) {
              if (_kind != null && a.kind != _kind) return false;
              if (q.isEmpty) return true;
              final b = store.book(a.bookId);
              return a.text.toLowerCase().contains(q) ||
                  a.note.toLowerCase().contains(q) ||
                  (b?.title.toLowerCase().contains(q) ?? false);
            }).toList()..sort((a, b) {
              final c = (store.book(a.bookId)?.title ?? '').compareTo(store.book(b.bookId)?.title ?? '');
              if (c != 0) return c;
              final s = a.section.compareTo(b.section);
              return s != 0 ? s : (a.start ?? 0).compareTo(b.start ?? 0);
            });
        return Scaffold(
          appBar: AppBar(
            title: const Text('Ghi chú'),
            actions: [
              IconButton(
                tooltip: 'Sao chép tất cả (Markdown)',
                icon: const Icon(Icons.ios_share),
                onPressed: list.isEmpty ? null : () => _export(list),
              ),
              const SyncButton(),
            ],
          ),
          body: Column(
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(12, 4, 12, 0),
                child: SearchBar(
                  controller: _search,
                  hintText: 'Tìm trong ghi chú…',
                  leading: const Icon(Icons.search),
                  elevation: const WidgetStatePropertyAll(0),
                  onChanged: (_) => setState(() {}),
                ),
              ),
              SizedBox(
                height: 52,
                child: ListView(
                  scrollDirection: Axis.horizontal,
                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                  children: [
                    for (final (k, label) in [
                      (null, 'Tất cả'),
                      (AnnotationKind.highlight, 'Bôi dòng'),
                      (AnnotationKind.note, 'Ghi chú'),
                      (AnnotationKind.bookmark, 'Đánh dấu trang'),
                    ])
                      Padding(
                        padding: const EdgeInsets.only(right: 6),
                        child: ChoiceChip(
                          label: Text(label),
                          selected: _kind == k,
                          onSelected: (_) => setState(() => _kind = k),
                        ),
                      ),
                  ],
                ),
              ),
              Expanded(
                child: list.isEmpty
                    ? const Center(
                        child: Padding(
                          padding: EdgeInsets.all(32),
                          child: Text(
                            'Chưa có ghi chú nào.\nKhi đọc, chọn (bôi đen) một đoạn chữ rồi bấm "Bôi dòng" hoặc "Ghi chú".',
                            textAlign: TextAlign.center,
                          ),
                        ),
                      )
                    : ListView.separated(
                        padding: const EdgeInsets.only(bottom: 24),
                        itemCount: list.length,
                        separatorBuilder: (_, _) => const Divider(height: 1, indent: 16),
                        itemBuilder: (context, i) {
                          final a = list[i];
                          final b = store.book(a.bookId)!;
                          final newBook = i == 0 || list[i - 1].bookId != a.bookId;
                          final tile = a.kind == AnnotationKind.bookmark
                              ? ListTile(
                                  leading: const Icon(Icons.bookmark, color: Colors.redAccent),
                                  title: Text(
                                    a.text.isEmpty ? _location(a) : a.text,
                                    maxLines: 2,
                                    overflow: TextOverflow.ellipsis,
                                  ),
                                  subtitle: Text(_location(a)),
                                  onTap: () => openBook(context, b, section: a.section),
                                  onLongPress: () => showAnnotationActions(context, a),
                                )
                              : AnnotationTile(
                                  annotation: a,
                                  location: _location(a),
                                  onTap: () => openBook(context, b, section: a.section),
                                );
                          if (!newBook) return tile;
                          return Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Padding(
                                padding: const EdgeInsets.fromLTRB(16, 16, 16, 4),
                                child: Text(
                                  b.title,
                                  style: Theme.of(context).textTheme.titleSmall
                                      ?.copyWith(color: Theme.of(context).colorScheme.primary),
                                ),
                              ),
                              tile,
                            ],
                          );
                        },
                      ),
              ),
            ],
          ),
        );
      },
    );
  }
}
