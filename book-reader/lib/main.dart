import 'package:material_ui/material_ui.dart';
import 'package:pdfrx/pdfrx.dart';

import 'app.dart';
import 'services/google_auth.dart';
import 'services/library_store.dart';
import 'services/settings.dart';
import 'services/sync_service.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  pdfrxFlutterInitialize();
  final settings = await AppSettings.load();
  final store = await LibraryStore.open();
  final auth = GoogleAuth();
  final sync = SyncService(store, auth, settings);
  runApp(
    DocSachApp(
      scope: AppScopeData(store: store, settings: settings, auth: auth, sync: sync),
    ),
  );
  // Đăng nhập lại im lặng (nếu đã đăng nhập trước đó) -> tự đồng bộ.
  auth.init();
}
