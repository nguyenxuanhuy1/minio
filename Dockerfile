# Sử dụng Node.js 24 nhẹ làm base image (khớp với môi trường local của bạn)
FROM node:24-alpine

# Thiết lập thư mục làm việc
WORKDIR /app

# Copy package files và cài đặt dependencies
COPY package*.json ./
RUN npm ci --only=production

# Copy toàn bộ mã nguồn vào container
COPY src/ ./src

# Expose port (Port 8080 như cấu hình mặc định trong .env)
EXPOSE 8080

# Chạy ứng dụng
CMD ["node", "src/index.js"]
