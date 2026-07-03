# Storage Service (Multiple Files Upload Integration)

Microservice Node.js + Express cấp **presigned URL** để client upload và tải nhiều file trực tiếp lên **MinIO** (S3-compatible). Dịch vụ hỗ trợ xác thực qua **API Key** và cô lập dữ liệu theo từng đối tác (**multi-tenant**), hỗ trợ 2 chế độ lưu trữ **Public** (công khai vĩnh viễn) và **Private** (bảo mật hết hạn).

> **Ý tưởng cốt lõi:** Service **không trực tiếp nhận file**. Nó chỉ cấp "vé" (URL có chữ ký) để client tự upload thẳng lên MinIO → Tiết kiệm băng thông và tối ưu hiệu năng cho hệ thống.

---

## 1. Cài đặt & Khởi chạy

Cài đặt các gói phụ thuộc:
```bash
npm install
```

Tạo file `.env` ở thư mục gốc của dự án với nội dung cấu hình:
```env
PORT=8080

# Cấu hình kết nối MinIO
MINIO_ENDPOINT=https://your-minio-host
MINIO_ACCESS_KEY=your-access-key
MINIO_SECRET_KEY=your-secret-key
MINIO_BUCKET_NAME=your-bucket

# Khóa API mặc định seed cho partner đầu tiên
SERVER_SECRET_KEY=your-strong-secret-key

# Cấu hình PostgreSQL
DB_HOST=localhost
DB_PORT=5432
DB_USER=postgres
DB_PASSWORD=your-db-password
DB_NAME=your-db-name
```

Khởi chạy ứng dụng:
```bash
npm start        # Chạy môi trường Production
npm run dev      # Chạy môi trường Development (tự động reload khi sửa code)
```

---

## 2. Xác thực (Authentication)

Tất cả các API endpoint dưới tiền tố `/api` đều yêu cầu xác thực bằng Header chứa API Key của đối tác:

*   **Header Key:** `X-API-Key`
*   **Header Value:** `<api_key_cua_partner>`

> ⚠️ Nếu thiếu hoặc sai API Key, hệ thống sẽ trả về lỗi `401 Unauthorized`.

---

## 3. Danh Sách Chi Tiết API Endpoints (Mô tả & Lệnh cURL)

### 3.1. Health Check
*   **Mô tả:** Kiểm tra trạng thái hoạt động của máy chủ (Uptime, thời gian hệ thống). Endpoint này là công khai, không yêu cầu Header xác thực.
*   **API:** `GET /health`
*   **Lệnh cURL:**
    ```bash
    curl -X GET http://localhost:8080/health
    ```
*   **Mẫu phản hồi (HTTP 200):**
    ```json
    {
      "status": "OK",
      "uptime": 35.42,
      "timestamp": "2026-07-03T10:20:00.000Z"
    }
    ```

-------------------------------

### 3.2. Sinh Upload Presigned URL Đơn Lẻ
*   **Mô tả:** Sinh link có chữ ký dạng `PUT` để client trực tiếp upload 1 tệp tin lên MinIO. Tự động kiểm tra và thêm tệp tin vào database ở trạng thái `pending`. Cho phép tùy chọn chế độ lưu trữ công khai vĩnh viễn (`isPublic=true`) hoặc riêng tư (`isPublic=false`).
*   **API:** `GET /api/v1/internal/presigned-url`
*   **Tham số truy vấn (Query Params):**
    *   `fileName` (bắt buộc): Tên file gốc (ví dụ: `photo.png`).
    *   `contentType` (tùy chọn): Định dạng file (nếu thiếu sẽ tự động nhận diện từ đuôi file).
    *   `isPublic` (tùy chọn): Nhận giá trị `true` để lưu file công khai, nhận `false` hoặc bỏ trống để lưu riêng tư.
*   **Lệnh cURL:**
    ```bash
    curl -X GET "http://localhost:8080/api/v1/internal/presigned-url?fileName=avatar.png&isPublic=true" \
      -H "X-API-Key: huy_xuan_nguyen_2026_secret_token_@@"
    ```
*   **Mẫu phản hồi (HTTP 200):**
    ```json
    {
      "fileId": 12,
      "uploadUrl": "https://api-minio.mapvn.online/vinh/public/tenants/default-partner/uuid.png?X-Amz-Signature=...",
      "fileNameOnStorage": "public/tenants/default-partner/uuid.png",
      "tenant": "default-partner",
      "contentType": "image/png",
      "isPublic": true
    }
    ```

-------------------------------

### 3.3. Sinh Upload Presigned URL Hàng Loạt (Batch Upload)
*   **Mô tả:** Sinh đồng thời danh sách link upload cho nhiều tệp tin (tối đa 50 tệp tin mỗi lần gọi). Mỗi tệp tin trong danh sách có thể có thuộc tính `isPublic` độc lập.
*   **API:** `POST /api/v1/internal/presigned-urls`
*   **Headers:**
    ```http
    X-API-Key: huy_xuan_nguyen_2026_secret_token_@@
    Content-Type: application/json
    ```
*   **Lệnh cURL:**
    ```bash
    curl -X POST http://localhost:8080/api/v1/internal/presigned-urls \
      -H "X-API-Key: huy_xuan_nguyen_2026_secret_token_@@" \
      -H "Content-Type: application/json" \
      -d '{"files": [{"fileName": "avatar.png", "isPublic": true}, {"fileName": "contract.pdf", "isPublic": false}]}'
    ```
*   **Mẫu phản hồi (HTTP 200):**
    ```json
    {
      "count": 2,
      "files": [
        {
          "fileId": 14,
          "uploadUrl": "https://api-minio.mapvn.online/vinh/public/tenants/default-partner/uuid1.png?...",
          "fileNameOnStorage": "public/tenants/default-partner/uuid1.png",
          "tenant": "default-partner",
          "contentType": "image/png",
          "isPublic": true
        },
        {
          "fileId": 15,
          "uploadUrl": "https://api-minio.mapvn.online/vinh/tenants/default-partner/uuid2.pdf?...",
          "fileNameOnStorage": "tenants/default-partner/uuid2.pdf",
          "tenant": "default-partner",
          "contentType": "application/pdf",
          "isPublic": false
        }
      ]
    }
    ```

-------------------------------

### 3.4. Xác Nhận Upload Thành Công Đơn Lẻ
*   **Mô tả:** Xác minh tệp tin đơn lẻ đã được đẩy lên bộ lưu trữ MinIO thành công (sử dụng HeadObject). Tiến hành cập nhật dung lượng tệp tin thực tế và chuyển trạng thái dữ liệu trong DB sang `'uploaded'`.
*   **API:** `POST /api/v1/internal/files/:id/confirm`
*   **Lệnh cURL:**
    ```bash
    curl -X POST http://localhost:8080/api/v1/internal/files/12/confirm \
      -H "X-API-Key: huy_xuan_nguyen_2026_secret_token_@@"
    ```
*   **Mẫu phản hồi (HTTP 200):**
    ```json
    {
      "file": {
        "id": 12,
        "tenant_slug": "default-partner",
        "storage_key": "public/tenants/default-partner/uuid.png",
        "original_name": "avatar.png",
        "content_type": "image/png",
        "size_bytes": 15362,
        "is_public": true,
        "status": "uploaded",
        "created_at": "2026-07-03T10:00:00.000Z",
        "uploaded_at": "2026-07-03T10:01:00.000Z"
      }
    }
    ```

-------------------------------

### 3.5. Xác Nhận Upload Thành Công Hàng Loạt (Batch Confirm)
*   **Mô tả:** Xác nhận đồng thời một danh sách mã tệp tin (`fileIds`) đã tải lên hoàn tất. Trả về danh sách các tệp tin xác nhận thành công và các tệp tin thất bại kèm theo lý do cụ thể (ví dụ: file chưa được đẩy lên MinIO).
*   **API:** `POST /api/v1/internal/files/confirm`
*   **Headers:**
    ```http
    X-API-Key: huy_xuan_nguyen_2026_secret_token_@@
    Content-Type: application/json
    ```
*   **Lệnh cURL:**
    ```bash
    curl -X POST http://localhost:8080/api/v1/internal/files/confirm \
      -H "X-API-Key: huy_xuan_nguyen_2026_secret_token_@@" \
      -H "Content-Type: application/json" \
      -d '{"fileIds": [14, 15]}'
    ```
*   **Mẫu phản hồi (HTTP 200):**
    ```json
    {
      "confirmed": [14, 15],
      "failed": []
    }
    ```

-------------------------------

### 3.6. Lấy Đường Dẫn Tải / Xem Tệp Tin (Download / View URL)
*   **Mô tả:** Sinh liên kết để xem hoặc tải tệp tin. 
    *   **Đối với file Public:** Trả về đường dẫn trực tiếp cố định vĩnh viễn (không bao giờ hết hạn).
    *   **Đối với file Private (hoặc khi truyền `?download=true`):** Trả về link có chữ ký tạm thời hết hạn sau 300 giây (5 phút).
*   **API:** `GET /api/v1/internal/files/:id/download-url`
*   **Tham số truy vấn (Query Params):**
    *   `download` (tùy chọn): Nhận giá trị `true` để bắt buộc trình duyệt hiển thị hộp thoại tải về (`attachment`).
*   **Lệnh cURL:**
    ```bash
    curl -X GET "http://localhost:8080/api/v1/internal/files/12/download-url" \
      -H "X-API-Key: huy_xuan_nguyen_2026_secret_token_@@"
    ```
*   **Mẫu phản hồi (HTTP 200) - Tệp tin Public:**
    ```json
    {
      "downloadUrl": "https://api-minio.mapvn.online/vinh/public/tenants/default-partner/uuid.png",
      "expiresIn": null,
      "disposition": "inline"
    }
    ```
*   **Mẫu phản hồi (HTTP 200) - Tệp tin Private (hoặc khi truyền `?download=true`):**
    ```json
    {
      "downloadUrl": "https://api-minio.mapvn.online/vinh/tenants/default-partner/uuid.pdf?X-Amz-Signature=...",
      "expiresIn": 300,
      "disposition": "attachment"
    }
    ```

-------------------------------

### 3.7. Liệt Kê Danh Sách Tệp Tin
*   **Mô tả:** Lấy danh sách toàn bộ các file đã upload thuộc quyền sở hữu của đối tác (hỗ trợ phân trang & sắp xếp mới nhất lên đầu).
*   **API:** `GET /api/v1/internal/files`
*   **Tham số truy vấn (Query Params):**
    *   `limit` (tùy chọn, mặc định 20): Số lượng bản ghi giới hạn trên mỗi trang (tối đa 100).
    *   `offset` (tùy chọn, mặc định 0): Số lượng bản ghi bỏ qua để thực hiện phân trang.
*   **Lệnh cURL:**
    ```bash
    curl -X GET "http://localhost:8080/api/v1/internal/files?limit=10&offset=0" \
      -H "X-API-Key: huy_xuan_nguyen_2026_secret_token_@@"
    ```
*   **Mẫu phản hồi (HTTP 200):**
    ```json
    {
      "count": 1,
      "limit": 10,
      "offset": 0,
      "files": [
        {
          "id": 12,
          "tenant_slug": "default-partner",
          "storage_key": "public/tenants/default-partner/uuid.png",
          "original_name": "avatar.png",
          "content_type": "image/png",
          "size_bytes": 15362,
          "is_public": true,
          "status": "uploaded",
          "created_at": "2026-07-03T10:00:00.000Z",
          "uploaded_at": "2026-07-03T10:01:00.000Z"
        }
      ]
    }
    ```

-------------------------------

## 4. Ví Dụ Tích Hợp Client (JavaScript)

```javascript
const BASE_URL = 'http://localhost:8080';
const API_KEY = 'huy_xuan_nguyen_2026_secret_token_@@';

const jsonHeaders = {
  'X-API-Key': API_KEY,
  'Content-Type': 'application/json'
};

/**
 * Hàm upload nhiều file đồng thời
 * @param {File[]} files - Danh sách các đối tượng File từ input client
 * @param {boolean} isPublic - Cấu hình chế độ lưu trữ công khai/riêng tư
 */
async function uploadMultipleFiles(files, isPublic = false) {
  try {
    // Bước 1: Xin danh sách presigned URL từ server
    const payload = {
      files: files.map(file => ({ fileName: file.name, isPublic }))
    };
    
    const requestUrlsResponse = await fetch(`${BASE_URL}/api/v1/internal/presigned-urls`, {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify(payload),
    });
    
    const { files: slots } = await requestUrlsResponse.json();

    // Bước 2: Thực hiện upload song song tất cả các file lên MinIO bằng PUT
    await Promise.all(slots.map((slot, index) => {
      const fileToUpload = files[index];
      return fetch(slot.uploadUrl, {
        method: 'PUT',
        body: fileToUpload,
        headers: { 
          'Content-Type': slot.contentType 
        },
      });
    }));

    // Bước 3: Gửi xác nhận hoàn tất upload lên server
    const fileIds = slots.map(slot => slot.fileId);
    
    const confirmResponse = await fetch(`${BASE_URL}/api/v1/internal/files/confirm`, {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ fileIds }),
    });

    const result = await confirmResponse.json();
    console.log('Upload thành công các ID:', result.confirmed);
    
    if (result.failed.length > 0) {
      console.warn('Các ID upload thất bại:', result.failed);
    }
    
    return result;
  } catch (error) {
    console.error('Lỗi trong quá trình upload file:', error);
    throw error;
  }
}
```

---

## 5. Bảng Mã Lỗi Trả Về

| Mã HTTP | Ý nghĩa lỗi |
|:---:|---|
| **400** | Yêu cầu không hợp lệ (Ví dụ: Thiếu danh sách file, ID không phải là số, vượt quá 50 file/lần). |
| **401** | Lỗi xác thực (Thiếu hoặc sai khóa API gửi lên header `X-API-Key`). |
| **404** | Không tìm thấy file hoặc file không thuộc sở hữu của Partner này. |
| **409** | Xảy ra xung đột (Confirm upload nhưng file thực tế chưa xuất hiện trên MinIO). |
| **500** | Lỗi máy chủ (Lỗi kết nối database PostgreSQL hoặc MinIO). |
