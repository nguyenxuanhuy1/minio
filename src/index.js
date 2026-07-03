import express from 'express';
import crypto from 'crypto';
import path from 'path';
import dotenv from 'dotenv';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { PutObjectCommand, GetObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3';

import { s3Client, BUCKET_NAME, ensureBucketPolicy } from './config/s3.js';
import { apiKeyAuth } from './middleware/auth.js';
import { initDb, query } from './config/db.js';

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

// Max number of files accepted in a single batch request.
const MAX_BATCH = 50;

/**
 * Create one upload slot: sign a presigned PUT URL + insert a "pending" file
 * record scoped to the tenant. Returns the client-facing slot object.
 * Assumes fileName has already been validated as a non-empty string.
 */
async function createUploadSlot(partner, fileName, customContentType, isPublic = false) {
  const tenantSlug = partner.slug || `partner-${partner.id}`;

  // Sanitize the extension (only keep a clean .ext, else drop it)
  const rawExt = path.extname(fileName).toLowerCase();
  const ext = /^\.[a-z0-9]+$/.test(rawExt) ? rawExt : '';
  const objectName = `${crypto.randomUUID()}${ext}`;

  // Public files go under public/ prefix, private files go under tenants/
  const fileNameOnStorage = isPublic
    ? `public/tenants/${tenantSlug}/${objectName}`
    : `tenants/${tenantSlug}/${objectName}`;

  const contentType = (customContentType && typeof customContentType === 'string' && customContentType.trim() !== '')
    ? customContentType
    : getMimeType(fileName);

  const command = new PutObjectCommand({
    Bucket: BUCKET_NAME,
    Key: fileNameOnStorage,
    ContentType: contentType,
  });
  const uploadUrl = await getSignedUrl(s3Client, command, { expiresIn: 300 });

  const insert = await query(
    `INSERT INTO files (partner_id, tenant_slug, storage_key, original_name, content_type, is_public, status)
     VALUES ($1, $2, $3, $4, $5, $6, 'pending')
     RETURNING id;`,
    [partner.id, tenantSlug, fileNameOnStorage, fileName, contentType, isPublic]
  );

  return {
    fileId: insert.rows[0].id,
    uploadUrl,
    fileNameOnStorage,
    tenant: tenantSlug,
    contentType,
    isPublic,
  };
}

/**
 * Confirm one upload: verify the object exists on MinIO, read its real size,
 * and mark the record "uploaded". Scoped to the owning partner.
 * Returns { ok: true, file } or { ok: false, reason }.
 */
async function confirmUpload(partnerId, fileId) {
  const found = await query(
    'SELECT id, storage_key FROM files WHERE id = $1 AND partner_id = $2;',
    [fileId, partnerId]
  );
  if (found.rowCount === 0) return { ok: false, reason: 'not_found' };

  // Verify the object exists on MinIO and read its real size. A PUT that just
  // returned 200 can briefly lag before HeadObject sees it, so retry a few times
  // before giving up.
  let sizeBytes = null;
  let head = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      head = await s3Client.send(
        new HeadObjectCommand({ Bucket: BUCKET_NAME, Key: found.rows[0].storage_key })
      );
      break;
    } catch {
      if (attempt < 2) await new Promise((r) => setTimeout(r, 300));
    }
  }
  if (!head) return { ok: false, reason: 'not_on_storage' };
  sizeBytes = head.ContentLength ?? null;

  const updated = await query(
    `UPDATE files
     SET status = 'uploaded', size_bytes = $1, uploaded_at = CURRENT_TIMESTAMP
     WHERE id = $2 AND partner_id = $3
     RETURNING id, tenant_slug, storage_key, original_name, content_type, size_bytes, is_public, status, created_at, uploaded_at;`,
    [sizeBytes, fileId, partnerId]
  );

  return { ok: true, file: updated.rows[0] };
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
    const { fileName, contentType: customContentType, isPublic } = req.query;

    // Validate parameter presence
    if (!fileName || typeof fileName !== 'string' || fileName.trim() === '') {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'Query parameter "fileName" is required and must be a non-empty string.',
      });
    }

    if (!req.partner?.id) {
      return res.status(401).json({
        error: 'Unauthorized',
        message: 'Partner context is missing.',
      });
    }

    const isPublicBool = isPublic === 'true';
    const slot = await createUploadSlot(req.partner, fileName, customContentType, isPublicBool);
    return res.status(200).json(slot);
  } catch (error) {
    console.error('Error generating presigned URL:', error);
    return res.status(500).json({
      error: 'Internal Server Error',
      message: 'Unable to generate presigned upload URL.',
    });
  }
});

/**
 * Confirm that a file was actually uploaded to MinIO.
 * Method: POST
 * Route: /api/v1/internal/files/:id/confirm
 * Reads the real object size from MinIO (HeadObject) and marks it "uploaded".
 * Only the owning partner can confirm its own file (tenant-scoped).
 */
app.post('/api/v1/internal/files/:id/confirm', async (req, res) => {
  try {
    const fileId = Number.parseInt(req.params.id, 10);
    if (!Number.isInteger(fileId) || fileId <= 0) {
      return res.status(400).json({ error: 'Bad Request', message: 'Invalid file id.' });
    }

    const result = await confirmUpload(req.partner.id, fileId);
    if (!result.ok && result.reason === 'not_found') {
      return res.status(404).json({ error: 'Not Found', message: 'File not found.' });
    }
    if (!result.ok && result.reason === 'not_on_storage') {
      return res.status(409).json({
        error: 'Conflict',
        message: 'Object not found on storage. Upload may not have completed.',
      });
    }

    return res.status(200).json({ file: result.file });
  } catch (error) {
    console.error('Error confirming file:', error);
    return res.status(500).json({ error: 'Internal Server Error', message: 'Unable to confirm file.' });
  }
});

/**
 * List the authenticated partner's files (tenant-scoped, paginated).
 * Method: GET
 * Route: /api/v1/internal/files?limit=20&offset=0
 */
app.get('/api/v1/internal/files', async (req, res) => {
  try {
    const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 20, 1), 100);
    const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);

    const result = await query(
      `SELECT id, tenant_slug, storage_key, original_name, content_type, size_bytes, is_public, status, created_at, uploaded_at
       FROM files
       WHERE partner_id = $1
       ORDER BY created_at DESC
       LIMIT $2 OFFSET $3;`,
      [req.partner.id, limit, offset]
    );

    return res.status(200).json({ count: result.rowCount, limit, offset, files: result.rows });
  } catch (error) {
    console.error('Error listing files:', error);
    return res.status(500).json({ error: 'Internal Server Error', message: 'Unable to list files.' });
  }
});

/**
 * Generate a short-lived presigned download (GET) URL for one file.
 * Method: GET
 * Route: /api/v1/internal/files/:id/download-url
 * Only the owning partner can get a URL for its own file (tenant-scoped).
 */
app.get('/api/v1/internal/files/:id/download-url', async (req, res) => {
  try {
    const fileId = Number.parseInt(req.params.id, 10);
    if (!Number.isInteger(fileId) || fileId <= 0) {
      return res.status(400).json({ error: 'Bad Request', message: 'Invalid file id.' });
    }

    const found = await query(
      'SELECT storage_key, original_name, content_type, is_public FROM files WHERE id = $1 AND partner_id = $2;',
      [fileId, req.partner.id]
    );
    if (found.rowCount === 0) {
      return res.status(404).json({ error: 'Not Found', message: 'File not found.' });
    }

    const { storage_key, original_name, content_type, is_public } = found.rows[0];

    const forceDownload = req.query.download === 'true';

    // If file is public and download is not explicitly forced, return direct permanent URL
    if (is_public && !forceDownload) {
      const rawEndpoint = process.env.MINIO_ENDPOINT || '';
      const endpoint = rawEndpoint.endsWith('/') ? rawEndpoint.slice(0, -1) : rawEndpoint;
      const downloadUrl = `${endpoint}/${BUCKET_NAME}/${storage_key}`;
      return res.status(200).json({ downloadUrl, expiresIn: null, disposition: 'inline' });
    }

    // Images are safe to view inline (renders in the browser / <img> tag).
    // Everything else is forced to download to avoid inline HTML/SVG XSS.
    // ?download=true always forces a download regardless of type.
    const isImage = typeof content_type === 'string' && content_type.startsWith('image/');
    const safeName = original_name.replace(/"/g, '');
    const disposition = (isImage && !forceDownload)
      ? `inline; filename="${safeName}"`
      : `attachment; filename="${safeName}"`;

    const command = new GetObjectCommand({
      Bucket: BUCKET_NAME,
      Key: storage_key,
      ResponseContentDisposition: disposition,
      ...(content_type ? { ResponseContentType: content_type } : {}),
    });

    const downloadUrl = await getSignedUrl(s3Client, command, { expiresIn: 300 });

    return res.status(200).json({ downloadUrl, expiresIn: 300, disposition: disposition.split(';')[0] });
  } catch (error) {
    console.error('Error generating download URL:', error);
    return res.status(500).json({ error: 'Internal Server Error', message: 'Unable to generate download URL.' });
  }
});

/**
 * Batch: generate multiple presigned upload URLs in a single request.
 * Method: POST
 * Route: /api/v1/internal/presigned-urls
 * Body: { "files": [ { "fileName": "a.png", "contentType": "image/png" }, ... ] }
 */
app.post('/api/v1/internal/presigned-urls', async (req, res) => {
  try {
    if (!req.partner?.id) {
      return res.status(401).json({ error: 'Unauthorized', message: 'Partner context is missing.' });
    }

    const files = req.body?.files;
    if (!Array.isArray(files) || files.length === 0) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'Body must contain a non-empty "files" array.',
      });
    }
    if (files.length > MAX_BATCH) {
      return res.status(400).json({
        error: 'Bad Request',
        message: `Too many files. Maximum ${MAX_BATCH} per request.`,
      });
    }

    // Validate every item up front so the whole batch fails fast on bad input.
    for (const [i, f] of files.entries()) {
      if (!f || typeof f.fileName !== 'string' || f.fileName.trim() === '') {
        return res.status(400).json({
          error: 'Bad Request',
          message: `files[${i}].fileName is required and must be a non-empty string.`,
        });
      }
    }

    const slots = [];
    for (const f of files) {
      const isPublicBool = f.isPublic === true || f.isPublic === 'true';
      slots.push(await createUploadSlot(req.partner, f.fileName, f.contentType, isPublicBool));
    }

    return res.status(200).json({ count: slots.length, files: slots });
  } catch (error) {
    console.error('Error generating batch presigned URLs:', error);
    return res.status(500).json({ error: 'Internal Server Error', message: 'Unable to generate presigned URLs.' });
  }
});

/**
 * Batch: confirm multiple uploads in a single request.
 * Method: POST
 * Route: /api/v1/internal/files/confirm
 * Body: { "fileIds": [10, 11, 12] }
 * Returns which ids were confirmed and which failed (with a reason).
 */
app.post('/api/v1/internal/files/confirm', async (req, res) => {
  try {
    const fileIds = req.body?.fileIds;
    if (!Array.isArray(fileIds) || fileIds.length === 0) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'Body must contain a non-empty "fileIds" array.',
      });
    }
    if (fileIds.length > MAX_BATCH) {
      return res.status(400).json({
        error: 'Bad Request',
        message: `Too many ids. Maximum ${MAX_BATCH} per request.`,
      });
    }

    const confirmed = [];
    const failed = [];
    for (const raw of fileIds) {
      const id = Number.parseInt(raw, 10);
      if (!Number.isInteger(id) || id <= 0) {
        failed.push({ id: raw, reason: 'invalid_id' });
        continue;
      }
      const result = await confirmUpload(req.partner.id, id);
      if (result.ok) confirmed.push(id);
      else failed.push({ id, reason: result.reason });
    }

    return res.status(200).json({ confirmed, failed });
  } catch (error) {
    console.error('Error confirming batch files:', error);
    return res.status(500).json({ error: 'Internal Server Error', message: 'Unable to confirm files.' });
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

// Initialize database and start server
initDb()
  .then(async () => {
    // Ensure bucket policy for public folder is set
    await ensureBucketPolicy();

    app.listen(PORT, () => {
      console.log(`[Storage Service] running on port ${PORT}`);
      console.log(`[Storage Service] Target Bucket: ${BUCKET_NAME}`);
    });
  })
  .catch((err) => {
    console.error('Failed to initialize database. Server shutting down.', err);
    process.exit(1);
  });
