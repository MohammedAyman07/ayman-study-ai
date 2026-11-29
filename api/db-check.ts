/**
 * AYMAN STUDY AI - Database Diagnostic & Connectivity Checker
 * Vercel Serverless Function (/api/db-check)
 * Visit this endpoint in your browser to verify your database connection.
 */

import { executeQuery, ensureTablesExist, isCloudDbConfigured } from './db';

export const config = {
  maxDuration: 15,
};

export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const rawUrl =
    process.env.DATABASE_URL ||
    process.env.POSTGRES_URL ||
    process.env.POSTGRES_PRISMA_URL ||
    process.env.MYSQL_URL ||
    '';

  const hasDbHost = !!process.env.DB_HOST;

  if (!rawUrl && !hasDbHost) {
    return res.status(200).json({
      status: 'not_configured',
      connected: false,
      message: 'DATABASE_URL is not set in Vercel Environment Variables.',
      help: 'Go to Vercel Dashboard > Settings > Environment Variables > Add Key: DATABASE_URL with your Neon connection string.',
    });
  }

  // Mask password for safe display
  let maskedUrl = rawUrl;
  try {
    if (rawUrl.includes('@')) {
      const parts = rawUrl.split('@');
      const prefix = parts[0].replace(/:([^:@]+)$/, ':••••••');
      maskedUrl = `${prefix}@${parts[1]}`;
    }
  } catch (_) {}

  const startTime = Date.now();

  try {
    // 1. Test ping
    await executeQuery('SELECT 1 AS ping');
    const pingTimeMs = Date.now() - startTime;

    // 2. Ensure tables are created
    await ensureTablesExist();

    // 3. Count rows in tables
    let userCount = 0;
    let paymentCount = 0;
    let historyCount = 0;

    try {
      const uRows: any = await executeQuery('SELECT COUNT(*) AS count FROM users');
      userCount = Number(uRows[0]?.count || 0);
    } catch (_) {}

    try {
      const pRows: any = await executeQuery('SELECT COUNT(*) AS count FROM payments');
      paymentCount = Number(pRows[0]?.count || 0);
    } catch (_) {}

    try {
      const hRows: any = await executeQuery('SELECT COUNT(*) AS count FROM study_history');
      historyCount = Number(hRows[0]?.count || 0);
    } catch (_) {}

    const isNeon = rawUrl.includes('neon.tech');
    const isPostgres = rawUrl.startsWith('postgres') || rawUrl.startsWith('postgresql');

    return res.status(200).json({
      status: 'success',
      connected: true,
      provider: isNeon ? 'Neon PostgreSQL (Serverless)' : isPostgres ? 'PostgreSQL' : 'MySQL',
      connection_string: maskedUrl,
      ping_ms: pingTimeMs,
      tables: {
        users: { exists: true, row_count: userCount },
        payments: { exists: true, row_count: paymentCount },
        study_history: { exists: true, row_count: historyCount },
      },
      message: '✅ Your cloud database is successfully connected and all tables are ready!',
    });
  } catch (err: any) {
    const pingTimeMs = Date.now() - startTime;
    console.error('Database check error:', err?.message || err);

    return res.status(200).json({
      status: 'connection_failed',
      connected: false,
      connection_string: maskedUrl,
      ping_ms: pingTimeMs,
      error_message: err?.message || String(err),
      troubleshooting: [
        'Check if the password in your DATABASE_URL in Vercel is correct.',
        'If you copied from Neon, make sure your project is not paused and uses ?sslmode=require at the end.',
        'After updating Environment Variables on Vercel, remember to Redeploy your project.',
      ],
    });
  }
}
