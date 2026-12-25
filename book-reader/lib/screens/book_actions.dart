import 'package:material_ui/material_ui.dart';

import '../app.dart';
import '../models/book.dart';
import '../widgets/annotation_dialogs.dart';
import '../widgets/book_cover.dart';
import 'library_screen.dart';
import 'reader_screen.dart';

/// Bảng thao tác khi nhấn giữ một cuốn sách.
Future<void> showBookActions(BuildContext context, Book book) {
  final s = AppScope.of(context);
  return showModalBottomSheet<void>(
    context: context,
    showDragHandle: true,
    isScrollControlled: true,
    builder: (sheet) {
      final notes = s.store.annotationsFor(book.id).length;
      return SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 0, 20, 12),
              child: Row(
                children: [
                  SizedBox(width: 54, child: BookCover(book: book)),
                  const SizedBox(width: 14),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          book.title,
                          style: Theme.of(sheet).textTheme.titleMedium,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                        ),
                        if (book.author.isNotEmpty) Text(book.author, style: Theme.of(sheet).textTheme.bodySmall),
                        const SizedBox(height: 4),
                        Text(
                          '${progressLabel(book)} · ${_size(book.fileSize)} · $notes ghi chú'
                          '${book.driveFileId != null ? ' · đã lưu trên Drive' : ''}',
                          style: Theme.of(sheet).textTheme.labelSmall,
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
            const Divider(height: 1),
            ListTile(
              leading: const Icon(Icons.menu_book),
              title: const Text('Đọc'),
              onTap: () {
                Navigator.pop(sheet);
                openBook(context, book);
              },
            ),
            ListTile(
              leading: const Icon(Icons.edit),
              title: const Text('Sửa thông tin / xếp kệ'),
              onTap: () {
                Navigator.pop(sheet);
                editBookInfo(context, book);
              },
            ),
            ListTile(
              leading: Icon(book.favorite ? Icons.favorite : Icons.favorite_border),
              title: Text(book.favorite ? 'Bỏ yêu thích' : 'Yêu thích'),
              onTap: () {
                s.store.updateBook(book, (b) => b.favorite = !b.favorite);
                Navigator.pop(sheet);
              },
            ),
            ListTile(
              leading: Icon(book.finished ? Icons.replay : Icons.done_all),
              title: Text(book.finished ? 'Đánh dấu chưa đọc xong' : 'Đánh dấu đã đọc xong'),
              onTap: () {
                s.store.setFinished(book, !book.finished);
                Navigator.pop(sheet);
              },
            ),
            if (s.store.hasLocalFile(book) && book.driveFileId != null)
              ListTile(
                leading: const Icon(Icons.cloud_queue),
                title: const Text('Xoá file khỏi máy (giữ trên Drive)'),
                subtitle: const Text('Giải phóng bộ nhớ, khi mở sẽ tải lại'),
                onTap: () async {
                  Navigator.pop(sheet);
                  await s.store.removeLocalFiles(book);
                  s.store.refresh();
                },
              ),
            ListTile(
              leading: Icon(Icons.delete_outline, color: Theme.of(sheet).colorScheme.error),
              title: Text('Xoá sách', style: TextStyle(color: Theme.of(sheet).colorScheme.error)),
              onTap: () async {
                Navigator.pop(sheet);
                final ok = await confirm(
                  context,
                  'Xoá sách?',
                  'Xoá "${book.title}" cùng $notes ghi chú/đánh dấu khỏi thư viện'
                      '${s.auth.isSignedIn ? ' trên mọi máy và trên Google Drive' : ''}.',
                );
                if (ok) await s.store.deleteBook(book);
              },
            ),
            const SizedBox(height: 8),
          ],
        ),
      );
    },
  );
}

String _size(int bytes) {
  if (bytes < 1024) return '$bytes B';
  if (bytes < 1024 * 1024) return '${(bytes / 1024).toStringAsFixed(0)} KB';
  return '${(bytes / 1024 / 1024).toStringAsFixed(1)} MB';
}

Future<void> editBookInfo(BuildContext context, Book book) async {
  final s = AppScope.of(context);
  final title = TextEditingController(text: book.title);
  final author = TextEditingController(text: book.author);
  final shelf = TextEditingController(text: book.collection);
  final shelves = s.store.collections;
  final ok = await showDialog<bool>(
    context: context,
    builder: (context) => AlertDialog(
      title: const Text('Thông tin sách'),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TextField(
              controller: title,
              decoration: const InputDecoration(labelText: 'Tên sách'),
            ),
            const SizedBox(height: 8),
            TextField(
              controller: author,
              decoration: const InputDecoration(labelText: 'Tác giả'),
            ),
            const SizedBox(height: 8),
            TextField(
              controller: shelf,
              decoration: const InputDecoration(labelText: 'Kệ sách', hintText: 'Ví dụ: Kinh tế, Tài liệu công ty…'),
            ),
            if (shelves.isNotEmpty) ...[
              const SizedBox(height: 8),
              Wrap(
                spacing: 6,
                children: [for (final c in shelves) ActionChip(label: Text(c), onPressed: () => shelf.text = c)],
              ),
            ],
          ],
        ),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Huỷ')),
        FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('Lưu')),
      ],
    ),
  );
  if (ok == true) {
    s.store.updateBook(book, (b) {
      b.title = title.text.trim().isEmpty ? b.title : title.text.trim();
      b.author = author.text.trim();
      b.collection = shelf.text.trim();
    });
  }
}
