import getContractRegister from './getContractRegister.controller.js';
import {
  createContract,
  getContractDocument,
  getSupplierContracts,
  replaceContractDocument,
  terminateContract,
  updateContract
} from './supplierContracts.controller.js';
import { getMyContractDocument, getMyContracts } from './myContracts.controller.js';

export default {
  getContractRegister,
  getSupplierContracts,
  createContract,
  updateContract,
  replaceContractDocument,
  terminateContract,
  getContractDocument,
  getMyContracts,
  getMyContractDocument
};
