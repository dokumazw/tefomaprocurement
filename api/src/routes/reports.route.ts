import express from 'express';
import { protect } from '../middleware/index.js';
import {
  getPeriodicReport,
  getPeriodicReportExcel,
  getPeriodicReportPdf,
  getReportCatalogue,
  getReportFilterOptions,
  runReport,
  runReportExcel,
  runReportPdf
} from '../controllers/reports/periodicReport.controller.js';

const router = express.Router();

// Who may read which report is decided in the controller: a department head
// gets their own departments, and roles without reports are refused there.

// The report library: one named report at a time, with its own filters.
router.get('/catalogue', protect, getReportCatalogue);
router.get('/options', protect, getReportFilterOptions);
// GET /api/reports/run?report=<id>&from=YYYY-MM-DD&to=YYYY-MM-DD&department=&site=&supplier=&category=&showBy=
router.get('/run', protect, runReport);
router.get('/run/pdf', protect, runReportPdf);
router.get('/run/xlsx', protect, runReportExcel);

// The daily, weekly and monthly pack, as emailed.
// GET /api/reports/periodic?period=daily|weekly|monthly&date=YYYY-MM-DD
router.get('/periodic', protect, getPeriodicReport);
router.get('/periodic/pdf', protect, getPeriodicReportPdf);
router.get('/periodic/xlsx', protect, getPeriodicReportExcel);

export default router;
