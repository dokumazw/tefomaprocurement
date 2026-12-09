type NotificationLike = {
  entity?: string;
  entityId?: string;
  type?: string;
  metadata?: { path?: string } | null;
};

const SUPPLIER_ENTITY_ROUTES: Record<string, (id: string) => string> = {
  RFQ: (id) => `/app/my-rfqs/${id}`,
  Quotation: (id) => `/app/my-submitted-quotations`,
  PurchaseOrder: (id) => `/app/my-purchase-orders`,
  Delivery: (id) => `/app/my-deliveries`,
  Invoice: (id) => `/app/my-invoices`,
  SupplierProfile: () => `/app/supplier-profile`
};

const INTERNAL_ENTITY_ROUTES: Record<string, (id: string) => string | null> = {
  PurchaseRequisition: (id) => `/app/requisitions/${id}`,
  PurchaseOrder: (id) => `/app/purchase-orders/${id}`,
  RFQ: (id) => `/app/rfqs/${id}`,
  Quotation: (id) => `/app/quotations/${id}`,
  Invoice: (id) => `/app/invoices/${id}`,
  SupplierProfile: (id) => `/app/suppliers/${id}`,
  SupplierEvaluation: () => `/app/suppliers/evaluations`,
  Delivery: () => `/app/deliveries`,
  StoreRequisition: () => `/app/store-requisitions`,
  // Low-stock alerts: one per site now, older ones per item.
  Site: () => `/app/inventory?filter=low`,
  Inventory: () => `/app/inventory?filter=low`,
  User: () => `/app/profile`
};

export function getNotificationPath(
  notification: NotificationLike,
  role?: string
): string | null {
  const entity = notification.entity;
  const entityId = notification.entityId ? String(notification.entityId) : '';

  if (!entity) return null;

  // A daily, weekly or monthly report notice opens that report.
  if (entity === 'PeriodicReport') {
    const path = notification.metadata?.path;
    return typeof path === 'string' && path.startsWith('/app/reports') ? path : '/app/reports?tab=periodic';
  }

  // "Quotation selected — your authorization required" was once filed against
  // the RFQ, whose page has no authorize control. New ones point at the
  // quotation; older ones go to the queue where the authorization is done.
  if (role !== 'supplier' && entity === 'RFQ' && notification.type === 'quotation_submitted') {
    return '/app/authorizations';
  }

  // A department head is asked to approve procurement's selected quotation on
  // the Approvals page; they cannot open the RFQ the notice is filed against.
  if (notification.type === 'quotation_hod_approval_required' && role !== 'supplier') {
    return role === 'department_head' ? '/app/approvals' : `/app/rfqs/${entityId}`;
  }

  // A contract nearing or past its end opens on the supplier's Contracts tab.
  if (
    role !== 'supplier' &&
    entity === 'SupplierProfile' &&
    (notification.type === 'supplier_contract_expiring' || notification.type === 'supplier_contract_expired')
  ) {
    return `/app/suppliers/${entityId}?tab=contracts`;
  }

  // Department heads and requesters do not open the procurement PO pages. A
  // head's PO notifications are approval requests, so they open the queue the
  // approval is done in (the Head of Procurement's included); a requester
  // follows the order from their requisitions.
  if (entity === 'PurchaseOrder') {
    if (role === 'department_head') return '/app/approvals';
    if (role === 'end_user') return '/app/requisitions';
  }

  const routes = role === 'supplier' ? SUPPLIER_ENTITY_ROUTES : INTERNAL_ENTITY_ROUTES;
  const resolver = routes[entity];
  if (!resolver) return null;

  return resolver(entityId);
}
