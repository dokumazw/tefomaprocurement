export const SITE_TYPES = Object.freeze({
  HQ: 'hq',
  SITE: 'site'
} as const);

export type SiteType = (typeof SITE_TYPES)[keyof typeof SITE_TYPES];

export const SITE_STATUS = Object.freeze({
  ACTIVE: 'active',
  INACTIVE: 'inactive'
} as const);

export type SiteStatus = (typeof SITE_STATUS)[keyof typeof SITE_STATUS];

/** Most rows one site upload may carry. */
export const SITE_IMPORT_MAX_ROWS = 1000;

/** What a site upload accepts in its "Has store" column, beside a blank. */
export const SITE_IMPORT_YES = Object.freeze(['yes', 'y', 'true', '1']);
export const SITE_IMPORT_NO = Object.freeze(['no', 'n', 'false', '0']);

export const STOCK_TRANSFER_STATUS = Object.freeze({
  DRAFT: 'draft',
  PENDING: 'pending',
  APPROVED: 'approved',
  IN_TRANSIT: 'in_transit',
  RECEIVED: 'received',
  PARTIALLY_RECEIVED: 'partially_received',
  CANCELLED: 'cancelled',
  REJECTED: 'rejected'
} as const);

export type StockTransferStatus =
  (typeof STOCK_TRANSFER_STATUS)[keyof typeof STOCK_TRANSFER_STATUS];
