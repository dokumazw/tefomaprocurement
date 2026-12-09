import express from 'express';
import controllers from '../controllers/index.js';
import { protect } from '../middleware/index.js';

const { sites } = controllers;
const router = express.Router();

router.use(protect);
router.get('/', sites.listSites);

// Every site in use, for choosing the site a request is raised for.
router.get('/options', sites.listSiteOptions);

// Expenditure for one site, or every site, over a range of dates:
// GET /api/sites/expenditure?siteId=&from=YYYY-MM-DD&to=YYYY-MM-DD
// Who may read it is decided in the controller: a department head gets their
// own departments, and roles without reports are refused there.
router.get('/expenditure', sites.getSiteExpenditure);
router.get('/expenditure/pdf', sites.getSiteExpenditurePdf);

export default router;
