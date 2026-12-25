import 'dart:convert';
import 'dart:typed_data';

import 'package:http/http.dart' as http;

/// Google Drive giả lập trong bộ nhớ, đủ các API mà ứng dụng dùng.
class FakeDrive {
  final Map<String, FakeFile> files = {};
  int _next = 1;
  int requests = 0;
  final Map<String, Map<String, dynamic>> _sessions = {};

  late final http.Client client = _FakeClient(this);

  List<FakeFile> get live => files.values.where((f) => !f.trashed).toList();

  String _id() => 'f${_next++}';

  Future<http.StreamedResponse> handle(http.BaseRequest req) async {
    requests++;
    if (req.headers['Authorization'] != 'Bearer good-token') {
      return _json(401, {
        'error': {'message': 'Invalid Credentials'},
      });
    }
    final bytes = await req.finalize().toBytes();
    final u = req.url;
    final path = u.path;

    if (req.method == 'GET' && path == '/drive/v3/files') {
      final q = u.queryParameters['q'] ?? '';
      final out = live.where((f) => _matches(f, q)).map((f) => f.meta()).toList();
      return _json(200, {'files': out});
    }
    if (req.method == 'GET' && path.startsWith('/drive/v3/files/') && u.queryParameters['alt'] == 'media') {
      final f = files[path.split('/').last];
      if (f == null) return _notFound();
      return http.StreamedResponse(Stream.value(f.content), 200, contentLength: f.content.length);
    }
    if (req.method == 'POST' && path == '/drive/v3/files') {
      final m = jsonDecode(utf8.decode(bytes)) as Map<String, dynamic>;
      final f = FakeFile(
        _id(),
        m['name'] as String,
        m['mimeType'] as String? ?? '',
        null,
        Map<String, String>.from(m['appProperties'] as Map? ?? {}),
        Uint8List(0),
      );
      files[f.id] = f;
      return _json(200, f.meta());
    }
    if (req.method == 'PATCH' && path.startsWith('/drive/v3/files/')) {
      final f = files[path.split('/').last];
      if (f == null) return _notFound();
      final m = jsonDecode(utf8.decode(bytes)) as Map<String, dynamic>;
      if (m['trashed'] == true) f.trashed = true;
      return _json(200, f.meta());
    }
    if (req.method == 'POST' && path == '/upload/drive/v3/files') {
      final type = u.queryParameters['uploadType'];
      if (type == 'multipart') {
        final ct = req.headers['Content-Type']!;
        final boundary = ct.split('boundary=').last;
        final body = latin1.decode(bytes);
        final parts = body.split('--$boundary');
        final metaJson = parts[1].split('\r\n\r\n')[1].trim();
        final contentPart = parts[2];
        final content = contentPart.substring(contentPart.indexOf('\r\n\r\n') + 4, contentPart.length - 2);
        final m = jsonDecode(utf8.decode(latin1.encode(metaJson))) as Map<String, dynamic>;
        final f = FakeFile(
          _id(),
          m['name'] as String,
          '',
          (m['parents'] as List).first as String,
          Map<String, String>.from(m['appProperties'] as Map? ?? {}),
          Uint8List.fromList(latin1.encode(content)),
        );
        files[f.id] = f;
        return _json(200, f.meta());
      }
      if (type == 'resumable') {
        final m = jsonDecode(utf8.decode(bytes)) as Map<String, dynamic>;
        final sid = 'session${_sessions.length}';
        _sessions[sid] = m;
        return http.StreamedResponse(
          Stream.value(utf8.encode('')),
          200,
          headers: {'location': 'https://www.googleapis.com/upload/drive/v3/files?upload_id=$sid'},
        );
      }
    }
    if (req.method == 'PUT' && path == '/upload/drive/v3/files') {
      final m = _sessions[u.queryParameters['upload_id']]!;
      final f = FakeFile(
        _id(),
        m['name'] as String,
        '',
        (m['parents'] as List).first as String,
        Map<String, String>.from(m['appProperties'] as Map? ?? {}),
        Uint8List.fromList(bytes),
      );
      files[f.id] = f;
      return _json(200, f.meta());
    }
    if (req.method == 'PATCH' && path.startsWith('/upload/drive/v3/files/')) {
      final f = files[path.split('/').last]!;
      f.content = Uint8List.fromList(bytes);
      f.modified = DateTime.now();
      return _json(200, f.meta());
    }
    return _json(400, {
      'error': {'message': 'unsupported ${req.method} $u'},
    });
  }

  bool _matches(FakeFile f, String q) {
    for (final m in RegExp(r"'([^']+)' in parents").allMatches(q)) {
      if (f.parent != m.group(1)) return false;
    }
    for (final m in RegExp(r"mimeType = '([^']+)'").allMatches(q)) {
      if (f.mimeType != m.group(1)) return false;
    }
    for (final m in RegExp(r"key='([^']+)' and value='([^']+)'").allMatches(q)) {
      if (f.props[m.group(1)] != m.group(2)) return false;
    }
    return true;
  }

  http.StreamedResponse _notFound() => _json(404, {
    'error': {'message': 'not found'},
  });

  http.StreamedResponse _json(int status, Object body) => http.StreamedResponse(
    Stream.value(utf8.encode(jsonEncode(body))),
    status,
    headers: {'content-type': 'application/json'},
  );
}

class FakeFile {
  FakeFile(this.id, this.name, this.mimeType, this.parent, this.props, this.content);
  final String id;
  final String name;
  final String mimeType;
  final String? parent;
  final Map<String, String> props;
  Uint8List content;
  bool trashed = false;
  DateTime modified = DateTime.now();

  Map<String, dynamic> meta() => {
    'id': id,
    'name': name,
    'size': '${content.length}',
    'modifiedTime': modified.toUtc().toIso8601String(),
    'appProperties': props,
  };
}

class _FakeClient extends http.BaseClient {
  _FakeClient(this.drive);
  final FakeDrive drive;
  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) => drive.handle(request);
}
