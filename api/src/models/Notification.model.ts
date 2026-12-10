import mongoose, { Schema, type Document } from 'mongoose';

export type NotificationType =
  | 'login_successful'
  | 'requisition_submitted'
  | 'requisition_approved'
  | 'requisition_rejected'
  | 'requisition_accepted'
  | 'requisition_updated'
  | 'requisition_rejected_procurement'
  | 'rfq_published'
  | 'quotation_submitted'
  | 'quotation_accepted'
  | 'quotation_rejected'
  | 'po_created'
  | 'po_finance_approved'
  | 'po_finance_rejected'
  | 'po_coo_approved'
  | 'po_coo_rejected'
  | 'po_submitted'
  | 'po_cancelled'
  | 'goods_received'
  | 'delivery_accepted'
  | 'delivery_rejected'
  | 'store_requisition_created'
  | 'store_requisition_approved'
  | 'store_requisition_rejected'
  | 'stock_issued'
  | 'low_stock'
  | 'rfq_deadline_approaching'
  | 'requisition_cancelled'
  | 'requisition_approval_reminder'
  | 'requisition_cancel_warning'
  | 'requisition_auto_cancelled'
  | 'petty_cash_marked'
  | 'petty_cash_recorded'
  | 'spec_flag_raised'
  | 'spec_flag_resolved'
  | 'rfq_clarification_asked'
  | 'rfq_clarification_answered'
  | 'quotation_hod_approval_required'
  | 'quotation_hod_approved'
  | 'quotation_hod_rejected'
  | 'supplier_contract_expiring'
  | 'supplier_contract_expired'
  | 'goods_partially_received'
  | 'goods_returned'
  | 'goods_return_overdue'
  | 'po_payment_due'
  | 'supplier_added'
  | 'supplier_approved'
  | 'supplier_status_change'
  | 'supplier_document_expiring'
  | 'supplier_document_expired'
  | 'supplier_document_verified'
  | 'supplier_document_rejected'
  | 'supplier_bank_change_requested'
  | 'supplier_bank_change_approved'
  | 'supplier_bank_change_rejected'
  | 'supplier_evaluation_due'
  | 'invoice_submitted'
  | 'invoice_approved'
  | 'invoice_rejected'
  | 'invoice_paid'
  | 'periodic_report';

/**
 * Kinds that are still listed but never add to the unread counter. A sign-in
 * notice comes with every login, so counting it would keep the badge lit for
 * nothing anyone has to act on.
 */
export const UNCOUNTED_NOTIFICATION_TYPES: NotificationType[] = ['login_successful'];

/** The query for a user's notifications that count towards the unread badge. */
export const countedUnreadQuery = (recipient: unknown) => ({
  recipient,
  read: false,
  type: { $nin: UNCOUNTED_NOTIFICATION_TYPES }
});

export interface INotification extends Document {
  recipient: mongoose.Types.ObjectId | any;
  type: NotificationType;
  title: string;
  message: string;
  entity: string;
  entityId: mongoose.Types.ObjectId | any;
  relatedUser?: mongoose.Types.ObjectId | any;
  read: boolean;
  readAt?: Date;
  metadata?: any;
  createdAt: Date;
  updatedAt: Date;
}

const NotificationSchema = new Schema<INotification>({
  recipient: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true
  },
  type: {
    type: String,
    required: true,
    enum: [
      'login_successful',
      'requisition_submitted',
      'requisition_approved',
      'requisition_rejected',
      'requisition_accepted',
      'requisition_updated',
      'requisition_rejected_procurement',
      'rfq_published',
      'quotation_submitted',
      'quotation_accepted',
      'quotation_rejected',
      'po_created',
      'po_finance_approved',
      'po_finance_rejected',
      'po_coo_approved',
      'po_coo_rejected',
      'po_submitted',
      'po_cancelled',
      'goods_received',
      'delivery_accepted',
      'delivery_rejected',
      'store_requisition_created',
      'store_requisition_approved',
      'store_requisition_rejected',
      'stock_issued',
      'low_stock',
      'rfq_deadline_approaching',
      // Was sent by the cancel controllers but missing here, so every
      // cancellation notice failed validation and was never delivered.
      'requisition_cancelled',
      'requisition_approval_reminder',
      'requisition_cancel_warning',
      'requisition_auto_cancelled',
      'petty_cash_marked',
      'petty_cash_recorded',
      'spec_flag_raised',
      'spec_flag_resolved',
      'rfq_clarification_asked',
      'rfq_clarification_answered',
      'quotation_hod_approval_required',
      'quotation_hod_approved',
      'quotation_hod_rejected',
      'supplier_contract_expiring',
      'supplier_contract_expired',
      'goods_partially_received',
      'goods_returned',
      'goods_return_overdue',
      'po_payment_due',
      'supplier_added',
      'supplier_approved',
      'supplier_status_change',
      'supplier_document_expiring',
      'supplier_document_expired',
      'supplier_document_verified',
      'supplier_document_rejected',
      'supplier_bank_change_requested',
      'supplier_bank_change_approved',
      'supplier_bank_change_rejected',
      'supplier_evaluation_due',
      'invoice_submitted',
      'invoice_approved',
      'invoice_rejected',
      'invoice_paid',
      'periodic_report'
    ]
  },
  title: {
    type: String,
    required: true
  },
  message: {
    type: String,
    required: true
  },
  entity: {
    type: String,
    required: true
  },
  entityId: {
    type: mongoose.Schema.Types.ObjectId,
    required: true,
    index: true
  },
  relatedUser: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  read: {
    type: Boolean,
    default: false,
    index: true
  },
  readAt: Date,
  metadata: {
    type: mongoose.Schema.Types.Mixed
  }
}, {
  timestamps: true
});

// Compound index for unread notifications
NotificationSchema.index({ recipient: 1, read: 1, createdAt: -1 });

// Index for entity lookups
NotificationSchema.index({ entity: 1, entityId: 1 });

export default mongoose.model<INotification>('Notification', NotificationSchema);
