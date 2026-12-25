import 'package:material_ui/material_ui.dart';

import '../app.dart';
import '../services/sync_service.dart';

/// Biểu tượng trạng thái đồng bộ trên thanh tiêu đề; bấm để đồng bộ ngay.
class SyncButton extends StatelessWidget {
  const SyncButton({super.key});

  @override
  Widget build(BuildContext context) {
    final s = AppScope.of(context);
    return ListenableBuilder(
      listenable: s.sync,
      builder: (context, _) {
        final state = s.sync.state;
        final (icon, tip) = switch (state) {
          SyncState.off => (Icons.cloud_off_outlined, 'Chưa đăng nhập Google Drive'),
          SyncState.syncing => (Icons.sync, s.sync.status.isEmpty ? 'Đang đồng bộ…' : s.sync.status),
          SyncState.error => (Icons.sync_problem, s.sync.error ?? 'Lỗi đồng bộ'),
          SyncState.idle => (Icons.cloud_done_outlined, 'Đã đồng bộ Google Drive'),
        };
        return IconButton(
          tooltip: tip,
          icon: state == SyncState.syncing
              ? const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.2))
              : Icon(icon, color: state == SyncState.error ? Theme.of(context).colorScheme.error : null),
          onPressed: () async {
            final messenger = ScaffoldMessenger.of(context);
            if (state == SyncState.off) {
              if (!s.auth.isSupported) {
                messenger.showSnackBar(const SnackBar(content: Text('Đồng bộ Google Drive chỉ có trên điện thoại.')));
                return;
              }
              final ok = await s.auth.signIn();
              if (!ok && s.auth.lastError != null) {
                messenger.showSnackBar(SnackBar(content: Text(s.auth.lastError!)));
              }
              return;
            }
            await s.sync.sync();
            messenger.showSnackBar(
              SnackBar(
                content: Text(s.sync.error ?? 'Đã đồng bộ với Google Drive.'),
                duration: const Duration(seconds: 2),
              ),
            );
          },
        );
      },
    );
  }
}
