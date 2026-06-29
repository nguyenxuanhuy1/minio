import express from 'express';
import crypto from 'crypto';
import path from 'path';
import dotenv from 'dotenv';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { PutObjectCommand } from '@aws-sdk/client-s3';

import { s3Client, BUCKET_NAME } from './config/s3.js';
import { apiKeyAuth } from './middleware/auth.js';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3001;

// Parse JSON payloads
app.use(express.json());

// Public endpoint for health checks (No API Key required)
app.get('/health', (req, res) => {
  res.status(200).json({
    status: 'OK',
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
  });
});

// Secure all API endpoints under /api with the API Key middleware
app.use('/api', apiKeyAuth);

const MIME_TYPES = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain',
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'application/javascript',
  '.json': 'application/json',
  '.zip': 'application/zip',
  '.mp4': 'video/mp4',
  '.mp3': 'audio/mpeg',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

// Helper function to detect MIME type from extension
function getMimeType(fileName) {
  const ext = path.extname(fileName).toLowerCase();
  return MIME_TYPES[ext] || 'application/octet-stream';
}

/**
 * Endpoint to generate a short-lived presigned upload URL (PUT)
 * Method: GET
 * Route: /api/v1/internal/presigned-url
 * Query parameters:
 *   - fileName: string (e.g., photo.jpg)
 *   - contentType: string (optional, e.g., image/png)
 */
app.get('/api/v1/internal/presigned-url', async (req, res) => {
  try {
    const { fileName, contentType: customContentType } = req.query;

    // Validate parameter presence
    if (!fileName || typeof fileName !== 'string' || fileName.trim() === '') {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'Query parameter "fileName" is required and must be a non-empty string.',
      });
    }

    // Extract file extension and clean the target structure
    const ext = path.extname(fileName);
    
    // Hash target filename using crypto.randomUUID() for security and uniqueness
    const fileNameOnStorage = `${crypto.randomUUID()}${ext}`;

    // Determine the Content-Type to sign (query override or auto-detect)
    const contentType = (customContentType && typeof customContentType === 'string' && customContentType.trim() !== '')
      ? customContentType
      : getMimeType(fileName);

    // Prepare S3 PutObject Command with signed ContentType
    const command = new PutObjectCommand({
      Bucket: BUCKET_NAME,
      Key: fileNameOnStorage,
      ContentType: contentType,
    });

    // Generate signed URL (expires in 300 seconds / 5 minutes)
    const uploadUrl = await getSignedUrl(s3Client, command, { expiresIn: 300 });

    return res.status(200).json({
      uploadUrl,
      fileNameOnStorage,
      contentType,
    });
  } catch (error) {
    console.error('Error generating presigned URL:', error);
    return res.status(500).json({
      error: 'Internal Server Error',
      message: 'Unable to generate presigned upload URL.',
    });
  }
});

// Fallback for route not found
app.use((req, res) => {
  res.status(404).json({
    error: 'Not Found',
    message: 'The requested endpoint does not exist.',
  });
});

// Global error handler
app.use((err, req, res, next) => {
  console.error('Global Error Handler caught:', err);
  res.status(500).json({
    error: 'Internal Server Error',
    message: 'An unexpected error occurred on the server.',
  });
});

app.listen(PORT, () => {
  console.log(`[Storage Service] running on port ${PORT}`);
  console.log(`[Storage Service] Target Bucket: ${BUCKET_NAME}`);
});
