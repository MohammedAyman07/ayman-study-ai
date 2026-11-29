/**
 * AYMAN STUDY AI - Universal Cloud Database Integration Layer
 * Supports FREE Cloud Databases:
 * 1. Neon PostgreSQL (Free Tier - 0.5GB, serverless: https://neon.tech)
 * 2. Supabase PostgreSQL (Free Tier - 500MB: https://supabase.com)
 * 3. TiDB Cloud MySQL (Free Tier - 5GB: https://tidbcloud.com)
 * 4. Any PostgreSQL or MySQL cloud instance (Vercel Postgres, Aiven, PlanetScale, Hostinger)
 */

export interface CloudUser {
  id: number;
  google_id: string;
  name: string;
  email: string;
  picture: string;
  credits: number;
  created_at?: string;
  updated_at?: string;
}

export interface CloudPayment {
  id: number;
  user_id: number;
  razorpay_order_id: string;
  razorpay_payment_id?: string;
  amount: number;
  credits_added: number;
  status: string;
  created_at?: string;
}

export interface CloudStudyRecord {
  id: number;
  user_id: number;
  subject?: string;
  prompt: string;
  result?: string;
  model?: string;
  created_at?: string;
}

let isInitialized = false;
let initPromise: Promise<void> | null = null;

// Determine DB dialect: 'postgres' | 'mysql' | null
function getDatabaseConfig() {
  const dbUrl =
    process.env.DATABASE_URL ||
    process.env.POSTGRES_URL ||
    process.env.POSTGRES_PRISMA_URL ||
    process.env.POSTGRES_URL_NON_POOLING ||
    process.env.MYSQL_URL ||
    '';

  const dbHost = process.env.DB_HOST || '';
  const dbUser = process.env.DB_USER || '';
  const dbPass = process.env.DB_PASS || process.env.DB_PASSWORD || '';
  const dbName = process.env.DB_NAME || '';
  const dbPort = process.env.DB_PORT ? Number(process.env.DB_PORT) : undefined;
  const dbSsl = process.env.DB_SSL === 'true' || process.env.DB_SSL === '1';

  if (dbUrl.startsWith('postgres://') || dbUrl.startsWith('postgresql://')) {
    return { dialect: 'postgres' as const, url: dbUrl };
  }

  if (dbUrl.startsWith('mysql://')) {
    return { dialect: 'mysql' as const, url: dbUrl };
  }

  if (dbHost && dbUser && dbName && dbHost !== 'localhost' && dbHost !== '127.0.0.1') {
    return {
      dialect: 'mysql' as const,
      config: {
        host: dbHost,
        user: dbUser,
        password: dbPass,
        database: dbName,
        port: dbPort || 3306,
        ssl: dbSsl ? { rejectUnauthorized: false } : undefined,
      },
    };
  }

  return null;
}

export function isCloudDbConfigured(): boolean {
  return getDatabaseConfig() !== null;
}

// Unified query runner: replaces ? with $1, $2 for postgres
export async function executeQuery<T = any>(sql: string, params: any[] = []): Promise<T[]> {
  const db = getDatabaseConfig();
  if (!db) {
    throw new Error('No cloud database configuration found in environment variables.');
  }

  if (db.dialect === 'postgres') {
    let paramIdx = 1;
    const pgSql = sql.replace(/\?/g, () => `$${paramIdx++}`);

    // For Neon Tech: Use serverless HTTP fetch driver (@neondatabase/serverless)
    // Runs over HTTPS without TCP socket overhead, connection pool limits, or sleep delays
    if (db.url.includes('neon.tech')) {
      const { neon } = await import('@neondatabase/serverless');
      const sqlExecutor: any = neon(db.url);
      const rows = await sqlExecutor.query(pgSql, params);
      return (Array.isArray(rows) ? rows : [rows]) as T[];
    }

    // Generic PostgreSQL (Supabase / Render / RDS) via pg pool
    const { Pool } = await import('pg');
    const pool = new Pool({
      connectionString: db.url,
      ssl: { rejectUnauthorized: false },
      connectionTimeoutMillis: 10000,
      idleTimeoutMillis: 10000,
    });

    try {
      const res = await pool.query(pgSql, params);
      return res.rows as T[];
    } finally {
      await pool.end().catch(() => {});
    }
  } else {
    const { default: mysql } = await import('mysql2/promise');
    const conn = db.url
      ? await mysql.createConnection({
          uri: db.url,
          ssl: { rejectUnauthorized: false },
          connectTimeout: 5000,
        })
      : await mysql.createConnection({
          ...db.config,
          connectTimeout: 5000,
        });

    try {
      const [rows]: any = await conn.query(sql, params);
      return (Array.isArray(rows) ? rows : [rows]) as T[];
    } finally {
      await conn.end().catch(() => {});
    }
  }
}

// Ensure database tables exist automatically
export async function ensureTablesExist(): Promise<void> {
  if (isInitialized) return;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const db = getDatabaseConfig();
    if (!db) return;

    try {
      if (db.dialect === 'postgres') {
        await executeQuery(`
          CREATE TABLE IF NOT EXISTS users (
            id SERIAL PRIMARY KEY,
            google_id VARCHAR(255) UNIQUE NOT NULL,
            name VARCHAR(255) NOT NULL,
            email VARCHAR(255) UNIQUE NOT NULL,
            picture TEXT,
            credits INT NOT NULL DEFAULT 20,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
          );
        `);

        await executeQuery(`
          CREATE TABLE IF NOT EXISTS payments (
            id SERIAL PRIMARY KEY,
            user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            razorpay_order_id VARCHAR(255) NOT NULL,
            razorpay_payment_id VARCHAR(255),
            amount NUMERIC(10,2) NOT NULL,
            credits_added INT NOT NULL,
            status VARCHAR(50) DEFAULT 'created',
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
          );
        `);

        await executeQuery(`
          CREATE TABLE IF NOT EXISTS study_history (
            id SERIAL PRIMARY KEY,
            user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            subject VARCHAR(100),
            prompt TEXT NOT NULL,
            result TEXT,
            model VARCHAR(100),
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
          );
        `);
      } else {
        await executeQuery(`
          CREATE TABLE IF NOT EXISTS users (
            id INT NOT NULL AUTO_INCREMENT,
            google_id VARCHAR(255) NOT NULL,
            name VARCHAR(255) NOT NULL,
            email VARCHAR(255) NOT NULL,
            picture TEXT,
            credits INT NOT NULL DEFAULT 20,
            created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            PRIMARY KEY (id),
            UNIQUE KEY google_id (google_id),
            UNIQUE KEY email (email)
          ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
        `);

        await executeQuery(`
          CREATE TABLE IF NOT EXISTS payments (
            id INT NOT NULL AUTO_INCREMENT,
            user_id INT NOT NULL,
            razorpay_order_id VARCHAR(255) NOT NULL,
            razorpay_payment_id VARCHAR(255) DEFAULT NULL,
            amount DECIMAL(10,2) NOT NULL,
            credits_added INT NOT NULL,
            status VARCHAR(50) DEFAULT 'created',
            created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (id),
            FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
          ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
        `);

        await executeQuery(`
          CREATE TABLE IF NOT EXISTS study_history (
            id INT NOT NULL AUTO_INCREMENT,
            user_id INT NOT NULL,
            subject VARCHAR(100) DEFAULT NULL,
            prompt TEXT NOT NULL,
            result MEDIUMTEXT DEFAULT NULL,
            model VARCHAR(100) DEFAULT NULL,
            created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (id),
            FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
          ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
        `);
      }
      isInitialized = true;
    } catch (err: any) {
      console.warn('Auto table initialization notice:', err?.message || err);
    } finally {
      initPromise = null;
    }
  })();

  return initPromise;
}

/**
 * Cloud User Operations
 */
export async function getOrCreateUser(payload: {
  googleId: string;
  email: string;
  name: string;
  picture?: string;
  defaultCredits?: number;
}): Promise<CloudUser> {
  const defaultCredits = payload.defaultCredits ?? 20;

  if (!isCloudDbConfigured()) {
    return {
      id: 1,
      google_id: payload.googleId,
      name: payload.name || 'Student',
      email: payload.email,
      picture: payload.picture || '',
      credits: defaultCredits,
    };
  }

  await ensureTablesExist();

  const rows = await executeQuery<CloudUser>(
    'SELECT id, google_id, name, email, picture, credits FROM users WHERE google_id = ? OR email = ? LIMIT 1',
    [payload.googleId, payload.email]
  );

  if (rows && rows.length > 0) {
    const existing = rows[0];
    // Update name / picture if changed
    try {
      await executeQuery(
        'UPDATE users SET name = ?, picture = ? WHERE id = ?',
        [payload.name || existing.name, payload.picture || existing.picture, existing.id]
      );
    } catch (_) {}
    return {
      ...existing,
      name: payload.name || existing.name,
      picture: payload.picture || existing.picture,
      credits: Number(existing.credits),
    };
  }

  // Insert new user
  await executeQuery(
    'INSERT INTO users (google_id, email, name, picture, credits) VALUES (?, ?, ?, ?, ?)',
    [payload.googleId, payload.email, payload.name || 'Student', payload.picture || '', defaultCredits]
  );

  const created = await executeQuery<CloudUser>(
    'SELECT id, google_id, name, email, picture, credits FROM users WHERE google_id = ? OR email = ? LIMIT 1',
    [payload.googleId, payload.email]
  );

  if (created && created.length > 0) {
    return {
      ...created[0],
      credits: Number(created[0].credits),
    };
  }

  return {
    id: 1,
    google_id: payload.googleId,
    name: payload.name || 'Student',
    email: payload.email,
    picture: payload.picture || '',
    credits: defaultCredits,
  };
}

export async function getUserRecord(
  identifier: string | number
): Promise<CloudUser | null> {
  if (!isCloudDbConfigured()) return null;
  await ensureTablesExist();

  const rows = await executeQuery<CloudUser>(
    'SELECT id, google_id, name, email, picture, credits FROM users WHERE id::text = ? OR google_id = ? OR email = ? LIMIT 1',
    [String(identifier), String(identifier), String(identifier)]
  ).catch(async () => {
    // In case of MySQL where id::text fails syntax:
    return executeQuery<CloudUser>(
      'SELECT id, google_id, name, email, picture, credits FROM users WHERE CAST(id AS CHAR) = ? OR google_id = ? OR email = ? LIMIT 1',
      [String(identifier), String(identifier), String(identifier)]
    );
  });

  if (rows && rows.length > 0) {
    return {
      ...rows[0],
      credits: Number(rows[0].credits),
    };
  }
  return null;
}

export async function deductUserCredit(
  identifier: string | number
): Promise<{ success: boolean; remainingCredits: number; reason?: string }> {
  if (!isCloudDbConfigured()) {
    // DB not configured, return pass-through success
    return { success: true, remainingCredits: 19 };
  }

  await ensureTablesExist();
  const user = await getUserRecord(identifier);

  if (!user) {
    return { success: true, remainingCredits: 19 };
  }

  const current = Number(user.credits);
  if (current <= 0) {
    return { success: false, remainingCredits: 0, reason: 'INSUFFICIENT_CREDITS' };
  }

  const nextCredits = current - 1;
  await executeQuery('UPDATE users SET credits = ? WHERE id = ?', [nextCredits, user.id]);

  return { success: true, remainingCredits: nextCredits };
}

export async function addUserCredits(
  identifier: string | number,
  creditsToAdd: number,
  payment?: {
    razorpayOrderId: string;
    razorpayPaymentId?: string;
    amount: number;
  }
): Promise<{ success: boolean; newCredits: number }> {
  if (!isCloudDbConfigured()) {
    return { success: true, newCredits: 120 };
  }

  await ensureTablesExist();
  const user = await getUserRecord(identifier);

  if (!user) {
    return { success: true, newCredits: creditsToAdd };
  }

  const newCredits = Number(user.credits) + creditsToAdd;
  await executeQuery('UPDATE users SET credits = ? WHERE id = ?', [newCredits, user.id]);

  if (payment) {
    try {
      await executeQuery(
        'INSERT INTO payments (user_id, razorpay_order_id, razorpay_payment_id, amount, credits_added, status) VALUES (?, ?, ?, ?, ?, ?)',
        [user.id, payment.razorpayOrderId, payment.razorpayPaymentId || '', payment.amount, creditsToAdd, 'paid']
      );
    } catch (payErr: any) {
      console.warn('Payment record insertion warning:', payErr?.message);
    }
  }

  return { success: true, newCredits };
}

export async function saveStudyRecord(
  identifier: string | number,
  record: {
    subject?: string;
    prompt: string;
    result?: string;
    model?: string;
  }
): Promise<void> {
  if (!isCloudDbConfigured()) return;

  try {
    await ensureTablesExist();
    const user = await getUserRecord(identifier);
    if (!user) return;

    await executeQuery(
      'INSERT INTO study_history (user_id, subject, prompt, result, model) VALUES (?, ?, ?, ?, ?)',
      [user.id, record.subject || 'general', record.prompt, record.result || '', record.model || 'ai']
    );
  } catch (err: any) {
    console.warn('Study record saving notice:', err?.message);
  }
}

export async function getStudyHistory(
  identifier: string | number,
  limit = 20
): Promise<CloudStudyRecord[]> {
  if (!isCloudDbConfigured()) return [];

  try {
    await ensureTablesExist();
    const user = await getUserRecord(identifier);
    if (!user) return [];

    const rows = await executeQuery<CloudStudyRecord>(
      'SELECT id, user_id, subject, prompt, result, model, created_at FROM study_history WHERE user_id = ? ORDER BY id DESC LIMIT ?',
      [user.id, limit]
    );
    return rows || [];
  } catch (err: any) {
    console.warn('Fetching study history notice:', err?.message);
    return [];
  }
}
