// Hosted-only API routes that read the shared research index (research.js). They run inside the signed-in account
// like every product route and pass the same allowlist (policy.js: /research), but read only the shared database.
import express from 'express';
import { api } from '../routes/api.js';
import * as research from './research.js';

export const researchApi = express.Router();
researchApi.get('/research/status', (req, res) => res.json(research.researchStatus()));
researchApi.get('/research/outliers', (req, res) => res.json(research.outliers({ q: req.query.q, min: req.query.min, limit: req.query.limit, format: req.query.format })));
researchApi.get('/research/niches', (req, res) => res.json(research.niches({ q: req.query.q, maxSubs: req.query.maxSubs, limit: req.query.limit })));
researchApi.get('/research/formulas', (req, res) => res.json(research.formulas({ q: req.query.q, limit: req.query.limit })));
// Similar thumbnails across the shared index is not offered: it would mean downloading and fingerprinting YouTube's
// thumbnail images in bulk, outside the API (see the policy notes: BLOCKED).

/** The product API of the hosted service: the hosted-only routes first, then the routes shared with self-hosted TubeDesk. */
export function hostedApi(req, res, next) {
  return researchApi(req, res, err => (err ? next(err) : api(req, res, next)));
}
