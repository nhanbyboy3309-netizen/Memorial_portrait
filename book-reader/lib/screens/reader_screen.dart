import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../app.dart';
import '../models/annotation.dart';
import '../models/book.dart';
import '../widgets/annotation_dialogs.dart';
import 'pdf_reader.dart';
import 'text_reader.dart';

/// Mở sách để đọc. Nếu file chưa có trên máy thì tải từ Google Drive về trước.
/// [section] = nhảy tới trang/đoạn cụ thể (vd. khi bấm vào một ghi chú).
Future<void> openBook(BuildContext context, Book book, {int? section}) async {
  final s = AppScope.of(context);
  final messenger = ScaffoldMessenger.of(context);
  final navigator = Navigator.of(context);
  if (!s.store.hasLocalFile(book)) {
    if (book.driveFileId == null) {
      messenger.showSnackBar(
        const SnackBar(content: Text('File sách chưa có trên máy này. Hãy đồng bộ trên máy đã thêm sách trước.')),
      );
      return;
    }
    if (!s.auth.isSignedIn) {
      messenger.showSnackBar(const SnackBar(content: Text('Đăng nhập Google để tải sách từ Drive về.')));
      return;
    }
    messenger.showSnackBar(SnackBar(content: Text('Đang tải "${book.title}" từ Google Drive…')));
    try {
      await s.sync.downloadBook(book);
    } catch (e) {
      messenger.showSnackBar(SnackBar(content: Text('Không tải được sách: $e')));
      return;
    }
    messenger.hideCurrentSnackBar();
  }
  s.store.markOpened(book);
  await navigator.push(
    MaterialPageRoute<void>(
      builder: (_) =>
          book.isPdf ? PdfReaderScreen(book: book, jumpTo: section) : TextReaderScreen(book: book, jumpTo: section),
    ),
  );
}

class TocItem {
  const TocItem(this.title, this.target, {this.level = 0});
  final String title;
  final int target;
  final int level;
}

/// Bảng điều hướng trong sách: Mục lục / Đánh dấu trang / Bôi dòng & ghi chú.
Future<void> showReaderNavigator(
  BuildContext context, {
  required Book book,
  required List<TocItem> toc,
  required String Function(int section) sectionLabel,
  required void Function(int section) onJump,
  int initialTab = 0,
  int? currentSection,
}) {
  final store = AppScope.of(context).store;
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    builder: (sheet) => DraggableScrollableSheet(
      expand: false,
      initialChildSize: 0.75,
      maxChildSize: 0.95,
      builder: (context, scroll) => DefaultTabController(
        length: 3,
        initialIndex: initialTab,
        child: ListenableBuilder(
          listenable: store,
          builder: (context, _) {
            final anns = store.annotationsFor(book.id);
            final marks = anns.where((a) => a.kind == AnnotationKind.bookmark).toList();
            final notes = anns.where((a) => a.kind != AnnotationKind.bookmark).toList();
            void jump(int section) {
              Navigator.pop(sheet);
              onJump(section);
            }

            return Column(
              children: [
                TabBar(
                  tabs: [
                    const Tab(text: 'Mục lục'),
                    Tab(text: 'Đánh dấu (${marks.length})'),
                    Tab(text: 'Ghi chú (${notes.length})'),
                  ],
                ),
                Expanded(
                  child: TabBarView(
                    children: [
                      toc.isEmpty
                          ? const _EmptyTab('Sách không có mục lục.')
                          : ListView.builder(
                              controller: scroll,
                              itemCount: toc.length,
                              itemBuilder: (context, i) {
                                final t = toc[i];
                                final active =
                                    currentSection != null &&
                                    t.target <= currentSection &&
                                    (i == toc.length - 1 || toc[i + 1].target > currentSection);
                                return ListTile(
                                  dense: true,
                                  selected: active,
                                  contentPadding: EdgeInsets.only(left: 16.0 + t.level * 16, right: 16),
                                  title: Text(t.title, maxLines: 2, overflow: TextOverflow.ellipsis),
                                  trailing: Text(sectionLabel(t.target), style: Theme.of(context).textTheme.labelSmall),
                                  onTap: () => jump(t.target),
                                );
                              },
                            ),
                      marks.isEmpty
                          ? const _EmptyTab('Chưa có đánh dấu trang.\nBấm biểu tượng 🔖 khi đọc để đánh dấu.')
                          : ListView(
                              controller: scroll,
                              children: [
                                for (final a in marks)
                                  ListTile(
                                    leading: const Icon(Icons.bookmark, color: Colors.redAccent),
                                    title: Text(
                                      a.text.isEmpty ? sectionLabel(a.section) : a.text,
                                      maxLines: 2,
                                      overflow: TextOverflow.ellipsis,
                                    ),
                                    subtitle: Text(sectionLabel(a.section)),
                                    onTap: () => jump(a.section),
                                    trailing: IconButton(
                                      tooltip: 'Xoá',
                                      icon: const Icon(Icons.delete_outline),
                                      onPressed: () => store.deleteAnnotation(a),
                                    ),
                                  ),
                              ],
                            ),
                      notes.isEmpty
                          ? const _EmptyTab(
                              'Chưa có ghi chú.\nChọn (bôi đen) một đoạn chữ rồi bấm "Bôi dòng" hoặc "Ghi chú".',
                            )
                          : ListView(
                              controller: scroll,
                              children: [
                                for (final a in notes)
                                  AnnotationTile(
                                    annotation: a,
                                    location: sectionLabel(a.section),
                                    onTap: () => jump(a.section),
                                  ),
                              ],
                            ),
                    ],
                  ),
                ),
              ],
            );
          },
        ),
      ),
    ),
  );
}

class _EmptyTab extends StatelessWidget {
  const _EmptyTab(this.text);
  final String text;
  @override
  Widget build(BuildContext context) => Center(
    child: Padding(
      padding: const EdgeInsets.all(24),
      child: Text(text, textAlign: TextAlign.center),
    ),
  );
}

/// Một dòng ghi chú / bôi dòng trong danh sách.
class AnnotationTile extends StatelessWidget {
  const AnnotationTile({
    super.key,
    required this.annotation,
    required this.location,
    required this.onTap,
    this.bookTitle,
  });
  final Annotation annotation;
  final String location;
  final String? bookTitle;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final a = annotation;
    final theme = Theme.of(context);
    return InkWell(
      onTap: onTap,
      onLongPress: () => showAnnotationActions(context, a),
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 10, 4, 10),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Container(
              width: 4,
              height: 44,
              decoration: BoxDecoration(color: Color(a.color), borderRadius: BorderRadius.circular(2)),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  if (a.text.isNotEmpty)
                    Text(
                      a.text,
                      maxLines: 4,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(fontStyle: FontStyle.italic),
                    ),
                  if (a.note.isNotEmpty) ...[
                    const SizedBox(height: 4),
                    Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Icon(Icons.sticky_note_2_outlined, size: 16, color: theme.colorScheme.primary),
                        const SizedBox(width: 4),
                        Expanded(child: Text(a.note, style: theme.textTheme.bodyMedium)),
                      ],
                    ),
                  ],
                  const SizedBox(height: 4),
                  Text(
                    [?bookTitle, location, _date(a.updatedAt)].join(' · '),
                    style: theme.textTheme.labelSmall?.copyWith(color: theme.colorScheme.outline),
                  ),
                ],
              ),
            ),
            IconButton(
              tooltip: 'Tuỳ chọn',
              icon: const Icon(Icons.more_vert),
              onPressed: () => showAnnotationActions(context, a),
            ),
          ],
        ),
      ),
    );
  }
}

String _date(int ms) {
  final d = DateTime.fromMillisecondsSinceEpoch(ms);
  String two(int v) => v.toString().padLeft(2, '0');
  return '${two(d.day)}/${two(d.month)}/${d.year}';
}

/// Bảng thao tác với một đoạn bôi dòng / ghi chú.
Future<void> showAnnotationActions(BuildContext context, Annotation a) {
  final store = AppScope.of(context).store;
  return showModalBottomSheet<void>(
    context: context,
    showDragHandle: true,
    builder: (sheet) => SafeArea(
      child: StatefulBuilder(
        builder: (sheet, setState) => Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (a.text.isNotEmpty)
              Padding(
                padding: const EdgeInsets.fromLTRB(20, 0, 20, 8),
                child: Text(
                  a.text,
                  maxLines: 5,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontStyle: FontStyle.italic),
                ),
              ),
            if (a.note.isNotEmpty)
              Padding(padding: const EdgeInsets.fromLTRB(20, 0, 20, 8), child: Text('Ghi chú: ${a.note}')),
            if (a.kind == AnnotationKind.highlight)
              Padding(
                padding: const EdgeInsets.fromLTRB(20, 4, 20, 8),
                child: ColorRow(
                  selected: a.color,
                  onSelected: (c) {
                    store.updateAnnotation(a, (x) => x.color = c);
                    setState(() {});
                  },
                ),
              ),
            ListTile(
              leading: const Icon(Icons.edit_note),
              title: Text(a.note.isEmpty ? 'Thêm ghi chú' : 'Sửa ghi chú'),
              onTap: () async {
                Navigator.pop(sheet);
                final r = await showNoteDialog(
                  context,
                  quote: a.text,
                  initialNote: a.note,
                  initialColor: a.color,
                  showColors: a.kind != AnnotationKind.bookmark,
                );
                if (r != null) {
                  store.updateAnnotation(a, (x) {
                    x.note = r.note;
                    x.color = r.color;
                  });
                }
              },
            ),
            if (a.text.isNotEmpty)
              ListTile(
                leading: const Icon(Icons.copy),
                title: const Text('Sao chép'),
                onTap: () {
                  Clipboard.setData(ClipboardData(text: a.note.isEmpty ? a.text : '${a.text}\n\nGhi chú: ${a.note}'));
                  Navigator.pop(sheet);
                },
              ),
            ListTile(
              leading: Icon(Icons.delete_outline, color: Theme.of(sheet).colorScheme.error),
              title: Text('Xoá', style: TextStyle(color: Theme.of(sheet).colorScheme.error)),
              onTap: () {
                store.deleteAnnotation(a);
                Navigator.pop(sheet);
              },
            ),
          ],
        ),
      ),
    ),
  );
}
