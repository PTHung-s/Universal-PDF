import type { Locale } from "@embedpdf/snippet";

export const vietnamese: Locale = {
  code: "vi",
  name: "Tiếng Việt",
  translations: {
    common: { close: "Đóng", cancel: "Hủy", save: "Lưu", delete: "Xóa", apply: "Áp dụng" },
    search: { placeholder: "Tìm kiếm", caseSensitive: "Phân biệt chữ hoa", wholeWord: "Nguyên từ", resultsFound: "Tìm thấy {count} kết quả", page: "Trang {page}" },
    zoom: { in: "Phóng to", out: "Thu nhỏ", fitWidth: "Vừa chiều rộng", fitPage: "Vừa trang", marquee: "Phóng to vùng", menu: "Thu phóng", level: "Tỉ lệ ({level}%)", dragTip: "Kéo để chọn vùng phóng to" },
    pan: { toggle: "Di chuyển trang" }, pointer: { toggle: "Con trỏ" },
    capture: { screenshot: "Chụp vùng", dragTip: "Kéo để chọn vùng chụp", title: "Xem trước ảnh", download: "Tải xuống", cancel: "Hủy" },
    document: { menu: "Tài liệu", open: "Mở", close: "Đóng", print: "In", protect: "Bảo mật", export: "Xuất PDF", fullscreen: "Toàn màn hình", loading: "Đang tải tài liệu…" },
    passwordPrompt: { title: "Cần mật khẩu", required: "Nhập mật khẩu để mở tài liệu này.", incorrect: "Mật khẩu chưa đúng. Vui lòng thử lại.", incorrectWarning: "Mật khẩu chưa đúng.", label: "Mật khẩu", placeholder: "Nhập mật khẩu", open: "Mở", opening: "Đang mở…", cancel: "Hủy", close: "Đóng" },
    documentError: { title: "Không thể tải tài liệu", unknown: "Lỗi không xác định", errorCode: "Mã lỗi {code}", close: "Đóng tài liệu" },
    panel: { sidebar: "Thanh bên", search: "Tìm kiếm", comment: "Bình luận", thumbnails: "Ảnh thu nhỏ", outline: "Mục lục", annotationStyle: "Kiểu chú thích", redaction: "Che thông tin" },
    menu: { viewControls: "Chế độ xem", zoomControls: "Thu phóng", moreOptions: "Tùy chọn khác" },
    page: { settings: "Thiết lập trang", single: "Một trang", twoOdd: "Hai trang (lẻ)", twoEven: "Hai trang (chẵn)", vertical: "Dọc", horizontal: "Ngang", spreadMode: "Ghép trang", scrollLayout: "Hướng cuộn", rotation: "Xoay trang", next: "Trang sau", previous: "Trang trước" },
    rotate: { clockwise: "Xoay phải", counterClockwise: "Xoay trái" }, selection: { copy: "Sao chép vùng chọn" },
    mode: { view: "Xem", annotate: "Chú thích", shapes: "Hình vẽ", form: "Biểu mẫu", redact: "Che thông tin", insert: "Chèn" },
    form: { toggleFillMode: "Bật hoặc tắt chế độ điền", textfield: "Ô văn bản", checkbox: "Ô đánh dấu", radio: "Nút lựa chọn", select: "Danh sách thả xuống", listbox: "Hộp danh sách" },
    annotation: {
      text: "Văn bản", highlight: "Tô sáng", strikeout: "Gạch ngang", underline: "Gạch chân", squiggly: "Gạch lượn sóng", rectangle: "Hình chữ nhật", circle: "Hình tròn", line: "Đường thẳng", arrow: "Mũi tên", polygon: "Đa giác", polyline: "Đường gấp khúc", ink: "Bút vẽ", inkHighlighter: "Bút tô sáng", stamp: "Con dấu", caret: "Dấu chèn", insertText: "Chèn chữ", replaceText: "Thay chữ", freeText: "Văn bản tự do", square: "Hình vuông",
      style: "Kiểu chú thích", color: "Màu", opacity: "Độ đục", strokeWidth: "Độ dày nét", strokeColor: "Màu nét", fillColor: "Màu tô", fontSize: "Cỡ chữ", fontFamily: "Phông chữ", textAlign: "Căn chữ", fontColor: "Màu chữ", backgroundColor: "Màu nền", deleteSelected: "Xóa chú thích đã chọn", deleteAllSelected: "Xóa mục đã chọn", group: "Nhóm", ungroup: "Bỏ nhóm", moreTools: "Công cụ khác", comment: "Bình luận", callout: "Chú dẫn", redact: "Che thông tin", rotation: "Xoay",
    },
    insert: { image: "Hình ảnh", rubberStamp: "Con dấu" }, history: { undo: "Hoàn tác", redo: "Làm lại" },
    comments: { page: "Trang {page}", commentCount: "{count} bình luận", commentCountPlural: "{count} bình luận", addComment: "Thêm bình luận…", addReply: "Trả lời…" },
    redaction: { redact: "Che thông tin", area: "Che vùng", text: "Che chữ", apply: "Xóa vĩnh viễn nội dung đã chọn", applyAll: "Áp dụng tất cả", clearAll: "Bỏ chọn tất cả", emptyState: "Chưa chọn nội dung cần che" },
    signature: {
      title: "Chữ ký", createNew: "Tạo chữ ký", createNewWithInitials: "Tạo chữ ký và chữ ký tắt", placeSignature: "Chữ ký", placeInitials: "Ký tắt", remove: "Xóa chữ ký", emptyState: "Tạo chữ ký để bắt đầu.",
      create: { title: "Tạo chữ ký", draw: "Vẽ", type: "Nhập", upload: "Chọn ảnh", signatureLabel: "Chữ ký", initialsLabel: "Chữ ký tắt", clear: "Xóa", typePlaceholder: "Họ và tên", initialsPlaceholder: "Tên viết tắt", uploadPlaceholder: "Nhấn hoặc kéo ảnh vào đây", font: "Phông chữ", color: "Màu", cancel: "Hủy", save: "Lưu" },
    },
  },
};
