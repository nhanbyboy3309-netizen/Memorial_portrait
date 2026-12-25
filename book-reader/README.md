<img src="docs/icon.png" width="72" align="left" style="margin-right:12px">

# Đọc Sách

Ứng dụng đọc sách và quản lý tài liệu trên điện thoại Android, đồng bộ qua **Google Drive của chính người dùng**, theo cùng cách với ứng dụng Quản lý tài chính.

<br clear="left">

![Ảnh màn hình](docs/screenshots.jpg)

## Tính năng

| | |
|---|---|
| **Định dạng** | PDF, EPUB, TXT (UTF-8, UTF-16, có nhận diện "Chương …"), HTML |
| **Thư viện** | Bìa sách tự tạo từ trang đầu PDF / ảnh bìa EPUB, tìm kiếm, sắp xếp, lọc (đang đọc, chưa đọc, đã xong, yêu thích), xếp **kệ sách**, sửa tên/tác giả, thẻ "Đọc tiếp" |
| **Lưu trang đọc** | Tự lưu trang PDF / vị trí đoạn văn; mở lại đúng chỗ; thanh tiến độ % trên từng cuốn |
| **Đánh dấu trang** | Nút 🔖 trên thanh tiêu đề, danh sách đánh dấu để nhảy tới |
| **Bôi dòng** | Nhấn giữ để chọn chữ → **Bôi dòng**; 5 màu; chạm vào đoạn đã bôi để đổi màu, sửa, xoá |
| **Ghi chú** | Chọn chữ → **Ghi chú**, hoặc ghi chú cho cả trang/đoạn; tab **Ghi chú** tổng hợp mọi cuốn, tìm kiếm, sao chép ra Markdown |
| **Đọc thoải mái** | Mục lục (PDF outline, EPUB nav/ncx), cỡ chữ, giãn dòng, chữ có/không chân, nền Sáng / Giấy cũ / Xanh dịu / Tối, chế độ tối cho cả ứng dụng |
| **Đồng bộ Google Drive** | Đăng nhập Google → sách, vị trí đọc, đánh dấu, bôi dòng, ghi chú lưu trong thư mục **"Đọc Sách"** trên Drive; tự đồng bộ khi mở/thoát app và sau mỗi thay đổi; máy khác đăng nhập cùng tài khoản sẽ thấy sách (tải file về khi mở) |

### Đồng bộ hoạt động thế nào

* Quyền `drive.file`: ứng dụng **chỉ thấy các file do chính nó tạo**, không đọc được file khác trong Drive.
* Trên Drive: `Đọc Sách/library.json` (danh sách sách + vị trí đọc + ghi chú) và file gốc của từng cuốn sách.
* Gộp dữ liệu giữa nhiều máy: bản ghi sửa sau cùng thắng; tên sách và vị trí đọc được so riêng (đổi tên trên máy tính bảng không làm mất trang đang đọc trên điện thoại). Xoá sách trên một máy sẽ xoá trên mọi máy và trên Drive.
* Không có mạng thì vẫn đọc và ghi chú bình thường; lần sau có mạng sẽ đồng bộ.

## Cài lên điện thoại

1. Vào tab **Actions** của repo → chọn lần chạy mới nhất của **"Đọc Sách - build APK"** → tải **doc-sach-apk** (file `DocSach.apk`).
   Hoặc đẩy tag `reader-v1.0.0` để có bản phát hành trong mục **Releases**.
2. Mở file APK trên điện thoại, cho phép "Cài ứng dụng không rõ nguồn gốc".

## Cấu hình đăng nhập Google (làm 1 lần)

Đăng nhập Google trên Android cần khai báo ứng dụng trong Google Cloud. Dùng chung dự án với ứng dụng Quản lý tài chính:

1. Mở [Google Cloud Console](https://console.cloud.google.com/) → chọn dự án đang dùng cho ứng dụng tài chính
   (dự án có Web client ID `1041518508544-…apps.googleusercontent.com`).
2. **APIs & Services → Credentials → Create credentials → OAuth client ID → Android**:
   * Package name: `io.github.nhanbyboy3309.doc_sach`
   * SHA-1: `15:70:5B:4A:CF:FD:2F:3E:E0:DB:FA:43:84:04:91:B4:F8:FD:62:1E`
3. Kiểm tra **Google Drive API** đã bật (APIs & Services → Library).
4. Nếu màn hình đồng ý OAuth (OAuth consent screen) đang ở chế độ **Testing**, thêm các tài khoản Google sẽ dùng vào **Test users**.

Nếu muốn dùng dự án Google Cloud khác: tạo thêm OAuth client loại **Web application** trong dự án đó, rồi đặt biến
`GOOGLE_SERVER_CLIENT_ID` (Settings → Secrets and variables → Actions → **Variables**) bằng Web client ID mới.

### Khoá ký APK

SHA-1 ở trên là của khoá dùng chung `android/app/docsach-shared.keystore` có sẵn trong repo, để APK build ở đâu cũng đăng nhập được.
Khoá này công khai, nên nếu phát hành rộng rãi hãy dùng khoá riêng:

```bash
keytool -genkeypair -keystore docsach.jks -alias docsach -keyalg RSA -keysize 2048 -validity 36500
```

```bash
base64 -w0 docsach.jks
```

Thêm vào GitHub Secrets: `DOCSACH_KEYSTORE_BASE64` (chuỗi base64 ở trên), `DOCSACH_KEYSTORE_PASSWORD`, `DOCSACH_KEY_ALIAS`, `DOCSACH_KEY_PASSWORD`,
rồi khai báo SHA-1 của khoá mới (`keytool -list -v -keystore docsach.jks`) vào OAuth client Android.

## Phát triển

Cần Flutter 3.50+.

```bash
cd book-reader
```

```bash
flutter pub get
```

```bash
flutter test
```

```bash
flutter run
```

Kiểm tra toàn bộ luồng trên Linux desktop (giả lập giao diện Android, chụp màn hình từng bước):

```bash
SAMPLES=/thu-muc-co-sach-mau SHOTS=/thu-muc-luu-anh xvfb-run flutter test integration_test/app_test.dart -d linux
```

Thư mục `SAMPLES` cần có `nguoi_doc_sach.epub`, `The_Art_of_Reading.pdf`, `ghi_chep.txt`.

### Cấu trúc

```
lib/
  main.dart, app.dart          khởi động, khung 3 tab
  config.dart                  Google client ID, quyền Drive, tên thư mục Drive
  models/                      Book, Annotation, LibraryData (+ thuật toán gộp khi đồng bộ)
  services/
    library_store.dart         lưu thư viện trên máy, nhập sách, tạo bìa
    text_book.dart             tách EPUB / TXT / HTML thành đoạn văn + mục lục
    google_auth.dart           đăng nhập Google
    drive_api.dart             Google Drive REST API
    sync_service.dart          đồng bộ Drive
    settings.dart              cài đặt trên máy
  screens/                     thư viện, trình đọc PDF, trình đọc chữ, ghi chú, cài đặt
test/                          test gộp dữ liệu, đọc EPUB/TXT, đồng bộ 2 máy qua Drive giả lập
```
