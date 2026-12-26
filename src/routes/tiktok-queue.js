// /api/tiktok/queue — TikTok cross-post queue (see services/tiktok-queue.js).
import express from 'express';
import * as q from '../services/tiktok-queue.js';

export const tiktokQueue = express.Router();
const w = fn => (req, res) => { try { const out = fn(req); res.json(out); } catch (e) { res.status(e.status || 400).json({ error: e.message }); } };

tiktokQueue.get('/', w(req => req.query.summary === '1' ? q.summary() : q.list({ status: req.query.status || null, brand: req.query.brand || null, limit: req.query.limit })));
tiktokQueue.get('/:id', w(req => q.get(req.params.id) || (() => { throw Object.assign(new Error('no such queue item'), { status: 404 }); })()));
tiktokQueue.post('/', w(req => q.add(req.body || {})));
tiktokQueue.post('/:id', w(req => q.mark(req.params.id, req.body || {})));
