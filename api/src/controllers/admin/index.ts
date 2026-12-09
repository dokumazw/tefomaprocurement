import createUser from './createUser.controller.js';
import getUsers from './getUsers.controller.js';
import updateUser from './updateUser.controller.js';
import deleteUser from './deleteUser.controller.js';
import createDepartment from './createDepartment.controller.js';
import getDepartments from './getDepartments.controller.js';
import updateDepartment from './updateDepartment.controller.js';
import deleteDepartment from './deleteDepartment.controller.js';
import createSite from './createSite.controller.js';
import getSites from './getSites.controller.js';
import updateSite from './updateSite.controller.js';
import deleteSite from './deleteSite.controller.js';
import bulkImportSites from './bulkImportSites.controller.js';
import getAuditLogs, { getAuditLogStats } from './getAuditLogs.controller.js';
import resetTransactions from './resetTransactions.controller.js';
import getEvidencePack from './getEvidencePack.controller.js';
import getSbuSettings from './getSbuSettings.controller.js';

export default {
  createUser,
  getUsers,
  updateUser,
  deleteUser,
  createDepartment,
  getDepartments,
  updateDepartment,
  deleteDepartment,
  createSite,
  getSites,
  updateSite,
  deleteSite,
  bulkImportSites,
  getAuditLogs,
  getAuditLogStats,
  resetTransactions,
  getEvidencePack,
  getSbuSettings
};
