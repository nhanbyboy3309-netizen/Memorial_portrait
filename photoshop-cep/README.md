# ID Booth: panel Photoshop cho ID Photo Booth (bản offline, không dùng AI)

Panel CEP cho Photoshop 2019–2024 (đã nhắm Photoshop 2022), đi kèm web app
[ID Photo Booth](https://github.com/nhanbyboy3309-netizen/ID-photobooth) (`https://idphotomoments.ai.studio/`).
Chỉnh ảnh bằng Photoshop thay cho AI, rồi đẩy ảnh đã chỉnh lên **cùng hệ thống** với web app:
cùng Apps Script, cùng Sheet, cùng thư mục Drive, cùng dãy mã `IPddmmyyNNN`, và QR giống hệt.

## Quy trình (một phiên khách)

1. **Đơn ảnh**: tích các khổ cần làm (4×6, 5×5, 3×4). Mỗi khổ chọn **số lượng** và **màu nền riêng**. Màu nền lấy từ cấu hình web app.
2. **Chụp**: mở panel là **tự bật nguồn ảnh dùng lần trước**.
   - **Máy ảnh**: EOS Utility *Remote Shooting* hoặc digiCamControl lưu ảnh vào thư mục, panel tự nhận ảnh mới.
   - **Webcam**: hình hiện ngay trong panel, có khung theo khổ lớn nhất của đơn. Máy Canon dùng *EOS Webcam Utility* cũng hiện ở đây.
   - **Mở ảnh** có sẵn trên máy.
3. **Ảnh lớn nhất làm trước** (thứ tự 4×6 → 5×5 → 3×4):
   - Kéo khung rồi bấm **✂ Cắt & chạy action**. Panel cắt, đổi nền (Action gắn với màu nền, hoặc tự tách nền bằng Select Subject), làm đẹp da (nếu bật), rồi chạy Action chung.
   - Panel hỏi: **✅ Hoàn tất** / **✋ Chỉnh tay** (chỉnh trong Photoshop xong thì bấm *Hoàn tất*).
4. **Hoàn tất**: ảnh được đẩy lên **cùng Apps Script với web app**.
   - Mỗi khổ một mã `IPddmmyyNNN` riêng, ảnh lưu trên Drive và Sheet.
   - `settings` ghi đúng kiểu `PhotoSettings` của app (khổ, nền, mã màu, số lượng, mức làm đẹp da).
   - QR có dạng `https://idphotomoments.ai.studio/?photoId=…`.
5. **Ảnh nhỏ**: panel **tự cắt từ ảnh lớn đã hoàn tất**.
   - Khung giữ phần đầu: bỏ 30% phần thừa ở trên, 70% ở dưới.
   - Khác màu nền với ảnh lớn thì tự đổi nền.
   - Rồi hỏi **Hoàn tất / Chỉnh tay / ✂ Cắt lại** (kéo khung bằng tay).
6. **Xong hết**:
   - Panel ghép mọi khổ lên tờ **13×18 cm, 300 DPI** theo từng hàng, giống bố cục app: 4×6 xếp 2 ảnh/hàng (xoay ngang), 3×4 xếp 4 ảnh/hàng, 5×5 xếp 2 ảnh/hàng. Ví dụ 4 ảnh 4×6 và 4 ảnh 3×4 vừa 1 tờ. Đơn nhiều hơn thì tự sang tờ mới.
   - Chân tờ có logo và **QR của từng ảnh cạnh nhau**.
   - Panel hiện QR lớn cho khách và **mở hộp thoại In** để chọn máy in.

**Tự động**: tích ô này thì ảnh vào là chạy thẳng từ cắt tới in, không hỏi.

### Các lớp được giữ nguyên

- Mỗi ảnh hoàn tất được lưu thêm bản **`IP….psd` đủ lớp** (Nguoi + mặt nạ, Nen, các lớp Mau, lớp Lam dep da...). Ảnh nhỏ được cắt từ bản PSD này của ảnh lớn, nên các lớp đã chỉnh vẫn còn.
- **Tờ in không bị gộp lớp.** Mỗi ảnh là một **Smart Object** chứa nguyên các lớp đã chỉnh, ảnh cùng cỡ nằm chung nhóm `Anh 4x6 - IP…`. Các bản sao dùng chung nội dung: nhấp đúp vào một ảnh, sửa, lưu (Ctrl+S) thì mọi bản sao cùng cập nhật. Đường cắt nằm ở lớp `Duong cat`; logo, đường kẻ và QR nằm trong nhóm `Chan trang`.
- Nếu có chọn thư mục lưu, tờ in được lưu cả `…_to_in_N.psd` (đủ lớp) và `.jpg`.

Sau khi xong phiên, nếu chỉnh thêm một ảnh, bấm **💾 Lưu lại ảnh đang mở** để ghi đè đúng mã cũ, rồi bấm **🧾 Ghép tờ in** để in lại.

## Chỉnh tay: màu & ánh sáng, làm đẹp da

Khung **🎨 Màu & ánh sáng / ✨ Làm đẹp da** hiện ra khi đang chỉnh một ảnh.

**Màu & ánh sáng**: các thanh *Sáng, Tương phản, Rực màu, Bão hoà, Ấm/Lạnh*.
- Kéo thanh nào thì Photoshop cập nhật ngay. Các thay đổi nằm trên adjustment layer `Mau - …`, nên vẫn sửa lại được trong Photoshop.
- Hai chế độ:
  - **Tự động (admin)**: khi cắt, panel áp thông số do admin cài, rồi hỏi Hoàn tất hay Chỉnh tay.
  - **Chỉnh tay**: khi cắt, panel không áp gì mà mở thẳng các thanh trượt để chỉnh.
- Nháy đúp một thanh để đưa về 0.
- Nút **↺ Thông số admin** áp lại thông số do admin cài. Nút **0 Ảnh gốc** bỏ hết chỉnh màu.
- Chế độ *Tự động hoàn toàn* luôn dùng thông số admin.

**Thông số admin** nằm ở ⚙ › *🔒 Thông số tự động (admin)*:
- Mở khoá bằng mật khẩu admin của web app (`adminPassword` trong cấu hình).
- Chỉnh các thanh trượt, hoặc bấm **Lấy từ ảnh đang chỉnh**, rồi bấm **Lưu thông số**.

**Levels · Curves · Selective Color có thông số**: mở khung *Levels · Curves · Selective Color* dưới các thanh màu. Levels (điểm đen, điểm trắng, trung tính), Curves (sáng giữa, độ S), Selective Color cho màu da (Đỏ và Vàng: Cyan / Magenta / Vàng / Đen). Admin đặt các thông số này trong ⚙ Cài đặt › Admin như các thanh màu khác; chế độ *Tự động (admin)* áp luôn cả các lớp này.

**Hộp thoại In**: Photoshop không cho panel gọi lệnh In trực tiếp, nên panel đưa cửa sổ Photoshop lên trước và bấm **Ctrl+P** (Mac: ⌘P) thay bạn. Không thấy hộp thoại thì tự bấm Ctrl+P với tờ in đang mở. Trên Mac cần cho phép Photoshop điều khiển máy tính (System Settings › Privacy & Security › Accessibility).

**Chỉnh màu chỉ áp lên người**: khi panel tách nền, lớp *Nguoi*, lớp *Lam dep da* và các lớp chỉnh màu nằm chung nhóm **Chinh nguoi** (chế độ Normal), lớp *Nen* ở ngoài, bên dưới. Vì vậy mọi chỉnh màu trong nhóm chỉ đổi màu người, không đổi màu nền. Nút **Curves / Levels / Selective Color** thêm lớp chỉnh tương ứng vào nhóm; chỉnh tiếp trong bảng *Properties*. Tự thêm lớp chỉnh trong Photoshop thì chọn một lớp trong nhóm trước, để lớp mới nằm trong nhóm.

**Viền tách nền**: sau Select Subject, panel tự làm mịn viền (bán kính thông minh cho tóc, kéo viền vào một chút để không còn quầng màu nền cũ). Cần sửa thêm thì bấm **🪄 Sửa viền tách nền**: Photoshop mở *Select and Mask* trên mặt nạ lớp *Nguoi*; quét **Refine Edge Brush (R)** dọc viền tóc, chỉnh *Smooth / Shift Edge* nếu cần, rồi bấm OK.

**Máy ảnh điều khiển trực tiếp (digiCamControl)**: tab *Máy ảnh › Điều khiển trực tiếp*. Panel nói chuyện với [digiCamControl](https://digicamcontrol.com) (miễn phí, Windows) qua web server nội bộ của nó: hiện **live view** của máy ảnh có khung tỉ lệ, bấm **📸 Chụp** (hoặc Space ở khung chụp lớn) là máy chụp ảnh thật độ phân giải đầy đủ và ảnh vào Photoshop. Cài đặt một lần:
1. Tắt EOS Utility. Cắm USB, bật máy ở chế độ chụp, ảnh JPEG.
2. Mở digiCamControl › *File › Settings › Webserver*: tích **Use web server** (cổng 5513) và **Allow webserver actions**, mở lại digiCamControl.
3. Trong panel bấm ⟳: thấy “● đã kết nối” là xong. Địa chỉ khác `http://localhost:5513` thì sửa trong ⚙ Cài đặt.

**Máy ảnh Canon (EOS Utility)**: cắm USB, bật máy ở chế độ chụp, ảnh JPEG. Mở EOS Utility › *Camera settings/Remote shooting*, xem thư mục lưu ở *Preferences › Destination Folder*. Trong panel bấm **Chọn…** đúng thư mục đó (mặc định là **Pictures**, có nút riêng) rồi **▶ Bắt đầu nhận ảnh**. Panel nhận cả ảnh trong thư mục con theo ngày mà EOS Utility tạo.

**Logo**: panel lấy logo ID Photo Booth (admin tải lên trong web app) để hiện ở đầu panel, cửa sổ chụp và làm biểu tượng panel (biểu tượng đổi từ lần mở Photoshop sau).

**Khung chụp lớn (webcam)**: chọn xong đơn ảnh (tích khổ, nền, số lượng) thì panel tự mở **cửa sổ chụp lớn riêng** có khung đúng tỉ lệ khổ lớn nhất và nút **📸 Chụp** to (phím Space). Chụp xong cửa sổ tự đóng, hình nhỏ trong panel chạy lại và ảnh vào Photoshop. Mở tay bằng nút **🔍 Khung chụp lớn**; tắt tự mở bằng ô *Chọn xong đơn ảnh: tự mở khung chụp lớn*. Esc hoặc **✕ Thu gọn** để đóng mà không chụp.

**Làm đẹp da (người dùng tự tô)**:
- Bấm **🖌 Tạo lớp tô da** (hoặc **✨ Làm đẹp da** trong hộp hỏi sau khi cắt). Panel tạo **một lớp** *Lam dep da* (xoá mụn nhẹ + làm mịn kiểu *High Pass đảo ngược*, giữ lỗ chân lông) có **mặt nạ đen**: ảnh chưa đổi gì cho tới khi tô.
- Panel tự chọn mặt nạ của lớp, cọ mềm, màu trắng, và hiện thanh **Tô da**:
  - **🖌 Tô da**: rê chuột trên ảnh trong Photoshop, tô lên má, trán, mũi, cằm. Không tô mắt, chân mày, môi, tóc: chỗ đó giữ nguyên nét.
  - **⌫ Xoá chỗ tô**: tô lên chỗ bị lố để trả lại ảnh gốc.
  - **Cỡ cọ**, **Độ mạnh** (độ mờ đục của lớp, chỉnh sau khi tô vẫn được).
  - **👁 Giữ để xem ảnh trước khi làm đẹp**.
- Nút **🩹 Chấm mụn**: panel tạo lớp điểm ảnh *Cham mun* (bản gộp của ảnh, chỉ trong vùng người) và chọn Spot Healing Brush trên lớp đó; chỉnh cỡ cọ bằng [ ] rồi bấm lên từng nốt mụn.
- Tích *Tạo sẵn lớp làm đẹp da khi cắt* (trong *Action theo màu nền*) để lớp có sẵn ngay sau khi cắt.

## Tự cập nhật

Panel tự kiểm tra bản mới trên GitHub khi mở (nhánh `claude/adobe-photoshop-extension-71f74f-50v5pc`, và cả [Releases](https://github.com/nhanbyboy3309-netizen/Memorial_portrait/releases) nếu có) (tắt được trong ⚙ Cài đặt › Cập nhật). Có bản mới thì đầu panel hiện **⬇ Cập nhật**: panel tải bản mới, chép đè vào thư mục extension, nạp lại và báo đã cập nhật. Không ghi được (vd. cài trong Program Files) thì tải zip ở trang Releases và chạy lại `install-windows.bat`. Thay đổi cửa sổ chụp lớn hoặc manifest cần tắt và mở lại Photoshop.

Phát hành bản mới: tăng `ExtensionBundleVersion` trong `CSXS/manifest.xml` rồi đẩy lên nhánh trên là đủ, không cần tạo Release. (Vẫn có thể tạo Release có thẻ `vX.Y.Z` kèm `id-booth-cep-vX.Y.Z.zip`; panel lấy bản có số lớn nhất.)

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
| Thư mục lưu trên máy | Tuỳ chọn: lưu `IP….png`, `IP….psd` (đủ lớp) và các tờ in `IP…_to_in_N.psd` + `.jpg` |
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
