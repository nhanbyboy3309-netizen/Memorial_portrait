import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:http/http.dart' as http;

/// Gọi Google Drive REST API v3 bằng mã truy cập của người dùng.
class DriveApi {
  DriveApi(this._getToken, {http.Client? client}) : _http = client ?? http.Client();

  /// Lấy mã truy cập; [refresh] = mã cũ đã hết hạn, lấy mã mới.
  final Future<String?> Function({bool refresh}) _getToken;
  final http.Client _http;

  static const _base = 'https://www.googleapis.com/drive/v3/files';
  static const _upload = 'https://www.googleapis.com/upload/drive/v3/files';
  static const folderMime = 'application/vnd.google-apps.folder';

  Future<http.Response> _send(Future<http.BaseRequest> Function() build) async {
    for (var attempt = 0; attempt < 2; attempt++) {
      final token = await _getToken(refresh: attempt > 0);
      if (token == null) throw const DriveException('Chưa đăng nhập Google.', 401);
      final req = await build();
      req.headers['Authorization'] = 'Bearer $token';
      final res = await http.Response.fromStream(await _http.send(req));
      if (res.statusCode == 401 && attempt == 0) continue;
      if (res.statusCode >= 400) throw DriveException(_errorText(res), res.statusCode);
      return res;
    }
    throw const DriveException('Không xác thực được với Google Drive.', 401);
  }

  String _errorText(http.Response r) {
    try {
      final m = jsonDecode(r.body) as Map<String, dynamic>;
      return 'Google Drive: ${(m['error'] as Map)['message']}';
    } catch (_) {
      return 'Google Drive lỗi ${r.statusCode}';
    }
  }

  static String _q(String s) => s.replaceAll('\\', '\\\\').replaceAll("'", "\\'");

  /// Tìm file theo appProperties (chỉ thấy file do ứng dụng này tạo).
  Future<List<DriveFile>> find({String? parent, Map<String, String> props = const {}, String? mimeType}) async {
    final q = <String>['trashed = false'];
    if (parent != null) q.add("'${_q(parent)}' in parents");
    if (mimeType != null) q.add("mimeType = '${_q(mimeType)}'");
    props.forEach((k, v) => q.add("appProperties has { key='${_q(k)}' and value='${_q(v)}' }"));
    final out = <DriveFile>[];
    String? pageToken;
    do {
      final uri = Uri.parse(_base).replace(
        queryParameters: {
          'q': q.join(' and '),
          'spaces': 'drive',
          'pageSize': '1000',
          'fields': 'nextPageToken,files(id,name,size,modifiedTime,appProperties)',
          'pageToken': ?pageToken,
        },
      );
      final res = await _send(() async => http.Request('GET', uri));
      final m = jsonDecode(res.body) as Map<String, dynamic>;
      out.addAll((m['files'] as List).map((f) => DriveFile.fromJson(f as Map<String, dynamic>)));
      pageToken = m['nextPageToken'] as String?;
    } while (pageToken != null);
    return out;
  }

  Future<DriveFile> createFolder(String name, {Map<String, String> props = const {}}) async {
    final res = await _send(
      () async => http.Request('POST', Uri.parse('$_base?fields=id,name'))
        ..headers['Content-Type'] = 'application/json; charset=UTF-8'
        ..body = jsonEncode({'name': name, 'mimeType': folderMime, 'appProperties': props}),
    );
    return DriveFile.fromJson(jsonDecode(res.body) as Map<String, dynamic>);
  }

  /// Tạo file nhỏ (vd. library.json) bằng 1 request multipart.
  Future<DriveFile> createSmall({
    required String name,
    required String parent,
    required Uint8List bytes,
    required String mimeType,
    Map<String, String> props = const {},
  }) async {
    const boundary = 'docsach-boundary-7c1f';
    final meta = jsonEncode({
      'name': name,
      'parents': [parent],
      'appProperties': props,
    });
    final body = BytesBuilder()
      ..add(utf8.encode('--$boundary\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n$meta\r\n'))
      ..add(utf8.encode('--$boundary\r\nContent-Type: $mimeType\r\n\r\n'))
      ..add(bytes)
      ..add(utf8.encode('\r\n--$boundary--'));
    final payload = body.toBytes();
    final res = await _send(
      () async => http.Request('POST', Uri.parse('$_upload?uploadType=multipart&fields=id,name')).also((r) {
        r.headers['Content-Type'] = 'multipart/related; boundary=$boundary';
        r.bodyBytes = payload;
      }),
    );
    return DriveFile.fromJson(jsonDecode(res.body) as Map<String, dynamic>);
  }

  /// Ghi đè nội dung file nhỏ.
  Future<void> updateSmall(String fileId, Uint8List bytes, String mimeType) async {
    await _send(
      () async => http.Request('PATCH', Uri.parse('$_upload/$fileId?uploadType=media&fields=id')).also((r) {
        r.headers['Content-Type'] = mimeType;
        r.bodyBytes = bytes;
      }),
    );
  }

  /// Tải file lớn (sách) lên bằng resumable upload, đọc dần từ đĩa.
  Future<DriveFile> uploadFile({
    required File file,
    required String name,
    required String parent,
    required String mimeType,
    Map<String, String> props = const {},
    void Function(double progress)? onProgress,
  }) async {
    final length = await file.length();
    final init = await _send(
      () async => http.Request('POST', Uri.parse('$_upload?uploadType=resumable&fields=id,name')).also((r) {
        r.headers['Content-Type'] = 'application/json; charset=UTF-8';
        r.headers['X-Upload-Content-Type'] = mimeType;
        r.headers['X-Upload-Content-Length'] = '$length';
        r.body = jsonEncode({
          'name': name,
          'parents': [parent],
          'appProperties': props,
        });
      }),
    );
    final session = init.headers['location'];
    if (session == null) throw const DriveException('Drive không trả về địa chỉ tải lên.', 500);

    final res = await _send(() async {
      final req = http.StreamedRequest('PUT', Uri.parse(session))
        ..headers['Content-Type'] = mimeType
        ..contentLength = length;
      var sent = 0;
      final data = file.openRead().map((chunk) {
        sent += chunk.length;
        onProgress?.call(length == 0 ? 1 : sent / length);
        return chunk;
      });
      unawaited(req.sink.addStream(data).whenComplete(req.sink.close));
      return req;
    });
    return DriveFile.fromJson(jsonDecode(res.body) as Map<String, dynamic>);
  }

  Future<Uint8List> download(String fileId) async {
    final res = await _send(() async => http.Request('GET', Uri.parse('$_base/$fileId?alt=media')));
    return res.bodyBytes;
  }

  /// Tải file về thẳng đĩa, báo tiến độ.
  Future<void> downloadTo(String fileId, File out, {void Function(double)? onProgress}) async {
    for (var attempt = 0; attempt < 2; attempt++) {
      final token = await _getToken(refresh: attempt > 0);
      if (token == null) throw const DriveException('Chưa đăng nhập Google.', 401);
      final req = http.Request('GET', Uri.parse('$_base/$fileId?alt=media'))
        ..headers['Authorization'] = 'Bearer $token';
      final res = await _http.send(req);
      if (res.statusCode == 401 && attempt == 0) {
        await res.stream.drain<void>();
        continue;
      }
      if (res.statusCode >= 400) {
        final body = await http.Response.fromStream(res);
        throw DriveException(_errorText(body), res.statusCode);
      }
      final tmp = File('${out.path}.part');
      final sink = tmp.openWrite();
      final total = res.contentLength ?? 0;
      var got = 0;
      await for (final chunk in res.stream) {
        sink.add(chunk);
        got += chunk.length;
        if (total > 0) onProgress?.call(got / total);
      }
      await sink.close();
      await tmp.rename(out.path);
      return;
    }
  }

  Future<void> trash(String fileId) async {
    try {
      await _send(
        () async => http.Request('PATCH', Uri.parse('$_base/$fileId?fields=id'))
          ..headers['Content-Type'] = 'application/json'
          ..body = jsonEncode({'trashed': true}),
      );
    } on DriveException catch (e) {
      if (e.status != 404) rethrow;
    }
  }
}

extension _Also<T> on T {
  T also(void Function(T it) f) {
    f(this);
    return this;
  }
}

class DriveFile {
  DriveFile({required this.id, required this.name, this.size, this.modifiedTime, this.appProperties = const {}});
  final String id;
  final String name;
  final int? size;
  final DateTime? modifiedTime;
  final Map<String, String> appProperties;

  factory DriveFile.fromJson(Map<String, dynamic> j) => DriveFile(
    id: j['id'] as String,
    name: (j['name'] as String?) ?? '',
    size: int.tryParse('${j['size'] ?? ''}'),
    modifiedTime: DateTime.tryParse('${j['modifiedTime'] ?? ''}'),
    appProperties: Map<String, String>.from((j['appProperties'] as Map?) ?? const {}),
  );
}

class DriveException implements Exception {
  const DriveException(this.message, this.status);
  final String message;
  final int status;
  @override
  String toString() => message;
}
