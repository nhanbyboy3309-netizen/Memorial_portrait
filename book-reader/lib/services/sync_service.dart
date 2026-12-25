import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';

import '../config.dart';
import '../models/book.dart';
import '../models/library_data.dart';
import 'drive_api.dart';
import 'google_auth.dart';
import 'library_store.dart';
import 'settings.dart';

enum SyncState { off, idle, syncing, error }

/// Đồng bộ thư viện với Google Drive của người dùng.
///
/// Trên Drive (thư mục "Đọc Sách"):
/// - `library.json`: danh sách sách, vị trí đọc, đánh dấu trang, bôi dòng, ghi chú.
/// - Mỗi sách là 1 file gốc (PDF/EPUB/TXT...), gắn appProperties bookId.
/// Ứng dụng chỉ dùng quyền `drive.file` nên chỉ thấy các file do chính nó tạo.
class SyncService extends ChangeNotifier {
  SyncService(this.store, this.auth, this.settings, {DriveApi? api}) {
    this.api = api ?? DriveApi(({bool refresh = false}) => auth.accessToken(refresh: refresh, interactive: true));
    store.onDataChanged = _onLocalChange;
    auth.addListener(_onAuthChange);
  }

  final LibraryStore store;
  final GoogleAuth auth;
  final AppSettings settings;
  late final DriveApi api;

  SyncState get state => !auth.isSignedIn
      ? SyncState.off
      : _running
      ? SyncState.syncing
      : (error != null ? SyncState.error : SyncState.idle);

  String? error;
  String status = '';
  bool _running = false;
  bool _again = false;
  bool _wasSignedIn = false;
  int _localChanges = 0;
  Timer? _debounce;

  /// Tiến độ tải sách về: bookId -> 0..1.
  final Map<String, double> downloads = {};

  void _onAuthChange() {
    if (auth.isSignedIn && !_wasSignedIn) {
      _wasSignedIn = true;
      unawaited(sync());
    } else if (!auth.isSignedIn) {
      _wasSignedIn = false;
    }
    notifyListeners();
  }

  void _onLocalChange() {
    _localChanges++;
    if (!settings.autoSync || !auth.isSignedIn) return;
    _debounce?.cancel();
    _debounce = Timer(const Duration(seconds: 20), sync);
  }

  /// Đồng bộ ngay nếu còn thay đổi chưa đẩy lên (vd. khi thoát ứng dụng).
  void flush() {
    if (_localChanges > 0 && auth.isSignedIn && settings.autoSync) {
      _debounce?.cancel();
      unawaited(sync());
    }
  }

  static String mimeFor(Book b) => switch (b.format) {
    'pdf' => 'application/pdf',
    'epub' => 'application/epub+zip',
    'html' => 'text/html',
    _ => 'text/plain',
  };

  Future<String> _folder() async {
    final found = await api.find(props: {'docsach': 'root'}, mimeType: DriveApi.folderMime);
    if (found.isNotEmpty) return found.first.id;
    return (await api.createFolder(AppConfig.driveFolderName, props: {'docsach': 'root'})).id;
  }

  Future<void> sync() async {
    if (!auth.isSignedIn) return;
    if (_running) {
      _again = true;
      return;
    }
    _running = true;
    _debounce?.cancel();
    error = null;
    _setStatus('Đang đồng bộ…');
    final changesAtStart = _localChanges;
    try {
      final folder = await _folder();

      // 1. Lấy library.json trên Drive.
      final libFiles = await api.find(parent: folder, props: {'docsach': 'library'});
      libFiles.sort((a, b) => (b.modifiedTime ?? DateTime(0)).compareTo(a.modifiedTime ?? DateTime(0)));
      LibraryData remote = LibraryData();
      final libFileId = libFiles.isEmpty ? null : libFiles.first.id;
      if (libFileId != null) {
        final bytes = await api.download(libFileId);
        remote = LibraryData.fromJson(jsonDecode(utf8.decode(bytes)) as Map<String, dynamic>);
      }

      // 2. Gộp với dữ liệu trên máy.
      final merged = LibraryData.merge(store.data, remote);

      // 3. File sách đã có trên Drive (phòng lần trước tải lên xong nhưng chưa kịp lưu).
      final bookFiles = await api.find(parent: folder, props: {'docsach': 'book'});
      final remoteByBook = {for (final f in bookFiles) f.appProperties['bookId'] ?? '': f.id};

      for (final b in merged.books.values) {
        if (b.deleted) {
          // Sách bị xoá ở máy khác: xoá file trên máy này; xoá file trên Drive.
          await store.removeLocalFiles(b);
          final id = remoteByBook[b.id];
          if (id != null) await api.trash(id);
          b.driveFileId = null;
          continue;
        }
        // Lấy ID theo file thực có trên Drive (file bị xoá tay -> null -> tải lên lại).
        b.driveFileId = remoteByBook[b.id];
        if (b.driveFileId == null && store.hasLocalFile(b)) {
          _setStatus('Đang tải lên: ${b.title}');
          final f = await api.uploadFile(
            file: store.fileFor(b),
            name: '${_safeName(b.title)}${b.ext}',
            parent: folder,
            mimeType: mimeFor(b),
            props: {'docsach': 'book', 'bookId': b.id},
          );
          b.driveFileId = f.id;
        }
      }

      // 4. Đẩy library.json đã gộp lên Drive.
      _setStatus('Đang lưu lên Drive…');
      final payload = Uint8List.fromList(utf8.encode(jsonEncode(merged.toJson())));
      if (libFileId == null) {
        await api.createSmall(
          name: 'library.json',
          parent: folder,
          bytes: payload,
          mimeType: 'application/json',
          props: {'docsach': 'library'},
        );
      } else {
        await api.updateSmall(libFileId, payload, 'application/json');
      }

      // 5. Gộp thêm lần nữa với những gì vừa sửa trong lúc đồng bộ rồi lưu.
      await store.replaceData(LibraryData.merge(store.data, merged));
      if (_localChanges == changesAtStart) {
        _localChanges = 0;
      } else {
        _again = true;
      }
      settings.lastSync = DateTime.now();
      _setStatus('');

      if (settings.autoDownload) {
        for (final b in store.books.where((b) => !store.hasLocalFile(b) && b.driveFileId != null)) {
          await downloadBook(b);
        }
      }
    } catch (e) {
      error = e is SocketException ? 'Không có mạng. Sẽ thử lại sau.' : '$e';
      _setStatus('');
      debugPrint('Sync error: $e');
    } finally {
      _running = false;
      notifyListeners();
      if (_again) {
        _again = false;
        _debounce?.cancel();
        _debounce = Timer(const Duration(seconds: 5), sync);
      }
    }
  }

  /// Tải file sách từ Drive về máy (khi mở sách chưa có trên máy).
  Future<void> downloadBook(Book b) async {
    final id = b.driveFileId;
    if (id == null) throw StateError('Sách này chưa có trên Google Drive.');
    if (downloads.containsKey(b.id)) return;
    downloads[b.id] = 0;
    notifyListeners();
    try {
      await api.downloadTo(
        id,
        store.fileFor(b),
        onProgress: (v) {
          downloads[b.id] = v;
          notifyListeners();
        },
      );
      await store.prepareBook(b);
      store.refresh();
    } finally {
      downloads.remove(b.id);
      notifyListeners();
    }
  }

  void _setStatus(String s) {
    status = s;
    notifyListeners();
  }

  static String _safeName(String s) {
    final t = s.replaceAll(RegExp(r'[\\/:*?"<>|]'), ' ').trim();
    return t.isEmpty ? 'sach' : (t.length > 120 ? t.substring(0, 120) : t);
  }

  @override
  void dispose() {
    _debounce?.cancel();
    auth.removeListener(_onAuthChange);
    super.dispose();
  }
}
