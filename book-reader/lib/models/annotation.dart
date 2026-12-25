/// Đánh dấu trang, đoạn bôi dòng hoặc ghi chú gắn với một cuốn sách.
enum AnnotationKind { bookmark, highlight, note }

class Annotation {
  Annotation({
    required this.id,
    required this.bookId,
    required this.kind,
    required this.section,
    this.start,
    this.end,
    this.text = '',
    this.note = '',
    this.color = defaultColor,
    required this.createdAt,
    required this.updatedAt,
    this.deleted = false,
  });

  static const int defaultColor = 0xFFFFEB3B;

  /// Màu bôi dòng có sẵn: vàng, xanh lá, xanh dương, hồng, cam.
  static const List<int> palette = [0xFFFFEB3B, 0xFF81C784, 0xFF64B5F6, 0xFFF48FB1, 0xFFFFB74D];

  final String id;
  final String bookId;
  final AnnotationKind kind;

  /// PDF: số trang (từ 1). Sách chữ: chỉ số đoạn văn (từ 0).
  final int section;

  /// Vị trí ký tự bắt đầu/kết thúc của đoạn bôi dòng trong trang/đoạn văn.
  final int? start;
  final int? end;

  /// Đoạn chữ được bôi (hoặc nhãn của đánh dấu trang).
  String text;
  String note;
  int color;
  final int createdAt;
  int updatedAt;
  bool deleted;

  bool get hasRange => start != null && end != null && end! > start!;

  Map<String, dynamic> toJson() => {
    'id': id,
    'bookId': bookId,
    'kind': kind.name,
    'section': section,
    if (start != null) 'start': start,
    if (end != null) 'end': end,
    'text': text,
    'note': note,
    'color': color,
    'createdAt': createdAt,
    'updatedAt': updatedAt,
    'deleted': deleted,
  };

  factory Annotation.fromJson(Map<String, dynamic> j) => Annotation(
    id: j['id'] as String,
    bookId: j['bookId'] as String,
    kind: AnnotationKind.values.firstWhere((k) => k.name == j['kind'], orElse: () => AnnotationKind.note),
    section: (j['section'] as num?)?.toInt() ?? 0,
    start: (j['start'] as num?)?.toInt(),
    end: (j['end'] as num?)?.toInt(),
    text: (j['text'] as String?) ?? '',
    note: (j['note'] as String?) ?? '',
    color: (j['color'] as num?)?.toInt() ?? defaultColor,
    createdAt: (j['createdAt'] as num?)?.toInt() ?? 0,
    updatedAt: (j['updatedAt'] as num?)?.toInt() ?? 0,
    deleted: (j['deleted'] as bool?) ?? false,
  );

  Annotation copy() => Annotation.fromJson(toJson());
}
