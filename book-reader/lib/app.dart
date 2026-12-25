import 'package:material_ui/material_ui.dart';

import 'screens/library_screen.dart';
import 'screens/notes_screen.dart';
import 'screens/settings_screen.dart';
import 'services/google_auth.dart';
import 'services/library_store.dart';
import 'services/settings.dart';
import 'services/sync_service.dart';

/// Các dịch vụ dùng chung, lấy ra bằng `AppScope.of(context)`.
class AppScopeData {
  const AppScopeData({required this.store, required this.settings, required this.auth, required this.sync});
  final LibraryStore store;
  final AppSettings settings;
  final GoogleAuth auth;
  final SyncService sync;
}

class AppScope extends InheritedWidget {
  const AppScope({super.key, required this.data, required super.child});
  final AppScopeData data;

  static AppScopeData of(BuildContext context) => context.getInheritedWidgetOfExactType<AppScope>()!.data;

  @override
  bool updateShouldNotify(AppScope oldWidget) => oldWidget.data != data;
}

const seedColor = Color(0xFF8D5524);

class DocSachApp extends StatelessWidget {
  const DocSachApp({super.key, required this.scope});
  final AppScopeData scope;

  @override
  Widget build(BuildContext context) {
    return AppScope(
      data: scope,
      child: ListenableBuilder(
        listenable: scope.settings,
        builder: (context, _) => MaterialApp(
          title: 'Đọc Sách',
          debugShowCheckedModeBanner: false,
          locale: const Locale('vi'),
          supportedLocales: const [Locale('vi'), Locale('en')],
          localizationsDelegates: GlobalMaterialLocalizations.delegates,
          themeMode: scope.settings.themeMode,
          theme: ThemeData(colorSchemeSeed: seedColor, brightness: Brightness.light),
          darkTheme: ThemeData(colorSchemeSeed: seedColor, brightness: Brightness.dark),
          home: const HomeShell(),
        ),
      ),
    );
  }
}

class HomeShell extends StatefulWidget {
  const HomeShell({super.key});

  @override
  State<HomeShell> createState() => _HomeShellState();
}

class _HomeShellState extends State<HomeShell> {
  int _tab = 0;
  late final AppLifecycleListener _lifecycle;

  @override
  void initState() {
    super.initState();
    _lifecycle = AppLifecycleListener(
      onHide: () {
        final s = AppScope.of(context);
        s.store.save();
        s.sync.flush();
      },
      onResume: () {
        final s = AppScope.of(context);
        if (s.settings.autoSync) s.sync.sync();
      },
    );
  }

  @override
  void dispose() {
    _lifecycle.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: IndexedStack(index: _tab, children: const [LibraryScreen(), NotesScreen(), SettingsScreen()]),
      bottomNavigationBar: NavigationBar(
        selectedIndex: _tab,
        onDestinationSelected: (i) => setState(() => _tab = i),
        destinations: const [
          NavigationDestination(
            icon: Icon(Icons.auto_stories_outlined),
            selectedIcon: Icon(Icons.auto_stories),
            label: 'Thư viện',
          ),
          NavigationDestination(
            icon: Icon(Icons.edit_note_outlined),
            selectedIcon: Icon(Icons.edit_note),
            label: 'Ghi chú',
          ),
          NavigationDestination(
            icon: Icon(Icons.settings_outlined),
            selectedIcon: Icon(Icons.settings),
            label: 'Cài đặt',
          ),
        ],
      ),
    );
  }
}
