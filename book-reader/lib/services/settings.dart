import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Màu nền khi đọc sách chữ.
enum ReaderTheme {
  light('Sáng', Color(0xFFFFFFFF), Color(0xFF1F1F1F)),
  sepia('Giấy cũ', Color(0xFFF5ECD7), Color(0xFF3B2F1E)),
  green('Xanh dịu', Color(0xFFDCEBDD), Color(0xFF1E2B20)),
  dark('Tối', Color(0xFF121212), Color(0xFFD6D6D6));

  const ReaderTheme(this.label, this.background, this.foreground);
  final String label;
  final Color background;
  final Color foreground;
}

/// Cài đặt riêng của máy này (không đồng bộ).
class AppSettings extends ChangeNotifier {
  AppSettings._(this._p);

  static Future<AppSettings> load() async => AppSettings._(await SharedPreferences.getInstance());

  final SharedPreferences _p;

  ThemeMode get themeMode => ThemeMode.values[_p.getInt('themeMode') ?? 0];
  set themeMode(ThemeMode v) => _set(() => _p.setInt('themeMode', v.index));

  double get fontSize => _p.getDouble('fontSize') ?? 18;
  set fontSize(double v) => _set(() => _p.setDouble('fontSize', v));

  double get lineHeight => _p.getDouble('lineHeight') ?? 1.6;
  set lineHeight(double v) => _set(() => _p.setDouble('lineHeight', v));

  bool get serif => _p.getBool('serif') ?? true;
  set serif(bool v) => _set(() => _p.setBool('serif', v));

  ReaderTheme get readerTheme =>
      ReaderTheme.values[(_p.getInt('readerTheme') ?? 0).clamp(0, ReaderTheme.values.length - 1)];
  set readerTheme(ReaderTheme v) => _set(() => _p.setInt('readerTheme', v.index));

  bool get autoSync => _p.getBool('autoSync') ?? true;
  set autoSync(bool v) => _set(() => _p.setBool('autoSync', v));

  /// Tự tải các sách chưa có trên máy về khi đồng bộ.
  bool get autoDownload => _p.getBool('autoDownload') ?? false;
  set autoDownload(bool v) => _set(() => _p.setBool('autoDownload', v));

  DateTime? get lastSync {
    final v = _p.getInt('lastSync');
    return v == null ? null : DateTime.fromMillisecondsSinceEpoch(v);
  }

  set lastSync(DateTime? v) =>
      _set(() => v == null ? _p.remove('lastSync') : _p.setInt('lastSync', v.millisecondsSinceEpoch));

  String get librarySort => _p.getString('librarySort') ?? 'recent';
  set librarySort(String v) => _set(() => _p.setString('librarySort', v));

  bool get libraryGrid => _p.getBool('libraryGrid') ?? true;
  set libraryGrid(bool v) => _set(() => _p.setBool('libraryGrid', v));

  void _set(Future<bool> Function() write) {
    write();
    notifyListeners();
  }
}
