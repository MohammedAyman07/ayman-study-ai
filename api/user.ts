/**
 * AYMAN STUDY AI - User & Cloud Storage Sync Service
 * Vercel Serverless Function (/api/user)
 */

import { getUserRecord, getStudyHistory, isCloudDbConfigured } from './db';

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
      // Check query or body
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
      userId = req.query?.user_id || body?.user_id || '';
      userEmail = req.query?.email || body?.email || '';
    }

    const identifier = userId || userEmail;
    if (!identifier) {
      return res.status(401).json({ status: 'error', message: 'Missing user authentication' });
    }

    if (!isCloudDbConfigured()) {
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

    const cloudUser = await getUserRecord(identifier);
    if (!cloudUser) {
      return res.status(404).json({ status: 'error', message: 'User not found in cloud database' });
    }

    const history = await getStudyHistory(cloudUser.id, 25);

    return res.status(200).json({
      status: 'success',
      cloud_connected: true,
      user: {
        id: cloudUser.id,
        google_id: cloudUser.google_id,
        name: cloudUser.name,
        email: cloudUser.email,
        picture: cloudUser.picture,
        credits: cloudUser.credits,
      },
      history,
    });
  } catch (err: any) {
    console.error('User sync API error:', err?.message || err);
    return res.status(500).json({ status: 'error', message: 'Failed to retrieve user cloud data' });
  }
}
