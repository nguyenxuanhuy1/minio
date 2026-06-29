import { S3Client } from '@aws-sdk/client-s3';
import dotenv from 'dotenv';

dotenv.config();

const endpoint = process.env.MINIO_ENDPOINT;
const accessKeyId = process.env.MINIO_ACCESS_KEY;
const secretAccessKey = process.env.MINIO_SECRET_KEY;
const bucketName = process.env.MINIO_BUCKET_NAME;
const forcePathStyle = process.env.MINIO_FORCE_PATH_STYLE === 'true';

if (!endpoint || !accessKeyId || !secretAccessKey || !bucketName) {
  console.error('Warning: Missing one or more MinIO environment variables in .env file.');
}

export const s3Client = new S3Client({
  endpoint,
  region: 'us-east-1',
  credentials: {
    accessKeyId,
    secretAccessKey,
  },
  forcePathStyle: true, // Ép dùng Path-Style (domain.com/bucket) để không bị lỗi subdomain khi kết nối MinIO
});

export const BUCKET_NAME = bucketName;
