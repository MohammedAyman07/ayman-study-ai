/**
 * AYMAN STUDY AI - Authentication Service
 * Vercel Serverless Function (/api/auth)
 */

export const config = {
  maxDuration: 15,
};

export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ status: 'error', message: 'Method Not Allowed' });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    const credential = body?.credential;

    if (!credential) {
      return res.status(400).json({ status: 'error', message: 'Missing Google Credential' });
    }

    // Verify token with Google API
    const googleRes = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`);
    if (!googleRes.ok) {
      return res.status(401).json({ status: 'error', message: 'Invalid or expired Google token' });
    }

    const payload = (await googleRes.json()) as any;
    if (!payload.sub || !payload.email) {
      return res.status(400).json({ status: 'error', message: 'Invalid Google payload' });
    }

    let userCredits = 20;
    let userId: any = payload.sub;
    let dbConnected = false;

    const dbUrl =
      process.env.DATABASE_URL ||
      process.env.POSTGRES_URL ||
      process.env.POSTGRES_PRISMA_URL ||
      process.env.MYSQL_URL ||
      '';
    const dbHost = process.env.DB_HOST;
    const dbUser = process.env.DB_USER;
    const dbPass = process.env.DB_PASS || process.env.DB_PASSWORD;
    const dbName = process.env.DB_NAME;

    // 1. Neon PostgreSQL / Supabase
    if (dbUrl && (dbUrl.startsWith('postgres') || dbUrl.startsWith('postgresql'))) {
      try {
        const { neon } = await import('@neondatabase/serverless');
        const sql = neon(dbUrl);

        // Auto create users table if not existing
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

        const rows: any = await sql`SELECT id, credits FROM users WHERE google_id = ${payload.sub} OR email = ${payload.email} LIMIT 1`;
        if (rows && rows.length > 0) {
          userId = rows[0].id;
          userCredits = Number(rows[0].credits);
        } else {
          const insertRes: any = await sql`INSERT INTO users (google_id, email, name, picture, credits) VALUES (${payload.sub}, ${payload.email}, ${payload.name || 'Student'}, ${payload.picture || ''}, 20) RETURNING id, credits;`;
          if (insertRes && insertRes.length > 0) {
            userId = insertRes[0].id;
            userCredits = Number(insertRes[0].credits);
          }
        }
        dbConnected = true;
      } catch (dbErr: any) {
        console.warn('Neon/Postgres auth sync notice:', dbErr?.message);
      }
    } else if ((dbUrl && dbUrl.startsWith('mysql')) || (dbHost && dbUser && dbName && dbHost !== 'localhost' && dbHost !== '127.0.0.1')) {
      // 2. MySQL / TiDB Cloud
      try {
        const { default: mysql } = await import('mysql2/promise');
        const conn = dbUrl
          ? await mysql.createConnection({ uri: dbUrl, ssl: { rejectUnauthorized: false }, connectTimeout: 3000 })
          : await mysql.createConnection({ host: dbHost, user: dbUser, password: dbPass || '', database: dbName, connectTimeout: 3000 });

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

        const [rows]: any = await conn.query('SELECT id, credits FROM users WHERE google_id = ? OR email = ? LIMIT 1', [payload.sub, payload.email]);
        if (rows && rows.length > 0) {
          userId = rows[0].id;
          userCredits = Number(rows[0].credits);
        } else {
          const [ins]: any = await conn.query('INSERT INTO users (google_id, email, name, picture, credits) VALUES (?, ?, ?, ?, 20)', [payload.sub, payload.email, payload.name || 'Student', payload.picture || '']);
          if (ins?.insertId) userId = ins.insertId;
        }
        await conn.end();
        dbConnected = true;
      } catch (dbErr: any) {
        console.warn('MySQL auth sync notice:', dbErr?.message);
      }
    }

    const user = {
      id: userId,
      google_id: payload.sub,
      name: payload.name || 'Student',
      email: payload.email,
      picture: payload.picture || '',
      credits: userCredits,
      cloud_connected: dbConnected,
    };

    const tokenPayload = {
      user_id: user.id,
      google_id: user.google_id,
      email: user.email,
      credits: user.credits,
      exp: Math.floor(Date.now() / 1000) + 86400 * 30,
    };
    const token = Buffer.from(JSON.stringify(tokenPayload)).toString('base64');

    return res.status(200).json({
      status: 'success',
      token,
      user,
    });
  } catch (err: any) {
    console.error('Auth handler error:', err?.message || err);
    return res.status(500).json({ status: 'error', message: err?.message || 'Authentication processing failed' });
  }
}
