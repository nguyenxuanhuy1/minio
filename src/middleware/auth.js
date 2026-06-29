import dotenv from 'dotenv';

dotenv.config();

const API_KEY = process.env.SERVER_SECRET_KEY;

/**
 * Middleware to check the X-API-Key header for server-to-server security verification.
 */
export const apiKeyAuth = (req, res, next) => {
  const requestApiKey = req.headers['x-api-key'];

  // Check if API Key is configured on the server
  if (!API_KEY) {
    console.error('Security Warning: SERVER_SECRET_KEY is not configured in the environment.');
    return res.status(500).json({
      error: 'Internal Server Error',
      message: 'Server security configuration is missing.',
    });
  }

  // Validate API Key presence
  if (!requestApiKey) {
    return res.status(401).json({
      error: 'Unauthorized',
      message: 'Missing X-API-Key header.',
    });
  }

  // Validate API Key correctness
  if (requestApiKey !== API_KEY) {
    return res.status(401).json({
      error: 'Unauthorized',
      message: 'Invalid X-API-Key value.',
    });
  }

  next();
};
