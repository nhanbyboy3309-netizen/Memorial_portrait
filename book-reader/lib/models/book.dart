/// Một cuốn sách / tài liệu trong thư viện.
///
/// Dữ liệu chia làm 2 nhóm, mỗi nhóm có mốc thời gian riêng để khi đồng bộ
/// giữa nhiều máy không ghi đè lẫn nhau:
/// - Thông tin sách (tên, tác giả, kệ, yêu thích, đã xoá...) -> [updatedAt].
/// - Vị trí đọc (trang/đoạn, tiến độ, đã đọc xong) -> [posUpdatedAt].
class Book {
  Book({
    required this.id,
    required this.title,
    required this.format,
    required this.ext,
    this.author = '',
    this.fileSize = 0,
    this.collection = '',
    this.favorite = false,
    this.finished = false,
    this.deleted = false,
    required this.addedAt,
    required this.updatedAt,
    this.position = 0,
    this.progress = 0,
    this.totalUnits = 0,
    this.lastReadAt = 0,
    this.posUpdatedAt = 0,
    this.driveFileId,
  });

  final String id;
  String title;
  String author;

  /// pdf | epub | txt | html
  final String format;

  /// Phần mở rộng của file gốc, ví dụ ".pdf".
  final String ext;
  int fileSize;

  /// Tên kệ sách (rỗng = chưa xếp kệ).
  String collection;
  bool favorite;
  bool finished;

  /// Đã xoá (giữ lại bản ghi để máy khác biết mà xoá theo).
  bool deleted;
  final int addedAt;
  int updatedAt;

  /// PDF: số trang (bắt đầu từ 1). Sách chữ: chỉ số đoạn văn (bắt đầu từ 0).
  int position;

  /// Tiến độ đọc 0..1.
  double progress;

  /// Tổng số trang (PDF) hoặc số đoạn văn (sách chữ).
  int totalUnits;
  int lastReadAt;
  int posUpdatedAt;

  /// ID file trên Google Drive (null = chưa tải lên).
  String? driveFileId;

  bool get isPdf => format == 'pdf';
  String get fileName => '$id$ext';

  Map<String, dynamic> toJson() => {
    'id': id,
    'title': title,
    'author': author,
    'format': format,
    'ext': ext,
    'fileSize': fileSize,
    'collection': collection,
    'favorite': favorite,
    'finished': finished,
    'deleted': deleted,
    'addedAt': addedAt,
    'updatedAt': updatedAt,
    'position': position,
    'progress': progress,
    'totalUnits': totalUnits,
    'lastReadAt': lastReadAt,
    'posUpdatedAt': posUpdatedAt,
    if (driveFileId != null) 'driveFileId': driveFileId,
  };

  factory Book.fromJson(Map<String, dynamic> j) => Book(
    id: j['id'] as String,
    title: (j['title'] as String?) ?? '',
    author: (j['author'] as String?) ?? '',
    format: (j['format'] as String?) ?? 'pdf',
    ext: (j['ext'] as String?) ?? '.pdf',
    fileSize: (j['fileSize'] as num?)?.toInt() ?? 0,
    collection: (j['collection'] as String?) ?? '',
    favorite: (j['favorite'] as bool?) ?? false,
    finished: (j['finished'] as bool?) ?? false,
    deleted: (j['deleted'] as bool?) ?? false,
    addedAt: (j['addedAt'] as num?)?.toInt() ?? 0,
    updatedAt: (j['updatedAt'] as num?)?.toInt() ?? 0,
    position: (j['position'] as num?)?.toInt() ?? 0,
    progress: (j['progress'] as num?)?.toDouble() ?? 0,
    totalUnits: (j['totalUnits'] as num?)?.toInt() ?? 0,
    lastReadAt: (j['lastReadAt'] as num?)?.toInt() ?? 0,
    posUpdatedAt: (j['posUpdatedAt'] as num?)?.toInt() ?? 0,
    driveFileId: j['driveFileId'] as String?,
  );

  Book copy() => Book.fromJson(toJson());
}
