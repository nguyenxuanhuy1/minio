import { S3Client, PutBucketPolicyCommand } from '@aws-sdk/client-s3';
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

export const ensureBucketPolicy = async () => {
  if (!bucketName) return;
  const policy = {
    Version: '2012-10-17',
    Statement: [
      {
        Sid: 'PublicRead',
        Effect: 'Allow',
        Principal: '*',
        Action: ['s3:GetObject'],
        Resource: [`arn:aws:s3:::${bucketName}/public/*`],
      },
    ],
  };

  try {
    await s3Client.send(
      new PutBucketPolicyCommand({
        Bucket: bucketName,
        Policy: JSON.stringify(policy),
      })
    );
    console.log(`[S3] Public read policy applied to "public/*" prefix in bucket: ${bucketName}`);
  } catch (error) {
    console.error('[S3] Error configuring bucket policy:', error);
  }
};

