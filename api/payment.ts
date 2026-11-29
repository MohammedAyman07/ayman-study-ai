/**
 * AYMAN STUDY AI - Payment Service (Razorpay Integration)
 * Vercel Serverless Function (/api/payment)
 */

import crypto from 'crypto';

export const config = {
  maxDuration: 20,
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

  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;

  if (!keyId || !keySecret) {
    return res.status(503).json({
      status: 'error',
      message: 'Payment gateway credentials are not configured on the server.',
    });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    const { action } = body || {};

    if (action === 'create_order') {
      const baseAmount = Number(body.amount) || 99;
      const currency = body.currency || 'INR';
      const amountInSmallestUnit = Math.round(baseAmount * 100);

      const authHeader = 'Basic ' + Buffer.from(`${keyId}:${keySecret}`).toString('base64');
      let orderRes = await fetch('https://api.razorpay.com/v1/orders', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: authHeader,
        },
        body: JSON.stringify({
          amount: amountInSmallestUnit,
          currency,
          receipt: `rcpt_${Date.now()}`,
        }),
      });

      // If international currency failed (e.g. non-INR not enabled on merchant account), fallback to INR
      if (!orderRes.ok && currency !== 'INR') {
        const checkErr = await orderRes.clone().json().catch(() => null);
        if (checkErr?.error?.description?.toLowerCase().includes('international') || orderRes.status === 400) {
          orderRes = await fetch('https://api.razorpay.com/v1/orders', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: authHeader,
            },
            body: JSON.stringify({
              amount: 9900,
              currency: 'INR',
              receipt: `rcpt_${Date.now()}`,
            }),
          });
        }
      }

      if (!orderRes.ok) {
        const errJson = await orderRes.json().catch(() => null);
        const description = errJson?.error?.description || 'Failed to create Razorpay Order. Verify RAZORPAY_KEY_ID & RAZORPAY_KEY_SECRET.';
        console.error('Razorpay order creation failed:', description);
        return res.status(orderRes.status).json({
          status: 'error',
          message: description,
        });
      }

      const orderData = await orderRes.json();
      return res.status(200).json({ status: 'success', order: orderData, key: keyId });
    } else if (action === 'verify_payment') {
      const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = body;

      if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
        return res.status(400).json({ status: 'error', message: 'Incomplete payment verification payload' });
      }

      const expectedSignature = crypto
        .createHmac('sha256', keySecret)
        .update(`${razorpay_order_id}|${razorpay_payment_id}`)
        .digest('hex');

      if (expectedSignature === razorpay_signature) {
        // Extract user id / email from Authorization header or body
        let userId = body.user_id;
        let userEmail = '';
        const authHeader = (req.headers['authorization'] || req.headers['Authorization'] || '') as string;
        if (authHeader.startsWith('Bearer ')) {
          try {
            const rawToken = Buffer.from(authHeader.slice(7), 'base64').toString('utf-8');
            const parsed = JSON.parse(rawToken);
            if (parsed.user_id) userId = parsed.user_id;
            if (parsed.google_id && !userId) userId = parsed.google_id;
            if (parsed.email) userEmail = parsed.email;
          } catch (_) {}
        }

        const identifier = userId || userEmail;
        let newCredits = 120;

        const dbUrl = process.env.DATABASE_URL || process.env.POSTGRES_URL || process.env.MYSQL_URL || '';
        const dbHost = process.env.DB_HOST;
        const dbUser = process.env.DB_USER;
        const dbPass = process.env.DB_PASS || process.env.DB_PASSWORD;
        const dbName = process.env.DB_NAME;

        if (identifier && (dbUrl || (dbHost && dbUser && dbName))) {
          try {
            if (dbUrl && (dbUrl.startsWith('postgres') || dbUrl.startsWith('postgresql'))) {
              const { neon } = await import('@neondatabase/serverless');
              const sql = neon(dbUrl);
              const rows: any = await sql`SELECT id, credits FROM users WHERE id::text = ${String(userId)} OR google_id = ${String(userId)} OR email = ${userEmail} LIMIT 1`.catch(async () => {
                return sql`SELECT id, credits FROM users WHERE google_id = ${String(userId)} OR email = ${userEmail} LIMIT 1`;
              });
              if (rows && rows.length > 0) {
                newCredits = Number(rows[0].credits) + 100;
                await sql`UPDATE users SET credits = ${newCredits} WHERE id = ${rows[0].id}`;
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
                await sql`INSERT INTO payments (user_id, razorpay_order_id, razorpay_payment_id, amount, credits_added, status) VALUES (${rows[0].id}, ${razorpay_order_id}, ${razorpay_payment_id || ''}, 99, 100, 'paid');`;
              }
            } else if ((dbUrl && dbUrl.startsWith('mysql')) || (dbHost && dbUser && dbName && dbHost !== 'localhost' && dbHost !== '127.0.0.1')) {
              const { default: mysql } = await import('mysql2/promise');
              const conn = dbUrl
                ? await mysql.createConnection({ uri: dbUrl, ssl: { rejectUnauthorized: false }, connectTimeout: 3000 })
                : await mysql.createConnection({ host: dbHost, user: dbUser, password: dbPass || '', database: dbName, connectTimeout: 3000 });
              const [rows]: any = await conn.query('SELECT id, credits FROM users WHERE id = ? OR google_id = ? OR email = ? LIMIT 1', [userId, userId, userEmail]);
              if (rows && rows.length > 0) {
                newCredits = Number(rows[0].credits) + 100;
                await conn.query('UPDATE users SET credits = ? WHERE id = ?', [newCredits, rows[0].id]);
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
                await conn.query('INSERT INTO payments (user_id, razorpay_order_id, razorpay_payment_id, amount, credits_added, status) VALUES (?, ?, ?, 99, 100, "paid")', [rows[0].id, razorpay_order_id, razorpay_payment_id || '']);
              }
              await conn.end();
            }
          } catch (payErr: any) {
            console.warn('Payment database update notice:', payErr?.message);
          }
        }

        return res.status(200).json({
          status: 'success',
          message: 'Payment verified',
          new_credits: newCredits,
        });
      } else {
        return res.status(400).json({ status: 'error', message: 'Invalid payment signature' });
      }
    } else {
      return res.status(400).json({ status: 'error', message: 'Unknown action specified' });
    }
  } catch (err: any) {
    console.error('Payment handler exception:', err?.message || err);
    return res.status(500).json({ status: 'error', message: 'Payment gateway processing failure' });
  }
}
