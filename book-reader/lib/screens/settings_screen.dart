import 'package:material_ui/material_ui.dart';

import '../app.dart';
import '../config.dart';
import '../services/sync_service.dart';

class SettingsScreen extends StatelessWidget {
  const SettingsScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final s = AppScope.of(context);
    return Scaffold(
      appBar: AppBar(title: const Text('Cài đặt')),
      body: ListenableBuilder(
        listenable: Listenable.merge([s.auth, s.sync, s.settings, s.store]),
        builder: (context, _) {
          final acc = s.auth.account;
          final last = s.settings.lastSync;
          final missing = s.store.books.where((b) => !s.store.hasLocalFile(b) && b.driveFileId != null).toList();
          return ListView(
            children: [
              const _Header('Google Drive'),
              if (!s.auth.isSupported)
                const ListTile(
                  leading: Icon(Icons.info_outline),
                  title: Text('Đồng bộ Google Drive chỉ có trên điện thoại Android.'),
                )
              else if (acc == null)
                ListTile(
                  leading: const Icon(Icons.account_circle_outlined, size: 40),
                  title: const Text('Chưa đăng nhập'),
                  subtitle: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Text(
                        'Đăng nhập Google để lưu sách, trang đang đọc, đánh dấu và ghi chú lên Drive của bạn, dùng chung trên nhiều máy.',
                      ),
                      const SizedBox(height: 8),
                      FilledButton.icon(
                        onPressed: s.auth.signIn,
                        icon: const Icon(Icons.login),
                        label: const Text('Đăng nhập Google'),
                      ),
                    ],
                  ),
                )
              else
                ListTile(
                  leading: CircleAvatar(
                    backgroundImage: acc.photoUrl != null ? NetworkImage(acc.photoUrl!) : null,
                    child: acc.photoUrl == null
                        ? Text((acc.displayName ?? acc.email).characters.first.toUpperCase())
                        : null,
                  ),
                  title: Text(acc.displayName ?? acc.email),
                  subtitle: Text(acc.email),
                  trailing: TextButton(onPressed: () => _signOut(context), child: const Text('Đăng xuất')),
                ),
              if (s.auth.lastError != null)
                ListTile(
                  leading: Icon(Icons.error_outline, color: Theme.of(context).colorScheme.error),
                  title: Text(s.auth.lastError!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
                ),
              if (acc != null) ...[
                ListTile(
                  leading: s.sync.state == SyncState.syncing
                      ? const SizedBox(width: 24, height: 24, child: CircularProgressIndicator(strokeWidth: 2))
                      : const Icon(Icons.sync),
                  title: const Text('Đồng bộ ngay'),
                  subtitle: Text(
                    s.sync.state == SyncState.syncing
                        ? (s.sync.status.isEmpty ? 'Đang đồng bộ…' : s.sync.status)
                        : s.sync.error ?? (last == null ? 'Chưa đồng bộ lần nào' : 'Lần cuối: ${_time(last)}'),
                  ),
                  onTap: s.sync.state == SyncState.syncing ? null : s.sync.sync,
                ),
                SwitchListTile(
                  secondary: const Icon(Icons.autorenew),
                  title: const Text('Tự động đồng bộ'),
                  subtitle: const Text('Khi mở ứng dụng, khi thoát và sau mỗi lần thay đổi'),
                  value: s.settings.autoSync,
                  onChanged: (v) => s.settings.autoSync = v,
                ),
                SwitchListTile(
                  secondary: const Icon(Icons.download_for_offline_outlined),
                  title: const Text('Tự tải sách về máy'),
                  subtitle: const Text(
                    'Tải các sách thêm từ máy khác về luôn (tốn dung lượng). Tắt: chỉ tải khi mở sách.',
                  ),
                  value: s.settings.autoDownload,
                  onChanged: (v) => s.settings.autoDownload = v,
                ),
                if (missing.isNotEmpty)
                  ListTile(
                    leading: const Icon(Icons.cloud_download_outlined),
                    title: Text('Tải ${missing.length} sách chưa có trên máy'),
                    onTap: () async {
                      for (final b in missing) {
                        try {
                          await s.sync.downloadBook(b);
                        } catch (_) {}
                      }
                    },
                  ),
                ListTile(
                  leading: const Icon(Icons.folder_outlined),
                  title: Text('Thư mục trên Drive: "${AppConfig.driveFolderName}"'),
                  subtitle: const Text('Ứng dụng chỉ truy cập các file do chính nó tạo (quyền drive.file).'),
                ),
              ],
              const _Header('Giao diện'),
              ListTile(
                leading: const Icon(Icons.brightness_6_outlined),
                title: const Text('Chế độ màu'),
                subtitle: Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: SegmentedButton<ThemeMode>(
                    showSelectedIcon: false,
                    segments: const [
                      ButtonSegment(value: ThemeMode.system, label: Text('Tự động')),
                      ButtonSegment(value: ThemeMode.light, label: Text('Sáng')),
                      ButtonSegment(value: ThemeMode.dark, label: Text('Tối')),
                    ],
                    selected: {s.settings.themeMode},
                    onSelectionChanged: (v) => s.settings.themeMode = v.first,
                  ),
                ),
              ),
              const _Header('Thống kê'),
              ListTile(
                leading: const Icon(Icons.library_books_outlined),
                title: Text(
                  '${s.store.books.length} sách · ${s.store.books.where((b) => b.finished).length} đã đọc xong',
                ),
                subtitle: Text('${s.store.allAnnotations.length} ghi chú, bôi dòng và đánh dấu trang'),
              ),
              const AboutListTile(
                icon: Icon(Icons.info_outline),
                applicationName: 'Đọc Sách',
                applicationVersion: '1.0.0',
                aboutBoxChildren: [
                  Text(
                    'Đọc PDF, EPUB, TXT, HTML. Lưu trang đang đọc, đánh dấu trang, bôi dòng, ghi chú và đồng bộ qua Google Drive.',
                  ),
                ],
                child: Text('Giới thiệu'),
              ),
            ],
          );
        },
      ),
    );
  }

  Future<void> _signOut(BuildContext context) async {
    final s = AppScope.of(context);
    final ok = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Đăng xuất Google?'),
        content: const Text(
          'Sách và ghi chú vẫn còn trên máy và trên Drive. Sẽ không đồng bộ nữa cho tới khi đăng nhập lại.',
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Huỷ')),
          FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('Đăng xuất')),
        ],
      ),
    );
    if (ok == true) await s.auth.signOut();
  }

  static String _time(DateTime d) {
    String two(int v) => v.toString().padLeft(2, '0');
    return '${two(d.hour)}:${two(d.minute)} ${two(d.day)}/${two(d.month)}/${d.year}';
  }
}

class _Header extends StatelessWidget {
  const _Header(this.text);
  final String text;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.fromLTRB(16, 20, 16, 4),
    child: Text(
      text,
      style: Theme.of(context).textTheme.titleSmall?.copyWith(color: Theme.of(context).colorScheme.primary),
    ),
  );
}
