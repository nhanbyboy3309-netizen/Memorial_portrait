# Memorial AI — Extension Photoshop (CEP)

Extension (panel *Window › Extensions*) dùng AI để phục hồi ảnh cũ và chỉnh chủ thể
**trên layer đang chọn**, trả kết quả về thành **layer mới nền trong suốt** để chỉnh tiếp
trong Photoshop, rồi **đẩy ảnh hoàn chỉnh lên Memorial** (mã ảnh `MPddmmyyNNN` + QR như ảnh
chụp tại quầy).

Yêu cầu: **Photoshop CC 2019 trở lên (đã nhắm tới Photoshop 2022)**, máy chủ Memorial đang
chạy (thư mục gốc repo, có `GEMINI_API_KEY`).

## Cài đặt

### Cách nhanh: gói cài đặt `.zip` (khuyên dùng)

Tải **[`release/MemorialAI-Photoshop-v1.3.1.zip`](../release/MemorialAI-Photoshop-v1.3.1.zip)**, giải nén, tắt Photoshop rồi:

- **Windows**: nhấp đúp `CAI-DAT-Windows.bat`
- **macOS**: nhấp đúp `CAI-DAT-macOS.command` (lần đầu: chuột phải › *Open* nếu macOS chặn)

Mở lại Photoshop › **Window › Extensions (Legacy) › Memorial AI**.
Gỡ bỏ: `GO-CAI-DAT-Windows.bat` / `GO-CAI-DAT-macOS.command`. Chi tiết trong `HUONG-DAN-CAI-DAT.txt` của gói.

### File `.zxp` (Anastasiy's Extension Manager / ZXPInstaller)

Trong gói `.zip`, nhấp đúp `TAO-FILE-ZXP-Windows.bat` (Windows, cần Internet lần đầu): script tải
công cụ ký chính thức `ZXPSignCmd` của Adobe, tạo chứng chỉ tự ký và xuất `MemorialAI.zxp`.
Mở file này bằng Anastasiy's Extension Manager hoặc ZXPInstaller để cài.

### Cập nhật tự động

Panel tự kiểm tra bản mới khi mở (và mỗi 6 giờ), hoặc qua menu **≡ › Kiểm tra cập nhật**. Khi có bản
mới, panel hiện ghi chú phiên bản và nút **⬇ Cập nhật ngay**: tải gói từ GitHub, kiểm tra sha256 và
phiên bản, ghi đè thư mục extension, rồi nhắc khởi động lại Photoshop.

Kênh cập nhật là `release/update.json` trên **nhánh `main`** (cấu hình `updateUrl` trong `js/config.js`).
Ra bản mới: tăng `ExtensionBundleVersion` trong `CSXS/manifest.xml`, ghi chú vào `CHANGELOG.md`
(mục `## <phiên bản>`), chạy `npm run package:ps`, rồi đưa thay đổi lên `main`
(`release/update.json` + gói `.zip`). Máy cài từ bản 1.3.0 trở đi sẽ tự thấy bản mới.

### Đóng gói lại sau khi sửa code

```bash
npm run package:ps
```

Tạo lại `release/MemorialAI-Photoshop-v<phiên bản>.zip` (phiên bản lấy từ `CSXS/manifest.xml`).

### Cài từ thư mục mã nguồn

**Windows**: nhấp đúp `install-windows.bat`. **macOS**: chạy `./install-macos.sh` trong Terminal.

Script sẽ chép thư mục này vào thư mục extensions của Adobe và bật `PlayerDebugMode`
(bắt buộc với extension chưa ký). Sau đó **khởi động lại Photoshop** và mở
**Window › Extensions (Legacy) › Memorial AI**.

<details>
<summary>Cài thủ công</summary>

1. Chép cả thư mục `photoshop-extension` vào:
   - Windows: `%APPDATA%\Adobe\CEP\extensions\com.memorialportrait.airestore`
   - macOS: `~/Library/Application Support/Adobe/CEP/extensions/com.memorialportrait.airestore`
2. Bật chạy extension chưa ký (Photoshop 2022 dùng CSXS.11):
   - Windows: Registry `HKEY_CURRENT_USER\Software\Adobe\CSXS.11`, thêm chuỗi `PlayerDebugMode` = `1`.
   - macOS: `defaults write com.adobe.CSXS.11 PlayerDebugMode 1`
3. Khởi động lại Photoshop.

Gỡ lỗi: khi panel đang mở, vào `http://localhost:8088` bằng Chrome (cấu hình trong `.debug`).
</details>

## Sử dụng

1. **Kết nối**: không cần nhập gì — địa chỉ máy chủ, mã truy cập và Apps Script URL được cài sẵn
   trong `js/config.js` (sửa file này rồi `npm run package:ps` để đóng gói lại). Chấm tròn góc phải
   xanh = đã kết nối. Quản trị viên có thể đổi tạm trên một máy qua menu **≡** của panel ›
   *Cài đặt kết nối (quản trị)*.
2. Mở ảnh cần phục hồi → bấm **＋ Tạo phiên**. Phiên gắn với tài liệu đang mở (ảnh Grayscale
   sẽ được chuyển sang RGB để AI có thể tô màu).
3. Chọn **một** layer trong bảng Layers. AI **chỉ xử lý layer này** (các layer khác không bị đụng tới).
4. Chọn tuỳ chọn AI (giống trình chỉnh sửa Memorial):
   - **Phục hồi** (giống tab *Cũ* của Memorial): giới tính, độ tuổi, Phục hồi, Tô màu, Làm nét,
     *Mô tả tùy chỉnh (AI Prompts)*; nút *Tự động (Full)* (30/20/20) và *Reset*.
   - **Chủ thể**: chỉ giữ người chính, tóc gọn, áo phẳng, ánh sáng đều, vai cân; thay trang phục.
   - **Làm đẹp**: làm mịn da, làm sạch mụn, chân mày, lông mi, tạo khối, màu môi, má hồng, màu tóc.
   - **Nền**: nền khi chạy AI — giữ nền gốc (mặc định) / nền trắng / xanh / xám / màu tuỳ chỉnh.
5. Bấm **✨ Chạy AI trên layer đang chọn**. Kết quả được thêm thành layer
   `Memorial AI #N (tách nền)` ngay trên layer gốc, căn đúng vị trí; layer gốc được ẩn
   (bỏ chọn *Ẩn layer gốc* nếu muốn giữ). Mỗi lần chạy là một bước Undo. Có thể chạy nhiều lần.
   **✂ Tách nền trong suốt** là mục riêng (không nằm trong *Chạy AI*), tạo layer mới nền trong suốt
   từ layer đang chọn:
   - **Tách nền bằng Action**: Photoshop tự tách chủ thể (giống *Remove Background*: Select Subject +
     mask rồi áp mask → nền trong suốt thật). Bật *Giữ layer mask* nếu muốn sửa viền bằng mask.
     Muốn dùng Action tự ghi của tiệm: nhập *Bộ Action* và *Tên Action* trong *Tuỳ chỉnh tách nền*.
   - **Tách nền bằng AI**: AI chỉ tách nền (không phục hồi/chỉnh), panel/máy chủ chuyển phông màu
     thành trong suốt; tinh chỉnh màu phông tạm và viền trong *Tuỳ chỉnh tách nền*.
6. Chỉnh tiếp trong Photoshop (thêm nền, khung, chữ...).
7. Chọn khổ ảnh Memorial (20x30, 3x4, 4x6, 5x5) và định dạng → bấm
   **✔ Hoàn thành & đẩy ảnh lên Memorial**. Extension xuất ảnh đang hiển thị của tài liệu
   **giữ nguyên layout** (đúng khung, kích thước pixel và độ phân giải của tài liệu, không thu nhỏ),
   lưu lên Google Drive qua Apps Script và máy chủ Memorial, hiện **mã ảnh** và nút
   *Mở ảnh trên Memorial* (trang xem/in/QR của ảnh).
   Panel hiện **mã QR** của ảnh (dẫn tới trang xem ảnh `/?photoId=<mã>`, giống trang in Memorial) và,
   nếu bật *Ghép vào trang in A4*, dựng **trang in A4 300 DPI đúng layout trang in của Memorial**
   (20x30: ảnh 200×300 mm giữa tờ, hàng logo + tên tiệm + QR ở 20 mm dưới cùng theo cấu hình Admin;
   3x4/4x6/5x5: ảnh xếp lưới có đường cắt) rồi **mở trong Photoshop** để *File › Print*. Ảnh được
   đặt vừa khung không méo (giữ nguyên layout). Trang in được lưu thành `<mã ảnh>_trang-in-A4.png`.
   Nếu bật *Lưu vào máy*, extension lưu thêm `<mã ảnh>.jpg|png` và `<mã ảnh>.psd` (giữ nguyên mọi layer)
   vào thư mục `Memorial` cạnh file PSD gốc (tài liệu chưa lưu: `Pictures/Memorial AI`).

## Cách hoạt động

- `index.html` + `js/main.js` là giao diện panel; `host/index.jsx` (ExtendScript) làm việc với
  Photoshop; file tạm dùng Node.js tích hợp của CEP.
- Extension xuất riêng layer đang chọn (cắt theo khung layer, nền trắng, cạnh dài ≤ 2048px) và gửi tới
  `POST /api/ps/sessions/:id/process` trên máy chủ Memorial (`server/photoshopRoutes.ts`).
- Gemini không trả được kênh alpha, nên AI đặt chủ thể lên một màu phông phẳng (xanh lá / hồng tím /
  xanh dương, tự chọn màu không có trong ảnh); máy chủ chuyển màu đó thành trong suốt
  (`services/chromaKey.ts`) rồi trả PNG về extension.
- Extension đặt PNG vào tài liệu (Place Embedded), co giãn giữ tỉ lệ vào đúng khung layer gốc, rasterize.
- *Hoàn thành* gọi `POST /api/ps/sessions/:id/complete`; ảnh được lưu với `settings.origin = "photoshop"`.
- Prompt AI: `/api/ps` dùng **y nguyên prompt của Memorial** (`server/memorialPrompt.ts`, cũng là prompt của
  `/api/gemini/process`), nên hai chế độ gửi cùng một prompt. Mục Chủ thể (sửa tóc, áo…), lệnh tách nền
  (CUT-OUT MODE) và *Mô tả tùy chỉnh* nằm trong phần SPECIAL INSTRUCTIONS của prompt đó.

### Chế độ tương thích (máy chủ Memorial chưa cập nhật)

Khi máy chủ chưa có các API `/api/ps/*` (bản Memorial deploy trước khi có extension), panel tự
chuyển sang **chế độ tương thích** (di chuột lên chấm xanh để xem): dùng đúng những gì app web
Memorial dùng — `POST /api/gemini/process` (cùng prompt với trình chỉnh sửa), Google Apps Script
(`getConfig`, `savePhoto` cấp mã `MPddmmyyNNN`) và `POST /api/photos`. Tách nền bằng AI được xử lý
ngay trong panel (`js/chromakey.js`, cùng thuật toán với `services/chromaKey.ts`). Danh sách tuỳ chọn
mặc định nằm trong `js/defaults.js` (tạo từ `services/configService.ts` bằng `tools/gen-defaults.ts`).

## Biến môi trường trên máy chủ (tuỳ chọn)

| Biến | Ý nghĩa |
| --- | --- |
| `PS_EXTENSION_TOKEN` | Mã truy cập bắt buộc cho extension (header `x-memorial-token`). |
| `MEMORIAL_SCRIPT_URL` | Google Apps Script để lưu ảnh (mặc định: URL có sẵn trong app). |
| `PS_AI_MODEL` | Model Gemini (mặc định `gemini-3-pro-image`). |
