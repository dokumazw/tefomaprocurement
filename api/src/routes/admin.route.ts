import express from 'express';
import controllers from '../controllers/index.js';
import { protect, authorize } from '../middleware/index.js';

const { admin } = controllers;
const router = express.Router();

// All routes require admin role
router.use(protect);
router.use(authorize('admin'));

// User management
router.post('/users', admin.createUser);
router.get('/users', admin.getUsers);
router.put('/users/:id', admin.updateUser);
router.delete('/users/:id', admin.deleteUser);

// Department management
router.post('/departments', admin.createDepartment);
router.get('/departments', admin.getDepartments);
router.put('/departments/:id', admin.updateDepartment);
router.delete('/departments/:id', admin.deleteDepartment);

// Site management
router.post('/sites', admin.createSite);
// Upload a sheet of sites: adds new codes, brings existing ones up to date.
router.post('/sites/bulk', admin.bulkImportSites);
router.get('/sites', admin.getSites);
router.put('/sites/:id', admin.updateSite);
router.delete('/sites/:id', admin.deleteSite);

// Audit logs
router.get('/audit-logs', admin.getAuditLogs);
router.get('/audit-logs/stats', admin.getAuditLogStats);

// Auditor's evidence pack for a period (?from=YYYY-MM-DD&to=YYYY-MM-DD).
// See docs/AUDIT_EVIDENCE_PACK.md for what each section shows.
router.get('/evidence-pack', admin.getEvidencePack);

// This business unit's currency, COO limit and document branding (read-only;
// set with npm run sbu:settings / fx:set).
router.get('/sbu-settings', admin.getSbuSettings);

// Danger zone — wipe all transactional records for a clean testing slate.
// Keeps users, supplier profiles, departments and sites. Requires a confirm phrase.
router.post('/reset-transactions', admin.resetTransactions);

export default router;
