/// Cấu hình đăng nhập Google & Google Drive.
///
/// Đăng nhập Google trên Android cần "Web client ID" (OAuth client loại Web
/// application) của dự án Google Cloud. Mặc định dùng chung dự án với ứng
/// dụng Quản lý tài chính; có thể đổi khi build:
///   flutter build apk --dart-define=GOOGLE_SERVER_CLIENT_ID=xxx.apps.googleusercontent.com
/// Trong cùng dự án đó phải có thêm 1 OAuth client loại Android với
/// package name `io.github.nhanbyboy3309.doc_sach` và SHA-1 của khoá ký APK
/// (xem book-reader/README.md).
class AppConfig {
  static const googleServerClientId = String.fromEnvironment(
    'GOOGLE_SERVER_CLIENT_ID',
    defaultValue: '1041518508544-tlmmuuoj652v10a0u68juaeb8v4mi6p2.apps.googleusercontent.com',
  );

  /// Quyền chỉ truy cập các file do chính ứng dụng tạo trên Drive
  /// (giống ứng dụng Quản lý tài chính) – không đọc được file khác của bạn.
  static const driveScopes = ['https://www.googleapis.com/auth/drive.file'];

  /// Thư mục trên Google Drive chứa sách và dữ liệu đọc.
  static const driveFolderName = 'Đọc Sách';
}
