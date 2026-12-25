import 'annotation.dart';
import 'book.dart';

/// Toàn bộ dữ liệu thư viện: được lưu thành `library.json` trên máy
/// và cùng định dạng đó trên Google Drive.
class LibraryData {
  LibraryData({Map<String, Book>? books, Map<String, Annotation>? annotations})
    : books = books ?? {},
      annotations = annotations ?? {};

  static const int schemaVersion = 1;

  final Map<String, Book> books;
  final Map<String, Annotation> annotations;

  Map<String, dynamic> toJson() => {
    'app': 'doc_sach',
    'version': schemaVersion,
    'books': books.values.map((b) => b.toJson()).toList(),
    'annotations': annotations.values.map((a) => a.toJson()).toList(),
  };

  factory LibraryData.fromJson(Map<String, dynamic> j) {
    final data = LibraryData();
    for (final b in (j['books'] as List? ?? const [])) {
      final book = Book.fromJson(Map<String, dynamic>.from(b as Map));
      data.books[book.id] = book;
    }
    for (final a in (j['annotations'] as List? ?? const [])) {
      final ann = Annotation.fromJson(Map<String, dynamic>.from(a as Map));
      data.annotations[ann.id] = ann;
    }
    return data;
  }

  /// Gộp dữ liệu của máy này ([local]) với dữ liệu trên Drive ([remote]).
  ///
  /// Quy tắc: bản ghi nào sửa sau cùng thì thắng. Với sách, thông tin sách
  /// và vị trí đọc được so riêng nên đọc trên điện thoại không làm mất phần
  /// đổi tên đã sửa ở máy khác. Bản ghi đã xoá cũng là một lần sửa, nên xoá
  /// ở một máy sẽ lan sang các máy còn lại.
  static LibraryData merge(LibraryData local, LibraryData remote) {
    final out = LibraryData();

    final bookIds = {...local.books.keys, ...remote.books.keys};
    for (final id in bookIds) {
      final l = local.books[id];
      final r = remote.books[id];
      if (l == null || r == null) {
        out.books[id] = (l ?? r)!.copy();
        continue;
      }
      final meta = (r.updatedAt > l.updatedAt ? r : l).copy();
      final pos = r.posUpdatedAt > l.posUpdatedAt ? r : l;
      meta
        ..position = pos.position
        ..progress = pos.progress
        ..finished = pos.finished
        ..totalUnits = pos.totalUnits > 0 ? pos.totalUnits : meta.totalUnits
        ..lastReadAt = pos.lastReadAt > meta.lastReadAt ? pos.lastReadAt : meta.lastReadAt
        ..posUpdatedAt = pos.posUpdatedAt
        ..driveFileId = meta.driveFileId ?? l.driveFileId ?? r.driveFileId;
      out.books[id] = meta;
    }

    final annIds = {...local.annotations.keys, ...remote.annotations.keys};
    for (final id in annIds) {
      final l = local.annotations[id];
      final r = remote.annotations[id];
      if (l == null || r == null) {
        out.annotations[id] = (l ?? r)!.copy();
      } else {
        out.annotations[id] = (r.updatedAt > l.updatedAt ? r : l).copy();
      }
    }

    // Sách đã xoá thì các ghi chú của nó cũng coi như đã xoá.
    for (final a in out.annotations.values) {
      final b = out.books[a.bookId];
      if ((b == null || b.deleted) && !a.deleted) {
        a.deleted = true;
        a.updatedAt = b?.updatedAt ?? a.updatedAt;
      }
    }
    return out;
  }
}
