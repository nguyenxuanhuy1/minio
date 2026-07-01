# Storage Service (Multiple Files Upload Integration)

Microservice Node.js + Express cấp **presigned URL** để client upload và tải nhiều file trực tiếp lên **MinIO** (S3-compatible). Dịch vụ hỗ trợ xác thực qua **API Key** và cô lập dữ liệu theo từng đối tác (**multi-tenant**).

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

## 3. Luồng Tích Hợp Upload Nhiều File (Batch Upload)

Để thực hiện upload một hoặc nhiều file cùng lúc, client thực hiện theo 3 bước sau:

```
1. Xin danh sách URL ──► POST /api/v1/internal/presigned-urls ──► Nhận { fileId, uploadUrl }
2. Client tự upload  ──► PUT <uploadUrl> (Đẩy trực tiếp lên MinIO)
3. Xác nhận hoàn tất ──► POST /api/v1/internal/files/confirm     ──► DB chuyển trạng thái sang 'uploaded'
```

### Bước 3.1: Xin danh sách presigned URL
Client gửi danh sách các file cần upload lên để lấy các URL có chữ ký tương ứng.

*   **API:** `POST /api/v1/internal/presigned-urls`
*   **Headers:**
    ```http
    X-API-Key: your-strong-secret-key
    Content-Type: application/json
    ```
*   **Body (Tối đa 50 file/lần):**
    ```json
    {
      "files": [
        { "fileName": "image1.png" },
        { "fileName": "document.pdf", "contentType": "application/pdf" }
      ]
    }
    ```
*   **Response (HTTP 200):**
    ```json
    {
      "count": 2,
      "files": [
        {
          "fileId": 10,
          "uploadUrl": "https://minio-host/bucket/tenants/partner-slug/uuid1.png?X-Amz-Signature=...",
          "fileNameOnStorage": "tenants/partner-slug/uuid1.png",
          "tenant": "partner-slug",
          "contentType": "image/png"
        },
        {
          "fileId": 11,
          "uploadUrl": "https://minio-host/bucket/tenants/partner-slug/uuid2.pdf?X-Amz-Signature=...",
          "fileNameOnStorage": "tenants/partner-slug/uuid2.pdf",
          "tenant": "partner-slug",
          "contentType": "application/pdf"
        }
      ]
    }
    ```
    *(Lưu lại danh sách `fileId` để phục vụ bước xác nhận ở mục 3.3)*

---

### Bước 3.2: Client upload trực tiếp lên MinIO
Duyệt qua danh sách `files` nhận được ở Bước 3.1, thực hiện gửi request `PUT` cho từng file tới `uploadUrl` tương ứng.

*   **Method:** `PUT`
*   **URL:** `<uploadUrl>` (Lấy từ kết quả Bước 3.1)
*   **Headers:**
    *   `Content-Type`: Phải trùng khớp chính xác với `contentType` nhận được từ Bước 3.1.
*   **Body:** File nhị phân (Binary data).
*   **Response:** HTTP `200` nếu upload thành công.

---

### Bước 3.3: Xác nhận danh sách file đã upload
Sau khi client đã hoàn tất upload tất cả các file lên MinIO bằng phương thức `PUT`, hãy gọi API này để báo với server xác nhận và cập nhật dung lượng thực tế của file vào DB.

*   **API:** `POST /api/v1/internal/files/confirm`
*   **Headers:**
    ```http
    X-API-Key: your-strong-secret-key
    Content-Type: application/json
    ```
*   **Body:**
    ```json
    {
      "fileIds": [10, 11]
    }
    ```
*   **Response (HTTP 200):**
    ```json
    {
      "confirmed": [10, 11],
      "failed": []
    }
    ```
    *Nếu có file chưa upload thành công lên MinIO, ID của file đó sẽ nằm trong danh sách `failed` kèm theo lý do:*
    ```json
    {
      "confirmed": [10],
      "failed": [
        { "id": 11, "reason": "not_on_storage" }
      ]
    }
    ```

---

## 4. Các API Truy Xuất & Quản Lý File

### 4.1. Lấy link tải / xem file
Sinh ra link download ngắn hạn (mặc định hết hạn sau 300 giây) để client truy cập trực tiếp file từ MinIO.

*   **API:** `GET /api/v1/internal/files/:id/download-url`
*   **Headers:** `X-API-Key: your-strong-secret-key`
*   **Query Parameters:**
    *   `download` (tùy chọn): Truyền `true` để ép trình duyệt tải file về. Mặc định file ảnh sẽ xem trực tiếp (inline), các file khác tải về.
*   **Response (HTTP 200):**
    ```json
    {
      "downloadUrl": "https://minio-host/bucket/tenants/partner-slug/uuid1.png?X-Amz-Signature=...",
      "expiresIn": 300,
      "disposition": "inline"
    }
    ```

### 4.2. Liệt kê danh sách file đã upload
Lấy danh sách các file thuộc quyền quản lý của Partner (hỗ trợ phân trang).

*   **API:** `GET /api/v1/internal/files`
*   **Headers:** `X-API-Key: your-strong-secret-key`
*   **Query Parameters:**
    *   `limit` (mặc định: 20): Số lượng bản ghi cần lấy (từ 1 đến 100).
    *   `offset` (mặc định: 0): Số lượng bản ghi bỏ qua.
*   **Response (HTTP 200):**
    ```json
    {
      "count": 2,
      "limit": 20,
      "offset": 0,
      "files": [
        {
          "id": 11,
          "tenant_slug": "partner-slug",
          "storage_key": "tenants/partner-slug/uuid2.pdf",
          "original_name": "document.pdf",
          "content_type": "application/pdf",
          "size_bytes": 1048576,
          "status": "uploaded",
          "created_at": "2026-07-01T08:00:00.000Z",
          "uploaded_at": "2026-07-01T08:02:00.000Z"
        }
      ]
    }
    ```

---

## 5. Ví Dụ Tích Hợp Client (JavaScript)

```javascript
const BASE_URL = 'http://localhost:8080';
const API_KEY = 'your-strong-secret-key';

const jsonHeaders = {
  'X-API-Key': API_KEY,
  'Content-Type': 'application/json'
};

/**
 * Hàm upload nhiều file đồng thời
 * @param {File[]} files - Danh sách các đối tượng File từ input client
 */
async function uploadMultipleFiles(files) {
  try {
    // Bước 1: Xin danh sách presigned URL từ server
    const payload = {
      files: files.map(file => ({ fileName: file.name }))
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

    // Bước 3: Gửi xác nhận hoàn tất upload lên server của bạn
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

## 6. Bảng Mã Lỗi Trả Về

| Mã HTTP | Ý nghĩa lỗi |
|:---:|---|
| **400** | Yêu cầu không hợp lệ (Ví dụ: Thiếu danh sách file, ID không phải là số, vượt quá 50 file/lần). |
| **401** | Lỗi xác thực (Thiếu hoặc sai khóa API gửi lên header `X-API-Key`). |
| **404** | Không tìm thấy file hoặc file không thuộc sở hữu của Partner này. |
| **409** | Xảy ra xung đột (Confirm upload nhưng file thực tế chưa xuất hiện trên MinIO). |
| **500** | Lỗi máy chủ (Lỗi kết nối database PostgreSQL hoặc MinIO). |
