import { query } from '../config/db.js';

/**
 * Middleware to check the X-API-Key header dynamically against the database.
 */
export const apiKeyAuth = async (req, res, next) => {
  const requestApiKey = req.headers['x-api-key'];

  // Validate API Key presence
  if (!requestApiKey) {
    return res.status(401).json({
      error: 'Unauthorized',
      message: 'Missing X-API-Key header.',
    });
  }

  try {
    // Query partner dynamically from the PostgreSQL table
    const result = await query(
      'SELECT id, name, slug, is_active FROM partners WHERE api_key = $1;',
      [requestApiKey]
    );

    if (result.rowCount === 0) {
      return res.status(401).json({
        error: 'Unauthorized',
        message: 'Invalid X-API-Key value.',
      });
    }

    const partner = result.rows[0];

    if (!partner.is_active) {
      return res.status(401).json({
        error: 'Unauthorized',
        message: 'X-API-Key has been deactivated.',
      });
    }

    // Attach partner info to request for subsequent routes if needed
    req.partner = partner;

    next();
  } catch (error) {
    console.error('Database error in apiKeyAuth middleware:', error);
    return res.status(500).json({
      error: 'Internal Server Error',
      message: 'An error occurred while verifying the API Key.',
    });
  }
};
