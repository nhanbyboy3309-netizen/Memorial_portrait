import 'dart:convert';
import 'dart:typed_data';

import 'package:archive/archive.dart';
import 'package:html/dom.dart' as dom;
import 'package:html/parser.dart' as html_parser;
import 'package:path/path.dart' as p;
import 'package:xml/xml.dart';

/// Sách dạng chữ (EPUB, TXT, HTML) sau khi tách thành từng đoạn văn.
///
/// Trình đọc hiển thị từng đoạn văn; vị trí đọc, đánh dấu trang và bôi dòng
/// đều tham chiếu theo chỉ số đoạn văn, nên cách tách đoạn phải luôn cho
/// cùng một kết quả với cùng một file ([parserVersion]).
class TextBook {
  TextBook({required this.paragraphs, required this.toc});

  /// Tăng số này nếu thay đổi cách tách đoạn (bộ nhớ đệm cũ sẽ bị bỏ qua).
  static const int parserVersion = 1;

  final List<TextParagraph> paragraphs;
  final List<TocEntry> toc;

  Map<String, dynamic> toJson() => {
    'v': parserVersion,
    'p': paragraphs.map((e) => e.heading == 0 ? e.text : [e.heading, e.text]).toList(),
    't': toc.map((e) => [e.title, e.paragraph, e.level]).toList(),
  };

  static TextBook? fromJson(Map<String, dynamic> j) {
    if (j['v'] != parserVersion) return null;
    final paras = <TextParagraph>[];
    for (final e in (j['p'] as List)) {
      if (e is String) {
        paras.add(TextParagraph(e));
      } else {
        final l = e as List;
        paras.add(TextParagraph(l[1] as String, heading: l[0] as int));
      }
    }
    final toc = [for (final e in (j['t'] as List)) TocEntry((e as List)[0] as String, e[1] as int, level: e[2] as int)];
    return TextBook(paragraphs: paras, toc: toc);
  }

  /// Tên chương chứa đoạn văn [paragraph].
  String chapterAt(int paragraph) {
    String title = '';
    for (final t in toc) {
      if (t.paragraph > paragraph) break;
      title = t.title;
    }
    return title;
  }
}

class TextParagraph {
  const TextParagraph(this.text, {this.heading = 0});
  final String text;

  /// 0 = đoạn thường, 1..3 = tiêu đề (1 là lớn nhất).
  final int heading;
}

class TocEntry {
  const TocEntry(this.title, this.paragraph, {this.level = 0});
  final String title;
  final int paragraph;
  final int level;
}

/// Thông tin đọc được từ file EPUB.
class EpubInfo {
  EpubInfo({required this.book, this.title, this.author, this.cover});
  final TextBook book;
  final String? title;
  final String? author;
  final Uint8List? cover;
}

// ---------------------------------------------------------------------------
// TXT
// ---------------------------------------------------------------------------

/// Giải mã file văn bản: UTF-8 (có/không BOM), UTF-16 có BOM, hoặc Latin-1.
String decodeText(Uint8List bytes) {
  if (bytes.length >= 2 && bytes[0] == 0xFF && bytes[1] == 0xFE) {
    return _decodeUtf16(bytes.sublist(2), littleEndian: true);
  }
  if (bytes.length >= 2 && bytes[0] == 0xFE && bytes[1] == 0xFF) {
    return _decodeUtf16(bytes.sublist(2), littleEndian: false);
  }
  var start = 0;
  if (bytes.length >= 3 && bytes[0] == 0xEF && bytes[1] == 0xBB && bytes[2] == 0xBF) start = 3;
  try {
    return utf8.decode(bytes.sublist(start));
  } on FormatException {
    return latin1.decode(bytes.sublist(start));
  }
}

String _decodeUtf16(Uint8List b, {required bool littleEndian}) {
  final units = <int>[];
  for (var i = 0; i + 1 < b.length; i += 2) {
    units.add(littleEndian ? b[i] | (b[i + 1] << 8) : (b[i] << 8) | b[i + 1]);
  }
  return String.fromCharCodes(units);
}

final _chapterRe = RegExp(
  r'^(chương|chuong|hồi|hoi|phần|phan|quyển|quyen|tập|tap|chapter|part|book|mục|muc)\s+([0-9]+|[ivxlcdm]+|[a-zà-ỹ]+)\b',
  caseSensitive: false,
);

/// Tách file TXT: mỗi dòng có chữ là một đoạn; dòng kiểu "Chương 3 ..." là tiêu đề.
TextBook parseTxt(Uint8List bytes) {
  final text = decodeText(bytes).replaceAll('\r\n', '\n').replaceAll('\r', '\n');
  final paras = <TextParagraph>[];
  final toc = <TocEntry>[];
  for (final raw in text.split('\n')) {
    final line = raw.replaceAll(RegExp(r'[ \t\u00A0]+'), ' ').trim();
    if (line.isEmpty) continue;
    if (line.length <= 120 && _chapterRe.hasMatch(line)) {
      toc.add(TocEntry(line, paras.length));
      paras.add(TextParagraph(line, heading: 2));
    } else {
      paras.add(TextParagraph(line));
    }
  }
  return TextBook(paragraphs: paras, toc: toc);
}

// ---------------------------------------------------------------------------
// HTML
// ---------------------------------------------------------------------------

const _blockTags = {
  'p',
  'div',
  'section',
  'article',
  'header',
  'footer',
  'aside',
  'nav',
  'main',
  'blockquote',
  'pre',
  'li',
  'ul',
  'ol',
  'dl',
  'dt',
  'dd',
  'table',
  'tr',
  'td',
  'th',
  'figure',
  'figcaption',
  'hr',
  'body',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'center',
  'address',
};
const _skipTags = {'script', 'style', 'head', 'title', 'svg', 'math', 'noscript'};

/// Chuyển HTML thành các đoạn văn và ghi lại vị trí các thẻ có `id`
/// (để mục lục EPUB trỏ đúng vào giữa chương).
class _HtmlFlattener {
  _HtmlFlattener(this.out);
  final List<TextParagraph> out;
  final Map<String, int> anchors = {};
  final _buf = StringBuffer();
  int _heading = 0;

  void flush() {
    final t = _buf.toString().replaceAll(RegExp(r'[ \t\u00A0]+'), ' ').replaceAll(RegExp(r' ?\n ?'), '\n').trim();
    _buf.clear();
    if (t.isNotEmpty) out.add(TextParagraph(t, heading: _heading));
  }

  void visit(dom.Node node) {
    if (node is dom.Text) {
      _buf.write(node.text.replaceAll(RegExp(r'\s+'), ' '));
      return;
    }
    if (node is! dom.Element) {
      for (final c in node.nodes) {
        visit(c);
      }
      return;
    }
    final tag = node.localName?.toLowerCase() ?? '';
    if (_skipTags.contains(tag)) return;
    final id = node.attributes['id'];
    if (tag == 'br') {
      _buf.write('\n');
      return;
    }
    final isBlock = _blockTags.contains(tag);
    final level = switch (tag) {
      'h1' => 1,
      'h2' => 2,
      'h3' || 'h4' || 'h5' || 'h6' => 3,
      _ => 0,
    };
    if (isBlock) flush();
    if (id != null && id.isNotEmpty) anchors[id] = out.length;
    final prevHeading = _heading;
    if (level > 0) _heading = level;
    if (tag == 'img') {
      final alt = node.attributes['alt']?.trim() ?? '';
      if (alt.isNotEmpty && alt.length < 80) _buf.write(' [$alt] ');
    }
    for (final c in node.nodes) {
      visit(c);
    }
    if (isBlock) flush();
    _heading = prevHeading;
  }
}

TextBook parseHtml(String source) {
  final paras = <TextParagraph>[];
  final f = _HtmlFlattener(paras);
  final doc = html_parser.parse(source);
  f.visit(doc.body ?? doc.documentElement ?? doc);
  f.flush();
  final toc = <TocEntry>[
    for (var i = 0; i < paras.length; i++)
      if (paras[i].heading > 0) TocEntry(paras[i].text, i, level: paras[i].heading - 1),
  ];
  return TextBook(paragraphs: paras, toc: toc);
}

// ---------------------------------------------------------------------------
// EPUB
// ---------------------------------------------------------------------------

Iterable<XmlElement> _els(XmlNode n, String local) => n.descendantElements.where((e) => e.name.local == local);

String? _attr(XmlElement e, String local) {
  for (final a in e.attributes) {
    if (a.name.local == local) return a.value;
  }
  return null;
}

String _resolve(String baseDir, String href) {
  var h = href;
  try {
    h = Uri.decodeFull(href);
  } catch (_) {}
  return p.posix.normalize(baseDir.isEmpty ? h : p.posix.join(baseDir, h));
}

EpubInfo parseEpub(Uint8List bytes) {
  final zip = ZipDecoder().decodeBytes(bytes);
  final files = <String, ArchiveFile>{
    for (final f in zip.files)
      if (f.isFile) f.name: f,
  };

  String readText(String name) {
    final f = files[name] ?? files.entries.where((e) => e.key.toLowerCase() == name.toLowerCase()).firstOrNull?.value;
    if (f == null) throw FormatException('EPUB thiếu file $name');
    return decodeText(f.content);
  }

  // 1. Tìm file OPF.
  final container = XmlDocument.parse(readText('META-INF/container.xml'));
  final opfPath = _els(container, 'rootfile').map((e) => _attr(e, 'full-path')).whereType<String>().first;
  final opfDir = p.posix.dirname(opfPath) == '.' ? '' : p.posix.dirname(opfPath);
  final opf = XmlDocument.parse(readText(opfPath));

  String? meta(String local) {
    final e = _els(opf, local).firstOrNull;
    final t = e?.innerText.trim();
    return (t == null || t.isEmpty) ? null : t;
  }

  final title = meta('title');
  final author = _els(opf, 'creator').map((e) => e.innerText.trim()).where((s) => s.isNotEmpty).join(', ');

  // 2. Manifest + spine.
  final manifest = <String, XmlElement>{
    for (final it in _els(opf, 'item'))
      if (_attr(it, 'id') != null) _attr(it, 'id')!: it,
  };
  final spine = _els(opf, 'itemref').map((e) => _attr(e, 'idref')).whereType<String>().toList();

  // 3. Ảnh bìa.
  Uint8List? cover;
  XmlElement? coverItem = manifest.values
      .where((e) => (_attr(e, 'properties') ?? '').contains('cover-image'))
      .firstOrNull;
  if (coverItem == null) {
    final coverId = _els(
      opf,
      'meta',
    ).where((m) => _attr(m, 'name') == 'cover').map((m) => _attr(m, 'content')).firstOrNull;
    if (coverId != null) coverItem = manifest[coverId];
  }
  coverItem ??= manifest.values
      .where(
        (e) =>
            (_attr(e, 'media-type') ?? '').startsWith('image/') &&
            ('${_attr(e, 'id')} ${_attr(e, 'href')}').toLowerCase().contains('cover'),
      )
      .firstOrNull;
  if (coverItem != null && (_attr(coverItem, 'media-type') ?? '').startsWith('image/')) {
    cover = files[_resolve(opfDir, _attr(coverItem, 'href') ?? '')]?.content;
  }

  // 4. Nội dung theo thứ tự spine.
  final paras = <TextParagraph>[];
  final fileStart = <String, int>{};
  final anchors = <String, int>{};
  for (final idref in spine) {
    final item = manifest[idref];
    if (item == null) continue;
    final type = _attr(item, 'media-type') ?? '';
    if (!type.contains('html') && !type.contains('xml')) continue;
    final path = _resolve(opfDir, _attr(item, 'href') ?? '');
    if (!files.containsKey(path)) continue;
    fileStart[path] = paras.length;
    final f = _HtmlFlattener(paras);
    final doc = html_parser.parse(readText(path));
    f.visit(doc.body ?? doc.documentElement ?? doc);
    f.flush();
    f.anchors.forEach((id, idx) => anchors['$path#$id'] = idx);
  }

  int? locate(String baseDir, String href) {
    final parts = href.split('#');
    final file = _resolve(baseDir, parts[0]);
    if (parts.length > 1 && anchors.containsKey('$file#${parts[1]}')) return anchors['$file#${parts[1]}'];
    return fileStart[file];
  }

  // 5. Mục lục: EPUB3 nav.xhtml, nếu không có thì toc.ncx (EPUB2).
  final toc = <TocEntry>[];
  final navItem = manifest.values.where((e) => (_attr(e, 'properties') ?? '').split(' ').contains('nav')).firstOrNull;
  if (navItem != null) {
    final navPath = _resolve(opfDir, _attr(navItem, 'href') ?? '');
    final navDir = p.posix.dirname(navPath) == '.' ? '' : p.posix.dirname(navPath);
    try {
      final doc = html_parser.parse(readText(navPath));
      final nav =
          doc.querySelectorAll('nav').where((n) {
            final t = '${n.attributes['epub:type'] ?? ''} ${n.attributes['type'] ?? ''} ${n.attributes['role'] ?? ''}';
            return t.contains('toc');
          }).firstOrNull ??
          doc.querySelector('nav');
      if (nav != null) {
        for (final a in nav.querySelectorAll('a')) {
          final href = a.attributes['href'];
          final idx = href == null ? null : locate(navDir, href);
          final label = a.text.replaceAll(RegExp(r'\s+'), ' ').trim();
          if (idx != null && label.isNotEmpty) {
            var depth = 0;
            for (dom.Element? e = a.parent; e != null && e != nav; e = e.parent) {
              if (e.localName == 'ol' || e.localName == 'ul') depth++;
            }
            toc.add(TocEntry(label, idx, level: (depth - 1).clamp(0, 3)));
          }
        }
      }
    } catch (_) {}
  }
  if (toc.isEmpty) {
    final ncxId = _els(opf, 'spine').map((e) => _attr(e, 'toc')).firstOrNull;
    final ncxItem =
        (ncxId != null ? manifest[ncxId] : null) ??
        manifest.values.where((e) => (_attr(e, 'media-type') ?? '').contains('ncx')).firstOrNull;
    if (ncxItem != null) {
      final ncxPath = _resolve(opfDir, _attr(ncxItem, 'href') ?? '');
      final ncxDir = p.posix.dirname(ncxPath) == '.' ? '' : p.posix.dirname(ncxPath);
      try {
        final ncx = XmlDocument.parse(readText(ncxPath));
        void walk(XmlElement parent, int level) {
          for (final np in parent.childElements.where((e) => e.name.local == 'navPoint')) {
            final label = _els(np, 'text').firstOrNull?.innerText.trim() ?? '';
            final src = _els(np, 'content').map((e) => _attr(e, 'src')).firstOrNull;
            final idx = src == null ? null : locate(ncxDir, src);
            if (idx != null && label.isNotEmpty) toc.add(TocEntry(label, idx, level: level.clamp(0, 3)));
            walk(np, level + 1);
          }
        }

        final navMap = _els(ncx, 'navMap').firstOrNull;
        if (navMap != null) walk(navMap, 0);
      } catch (_) {}
    }
  }
  if (toc.isEmpty) {
    for (var i = 0; i < paras.length; i++) {
      if (paras[i].heading > 0) toc.add(TocEntry(paras[i].text, i, level: paras[i].heading - 1));
    }
  }

  return EpubInfo(
    book: TextBook(paragraphs: paras, toc: toc),
    title: title,
    author: author.isEmpty ? null : author,
    cover: cover,
  );
}
