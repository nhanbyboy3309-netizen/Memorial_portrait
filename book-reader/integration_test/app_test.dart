// Chạy app thật (Linux desktop, giả lập giao diện Android) để kiểm tra các
// luồng chính và chụp màn hình:
//   SAMPLES=/đường/dẫn/thư-mục-sách SHOTS=/thư-mục-ảnh \
//   xvfb-run flutter test integration_test/app_test.dart -d linux
import 'dart:io';
import 'dart:ui' as ui;

import 'package:doc_sach/app.dart';
import 'package:doc_sach/models/annotation.dart';
import 'package:doc_sach/services/google_auth.dart';
import 'package:doc_sach/services/library_store.dart';
import 'package:doc_sach/services/settings.dart';
import 'package:doc_sach/services/sync_service.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:pdfrx/pdfrx.dart';
import 'package:shared_preferences/shared_preferences.dart';

final _shotKey = GlobalKey();
final _samples = Platform.environment['SAMPLES'] ?? '';
final _shots = Platform.environment['SHOTS'] ?? '';

Future<void> wait(WidgetTester t, [int ms = 600]) async {
  final end = DateTime.now().add(Duration(milliseconds: ms));
  while (DateTime.now().isBefore(end)) {
    await Future<void>.delayed(const Duration(milliseconds: 50));
    await t.pump();
  }
}

Future<void> shot(WidgetTester t, String name) async {
  await wait(t, 300);
  if (_shots.isEmpty) return;
  final boundary = _shotKey.currentContext!.findRenderObject()! as RenderRepaintBoundary;
  final img = await boundary.toImage(pixelRatio: 2);
  final png = await img.toByteData(format: ui.ImageByteFormat.png);
  await File('$_shots/$name.png').writeAsBytes(png!.buffer.asUint8List());
}

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('đọc sách, bôi dòng, ghi chú, đánh dấu trang', (t) async {
    debugDefaultTargetPlatformOverride = TargetPlatform.android;
    t.view.physicalSize = const Size(393 * 2, 830 * 2);
    t.view.devicePixelRatio = 2;
    pdfrxFlutterInitialize();
    SharedPreferences.setMockInitialValues({});

    final root = Directory('${Directory.systemTemp.path}/docsach-it');
    if (root.existsSync()) root.deleteSync(recursive: true);
    final store = await LibraryStore.open(root: root);
    final settings = await AppSettings.load();
    final auth = GoogleAuth();
    final sync = SyncService(store, auth, settings);
    for (final f in ['nguoi_doc_sach.epub', 'The_Art_of_Reading.pdf', 'ghi_chep.txt']) {
      await store.importFile('$_samples/$f');
    }
    expect(store.books.length, 3);
    final epub = store.books.firstWhere((b) => b.format == 'epub');
    expect(epub.title, 'Người đọc sách');
    final pdf = store.books.firstWhere((b) => b.isPdf);
    expect(pdf.totalUnits, 6);
    expect(store.coverFor(pdf).existsSync(), isTrue);

    await t.pumpWidget(
      RepaintBoundary(
        key: _shotKey,
        child: DocSachApp(
          scope: AppScopeData(store: store, settings: settings, auth: auth, sync: sync),
        ),
      ),
    );
    await wait(t, 1200);
    await shot(t, '01_thu_vien');

    // ---------------- EPUB
    await t.tap(find.text('Người đọc sách').first);
    await wait(t, 1500);
    expect(find.textContaining('Buổi sáng ở thư viện'), findsWidgets);
    await shot(t, '02_doc_epub');

    // Bôi dòng: nhấn giữ 1 từ -> chọn -> "Bôi dòng".
    final para = find.textContaining('Cô thủ thư già', findRichText: true).first;
    await t.longPress(para);
    await wait(t, 600);
    expect(find.text('Bôi dòng'), findsOneWidget);
    await shot(t, '03_menu_chon_chu');
    await t.tap(find.text('Bôi dòng'));
    await wait(t);
    var anns = store.annotationsFor(epub.id);
    expect(anns.single.kind, AnnotationKind.highlight);
    expect(anns.single.text, isNotEmpty);

    // Ghi chú: chọn đoạn khác -> "Ghi chú" -> nhập.
    await t.longPress(find.textContaining('gạch chân', findRichText: true).first);
    await wait(t, 600);
    await t.tap(find.text('Ghi chú'));
    await wait(t);
    await t.enterText(find.byType(TextField).last, 'Thói quen hay, mình cũng nên làm vậy.');
    await t.tap(find.text('Lưu'));
    await wait(t);
    anns = store.annotationsFor(epub.id);
    expect(anns.where((a) => a.note.isNotEmpty).length, 1);

    // Đánh dấu trang.
    await t.tap(find.byTooltip('Đánh dấu trang'));
    await wait(t);
    expect(store.annotationsFor(epub.id).where((a) => a.kind == AnnotationKind.bookmark).length, 1);
    await shot(t, '04_epub_boi_dong_ghi_chu');

    // Cuộn xuống -> vị trí đọc được lưu.
    await t.drag(find.byType(Scrollable).first, const Offset(0, -1400));
    await wait(t, 1500);
    expect(epub.position, greaterThan(0));
    final savedPos = epub.position;

    // Bảng ghi chú trong sách.
    await t.tap(find.byTooltip('Ghi chú trong sách'));
    await wait(t, 800);
    await shot(t, '05_bang_ghi_chu');
    await t.tap(find.text('Mục lục'));
    await wait(t, 600);
    await shot(t, '06_muc_luc');
    await t.tap(find.textContaining('Chương 3').last);
    await wait(t, 1000);

    // Cỡ chữ & màu nền giấy cũ.
    await t.tap(find.byTooltip('Cỡ chữ & màu nền'));
    await wait(t, 600);
    await t.tap(find.text('Giấy cũ'));
    await wait(t, 400);
    await shot(t, '07_cai_dat_hien_thi');
    Navigator.of(t.element(find.text('Giấy cũ'))).pop();
    await wait(t, 600);
    await shot(t, '08_doc_giay_cu');
    expect(epub.position, isNot(savedPos));

    await t.binding.handlePopRoute(); // nút Back của Android
    await wait(t, 800);

    // ---------------- PDF
    await t.tap(find.text('The Art of Reading').first);
    await wait(t, 2500);
    await shot(t, '09_doc_pdf');
    await t.tap(find.byTooltip('Đánh dấu trang'));
    await wait(t, 400);

    // Nhấn giữ chữ trên trang PDF -> Bôi dòng.
    final viewer = t.getRect(find.byType(PdfViewer));
    await t.longPressAt(Offset(viewer.left + viewer.width * 0.3, viewer.top + viewer.height * 0.24));
    await wait(t, 1000);
    await shot(t, '10_pdf_chon_chu');
    if (find.text('Bôi dòng').evaluate().isNotEmpty) {
      await t.tap(find.text('Bôi dòng'));
      await wait(t, 1200);
    }
    await shot(t, '11_pdf_boi_dong');

    // Sang trang 3 bằng mục lục.
    await t.tap(find.byTooltip('Mục lục & ghi chú'));
    await wait(t, 800);
    await shot(t, '12_pdf_muc_luc');
    await t.tap(find.text('Chapter 3'));
    await wait(t, 1500);
    expect(pdf.position, 3);
    await t.binding.handlePopRoute(); // nút Back của Android
    await wait(t, 800);
    await shot(t, '13_thu_vien_tien_do');

    // ---------------- Ghi chú & Cài đặt
    await t.tap(find.text('Ghi chú').last);
    await wait(t, 800);
    await shot(t, '14_tab_ghi_chu');
    await t.tap(find.text('Cài đặt').last);
    await wait(t, 800);
    await shot(t, '15_cai_dat');

    // Nhấn giữ sách -> bảng thao tác.
    await t.tap(find.text('Thư viện').last);
    await wait(t, 600);
    await t.longPress(find.text('ghi chep').first);
    await wait(t, 800);
    await shot(t, '16_thao_tac_sach');

    await store.save();
    debugDefaultTargetPlatformOverride = null;
  });
}
