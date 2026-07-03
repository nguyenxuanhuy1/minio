import pg from 'pg';
import dotenv from 'dotenv';

dotenv.config();

const { Pool } = pg;

const pool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT || '5432', 10),
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
});

export const query = (text, params) => pool.query(text, params);

/**
 * Turn an arbitrary partner name into a storage-safe, S3-compatible slug.
 * Used as the tenant identifier inside object keys: tenants/<slug>/...
 * Rules: lowercase, ASCII alphanumerics + single hyphens, max 63 chars
 * (aligns with S3 bucket/prefix naming constraints).
 */
export const slugify = (value) =>
  String(value ?? '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '') // strip diacritics (Vietnamese accents, etc.)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 63);

export const initDb = async () => {
  try {
    // 1. Create the partners table if it does not exist
    await pool.query(`
      CREATE TABLE IF NOT EXISTS partners (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        slug VARCHAR(63),
        api_key VARCHAR(255) UNIQUE NOT NULL,
        is_active BOOLEAN DEFAULT TRUE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // 1b. Migrate existing databases: add the tenant slug column if missing
    await pool.query('ALTER TABLE partners ADD COLUMN IF NOT EXISTS slug VARCHAR(63);');

    // 1c. Backfill any rows that predate the slug column (stable, id-based)
    await pool.query(
      "UPDATE partners SET slug = 'partner-' || id WHERE slug IS NULL OR slug = '';"
    );

    // 1d. Enforce uniqueness on the tenant slug
    await pool.query(
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_partners_slug ON partners(slug);'
    );
    console.log('[Database] Table "partners" is ready.');

    // 3. Create the files metadata table (who uploaded what, when, how big)
    await pool.query(`
      CREATE TABLE IF NOT EXISTS files (
        id SERIAL PRIMARY KEY,
        partner_id INTEGER NOT NULL REFERENCES partners(id),
        tenant_slug VARCHAR(63) NOT NULL,
        storage_key VARCHAR(512) UNIQUE NOT NULL,
        original_name VARCHAR(512) NOT NULL,
        content_type VARCHAR(255),
        size_bytes BIGINT,
        status VARCHAR(20) NOT NULL DEFAULT 'pending',
        is_public BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        uploaded_at TIMESTAMP
      );
    `);

    // 3b. Migrate existing databases: add the is_public column if missing
    await pool.query('ALTER TABLE files ADD COLUMN IF NOT EXISTS is_public BOOLEAN DEFAULT FALSE;');

    await pool.query(
      'CREATE INDEX IF NOT EXISTS idx_files_partner ON files(partner_id);'
    );
    console.log('[Database] Table "files" is ready.');

    // 2. Seed the default API key if the table is empty
    const { rowCount } = await pool.query('SELECT 1 FROM partners LIMIT 1;');
    if (rowCount === 0) {
      const defaultKey = process.env.SERVER_SECRET_KEY || 'huy_xuan_nguyen_2026_secret_token_@@';
      const defaultName = 'Default Partner';
      await pool.query(
        'INSERT INTO partners (name, slug, api_key, is_active) VALUES ($1, $2, $3, $4);',
        [defaultName, slugify(defaultName), defaultKey, true]
      );
      console.log('[Database] Seeded default partner with API Key.');
    }
  } catch (error) {
    console.error('[Database] Error initializing database:', error);
    throw error;
  }
};
