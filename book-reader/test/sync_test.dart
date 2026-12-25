import 'dart:convert';
import 'dart:io';

import 'package:doc_sach/models/annotation.dart';
import 'package:doc_sach/models/book.dart';
import 'package:doc_sach/models/library_data.dart';
import 'package:doc_sach/services/drive_api.dart';
import 'package:doc_sach/services/google_auth.dart';
import 'package:doc_sach/services/library_store.dart';
import 'package:doc_sach/services/settings.dart';
import 'package:doc_sach/services/sync_service.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'fake_drive.dart';

class FakeAuth extends GoogleAuth {
  String token = 'expired-token';
  int refreshes = 0;
  @override
  bool get isSignedIn => true;
  @override
  Future<String?> accessToken({bool interactive = false, bool refresh = false}) async {
    if (refresh) {
      refreshes++;
      token = 'good-token';
    }
    return token;
  }
}

class Device {
  Device._(this.store, this.sync, this.dir);
  final LibraryStore store;
  final SyncService sync;
  final Directory dir;

  static Future<Device> create(FakeDrive drive) async {
    final dir = await Directory.systemTemp.createTemp('docsach');
    final store = await LibraryStore.open(root: dir);
    final settings = await AppSettings.load();
    settings.autoSync = false;
    final auth = FakeAuth();
    final sync = SyncService(
      store,
      auth,
      settings,
      api: DriveApi(({bool refresh = false}) => auth.accessToken(refresh: refresh), client: drive.client),
    );
    return Device._(store, sync, dir);
  }

  Future<Book> addTxt(String name, String text) async {
    final f = File('${dir.path}/$name');
    await f.writeAsString(text);
    return store.importFile(f.path);
  }
}

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  test('merge: newest edit wins, metadata and position merge separately', () {
    Book mk(int upd, int pos, {String title = 'A', int position = 1}) => Book(
      id: 'b1',
      title: title,
      format: 'pdf',
      ext: '.pdf',
      addedAt: 0,
      updatedAt: upd,
      position: position,
      posUpdatedAt: pos,
    );
    final local = LibraryData(books: {'b1': mk(10, 50, title: 'Tên cũ', position: 40)});
    final remote = LibraryData(books: {'b1': mk(20, 30, title: 'Tên mới', position: 5)..driveFileId = 'd1'});
    final m = LibraryData.merge(local, remote);
    final b = m.books['b1']!;
    expect(b.title, 'Tên mới'); // sửa tên ở máy kia sau
    expect(b.position, 40); // nhưng máy này đọc sau
    expect(b.driveFileId, 'd1');
  });

  test('merge: deleting a book removes its annotations', () {
    final book = Book(id: 'b1', title: 'A', format: 'txt', ext: '.txt', addedAt: 0, updatedAt: 100, deleted: true);
    final ann = Annotation(
      id: 'a1',
      bookId: 'b1',
      kind: AnnotationKind.highlight,
      section: 1,
      createdAt: 0,
      updatedAt: 50,
    );
    final m = LibraryData.merge(LibraryData(books: {'b1': book}), LibraryData(annotations: {'a1': ann}));
    expect(m.annotations['a1']!.deleted, isTrue);
  });

  test('two phones sync books, reading position, bookmarks, highlights and notes via Drive', () async {
    final drive = FakeDrive();
    final phoneA = await Device.create(drive);
    final phoneB = await Device.create(drive);

    // Máy A thêm sách, đọc tới đoạn 2, bôi dòng + ghi chú + đánh dấu.
    final book = await phoneA.addTxt('truyen.txt', 'Chương 1 Mở đầu\nĐoạn một.\nĐoạn hai rất hay.\nChương 2 Kết\nHết.');
    expect(book.totalUnits, 5);
    phoneA.store.savePosition(book, position: 2, total: 5);
    final hl = phoneA.store.addAnnotation(
      book: book,
      kind: AnnotationKind.highlight,
      section: 2,
      start: 9,
      end: 16,
      text: 'rất hay',
      note: 'Ý chính',
    );
    phoneA.store.addAnnotation(book: book, kind: AnnotationKind.bookmark, section: 3, text: 'Chương 2');
    await phoneA.sync.sync();
    expect(phoneA.sync.error, isNull);
    expect((phoneA.sync.auth as FakeAuth).refreshes, 1, reason: 'mã hết hạn -> lấy mã mới rồi thử lại');

    // Drive có thư mục + library.json + file sách.
    expect(drive.live.where((f) => f.mimeType == DriveApi.folderMime).length, 1);
    final bookFile = drive.live.singleWhere((f) => f.props['docsach'] == 'book');
    expect(utf8.decode(bookFile.content), contains('Đoạn hai rất hay.'));
    expect(phoneA.store.book(book.id)!.driveFileId, bookFile.id);

    // Máy B đồng bộ -> có sách (chưa tải file), vị trí đọc và ghi chú.
    await phoneB.sync.sync();
    expect(phoneB.sync.error, isNull);
    final onB = phoneB.store.book(book.id)!;
    expect(onB.title, 'truyen');
    expect(onB.position, 2);
    expect(phoneB.store.hasLocalFile(onB), isFalse);
    final annsB = phoneB.store.annotationsFor(book.id);
    expect(annsB.map((a) => a.kind), containsAll([AnnotationKind.highlight, AnnotationKind.bookmark]));
    expect(annsB.firstWhere((a) => a.id == hl.id).note, 'Ý chính');

    // Mở sách trên máy B -> tải file từ Drive.
    await phoneB.sync.downloadBook(onB);
    expect(phoneB.store.hasLocalFile(onB), isTrue);
    expect((await phoneB.store.loadTextBook(onB)).paragraphs[2].text, 'Đoạn hai rất hay.');

    // Máy B đọc tiếp + sửa ghi chú; máy A đổi tên sách cùng lúc.
    await Future<void>.delayed(const Duration(milliseconds: 5));
    phoneB.store.savePosition(onB, position: 4, total: 5);
    phoneB.store.updateAnnotation(annsB.firstWhere((a) => a.id == hl.id), (a) => a.note = 'Sửa trên máy B');
    phoneA.store.updateBook(phoneA.store.book(book.id)!, (b) => b.title = 'Truyện ngắn');
    await phoneB.sync.sync();
    await phoneA.sync.sync();
    await phoneB.sync.sync();

    for (final phone in [phoneA, phoneB]) {
      final b = phone.store.book(book.id)!;
      expect(b.title, 'Truyện ngắn');
      expect(b.position, 4);
      expect(b.finished, isTrue);
      expect(phone.store.annotationsFor(book.id).firstWhere((a) => a.id == hl.id).note, 'Sửa trên máy B');
    }
    // Không tải trùng file sách / library.json.
    expect(drive.live.where((f) => f.props['docsach'] == 'book').length, 1);
    expect(drive.live.where((f) => f.props['docsach'] == 'library').length, 1);

    // Xoá sách trên máy A -> mất trên Drive và trên máy B.
    await phoneA.store.deleteBook(phoneA.store.book(book.id)!);
    await phoneA.sync.sync();
    expect(drive.live.where((f) => f.props['docsach'] == 'book'), isEmpty);
    await phoneB.sync.sync();
    expect(phoneB.store.book(book.id), isNull);
    expect(phoneB.store.allAnnotations, isEmpty);
    expect(File(phoneB.store.fileFor(onB).path).existsSync(), isFalse);

    // Dữ liệu được lưu xuống đĩa và đọc lại được.
    await phoneB.store.save();
    final reopened = await LibraryStore.open(root: phoneB.dir);
    expect(reopened.data.books[book.id]!.deleted, isTrue);
  });
}
