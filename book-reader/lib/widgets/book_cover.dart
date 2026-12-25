import 'package:material_ui/material_ui.dart';

import '../app.dart';
import '../models/book.dart';

/// Ảnh bìa sách; nếu chưa có thì vẽ bìa màu kèm tên sách.
class BookCover extends StatelessWidget {
  const BookCover({super.key, required this.book, this.width});
  final Book book;
  final double? width;

  static const _colors = [
    Color(0xFF6D4C41),
    Color(0xFF455A64),
    Color(0xFF00695C),
    Color(0xFF5E35B1),
    Color(0xFFAD1457),
    Color(0xFF2E7D32),
    Color(0xFF1565C0),
    Color(0xFFEF6C00),
  ];

  @override
  Widget build(BuildContext context) {
    final store = AppScope.of(context).store;
    final file = store.coverFor(book);
    final hasFile = store.hasLocalFile(book);
    Widget child;
    if (file.existsSync()) {
      child = Image.file(
        file,
        key: ValueKey('${file.path}-${file.lastModifiedSync().millisecondsSinceEpoch}'),
        fit: BoxFit.cover,
        width: double.infinity,
        height: double.infinity,
        errorBuilder: (_, _, _) => _fallback(),
      );
    } else {
      child = _fallback();
    }
    return AspectRatio(
      aspectRatio: 2 / 3,
      child: ClipRRect(
        borderRadius: BorderRadius.circular(6),
        child: Stack(
          fit: StackFit.expand,
          children: [
            child,
            Positioned(left: 4, top: 4, child: _Badge(book.format.toUpperCase())),
            if (!hasFile)
              const Positioned(
                right: 4,
                top: 4,
                child: CircleAvatar(
                  radius: 12,
                  backgroundColor: Colors.black54,
                  child: Icon(Icons.cloud_download_outlined, size: 14, color: Colors.white),
                ),
              ),
          ],
        ),
      ),
    );
  }

  Widget _fallback() {
    final color = _colors[book.id.hashCode.abs() % _colors.length];
    return Container(
      decoration: BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [color, Color.lerp(color, Colors.black, 0.35)!],
        ),
      ),
      padding: const EdgeInsets.fromLTRB(10, 28, 10, 10),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(
            child: Text(
              book.title,
              maxLines: 6,
              overflow: TextOverflow.fade,
              style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w700, fontSize: 15, height: 1.2),
            ),
          ),
          if (book.author.isNotEmpty)
            Text(book.author, maxLines: 2, style: const TextStyle(color: Colors.white70, fontSize: 11)),
        ],
      ),
    );
  }
}

class _Badge extends StatelessWidget {
  const _Badge(this.text);
  final String text;

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
    decoration: BoxDecoration(color: Colors.black54, borderRadius: BorderRadius.circular(4)),
    child: Text(
      text,
      style: const TextStyle(color: Colors.white, fontSize: 9, fontWeight: FontWeight.w700),
    ),
  );
}
