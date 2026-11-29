/**
 * AYMAN STUDY AI - Database Diagnostic & Connectivity Checker
 * Vercel Serverless Function (/api/db-check)
 * Visit this endpoint in your browser to verify your database connection.
 */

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

  const dbHost = process.env.DB_HOST;
  const dbUser = process.env.DB_USER;
  const dbPass = process.env.DB_PASS || process.env.DB_PASSWORD;
  const dbName = process.env.DB_NAME;

  if (!rawUrl && !dbHost) {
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
    let userCount = 0;
    let paymentCount = 0;
    let historyCount = 0;
    let providerName = 'Unknown';

    if (rawUrl && (rawUrl.startsWith('postgres') || rawUrl.startsWith('postgresql'))) {
      providerName = rawUrl.includes('neon.tech') ? 'Neon PostgreSQL (Serverless)' : 'PostgreSQL';
      const { neon } = await import('@neondatabase/serverless');
      const sql = neon(rawUrl);

      // Ping
      await sql`SELECT 1 AS ping;`;

      // Auto create tables
      await sql`CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        google_id VARCHAR(255) UNIQUE NOT NULL,
        name VARCHAR(255) NOT NULL,
        email VARCHAR(255) UNIQUE NOT NULL,
        picture TEXT,
        credits INT NOT NULL DEFAULT 20,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );`;

      await sql`CREATE TABLE IF NOT EXISTS payments (
        id SERIAL PRIMARY KEY,
        user_id INT,
        razorpay_order_id VARCHAR(255),
        razorpay_payment_id VARCHAR(255),
        amount NUMERIC(10,2),
        credits_added INT,
        status VARCHAR(50),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );`;

      await sql`CREATE TABLE IF NOT EXISTS study_history (
        id SERIAL PRIMARY KEY,
        subject VARCHAR(100),
        prompt TEXT,
        result TEXT,
        model VARCHAR(100),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );`;

      const uRows: any = await sql`SELECT COUNT(*) AS count FROM users;`;
      userCount = Number(uRows[0]?.count || 0);

      const pRows: any = await sql`SELECT COUNT(*) AS count FROM payments;`;
      paymentCount = Number(pRows[0]?.count || 0);

      const hRows: any = await sql`SELECT COUNT(*) AS count FROM study_history;`;
      historyCount = Number(hRows[0]?.count || 0);
    } else {
      providerName = 'MySQL / TiDB Cloud';
      const { default: mysql } = await import('mysql2/promise');
      const conn = rawUrl
        ? await mysql.createConnection({ uri: rawUrl, ssl: { rejectUnauthorized: false }, connectTimeout: 5000 })
        : await mysql.createConnection({ host: dbHost, user: dbUser, password: dbPass || '', database: dbName, connectTimeout: 5000 });

      await conn.query('SELECT 1 AS ping');

      await conn.query(`CREATE TABLE IF NOT EXISTS users (
        id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
        google_id VARCHAR(255) NOT NULL UNIQUE,
        name VARCHAR(255) NOT NULL,
        email VARCHAR(255) NOT NULL UNIQUE,
        picture TEXT,
        credits INT NOT NULL DEFAULT 20,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);

      await conn.query(`CREATE TABLE IF NOT EXISTS payments (
        id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
        user_id INT,
        razorpay_order_id VARCHAR(255),
        razorpay_payment_id VARCHAR(255),
        amount DECIMAL(10,2),
        credits_added INT,
        status VARCHAR(50),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);

      await conn.query(`CREATE TABLE IF NOT EXISTS study_history (
        id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
        subject VARCHAR(100),
        prompt TEXT,
        result MEDIUMTEXT,
        model VARCHAR(100),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);

      const [uRows]: any = await conn.query('SELECT COUNT(*) AS count FROM users');
      userCount = Number(uRows[0]?.count || 0);

      const [pRows]: any = await conn.query('SELECT COUNT(*) AS count FROM payments');
      paymentCount = Number(pRows[0]?.count || 0);

      const [hRows]: any = await conn.query('SELECT COUNT(*) AS count FROM study_history');
      historyCount = Number(hRows[0]?.count || 0);

      await conn.end();
    }

    const pingTimeMs = Date.now() - startTime;

    return res.status(200).json({
      status: 'success',
      connected: true,
      provider: providerName,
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
