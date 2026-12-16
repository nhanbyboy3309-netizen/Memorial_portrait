# Memorial AI — plugin Photoshop

Panel Photoshop (UXP) dùng AI để phục hồi ảnh cũ và chỉnh chủ thể **trên layer đang chọn**,
trả kết quả về thành **layer mới nền trong suốt** để chỉnh tiếp trong Photoshop, rồi
**đẩy ảnh hoàn chỉnh lên Memorial** (mã ảnh `MPddmmyyNNN` + QR như ảnh chụp tại quầy).

Yêu cầu: Photoshop 2023 (v24) trở lên, máy chủ Memorial đang chạy (thư mục gốc repo,
có `GEMINI_API_KEY`).

## Cài đặt

**Cách 1 — UXP Developer Tool (khi phát triển/thử nghiệm)**
1. Cài *Adobe UXP Developer Tool* từ Creative Cloud.
2. Mở Photoshop, rồi trong UXP Developer Tool chọn **Add Plugin** → chọn file
   `photoshop-extension/manifest.json` → **Load**.
3. Trong Photoshop: **Plugins › Memorial AI**.

**Cách 2 — Đóng gói `.ccx` để cài cho máy khác**
1. Trong UXP Developer Tool: menu `•••` của plugin → **Package** → được file `.ccx`.
2. Nhấp đúp file `.ccx` trên máy cần cài (Creative Cloud sẽ cài vào Photoshop).

## Sử dụng

1. **Kết nối**: nhập địa chỉ máy chủ Memorial (VD `https://memorial.example.com`), mã truy cập
   nếu máy chủ đặt `PS_EXTENSION_TOKEN`, rồi bấm *Lưu & kiểm tra kết nối*. Danh sách trang phục,
   màu môi, má hồng, màu tóc được lấy từ cấu hình Memorial (Admin).
2. Mở ảnh cần phục hồi → bấm **＋ Tạo phiên**. Phiên gắn với tài liệu đang mở (ảnh Grayscale
   sẽ được chuyển sang RGB để AI có thể tô màu).
3. Chọn **một** layer trong bảng Layers. AI **chỉ xử lý layer này** (các layer khác không bị đụng tới).
4. Chọn tuỳ chọn AI (giống trình chỉnh sửa Memorial):
   - **Phục hồi**: mức phục hồi, chi tiết khuôn mặt, tô màu, làm nét, sửa vết rách/xước/ố; giới tính, độ tuổi.
   - **Chủ thể**: chỉ giữ người chính, tóc gọn, áo phẳng, ánh sáng đều, vai cân; thay trang phục; yêu cầu thêm.
   - **Làm đẹp**: làm mịn da, làm sạch mụn, chân mày, lông mi, tạo khối, màu môi, má hồng, màu tóc.
   - **Nền**: *Tách nền trong suốt* (mặc định) hoặc giữ nền gốc / nền trắng / xanh / xám / màu tuỳ chỉnh.
     Khi tách nền có thể chọn màu phông tạm và tinh chỉnh viền (độ nhạy, độ mềm, khử ám màu, thu viền, làm mờ viền).
5. Bấm **✨ Chạy AI trên layer đang chọn**. Kết quả được thêm thành layer
   `Memorial AI #N (tách nền)` ngay trên layer gốc, căn đúng vị trí; layer gốc được ẩn
   (bỏ chọn *Ẩn layer gốc* nếu muốn giữ). Mỗi lần chạy là một bước Undo. Có thể chạy nhiều lần.
6. Chỉnh tiếp trong Photoshop (thêm nền, khung, chữ...).
7. Chọn khổ ảnh Memorial (20x30, 3x4, 4x6, 5x5) và định dạng → bấm
   **✔ Hoàn thành & đẩy ảnh lên Memorial**. Plugin xuất ảnh đang hiển thị của tài liệu
   (cạnh dài tối đa 3600px), lưu lên Google Drive qua Apps Script và máy chủ Memorial,
   hiện **mã ảnh** và nút *Mở ảnh trên Memorial* (trang xem/in/QR của ảnh).

## Cách hoạt động

- Plugin xuất riêng layer đang chọn (cắt theo khung layer, nền trắng, cạnh dài ≤ 2048px) và gửi tới
  `POST /api/ps/sessions/:id/process` trên máy chủ Memorial (`server/photoshopRoutes.ts`).
- Gemini không trả được kênh alpha, nên AI đặt chủ thể lên một màu phông phẳng (xanh lá / hồng tím /
  xanh dương, tự chọn màu không có trong ảnh); máy chủ chuyển màu đó thành trong suốt
  (`services/chromaKey.ts`) rồi trả PNG về plugin.
- Plugin đặt PNG vào tài liệu (Place Embedded), co giãn giữ tỉ lệ vào đúng khung layer gốc, rasterize.
- *Hoàn thành* gọi `POST /api/ps/sessions/:id/complete`; ảnh được lưu với `settings.origin = "photoshop"`.

## Biến môi trường trên máy chủ (tuỳ chọn)

| Biến | Ý nghĩa |
| --- | --- |
| `PS_EXTENSION_TOKEN` | Mã truy cập bắt buộc cho plugin (header `x-memorial-token`). |
| `MEMORIAL_SCRIPT_URL` | Google Apps Script để lưu ảnh (mặc định: URL có sẵn trong app). |
| `PS_AI_MODEL` | Model Gemini (mặc định `gemini-3-pro-image`). |
