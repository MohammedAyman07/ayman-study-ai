/**
 * AYMAN STUDY AI - User & Cloud Storage Sync Service
 * Vercel Serverless Function (/api/user)
 */

export const config = {
  maxDuration: 15,
};

export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  try {
    const authHeader = (req.headers['authorization'] || req.headers['Authorization'] || '') as string;
    let userId: string | number = '';
    let userEmail: string = '';

    if (authHeader.startsWith('Bearer ')) {
      try {
        const rawToken = Buffer.from(authHeader.slice(7), 'base64').toString('utf-8');
        const parsed = JSON.parse(rawToken);
        if (parsed.user_id) userId = parsed.user_id;
        if (parsed.google_id && !userId) userId = parsed.google_id;
        if (parsed.email) userEmail = parsed.email;
      } catch (_) {}
    }

    if (!userId && !userEmail) {
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
      userId = req.query?.user_id || body?.user_id || '';
      userEmail = req.query?.email || body?.email || '';
    }

    const identifier = userId || userEmail;
    if (!identifier) {
      return res.status(401).json({ status: 'error', message: 'Missing user authentication' });
    }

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

    let cloudUser: any = null;
    let history: any[] = [];
    let isConnected = false;

    if (dbUrl && (dbUrl.startsWith('postgres') || dbUrl.startsWith('postgresql'))) {
      try {
        const { neon } = await import('@neondatabase/serverless');
        const sql = neon(dbUrl);
        const rows: any = await sql`SELECT id, google_id, name, email, picture, credits FROM users WHERE id::text = ${String(userId)} OR google_id = ${String(userId)} OR email = ${userEmail} LIMIT 1`.catch(async () => {
          return sql`SELECT id, google_id, name, email, picture, credits FROM users WHERE google_id = ${String(userId)} OR email = ${userEmail} LIMIT 1`;
        });
        if (rows && rows.length > 0) {
          cloudUser = rows[0];
          isConnected = true;
          try {
            const hRows: any = await sql`SELECT id, subject, prompt, result, model, created_at FROM study_history ORDER BY id DESC LIMIT 20;`;
            history = hRows || [];
          } catch (_) {}
        }
      } catch (err: any) {
        console.warn('Postgres user sync warning:', err?.message);
      }
    } else if ((dbUrl && dbUrl.startsWith('mysql')) || (dbHost && dbUser && dbName && dbHost !== 'localhost' && dbHost !== '127.0.0.1')) {
      try {
        const { default: mysql } = await import('mysql2/promise');
        const conn = dbUrl
          ? await mysql.createConnection({ uri: dbUrl, ssl: { rejectUnauthorized: false }, connectTimeout: 3000 })
          : await mysql.createConnection({ host: dbHost, user: dbUser, password: dbPass || '', database: dbName, connectTimeout: 3000 });
        const [rows]: any = await conn.query('SELECT id, google_id, name, email, picture, credits FROM users WHERE id = ? OR google_id = ? OR email = ? LIMIT 1', [userId, userId, userEmail]);
        if (rows && rows.length > 0) {
          cloudUser = rows[0];
          isConnected = true;
          try {
            const [hRows]: any = await conn.query('SELECT id, subject, prompt, result, model, created_at FROM study_history ORDER BY id DESC LIMIT 20');
            history = Array.isArray(hRows) ? hRows : [];
          } catch (_) {}
        }
        await conn.end();
      } catch (err: any) {
        console.warn('MySQL user sync warning:', err?.message);
      }
    }

    if (!cloudUser) {
      return res.status(200).json({
        status: 'success',
        cloud_connected: false,
        user: {
          id: userId || 1,
          email: userEmail,
          credits: 20,
        },
        history: [],
      });
    }

    return res.status(200).json({
      status: 'success',
      cloud_connected: isConnected,
      user: {
        id: cloudUser.id,
        google_id: cloudUser.google_id,
        name: cloudUser.name,
        email: cloudUser.email,
        picture: cloudUser.picture,
        credits: Number(cloudUser.credits),
      },
      history,
    });
  } catch (err: any) {
    console.error('User sync API error:', err?.message || err);
    return res.status(500).json({ status: 'error', message: 'Failed to retrieve user cloud data' });
  }
}
