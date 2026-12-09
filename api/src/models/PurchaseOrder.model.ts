import mongoose, { Schema, type Document } from 'mongoose';
import { CREDIT_DAYS_MAX, CREDIT_DAYS_MIN, PAYMENT_BASES, SUPPORTED_CURRENCY_CODES } from '@fossil/shared';
import { nextNumber } from '../services/numbering.service.js';
import { currentBaseCurrency } from '../tenancy/sbuContext.js';

export interface IPOItem {
  description: string;
  specifications?: string;
  quantity: number;
  unit?: string;
  unitPrice: number;
  totalPrice: number;
  quantityReceived: number;
  quantityPending?: number;
}

export interface IApprovalHistory {
  action: 'created' | 'submitted' | 'hod_approved' | 'dept_hod_approved' | 'proc_hod_approved' | 'hod_rejected' | 'finance_approved' | 'finance_rejected' | 'coo_approved' | 'coo_rejected' | 'issued' | 'acknowledged' | 'cancelled';
  by: mongoose.Types.ObjectId | any;
  role?: string;
  comments?: string;
  timestamp?: Date;
}

export interface IPurchaseOrder extends Document {
  poNumber: string;
  quotation: mongoose.Types.ObjectId | any;
  rfq?: mongoose.Types.ObjectId | any;
  purchaseRequisition?: mongoose.Types.ObjectId | any;
  supplier: mongoose.Types.ObjectId | any;
  createdBy: mongoose.Types.ObjectId | any;
  items: IPOItem[];
  subtotal: number;
  vatAmount: number;
  totalAmount: number;
  /** Currency of every amount on the PO. Defaults to the SBU's base currency. */
  currency: string;
  /** totalAmount in USD at the rate below, as assessed for the COO limit. */
  totalAmountUsd?: number;
  /** Units of `currency` per USD used for the assessment. */
  fxRateToUsd?: number;
  /** The SBU's COO limit (USD) when the PO was assessed. */
  cooThresholdUsd?: number;
  deliverToSite?: mongoose.Types.ObjectId | any;
  deliveryAddress?: {
    street?: string;
    city?: string;
    province?: string;
    postalCode?: string;
  };
  expectedDeliveryDate?: Date;
  paymentTerms?: string;
  /**
   * How the order is paid: 'cash' or 'credit'. Optional. Unset on orders raised
   * before the field existed and on ones nobody marked; read those as "Not
   * stated". It never gates a step. Separate from `paymentTerms`, which stays
   * the supplier's free text copied from the quotation.
   */
  paymentBasis?: 'cash' | 'credit';
  /**
   * Credit period in whole days (1 to 365). Set only when `paymentBasis` is
   * 'credit'. Payment falls due this many days after the invoice date, or after
   * the day the goods were fully received while nothing is invoiced. No due date
   * is stored: creditPaymentDue in purchaseOrderFinancials.service works it
   * out on read. "Delivered on credit and not yet fully paid" is
   * creditDeliveredUnpaidFilter in the same file, read from these two fields
   * with `status`, `totalAmount` and `totalPaid`.
   */
  creditDays?: number;
  termsAndConditions?: string;
  status: 'draft' | 'pending_hod' | 'pending_dept_hod' | 'pending_proc_hod' | 'pending_finance' | 'pending_coo' | 'pending_approvals' | 'approved' | 'rejected' | 'issued' | 'partially_received' | 'completed' | 'cancelled';
  // Requesting-department HOD approval (first step).
  deptHodApproved: boolean;
  deptHodApprovedBy?: mongoose.Types.ObjectId | any;
  deptHodApprovedAt?: Date;
  // Procurement HOD approval (second step).
  procHodApproved: boolean;
  procHodApprovedBy?: mongoose.Types.ObjectId | any;
  procHodApprovedAt?: Date;
  // Legacy combined HOD flag — set true once BOTH HOD steps pass, so existing
  // Finance queries and status panels keep working.
  hodApproved: boolean;
  hodApprovedBy?: mongoose.Types.ObjectId | any;
  hodApprovedAt?: Date;
  requiresCooApproval: boolean;
  financeApproved: boolean;
  financeApprovedBy?: mongoose.Types.ObjectId | any;
  financeApprovedAt?: Date;
  cooApproved: boolean;
  cooApprovedBy?: mongoose.Types.ObjectId | any;
  cooApprovedAt?: Date;
  approvalHistory: IApprovalHistory[];
  issuedAt?: Date;
  issuedBy?: mongoose.Types.ObjectId | any;
  version: number;
  totalInvoiced: number;
  totalPaid: number;
  notes?: string;
  cancelledBy?: mongoose.Types.ObjectId | any;
  cancelledAt?: Date;
  cancellationReason?: string;
  isDeleted: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const POItemSchema = new Schema<IPOItem>({
  description: {
    type: String,
    required: true
  },
  specifications: String,
  quantity: {
    type: Number,
    required: true
  },
  unit: String,
  unitPrice: {
    type: Number,
    required: true
  },
  totalPrice: {
    type: Number,
    required: true
  },
  quantityReceived: {
    type: Number,
    default: 0
  },
  quantityPending: {
    type: Number
  }
});

const ApprovalHistorySchema = new Schema<IApprovalHistory>({
  action: {
    type: String,
    enum: ['created', 'submitted', 'hod_approved', 'dept_hod_approved', 'proc_hod_approved', 'hod_rejected', 'finance_approved', 'finance_rejected', 'coo_approved', 'coo_rejected', 'issued', 'acknowledged', 'cancelled'],
    required: true
  },
  by: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  role: String,
  comments: String,
  timestamp: {
    type: Date,
    default: Date.now
  }
});

const PurchaseOrderSchema = new Schema<IPurchaseOrder>({
  poNumber: {
    type: String,
    unique: true,
    required: true
  },
  quotation: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Quotation',
    required: true
  },
  rfq: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'RFQ'
  },
  purchaseRequisition: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'PurchaseRequisition'
  },
  supplier: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'SupplierProfile',
    required: true
  },
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  items: [POItemSchema],
  subtotal: {
    type: Number,
    required: true
  },
  vatAmount: {
    type: Number,
    default: 0
  },
  totalAmount: {
    type: Number,
    required: true
  },
  currency: {
    type: String,
    enum: [...SUPPORTED_CURRENCY_CODES],
    required: true,
    default: currentBaseCurrency
  },
  totalAmountUsd: Number,
  fxRateToUsd: Number,
  cooThresholdUsd: Number,
  deliverToSite: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Site'
  },
  deliveryAddress: {
    street: String,
    city: String,
    province: String,
    postalCode: String
  },
  expectedDeliveryDate: Date,
  paymentTerms: String,
  // No default: an order with no basis is "Not stated", not cash.
  paymentBasis: {
    type: String,
    enum: [...PAYMENT_BASES]
  },
  creditDays: {
    type: Number,
    min: CREDIT_DAYS_MIN,
    max: CREDIT_DAYS_MAX
  },
  termsAndConditions: String,
  status: {
    type: String,
    enum: ['draft', 'pending_hod', 'pending_dept_hod', 'pending_proc_hod', 'pending_finance', 'pending_coo', 'pending_approvals', 'approved', 'rejected', 'issued', 'partially_received', 'completed', 'cancelled'],
    default: 'draft'
  },
  deptHodApproved: {
    type: Boolean,
    default: false
  },
  deptHodApprovedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  deptHodApprovedAt: Date,
  procHodApproved: {
    type: Boolean,
    default: false
  },
  procHodApprovedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  procHodApprovedAt: Date,
  hodApproved: {
    type: Boolean,
    default: false
  },
  hodApprovedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  hodApprovedAt: Date,
  requiresCooApproval: {
    type: Boolean,
    default: false
  },
  financeApproved: {
    type: Boolean,
    default: false
  },
  financeApprovedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  financeApprovedAt: Date,
  cooApproved: {
    type: Boolean,
    default: false
  },
  cooApprovedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  cooApprovedAt: Date,
  approvalHistory: [ApprovalHistorySchema],
  issuedAt: Date,
  issuedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  version: {
    type: Number,
    default: 1
  },
  totalInvoiced: {
    type: Number,
    default: 0
  },
  totalPaid: {
    type: Number,
    default: 0
  },
  notes: String,
  cancelledBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  cancelledAt: Date,
  cancellationReason: String,
  isDeleted: {
    type: Boolean,
    default: false
  }
}, {
  timestamps: true
});

PurchaseOrderSchema.pre('save', async function(next) {
  // COO required at or above the SBU's USD limit, converted at the stored FX
  // rate. Assessed only when the amount or currency changes, so a rate update
  // never moves a PO that is already in its approval chain. The import is
  // dynamic because the FX service reaches the platform connection, which
  // registers this model — a static import would be a cycle.
  if (this.isNew || this.isModified('totalAmount') || this.isModified('currency')) {
    const { applyCooAssessment } = await import('../services/poApprovalFlow.service.js');
    await applyCooAssessment(this);
  }

  // Calculate pending quantities
  this.items.forEach((item: any) => {
    item.quantityPending = item.quantity - item.quantityReceived;
  });

  next();
});

// Numbering runs on `pre('validate')`, not `pre('save')`: Mongoose validates
// before user save hooks, so a required number field assigned in `pre('save')`
// fails validation and the hook never runs at all.
PurchaseOrderSchema.pre('validate', async function () {
  if (this.isNew && !this.poNumber) {
    this.poNumber = await nextNumber(this, { type: 'purchaseOrder', prefix: 'PO' });
  }
});

export default mongoose.model<IPurchaseOrder>('PurchaseOrder', PurchaseOrderSchema);
