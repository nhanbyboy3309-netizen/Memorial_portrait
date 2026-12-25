import 'package:material_ui/material_ui.dart';

import '../models/annotation.dart';

/// Kết quả hộp thoại sửa ghi chú.
class NoteResult {
  const NoteResult(this.note, this.color);
  final String note;
  final int color;
}

/// Hộp thoại nhập/sửa ghi chú, kèm chọn màu bôi dòng.
Future<NoteResult?> showNoteDialog(
  BuildContext context, {
  String title = 'Ghi chú',
  String quote = '',
  String initialNote = '',
  int initialColor = Annotation.defaultColor,
  bool showColors = true,
}) {
  final ctrl = TextEditingController(text: initialNote);
  var color = initialColor;
  return showDialog<NoteResult>(
    context: context,
    builder: (context) => StatefulBuilder(
      builder: (context, setState) => AlertDialog(
        title: Text(title),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (quote.isNotEmpty)
                Container(
                  width: double.infinity,
                  margin: const EdgeInsets.only(bottom: 12),
                  padding: const EdgeInsets.all(10),
                  decoration: BoxDecoration(
                    color: Color(color).withValues(alpha: 0.35),
                    borderRadius: BorderRadius.circular(6),
                  ),
                  child: Text(
                    quote,
                    maxLines: 6,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontStyle: FontStyle.italic),
                  ),
                ),
              TextField(
                controller: ctrl,
                autofocus: true,
                minLines: 3,
                maxLines: 8,
                decoration: const InputDecoration(hintText: 'Viết ghi chú…', border: OutlineInputBorder()),
              ),
              if (showColors) ...[
                const SizedBox(height: 12),
                ColorRow(selected: color, onSelected: (c) => setState(() => color = c)),
              ],
            ],
          ),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context), child: const Text('Huỷ')),
          FilledButton(
            onPressed: () => Navigator.pop(context, NoteResult(ctrl.text.trim(), color)),
            child: const Text('Lưu'),
          ),
        ],
      ),
    ),
  );
}

class ColorRow extends StatelessWidget {
  const ColorRow({super.key, required this.selected, required this.onSelected});
  final int selected;
  final ValueChanged<int> onSelected;

  @override
  Widget build(BuildContext context) {
    return Wrap(
      spacing: 10,
      children: [
        for (final c in Annotation.palette)
          GestureDetector(
            onTap: () => onSelected(c),
            child: Container(
              width: 32,
              height: 32,
              decoration: BoxDecoration(
                color: Color(c),
                shape: BoxShape.circle,
                border: Border.all(
                  color: c == selected ? Theme.of(context).colorScheme.onSurface : Colors.black12,
                  width: c == selected ? 3 : 1,
                ),
              ),
            ),
          ),
      ],
    );
  }
}

Future<bool> confirm(BuildContext context, String title, String message, {String ok = 'Xoá'}) async {
  final r = await showDialog<bool>(
    context: context,
    builder: (context) => AlertDialog(
      title: Text(title),
      content: Text(message),
      actions: [
        TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Huỷ')),
        FilledButton(onPressed: () => Navigator.pop(context, true), child: Text(ok)),
      ],
    ),
  );
  return r ?? false;
}
