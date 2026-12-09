import express from 'express';
import { protect } from '../middleware/index.js';
import { getPeriodicReport, getPeriodicReportPdf } from '../controllers/reports/periodicReport.controller.js';

const router = express.Router();

// GET /api/reports/periodic?period=daily|weekly|monthly&date=YYYY-MM-DD
// Who may read which report is decided in the controller: a department head
// gets their own departments, and roles without reports are refused there.
router.get('/periodic', protect, getPeriodicReport);
router.get('/periodic/pdf', protect, getPeriodicReportPdf);

export default router;
