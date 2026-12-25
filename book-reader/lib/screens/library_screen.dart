import 'dart:io';

import 'package:file_picker/file_picker.dart';
import 'package:material_ui/material_ui.dart';
import 'package:path/path.dart' as p;

import '../app.dart';
import '../models/book.dart';
import '../services/library_store.dart';
import '../widgets/book_cover.dart';
import '../widgets/sync_button.dart';
import 'book_actions.dart';
import 'reader_screen.dart';

enum _Filter { all, reading, unread, finished, favorite }

class LibraryScreen extends StatefulWidget {
  const LibraryScreen({super.key});

  @override
  State<LibraryScreen> createState() => _LibraryScreenState();
}

class _LibraryScreenState extends State<LibraryScreen> {
  final _search = TextEditingController();
  bool _searching = false;
  _Filter _filter = _Filter.all;
  String? _collection;
  bool _importing = false;

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  Future<void> _import() async {
    final scope = AppScope.of(context);
    final messenger = ScaffoldMessenger.of(context);
    final picked = await FilePicker.pickFiles(dialogTitle: 'Chọn sách / tài liệu');
    if (picked.isEmpty) return;
    setState(() => _importing = true);
    var ok = 0;
    final errors = <String>[];
    for (final f in picked) {
      final ext = p.extension(f.name).toLowerCase().replaceFirst('.', '');
      if (!supportedExtensions.contains(ext)) {
        errors.add('${f.name}: chưa hỗ trợ định dạng này');
        continue;
      }
      try {
        String? path = f.path;
        File? temp;
        if (path == null) {
          temp = File(p.join(scope.store.cacheDir.path, 'import-${DateTime.now().microsecondsSinceEpoch}.$ext'));
          final sink = temp.openWrite();
          await sink.addStream(f.readAsByteStream());
          await sink.close();
          path = temp.path;
        }
        await scope.store.importFile(path, displayName: f.name);
        await temp?.delete();
        ok++;
      } catch (e) {
        errors.add('${f.name}: $e');
      }
    }
    if (!mounted) return;
    setState(() => _importing = false);
    messenger.showSnackBar(SnackBar(content: Text([if (ok > 0) 'Đã thêm $ok cuốn.', ...errors].join('\n'))));
  }

  List<Book> _visible() {
    final s = AppScope.of(context);
    final q = _search.text.trim().toLowerCase();
    var list = s.store.books.where((b) {
      if (_collection != null && b.collection != _collection) return false;
      switch (_filter) {
        case _Filter.reading:
          if (b.finished || b.lastReadAt == 0) return false;
        case _Filter.unread:
          if (b.lastReadAt != 0) return false;
        case _Filter.finished:
          if (!b.finished) return false;
        case _Filter.favorite:
          if (!b.favorite) return false;
        case _Filter.all:
      }
      if (q.isEmpty) return true;
      return b.title.toLowerCase().contains(q) || b.author.toLowerCase().contains(q);
    }).toList();
    switch (s.settings.librarySort) {
      case 'title':
        list.sort((a, b) => a.title.toLowerCase().compareTo(b.title.toLowerCase()));
      case 'added':
        list.sort((a, b) => b.addedAt.compareTo(a.addedAt));
      case 'author':
        list.sort((a, b) => a.author.toLowerCase().compareTo(b.author.toLowerCase()));
      default:
        list.sort(
          (a, b) =>
              (b.lastReadAt == 0 ? b.addedAt : b.lastReadAt).compareTo(a.lastReadAt == 0 ? a.addedAt : a.lastReadAt),
        );
    }
    return list;
  }

  @override
  Widget build(BuildContext context) {
    final s = AppScope.of(context);
    return ListenableBuilder(
      listenable: Listenable.merge([s.store, s.settings]),
      builder: (context, _) {
        final books = _visible();
        final collections = s.store.collections;
        final continueBook =
            (s.store.books.where((b) => b.lastReadAt > 0 && !b.finished).toList()
                  ..sort((a, b) => b.lastReadAt.compareTo(a.lastReadAt)))
                .firstOrNull;
        return Scaffold(
          appBar: AppBar(
            title: _searching
                ? TextField(
                    controller: _search,
                    autofocus: true,
                    decoration: const InputDecoration(hintText: 'Tìm tên sách, tác giả…', border: InputBorder.none),
                    onChanged: (_) => setState(() {}),
                  )
                : const Text('Thư viện'),
            actions: [
              IconButton(
                tooltip: _searching ? 'Đóng tìm kiếm' : 'Tìm kiếm',
                icon: Icon(_searching ? Icons.close : Icons.search),
                onPressed: () => setState(() {
                  _searching = !_searching;
                  if (!_searching) _search.clear();
                }),
              ),
              PopupMenuButton<String>(
                tooltip: 'Sắp xếp',
                icon: const Icon(Icons.sort),
                initialValue: s.settings.librarySort,
                onSelected: (v) => s.settings.librarySort = v,
                itemBuilder: (_) => const [
                  PopupMenuItem(value: 'recent', child: Text('Đọc gần đây')),
                  PopupMenuItem(value: 'added', child: Text('Mới thêm')),
                  PopupMenuItem(value: 'title', child: Text('Tên sách A–Z')),
                  PopupMenuItem(value: 'author', child: Text('Tác giả A–Z')),
                ],
              ),
              IconButton(
                tooltip: s.settings.libraryGrid ? 'Dạng danh sách' : 'Dạng lưới',
                icon: Icon(s.settings.libraryGrid ? Icons.view_list : Icons.grid_view),
                onPressed: () => s.settings.libraryGrid = !s.settings.libraryGrid,
              ),
              const SyncButton(),
            ],
          ),
          floatingActionButton: FloatingActionButton.extended(
            onPressed: _importing ? null : _import,
            icon: _importing
                ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2))
                : const Icon(Icons.add),
            label: Text(_importing ? 'Đang thêm…' : 'Thêm sách'),
          ),
          body: s.store.books.isEmpty
              ? _Empty(onImport: _import)
              : CustomScrollView(
                  slivers: [
                    if (continueBook != null && !_searching && _filter == _Filter.all && _collection == null)
                      SliverToBoxAdapter(child: _ContinueCard(book: continueBook)),
                    SliverToBoxAdapter(
                      child: SizedBox(
                        height: 52,
                        child: ListView(
                          scrollDirection: Axis.horizontal,
                          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                          children: [
                            for (final (f, label) in [
                              (_Filter.all, 'Tất cả'),
                              (_Filter.reading, 'Đang đọc'),
                              (_Filter.unread, 'Chưa đọc'),
                              (_Filter.finished, 'Đã đọc xong'),
                              (_Filter.favorite, 'Yêu thích'),
                            ])
                              Padding(
                                padding: const EdgeInsets.only(right: 6),
                                child: ChoiceChip(
                                  label: Text(label),
                                  selected: _filter == f,
                                  onSelected: (_) => setState(() => _filter = f),
                                ),
                              ),
                            for (final c in collections)
                              Padding(
                                padding: const EdgeInsets.only(right: 6),
                                child: FilterChip(
                                  avatar: const Icon(Icons.shelves, size: 16),
                                  label: Text(c),
                                  selected: _collection == c,
                                  onSelected: (v) => setState(() => _collection = v ? c : null),
                                ),
                              ),
                          ],
                        ),
                      ),
                    ),
                    if (books.isEmpty)
                      const SliverFillRemaining(
                        hasScrollBody: false,
                        child: Center(child: Text('Không có sách nào khớp.')),
                      )
                    else if (s.settings.libraryGrid)
                      SliverPadding(
                        padding: const EdgeInsets.fromLTRB(12, 4, 12, 96),
                        sliver: SliverGrid(
                          gridDelegate: const SliverGridDelegateWithMaxCrossAxisExtent(
                            maxCrossAxisExtent: 150,
                            mainAxisSpacing: 14,
                            crossAxisSpacing: 12,
                            childAspectRatio: 0.5,
                          ),
                          delegate: SliverChildBuilderDelegate(
                            (context, i) => _GridItem(book: books[i]),
                            childCount: books.length,
                          ),
                        ),
                      )
                    else
                      SliverPadding(
                        padding: const EdgeInsets.only(bottom: 96),
                        sliver: SliverList.builder(
                          itemCount: books.length,
                          itemBuilder: (context, i) => _ListItem(book: books[i]),
                        ),
                      ),
                  ],
                ),
        );
      },
    );
  }
}

String progressLabel(Book b) {
  if (b.finished) return 'Đã đọc xong';
  if (b.lastReadAt == 0) return 'Chưa đọc';
  final pct = (b.progress * 100).round();
  return b.isPdf && b.totalUnits > 0 ? 'Trang ${b.position}/${b.totalUnits} · $pct%' : '$pct%';
}

class _GridItem extends StatelessWidget {
  const _GridItem({required this.book});
  final Book book;

  @override
  Widget build(BuildContext context) {
    final sync = AppScope.of(context).sync;
    return InkWell(
      borderRadius: BorderRadius.circular(8),
      onTap: () => openBook(context, book),
      onLongPress: () => showBookActions(context, book),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(
            child: Align(
              alignment: Alignment.bottomCenter,
              child: Stack(
                children: [
                  Material(
                    elevation: 2,
                    borderRadius: BorderRadius.circular(6),
                    child: BookCover(book: book),
                  ),
                  if (book.favorite)
                    const Positioned(
                      right: 4,
                      bottom: 4,
                      child: Icon(Icons.favorite, color: Colors.redAccent, size: 18),
                    ),
                  ListenableBuilder(
                    listenable: sync,
                    builder: (_, _) {
                      final v = sync.downloads[book.id];
                      if (v == null) return const SizedBox.shrink();
                      return Positioned.fill(
                        child: Container(
                          color: Colors.black45,
                          alignment: Alignment.center,
                          child: CircularProgressIndicator(value: v > 0 ? v : null, color: Colors.white),
                        ),
                      );
                    },
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 6),
          LinearProgressIndicator(
            value: book.finished ? 1 : book.progress,
            minHeight: 3,
            borderRadius: BorderRadius.circular(2),
          ),
          const SizedBox(height: 4),
          Text(
            book.title,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: Theme.of(context).textTheme.bodySmall?.copyWith(fontWeight: FontWeight.w600),
          ),
          Text(
            progressLabel(book),
            maxLines: 1,
            style: Theme.of(context).textTheme.labelSmall?.copyWith(color: Theme.of(context).colorScheme.outline),
          ),
        ],
      ),
    );
  }
}

class _ListItem extends StatelessWidget {
  const _ListItem({required this.book});
  final Book book;

  @override
  Widget build(BuildContext context) {
    final count = AppScope.of(context).store.annotationsFor(book.id).length;
    return ListTile(
      leading: SizedBox(width: 42, child: BookCover(book: book)),
      title: Text(book.title, maxLines: 2, overflow: TextOverflow.ellipsis),
      subtitle: Text(
        [if (book.author.isNotEmpty) book.author, progressLabel(book), if (count > 0) '$count ghi chú'].join(' · '),
        maxLines: 2,
      ),
      trailing: book.favorite ? const Icon(Icons.favorite, color: Colors.redAccent, size: 18) : null,
      onTap: () => openBook(context, book),
      onLongPress: () => showBookActions(context, book),
    );
  }
}

class _ContinueCard extends StatelessWidget {
  const _ContinueCard({required this.book});
  final Book book;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Padding(
      padding: const EdgeInsets.fromLTRB(12, 8, 12, 0),
      child: Card.filled(
        color: scheme.primaryContainer,
        child: InkWell(
          borderRadius: BorderRadius.circular(12),
          onTap: () => openBook(context, book),
          child: Padding(
            padding: const EdgeInsets.all(12),
            child: Row(
              children: [
                SizedBox(width: 56, child: BookCover(book: book)),
                const SizedBox(width: 14),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'Đọc tiếp',
                        style: Theme.of(context).textTheme.labelMedium?.copyWith(color: scheme.onPrimaryContainer),
                      ),
                      const SizedBox(height: 2),
                      Text(
                        book.title,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: Theme.of(context).textTheme.titleMedium,
                      ),
                      const SizedBox(height: 8),
                      LinearProgressIndicator(value: book.progress, borderRadius: BorderRadius.circular(2)),
                      const SizedBox(height: 4),
                      Text(progressLabel(book), style: Theme.of(context).textTheme.labelSmall),
                    ],
                  ),
                ),
                const SizedBox(width: 8),
                Icon(Icons.play_circle_fill, size: 40, color: scheme.primary),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _Empty extends StatelessWidget {
  const _Empty({required this.onImport});
  final VoidCallback onImport;

  @override
  Widget build(BuildContext context) {
    final auth = AppScope.of(context).auth;
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(32),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(Icons.menu_book, size: 72, color: Theme.of(context).colorScheme.primary),
            const SizedBox(height: 16),
            Text('Thư viện còn trống', style: Theme.of(context).textTheme.titleLarge),
            const SizedBox(height: 8),
            const Text(
              'Thêm sách PDF, EPUB, TXT hoặc HTML từ máy.\nĐăng nhập Google ở mục Cài đặt để đồng bộ sách và ghi chú lên Google Drive.',
              textAlign: TextAlign.center,
            ),
            const SizedBox(height: 20),
            FilledButton.icon(onPressed: onImport, icon: const Icon(Icons.add), label: const Text('Thêm sách')),
            if (!auth.isSignedIn && auth.isSupported) ...[
              const SizedBox(height: 8),
              OutlinedButton.icon(
                onPressed: auth.signIn,
                icon: const Icon(Icons.cloud_sync),
                label: const Text('Đăng nhập Google để lấy sách từ Drive'),
              ),
            ],
          ],
        ),
      ),
    );
  }
}
