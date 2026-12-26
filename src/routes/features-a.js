// Routes for: look up any channel (read-only), what competitors changed, the Partner Program forecast and the media kit.
// All of them only read: the lookup spends 3 to 4 YouTube units and stores nothing but the usual response cache.
import { Router } from 'express';
import { lookupChannel } from '../services/lookup.js';
import { competitorChanges } from '../services/changes-seen.js';
import { monetizationForecast, mediaKit } from '../services/monetization.js';
import { weeklySummary } from '../services/weekly.js';

export const featuresA = Router();
const w = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

featuresA.get('/lookup/channel', w(async (req, res) => res.json(await lookupChannel(req.query.ref))));
featuresA.get('/competitors/:owned/changes', (req, res) => res.json(competitorChanges(req.params.owned, { days: req.query.days, limit: req.query.limit })));
featuresA.get('/channels/:id/partner-forecast', w(async (req, res) => res.json(await monetizationForecast(req.params.id))));
featuresA.get('/channels/:id/media-kit', w(async (req, res) => res.json(await mediaKit(req.params.id))));
featuresA.get('/channels/:id/weekly', w(async (req, res) => res.json(weeklySummary(req.params.id))));
