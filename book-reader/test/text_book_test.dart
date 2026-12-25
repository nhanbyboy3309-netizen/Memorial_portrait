import 'dart:convert';
import 'dart:typed_data';

import 'package:archive/archive.dart';
import 'package:doc_sach/services/text_book.dart';
import 'package:flutter_test/flutter_test.dart';

Uint8List buildEpub({bool epub3 = true}) {
  final a = Archive();
  void add(String name, String content) {
    final b = utf8.encode(content);
    a.addFile(ArchiveFile(name, b.length, b));
  }

  add('mimetype', 'application/epub+zip');
  add('META-INF/container.xml', '''<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>''');
  add('OEBPS/content.opf', '''<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>Dế Mèn phiêu lưu ký</dc:title><dc:creator>Tô Hoài</dc:creator>
    <meta name="cover" content="cov"/>
  </metadata>
  <manifest>
    ${epub3 ? '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>' : ''}
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="c1" href="text/ch%201.xhtml" media-type="application/xhtml+xml"/>
    <item id="c2" href="text/ch2.xhtml" media-type="application/xhtml+xml"/>
    <item id="cov" href="img/cover.jpg" media-type="image/jpeg"/>
  </manifest>
  <spine toc="ncx"><itemref idref="c1"/><itemref idref="c2"/></spine>
</package>''');
  add('OEBPS/nav.xhtml', '''<html xmlns:epub="http://www.idpf.org/2007/ops"><body>
<nav epub:type="toc"><ol>
  <li><a href="text/ch%201.xhtml">Chương 1</a></li>
  <li><a href="text/ch2.xhtml">Chương 2</a><ol><li><a href="text/ch2.xhtml#s2">Mục 2.1</a></li></ol></li>
</ol></nav></body></html>''');
  add('OEBPS/toc.ncx', '''<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/"><navMap>
  <navPoint id="n1"><navLabel><text>Chương một</text></navLabel><content src="text/ch%201.xhtml"/></navPoint>
  <navPoint id="n2"><navLabel><text>Chương hai</text></navLabel><content src="text/ch2.xhtml"/>
    <navPoint id="n3"><navLabel><text>Mục 2.1</text></navLabel><content src="text/ch2.xhtml#s2"/></navPoint>
  </navPoint>
</navMap></ncx>''');
  add('OEBPS/text/ch 1.xhtml', '''<html><head><title>x</title><style>p{}</style></head><body>
<h1>Chương 1</h1><p>Tôi sống độc lập   từ thuở bé.</p><p>Dòng một<br/>dòng hai</p></body></html>''');
  add('OEBPS/text/ch2.xhtml', '''<html><body><h1>Chương 2</h1><div><p>Đoạn A.</p>
<p id="s2">Đoạn <b>B</b> có chữ <i>nghiêng</i>.</p></div><script>alert(1)</script></body></html>''');
  a.addFile(ArchiveFile('OEBPS/img/cover.jpg', 3, [1, 2, 3]));
  return Uint8List.fromList(ZipEncoder().encode(a));
}

void main() {
  for (final v3 in [true, false]) {
    test('EPUB${v3 ? '3 nav' : '2 ncx'}: metadata, paragraphs, toc, cover', () {
      final info = parseEpub(buildEpub(epub3: v3));
      expect(info.title, 'Dế Mèn phiêu lưu ký');
      expect(info.author, 'Tô Hoài');
      expect(info.cover, [1, 2, 3]);
      final texts = info.book.paragraphs.map((p) => p.text).toList();
      expect(texts, [
        'Chương 1',
        'Tôi sống độc lập từ thuở bé.',
        'Dòng một\ndòng hai',
        'Chương 2',
        'Đoạn A.',
        'Đoạn B có chữ nghiêng.',
      ]);
      expect(info.book.paragraphs[0].heading, 1);
      final toc = info.book.toc.map((t) => '${t.title}@${t.paragraph}/${t.level}').toList();
      expect(
        toc,
        v3 ? ['Chương 1@0/0', 'Chương 2@3/0', 'Mục 2.1@5/1'] : ['Chương một@0/0', 'Chương hai@3/0', 'Mục 2.1@5/1'],
      );
      expect(info.book.chapterAt(4), v3 ? 'Chương 2' : 'Chương hai');

      // Lưu đệm rồi đọc lại cho kết quả y hệt.
      final again = TextBook.fromJson(jsonDecode(jsonEncode(info.book.toJson())) as Map<String, dynamic>)!;
      expect(again.paragraphs.map((p) => p.text).toList(), texts);
      expect(again.toc.length, info.book.toc.length);
    });
  }

  test('TXT: UTF-8 BOM, UTF-16, chapter headings', () {
    final s = '\uFEFFCHƯƠNG 1: Khởi đầu\r\n\r\nNgày xưa   có một\tcô bé.\nHồi II\nHết';
    final tb = parseTxt(Uint8List.fromList(utf8.encode(s)));
    expect(tb.paragraphs.map((p) => p.text), ['CHƯƠNG 1: Khởi đầu', 'Ngày xưa có một cô bé.', 'Hồi II', 'Hết']);
    expect(tb.toc.map((t) => t.paragraph), [0, 2]);

    final utf16 = <int>[0xFF, 0xFE];
    for (final c in 'Xin chào'.codeUnits) {
      utf16
        ..add(c & 0xFF)
        ..add(c >> 8);
    }
    expect(parseTxt(Uint8List.fromList(utf16)).paragraphs.single.text, 'Xin chào');
  });

  test('HTML: headings become table of contents', () {
    final tb = parseHtml('<h2>Phần 1</h2><p>a</p><ul><li>b</li><li>c</li></ul><h2>Phần 2</h2>');
    expect(tb.paragraphs.map((p) => p.text), ['Phần 1', 'a', 'b', 'c', 'Phần 2']);
    expect(tb.toc.map((t) => t.title), ['Phần 1', 'Phần 2']);
  });
}
