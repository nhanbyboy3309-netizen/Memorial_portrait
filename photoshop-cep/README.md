# ID Booth (CEP): panel cho Photoshop 2019–2024

Bản CEP (panel HTML đời cũ) của ID Booth. Tính năng giống bản UXP trong `../photoshop-plugin/`, nhưng **không cần Creative Cloud hay UXP Developer Tool**: chỉ chép thư mục và bật một khoá registry.

Chạy được trên Photoshop CC 2019 (20.0) đến 2024. Adobe đang dần bỏ CEP, nên các bản Photoshop mới về sau có thể không còn hỗ trợ.

## Cài trên Windows

1. Giải nén, có thư mục `photoshop-cep`.
2. Tắt Photoshop.
3. Nhấp đúp **`install-windows.bat`**. File này:
   - chép panel vào `%APPDATA%\Adobe\CEP\extensions\com.memorialportrait.idbooth.cep`,
   - bật `PlayerDebugMode` (cho phép panel không ký số) trong `HKEY_CURRENT_USER\Software\Adobe\CSXS.9`–`CSXS.12`.
   Không cần quyền admin.
4. Mở Photoshop, vào **Window › Extensions (legacy) › ID Booth**.

Gỡ: chạy `uninstall-windows.bat`.

## Cài trên macOS

Nhấp đúp `install-mac.command` (lần đầu có thể phải chuột phải › Open), rồi mở lại Photoshop.

## Dùng

Giống bản UXP:

1. **Nhận ảnh**: chọn thư mục mà phần mềm chụp (EOS Utility, digiCamControl, Camera Windows…) lưu ảnh vào, bấm **Bắt đầu theo dõi**. Ảnh mới sẽ tự mở trong Photoshop, kèm khung đúng tỉ lệ.
2. **Tỉ lệ & xử lý**: chọn khổ ảnh, DPI và Action. Kéo khung (vùng chọn) tới chỗ đẹp, bấm **Cắt & chạy action**. Tích *Tự động…* thì ảnh mới vào là được xử lý ngay.
3. **Lưu & QR**: bấm **Lưu, tải lên Drive & tạo QR**. Panel xuất JPEG, gửi lên Google Apps Script (action `savePhoto`), nhận mã `MPddmmyyNNN` và hiện mã QR lớn cho khách quét.

Trong **⚙ Cài đặt**: URL Apps Script (kết thúc bằng `/exec`), mẫu link QR (`{driveLink}` hoặc `https://…/?photoId={id}`), thư mục lưu ảnh thành phẩm, URL lệnh chụp (tuỳ chọn).

Action không được có bước *Save* hay *Close*: panel tự lưu.

## Không thấy panel?

- Menu **Window › Extensions (legacy)** không có hoặc bị mờ: bản Photoshop đã bị gỡ phần CEP. Khi đó dùng cách khác (script `.jsx`).
- Có menu nhưng không có **ID Booth**: kiểm tra thư mục `%APPDATA%\Adobe\CEP\extensions\com.memorialportrait.idbooth.cep\CSXS\manifest.xml` có tồn tại không, rồi chạy lại `install-windows.bat` và khởi động lại Photoshop.
- Panel trắng trơn: bấm chuột phải vào panel › *Reload*, hoặc mở lại Photoshop.

## Cấu trúc

| File | Vai trò |
| --- | --- |
| `CSXS/manifest.xml` | Khai báo panel, bật Node.js trong panel |
| `index.html`, `styles.css`, `js/main.js` | Giao diện, theo dõi thư mục, tải lên Drive, QR |
| `jsx/host.jsx` | ExtendScript chạy trong Photoshop: mở ảnh, đặt khung, cắt, đổi cỡ, chạy Action, xuất JPEG |
