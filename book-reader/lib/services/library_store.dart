import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:isolate';
import 'dart:math';
import 'dart:ui' as ui;

import 'package:flutter/foundation.dart';
import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';
import 'package:pdfrx/pdfrx.dart';

import '../models/annotation.dart';
import '../models/book.dart';
import '../models/library_data.dart';
import 'text_book.dart';

String newId() {
  final r = Random.secure();
  return List.generate(16, (_) => r.nextInt(16).toRadixString(16)).join();
}

int nowMs() => DateTime.now().millisecondsSinceEpoch;

const supportedExtensions = ['pdf', 'epub', 'txt', 'html', 'htm'];

String formatForExt(String ext) => switch (ext.toLowerCase()) {
  '.pdf' => 'pdf',
  '.epub' => 'epub',
  '.html' || '.htm' => 'html',
  _ => 'txt',
};

/// Kho dữ liệu trên máy: danh sách sách, ghi chú, file sách và ảnh bìa.
class LibraryStore extends ChangeNotifier {
  LibraryStore._(this.root);

  static Future<LibraryStore> open({Directory? root}) async {
    final dir = root ?? Directory(p.join((await getApplicationSupportDirectory()).path, 'doc_sach'));
    final store = LibraryStore._(dir);
    await store._init();
    return store;
  }

  final Directory root;
  late final Directory booksDir = Directory(p.join(root.path, 'books'));
  late final Directory coversDir = Directory(p.join(root.path, 'covers'));
  late final Directory cacheDir = Directory(p.join(root.path, 'cache'));
  File get _dataFile => File(p.join(root.path, 'library.json'));

  LibraryData data = LibraryData();

  /// Gọi mỗi khi dữ liệu cần đồng bộ thay đổi (dùng để hẹn giờ tự đồng bộ).
  VoidCallback? onDataChanged;

  Timer? _saveTimer;
  final Map<String, TextBook> _textCache = {};

  Future<void> _init() async {
    for (final d in [root, booksDir, coversDir, cacheDir]) {
      await d.create(recursive: true);
    }
    if (await _dataFile.exists()) {
      try {
        data = LibraryData.fromJson(jsonDecode(await _dataFile.readAsString()) as Map<String, dynamic>);
      } catch (e) {
        debugPrint('Không đọc được library.json: $e');
        final backup = File('${_dataFile.path}.bad');
        await _dataFile.copy(backup.path);
      }
    }
  }

  // ------------------------------------------------------------------ đọc

  List<Book> get books => data.books.values.where((b) => !b.deleted).toList();

  Book? book(String id) {
    final b = data.books[id];
    return (b == null || b.deleted) ? null : b;
  }

  List<Annotation> annotationsFor(String bookId) {
    final list = data.annotations.values.where((a) => a.bookId == bookId && !a.deleted).toList()
      ..sort((a, b) {
        final c = a.section.compareTo(b.section);
        return c != 0 ? c : (a.start ?? 0).compareTo(b.start ?? 0);
      });
    return list;
  }

  List<Annotation> get allAnnotations =>
      data.annotations.values.where((a) => !a.deleted && book(a.bookId) != null).toList()
        ..sort((a, b) => b.updatedAt.compareTo(a.updatedAt));

  List<String> get collections {
    final s = books.map((b) => b.collection.trim()).where((c) => c.isNotEmpty).toSet().toList()..sort();
    return s;
  }

  File fileFor(Book b) => File(p.join(booksDir.path, b.fileName));
  File coverFor(Book b) => File(p.join(coversDir.path, '${b.id}.img'));
  bool hasLocalFile(Book b) => fileFor(b).existsSync();

  // ------------------------------------------------------------------ ghi

  /// Vẽ lại giao diện (vd. sau khi file sách được tải về / xoá khỏi máy).
  void refresh() => notifyListeners();

  /// Ghi xuống máy (gộp nhiều lần sửa liên tiếp thành 1 lần ghi).
  void _changed({bool sync = true}) {
    notifyListeners();
    _saveTimer?.cancel();
    _saveTimer = Timer(const Duration(milliseconds: 600), save);
    if (sync) onDataChanged?.call();
  }

  Future<void> save() async {
    _saveTimer?.cancel();
    final tmp = File('${_dataFile.path}.tmp');
    await tmp.writeAsString(jsonEncode(data.toJson()), flush: true);
    await tmp.rename(_dataFile.path);
  }

  /// Thay toàn bộ dữ liệu (sau khi đồng bộ).
  Future<void> replaceData(LibraryData merged) async {
    data = merged;
    notifyListeners();
    await save();
  }

  void updateBook(Book b, void Function(Book b) edit) {
    edit(b);
    b.updatedAt = nowMs();
    _changed();
  }

  void savePosition(Book b, {required int position, required int total, double? progress}) {
    if (b.position == position && b.totalUnits == total) return;
    b
      ..position = position
      ..totalUnits = total
      ..progress = progress ?? (total <= 1 ? 1 : (position / (total - 1)).clamp(0.0, 1.0))
      ..lastReadAt = nowMs()
      ..posUpdatedAt = nowMs();
    if (b.progress >= 0.999) b.finished = true;
    _changed();
  }

  void setFinished(Book b, bool finished) {
    b
      ..finished = finished
      ..posUpdatedAt = nowMs();
    _changed();
  }

  void markOpened(Book b) {
    b
      ..lastReadAt = nowMs()
      ..posUpdatedAt = nowMs();
    _changed();
  }

  Future<void> deleteBook(Book b) async {
    b
      ..deleted = true
      ..updatedAt = nowMs();
    for (final a in data.annotations.values.where((a) => a.bookId == b.id)) {
      a
        ..deleted = true
        ..updatedAt = b.updatedAt;
    }
    await removeLocalFiles(b);
    _changed();
  }

  Future<void> removeLocalFiles(Book b) async {
    for (final f in [fileFor(b), coverFor(b), File(p.join(cacheDir.path, '${b.id}.json'))]) {
      if (await f.exists()) await f.delete();
    }
    _textCache.remove(b.id);
  }

  Annotation addAnnotation({
    required Book book,
    required AnnotationKind kind,
    required int section,
    int? start,
    int? end,
    String text = '',
    String note = '',
    int color = Annotation.defaultColor,
  }) {
    final t = nowMs();
    final a = Annotation(
      id: newId(),
      bookId: book.id,
      kind: kind,
      section: section,
      start: start,
      end: end,
      text: text,
      note: note,
      color: color,
      createdAt: t,
      updatedAt: t,
    );
    data.annotations[a.id] = a;
    _changed();
    return a;
  }

  void updateAnnotation(Annotation a, void Function(Annotation a) edit) {
    edit(a);
    a.updatedAt = nowMs();
    _changed();
  }

  void deleteAnnotation(Annotation a) {
    a
      ..deleted = true
      ..updatedAt = nowMs();
    _changed();
  }

  // ------------------------------------------------------------------ nhập sách

  /// Thêm một file vào thư viện. Trả về sách đã có nếu file trùng.
  Future<Book> importFile(String path, {String? displayName}) async {
    final src = File(path);
    final name = displayName ?? p.basename(path);
    final ext = p.extension(name).toLowerCase();
    if (!supportedExtensions.contains(ext.replaceFirst('.', ''))) {
      throw FormatException('Chưa hỗ trợ định dạng "$ext". Hãy chọn PDF, EPUB, TXT hoặc HTML.');
    }
    final size = await src.length();
    final baseTitle = p.basenameWithoutExtension(name).replaceAll('_', ' ').trim();
    final normExt = ext == '.htm' ? '.html' : ext;
    // Cùng định dạng và cùng dung lượng thì coi như đã có sách này.
    for (final b in books) {
      if (b.fileSize == size && b.ext == normExt) return b;
    }

    final t = nowMs();
    final book = Book(
      id: newId(),
      title: baseTitle.isEmpty ? 'Không tên' : baseTitle,
      format: formatForExt(ext),
      ext: normExt,
      fileSize: size,
      addedAt: t,
      updatedAt: t,
    );
    await src.copy(fileFor(book).path);
    try {
      await prepareBook(book, readMetadata: true);
    } catch (e) {
      await fileFor(book).delete();
      rethrow;
    }
    data.books[book.id] = book;
    _changed();
    return book;
  }

  /// Đọc tên/tác giả, số trang và tạo ảnh bìa cho file đã có trên máy.
  /// Gọi sau khi nhập sách hoặc sau khi tải sách từ Drive về.
  Future<void> prepareBook(Book book, {bool readMetadata = false}) async {
    final file = fileFor(book);
    if (book.isPdf) {
      final doc = await PdfDocument.openFile(file.path);
      try {
        if (book.totalUnits == 0) book.totalUnits = doc.pages.length;
        if (!await coverFor(book).exists()) await _renderPdfCover(doc, coverFor(book));
      } finally {
        await doc.dispose();
      }
    } else if (book.format == 'epub') {
      final bytes = await file.readAsBytes();
      final info = await Isolate.run(() => parseEpub(bytes));
      if (readMetadata) {
        if ((info.title ?? '').isNotEmpty) book.title = info.title!;
        if ((info.author ?? '').isNotEmpty) book.author = info.author!;
      }
      if (info.cover != null) await coverFor(book).writeAsBytes(info.cover!);
      if (book.totalUnits == 0) book.totalUnits = info.book.paragraphs.length;
      await _writeTextCache(book, info.book);
    } else {
      final tb = await loadTextBook(book);
      if (book.totalUnits == 0) book.totalUnits = tb.paragraphs.length;
    }
  }

  Future<void> _renderPdfCover(PdfDocument doc, File out) async {
    if (doc.pages.isEmpty) return;
    final page = doc.pages.first;
    const w = 360;
    final h = (w * page.height / page.width).round();
    final img = await page.render(fullWidth: w.toDouble(), fullHeight: h.toDouble(), backgroundColor: 0xFFFFFFFF);
    if (img == null) return;
    try {
      final uiImage = await img.createImage();
      final png = await uiImage.toByteData(format: ui.ImageByteFormat.png);
      uiImage.dispose();
      if (png != null) await out.writeAsBytes(png.buffer.asUint8List());
    } finally {
      img.dispose();
    }
  }

  // ------------------------------------------------------------------ sách chữ

  Future<TextBook> loadTextBook(Book book) async {
    final cached = _textCache[book.id];
    if (cached != null) return cached;
    final cacheFile = File(p.join(cacheDir.path, '${book.id}.json'));
    if (await cacheFile.exists()) {
      try {
        final s = await cacheFile.readAsString();
        final tb = await Isolate.run(() => TextBook.fromJson(jsonDecode(s) as Map<String, dynamic>));
        if (tb != null) return _textCache[book.id] = tb;
      } catch (_) {}
    }
    final bytes = await fileFor(book).readAsBytes();
    final format = book.format;
    final TextBook tb = await Isolate.run(
      () => switch (format) {
        'epub' => parseEpub(bytes).book,
        'html' => parseHtml(decodeText(bytes)),
        _ => parseTxt(bytes),
      },
    );
    await _writeTextCache(book, tb);
    return tb;
  }

  Future<void> _writeTextCache(Book book, TextBook tb) async {
    _textCache[book.id] = tb;
    final json = jsonEncode(tb.toJson());
    await File(p.join(cacheDir.path, '${book.id}.json')).writeAsString(json);
  }

  /// Dùng khi tải file sách từ Drive về.
  Future<void> writeBookBytes(Book book, Uint8List bytes) => fileFor(book).writeAsBytes(bytes);
}
