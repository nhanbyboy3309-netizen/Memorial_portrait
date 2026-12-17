// Cấu hình kết nối CÀI SẴN của extension — người dùng không cần nhập gì.
// Sửa giá trị ở đây (hoặc đặt biến môi trường khi chạy `npm run package:ps`) rồi đóng gói lại.
// Quản trị viên vẫn có thể đổi tạm trên máy: menu ≡ của panel › "Cài đặt kết nối (quản trị)".
window.MEMORIAL_CONFIG = {
  // Địa chỉ máy chủ Memorial (ứng dụng Memorial đang chạy, có GEMINI_API_KEY).
  serverUrl: 'https://memorialportrait.ai.studio',
  // Chỉ cần nếu máy chủ đặt PS_EXTENSION_TOKEN.
  accessToken: '',
  // Google Apps Script lưu ảnh (giống Admin › Google Apps Script URL của Memorial).
  scriptUrl: 'https://script.google.com/macros/s/AKfycbyu8Bth1lX3ZBsaC4a42LNo1zZNZKjcwU3XXwvWygkeDRElhK_rEu8oty6VTSsw19WU/exec',
  // Kênh cập nhật tự động (release/update.json trên nhánh main của repo GitHub).
  updateUrl: 'https://raw.githubusercontent.com/nhanbyboy3309-netizen/Memorial_portrait/main/release/update.json',
};
