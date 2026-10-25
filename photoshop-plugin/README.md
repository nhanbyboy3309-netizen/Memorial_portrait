# ID Booth — plugin Photoshop (UXP)

Plugin dạng panel cho Photoshop 2022 (v23.3) trở lên, làm việc chụp ảnh thẻ/ảnh chân dung:

1. **Nhận ảnh**: máy ảnh chụp, phần mềm tether lưu ảnh vào một thư mục (hot folder). Plugin theo dõi thư mục đó và tự mở ảnh mới trong Photoshop.
2. **Tỉ lệ**: plugin đặt sẵn khung (vùng chọn) đúng tỉ lệ khổ ảnh. Bạn kéo khung tới vị trí đẹp rồi bấm **Cắt & chạy action**: ảnh được cắt, đổi cỡ đúng pixel theo DPI, sau đó chạy Photoshop Action bạn chọn (blend da, đổi nền, viền…).
3. **Lưu & QR**: bấm **Lưu, tải lên Drive & tạo QR**. Plugin xuất JPEG, gửi lên Google Apps Script (`GoogleAppsScript.js` của repo này, action `savePhoto`), nhận mã ảnh `MPddmmyyNNN` cùng link Drive, rồi hiện mã QR lớn để khách quét tải ảnh. Nếu đã chọn thư mục lưu, plugin lưu thêm `MP…jpg` và `MP…_QR.png` vào đó.

Có bật **Tự động cắt + chạy action** thì ảnh mới vào là được cắt và chạy action ngay, không cần bấm.

## Cài để chạy thử

1. Cài **UXP Developer Tool** từ Creative Cloud Desktop (mục *All apps*, tìm "UXP Developer Tool").
2. Mở Photoshop. Vào *Settings › Plugins*, bật **Enable Developer Mode**, rồi khởi động lại Photoshop.
3. Trong UXP Developer Tool: **Add Plugin** › chọn file `photoshop-plugin/manifest.json`, sau đó bấm **Load**.
4. Trong Photoshop: *Plugins › ID Booth*.

Để đóng gói cài cho máy khác: trong UXP Developer Tool chọn **••• › Package**. Lệnh này tạo file `.ccx`; nhấp đúp file đó để cài qua Creative Cloud.

## Cài đặt trong panel (⚙)

| Mục | Ý nghĩa |
| --- | --- |
| URL Google Apps Script | URL Web App kết thúc bằng `/exec`, giống URL đang dùng trong web app (deploy với quyền *Anyone*). |
| Mẫu link trong QR | `{driveLink}` (mặc định) là link Drive của ảnh. Muốn QR mở trang xem ảnh của web app thì nhập `https://ten-mien-app/?photoId={id}`. |
| Thư mục lưu ảnh thành phẩm | Tuỳ chọn. Lưu bản JPEG và ảnh QR trên máy. |
| URL lệnh chụp | Tuỳ chọn. Nút 📷 sẽ gọi URL này. Ví dụ với web server của digiCamControl: `http://localhost:5513/?slc=capture&param1=&param2=` (xem lại tài liệu digiCamControl cho đúng phiên bản). |

## Nguồn ảnh chụp

UXP không truy cập được webcam/máy ảnh trực tiếp, nên plugin nhận ảnh qua thư mục. Cách này dùng được với mọi phần mềm:

- **Canon EOS Utility / Nikon Webcam Utility / Sony Imaging Edge**: đặt thư mục lưu ảnh khi chụp tether.
- **digiCamControl** (miễn phí, nhiều hãng máy): có live view, khung lưới theo tỉ lệ và web server nhận lệnh chụp từ nút 📷.
- **Webcam**: phần mềm Camera của Windows lưu vào `Pictures\Camera Roll`, chọn thư mục đó.

Định dạng nhận: JPG, PNG, TIF. Ảnh RAW sẽ mở hộp thoại Camera Raw, nên hãy để máy lưu JPG (hoặc RAW+JPG).

## Gợi ý soạn Action

Plugin đã cắt và đổi cỡ trước khi chạy action, nên action chỉ cần lo phần chỉnh ảnh: làm mịn da, cân màu, tách nền và đổ nền xanh/trắng, thêm viền… Đừng ghi bước *Save* hay *Close* vào action, vì plugin tự lưu.
