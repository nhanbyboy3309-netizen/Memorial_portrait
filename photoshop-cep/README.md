# ID Booth: panel Photoshop cho ID Photo Booth (bản offline, không dùng AI)

Panel CEP cho Photoshop 2019–2024 (đã nhắm Photoshop 2022), đi kèm web app
[ID Photo Booth](https://github.com/nhanbyboy3309-netizen/ID-photobooth) (`https://idphotomoments.ai.studio/`).
Chỉnh ảnh bằng Photoshop thay cho AI, rồi đẩy ảnh đã chỉnh lên **cùng hệ thống** với web app:
cùng Apps Script, cùng Sheet, cùng thư mục Drive, cùng dãy mã `IPddmmyyNNN`, và QR giống hệt.

## Quy trình

1. **Ảnh chụp**
   - **Máy ảnh** (Canon): chụp bằng EOS Utility (*Remote Shooting*), hoặc digiCamControl, rồi lưu vào một thư mục. Chọn thư mục đó và bấm **Bắt đầu nhận ảnh**: ảnh mới tự mở trong Photoshop. Nút 📷 gửi lệnh chụp tới digiCamControl (cài URL trong ⚙).
   - **Webcam**: chọn webcam (máy Canon dùng *EOS Webcam Utility* cũng hiện ở đây), bấm **Bật**, căn mặt vào khung rồi bấm **Chụp**. Có tuỳ chọn đếm ngược 3 giây.
   - **Mở ảnh**: chọn ảnh có sẵn trên máy.
2. **Khổ ảnh & nền**: 3×4, 4×6, 5×5 (tỉ lệ giống app). Danh sách màu nền **đọc từ cấu hình của web app** (trang Admin › Nền), nên sửa trên app là panel tự cập nhật. Thêm lựa chọn *Giữ nền gốc*. **Số lượng** ảnh in quyết định số tờ.
3. **Chỉnh ảnh**: panel đặt khung đúng tỉ lệ. Kéo khung rồi bấm **Cắt & chạy action**. Thứ tự xử lý:
   - cắt theo khung (tự chỉnh lại cho đúng tỉ lệ),
   - nền đã gắn Action: đổi cỡ, rồi chạy Action đó,
   - nền **chưa** gắn Action: tự tách nền bằng *Select Subject* (offline), tạo mặt nạ và lớp màu nền, rồi đổi cỡ. Mặt nạ vẫn giữ nguyên để bạn sửa tay,
   - cuối cùng chạy *Action chỉnh ảnh chung* (nếu có).

   **Làm đẹp da (offline):** thanh *Mịn da* và *Xoá mụn*, nút **✨ Làm đẹp da** (hoặc tích để tự chạy khi cắt).
   - Xoá mụn dùng *Dust & Scratches*.
   - Mịn da dùng *High Pass đảo ngược* (Vivid Light) nên vẫn giữ kết cấu da.
   - Cả hai chỉ áp vào vùng da: mặt nạ chọn bằng *Color Range › Skin Tones*, nhận diện khuôn mặt.
   - Kết quả nằm trong nhóm lớp *Lam dep da*, có thể chỉnh Opacity hoặc sửa mặt nạ.
   - Nút **🩹 Chấm mụn** chọn Spot Healing Brush để xoá nốt mụn to bằng tay.
   - Mức đã dùng được ghi vào `beauty.smoothSkin` / `beauty.blemishIntensity` của ảnh trên app.

   Sau đó bạn chỉnh tay tuỳ ý trong Photoshop. Tích **Tự động** thì ảnh vào là được cắt giữa và chạy ngay.
4. **Hoàn tất & đồng bộ**: panel xuất PNG rồi gọi `savePhoto` của Apps Script. Kết quả:
   - mã mới `IP…`, ảnh lưu trên Drive và Sheet,
   - `settings` ghi đúng kiểu `PhotoSettings` của app (size, background, backgroundHex, printQuantity…), nên ảnh hiện trong thư viện của app, mở được qua QR và in lại được từ app,
   - QR là `https://idphotomoments.ai.studio/?photoId=IP…`.

   Bấm Hoàn tất lần nữa trên cùng ảnh (sau khi chỉnh thêm) sẽ **ghi đè đúng mã cũ**, không cấp mã mới.
5. **In ảnh**: **Tạo tờ in 13×18** dựng tờ 130×180 mm, 300 DPI, đúng bố cục của app:

   | Khổ | Xếp trên tờ |
   | --- | --- |
   | 3×4 | 16 ảnh (4×4) |
   | 4×6 | 8 ảnh (2×4, xoay ngang) |
   | 5×5 | 6 ảnh (2×3) |

   Chân tờ cao 15 mm, logo bên trái, QR bên phải (bật/tắt theo *printShowLogo* / *printShowQr* của app). Số lượng lớn thì tạo nhiều tờ. **In…** mở hộp thoại Print của Photoshop để chọn máy in.

## Cài trên Windows

1. Tắt Photoshop.
2. Giải nén, vào thư mục `photoshop-cep`, nhấp đúp **`install-windows.bat`**. Không cần quyền admin. File này:
   - chép panel vào `%APPDATA%\Adobe\CEP\extensions\com.idphotobooth.booth.cep`,
   - bật `PlayerDebugMode` trong `HKCU\Software\Adobe\CSXS.9`–`CSXS.12`,
   - gỡ bản ID Booth cũ (nếu có).
3. Mở Photoshop, vào **Window › Extensions (legacy) › ID Booth**.

Gỡ: chạy `uninstall-windows.bat`. macOS: chạy `install-mac.command`.

**Menu Extensions (legacy) vẫn mờ?** Chạy `fix-and-check-windows.bat` (sẽ hỏi quyền admin). File này cài panel vào cả `%APPDATA%\Adobe\CEP\extensions` lẫn `C:\Program Files (x86)\Common Files\Adobe\CEP\extensions`, bật PlayerDebugMode cho CSXS 8–13, bật log CEP và mở báo cáo kiểm tra `idbooth-check.txt` trong Notepad.

## Cài đặt (⚙)

| Mục | Mặc định |
| --- | --- |
| URL Apps Script | Bằng `googleScriptUrl` của web app (`…AKfycbwnM2El…/exec`) |
| Địa chỉ web app (QR) | `https://idphotomoments.ai.studio/` |
| Action theo màu nền | Để trống thì tự tách nền bằng Select Subject |
| Action chỉnh ảnh chung | Không chạy |
| Thư mục lưu trên máy | Tuỳ chọn: lưu `IP….png` và các tờ in `IP…_to_in_N.jpg` |
| URL lệnh chụp | Tuỳ chọn, cho digiCamControl |

Bấm **Kiểm tra & đồng bộ cấu hình** để lấy lại màu nền, logo và cài đặt in từ web app.

**Action không được có bước *Save* hay *Close*: panel tự lưu.**

## Gợi ý ghi Action đổi nền

Nếu muốn đổi nền chất lượng cao hơn chế độ tự động, ghi một Action cho mỗi màu nền:
*Select › Subject*, *Select and Mask* (tinh chỉnh tóc), *Output: Layer Mask*, tạo *Solid Color* đúng mã màu, rồi kéo lớp màu xuống dưới.
Sau đó gắn Action vào màu nền tương ứng trong ⚙.

## Không thấy panel?

- Không có **Window › Extensions (legacy)**: bản Photoshop đã bị gỡ phần CEP.
- Có menu nhưng không có ID Booth: tắt Photoshop, chạy lại `install-windows.bat`.
- Webcam không bật: kiểm tra phần mềm khác (Zoom, EOS Webcam Utility…) có đang chiếm webcam không.

## Cấu trúc

| File | Vai trò |
| --- | --- |
| `CSXS/manifest.xml` | Khai báo panel, bật Node.js và webcam |
| `index.html`, `styles.css`, `js/main.js` | Giao diện, nhận ảnh, webcam, đồng bộ ID Photo Booth, QR |
| `jsx/host.jsx` | ExtendScript: mở ảnh, khung, cắt, tách nền, Action, xuất PNG, tờ in, hộp thoại Print |
