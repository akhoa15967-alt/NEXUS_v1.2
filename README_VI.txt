NEXUS — FLOATING AUDIO VISUALIZER  (bản 1.2.0 — kiểu "hàng cột ở đáy video")
=============================================================================
Chrome Extension Manifest V3. Yêu cầu: Google Chrome 116 trở lên (Windows).

HÌNH ẢNH (bản 1.2.0)
- Một hàng cột chữ nhật chạy ngang hết chiều rộng video, nằm sát đáy video. Cột ở giữa phản ứng với bass, cột ra hai mép phản ứng với treble;
  mỗi cột lên xuống riêng theo nhịp nhạc.
- Một khối cầu nhỏ ở chính giữa hàng cột, phình ra và sáng lên theo bass/beat.
- Một đường kẻ phía trên (cách cột và khối cầu một khoảng nhỏ) chuyển động theo khối cầu: uốn sóng khi nhạc nhẹ, bật lên mạnh theo nhịp tim
  (sóng P-Q-R-S-T lan từ khối cầu ra hai phía) mỗi khi có beat.
- Đã bỏ hạt bay, vòng năng lượng, vòng phổ và tia sáng để hình ảnh gọn, không che video.
- Ba kiểu chuyển động, đổi bằng nút trên thanh nhỏ của overlay (Sóng / Nhiễu / Bậc thang) hoặc nút "ĐỔI KIỂU" trong popup:
    SÓNG:      các cột liền mạch, sóng chạy dọc hàng cột, gợn lan từ tâm khi có beat; đường kẻ uốn lượn mượt.
    NHIỄU:     mỗi cột giật độc lập, nhanh; đường kẻ răng cưa theo treble.
    BẬC THANG: cột chia thành các khối xếp nấc (14 nấc), chiều cao nhảy theo từng nấc; đường kẻ cũng nhảy theo bậc.

CÀI ĐẶT (BẢN MỚI)
1. Giải nén NEXUS_v1.2.zip vào một thư mục cố định (ví dụ D:\NEXUS). Phải thấy thư mục NEXUS chứa manifest.json và thư mục lib\ (có three.min.js).
2. Mở chrome://extensions/ → bật "Developer mode". Nếu đã cài bản cũ thì "Remove" bản cũ trước.
3. "Load unpacked" → chọn thư mục NEXUS (thư mục chứa manifest.json).
4. Tải lại (F5) các tab YouTube đang mở.

SỬ DỤNG
1. Mở YouTube / YouTube Music và bật nhạc. 2. Bấm biểu tượng NEXUS ngay trên tab đó → START VISUALIZER.
3. Thanh nhỏ ở góc trái trên của overlay: kéo "⠿ NEXUS" để di chuyển (nhấp đúp = đặt lại vị trí), nút kiểu chuyển động, "–" thu nhỏ thành biểu tượng tròn,
   "×" ẩn overlay (vẫn đang phân tích; hiện lại bằng SHOW trong popup).
4. Popup: START / STOP / SHOW / HIDE / MINIMIZE / ĐỔI KIỂU / RESET POSITION. STOP dừng capture, giải phóng tài nguyên và gỡ overlay.

LƯU Ý
- Overlay không chặn chuột (chỉ thanh nhỏ phía trên bấm được). Hàng cột cách đáy video một khoảng để thanh điều khiển của YouTube vẫn dùng được.
- Chỉ capture được 1 tab tại một thời điểm; START ở tab khác sẽ dừng phiên cũ trước.
- Khi capture, Chrome tắt tiếng gốc của tab; NEXUS phát lại qua AudioContext (có thể trễ rất nhỏ).
- Fullscreen: overlay nằm trong phần tử fullscreen của trang nên vẫn hiển thị (trừ trường hợp YouTube đưa chính thẻ <video> vào fullscreen).
- Tự giảm độ phân giải khi FPS < 35 kéo dài; bố cục giữ nguyên.
- Three.js r149 đóng gói sẵn trong lib/ (Manifest V3 cấm tải mã từ CDN).

XỬ LÝ LỖI THƯỜNG GẶP
- "Chưa có quyền capture": bấm biểu tượng NEXUS ngay trên tab YouTube rồi START lại.
- "Tab đang được capture bởi phiên khác": bấm STOP rồi START.
- Overlay không hiện sau khi cài: tải lại (F5) tab YouTube.
- Không thấy chuyển động: kiểm tra video đang phát và không bị mute.
- "AudioContext tạm dừng": bấm STOP rồi START lại.
- Sau khi sửa code: vào chrome://extensions/ và bấm nút tải lại (⟳) trên thẻ NEXUS.
