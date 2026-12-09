import mongoose, { Schema, type Document } from 'mongoose';
import { nextNumber } from '../services/numbering.service.js';

export interface IDeliveryItem {
  poItem?: mongoose.Types.ObjectId | any;
  description?: string;
  quantityOrdered?: number;
  quantityReceived: number;
  quantityRejected: number;
  rejectionReason?: string;
  condition: 'good' | 'damaged' | 'defective';
  notes?: string;
}

export interface IDeliveryAttachment {
  fileName?: string;
  filePath?: string;
  uploadedAt: Date;
}

/** Person who physically delivered the goods — supplier's driver/rep, not a system user. */
export interface IDeliveredBy {
  name?: string;
  idNumber?: string;
  company?: string;
  vehicleRegistration?: string;
  contactNumber?: string;
  signedAt?: Date;
}

/** Names of functional witnesses present when goods were received (6.8.5). */
export interface IGrvWitnesses {
  mt?: string;       // Maintenance/Transport representative
  security?: string; // Security officer
  sheq?: string;     // SHEQ (Safety, Health, Environment & Quality) officer
}

/** One rejected line, and how much of it went back on a return. */
export interface IDeliveryReturnItem {
  /** The delivery line (items._id) the goods were rejected on. */
  deliveryItem: mongoose.Types.ObjectId | any;
  poItem?: mongoose.Types.ObjectId | any;
  description?: string;
  quantity: number;
}

/**
 * Rejected goods leaving for the supplier. A voucher's rejected quantity says
 * what should go back; each return records what actually did. Rejected goods
 * never entered stock, so a return moves no stock.
 */
export interface IDeliveryReturn {
  _id?: mongoose.Types.ObjectId | any;
  /** Its own number from the numbering service, e.g. DOKUMA-RTS-2026-00001. */
  returnNumber: string;
  /** The day the goods left. */
  returnedAt: Date;
  method: 'supplier_collected' | 'delivered_to_supplier';
  /** Who took them: the supplier's driver, or whoever received them at the supplier. Not a system user. */
  takenBy?: { name?: string; idNumber?: string; vehicleRegistration?: string };
  items: IDeliveryReturnItem[];
  notes?: string;
  recordedBy?: mongoose.Types.ObjectId | any;
  recordedAt: Date;
}

export interface IDelivery extends Document {
  grvNumber?: string;
  purchaseOrder: mongoose.Types.ObjectId | any;
  supplier: mongoose.Types.ObjectId | any;
  deliveryNoteNumber?: string;
  deliveryDate: Date;
  expectedDeliveryDate?: Date;
  receivedAtSite?: mongoose.Types.ObjectId | any;
  receivedBy?: mongoose.Types.ObjectId | any;
  receivedAt?: Date;
  deliveredBy?: IDeliveredBy;
  items: IDeliveryItem[];
  isPartialDelivery: boolean;
  isFinalDelivery: boolean;
  status: 'pending' | 'received' | 'inspected' | 'accepted' | 'partially_accepted' | 'rejected';
  inspectedBy?: mongoose.Types.ObjectId | any;
  inspectedAt?: Date;
  /**
   * The department representative who performed the quality check.
   *
   * Rev 9 clause 6.6.2 assigns quality checks to department representatives,
   * not the receiving clerk, and they are typically not system users — so the
   * name is recorded as text rather than as a User reference. Left empty when
   * nobody attended, so the GRV prints a blank block to be signed by hand
   * rather than asserting an inspection that did not happen.
   */
  inspectedByName?: string;
  inspectedByDepartment?: string;
  /** Functional witnesses present at goods receipt per clause 6.8.5. */
  witnesses?: IGrvWitnesses;
  /** True when any received item is classified as hazardous (MSDS required, 6.6.3). */
  hasHazardousMaterials?: boolean;
  /** MSDS document reference number or file path when hasHazardousMaterials is true. */
  msdsReference?: string;
  /**
   * Deadline by which rejected/faulty goods must be returned to the supplier
   * (deliveryDate + 5 working days, clauses 6.6.7–6.6.9). Set automatically
   * when any item arrives in damaged or defective condition.
   */
  returnDeadline?: Date;
  /** Rejected goods that have gone back to the supplier, oldest first. */
  returns: IDeliveryReturn[];
  notes?: string;
  attachments: IDeliveryAttachment[];
  isDeleted: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const DeliveryItemSchema = new Schema<IDeliveryItem>({
  poItem: {
    type: mongoose.Schema.Types.ObjectId
  },
  description: String,
  quantityOrdered: Number,
  quantityReceived: {
    type: Number,
    required: true,
    min: 0
  },
  quantityRejected: {
    type: Number,
    default: 0
  },
  rejectionReason: String,
  condition: {
    type: String,
    enum: ['good', 'damaged', 'defective'],
    default: 'good'
  },
  notes: String
});

const DeliveryReturnSchema = new Schema<IDeliveryReturn>({
  returnNumber: { type: String, required: true, trim: true },
  returnedAt: { type: Date, required: true },
  method: {
    type: String,
    enum: ['supplier_collected', 'delivered_to_supplier'],
    required: true
  },
  takenBy: {
    name: { type: String, trim: true },
    idNumber: { type: String, trim: true },
    vehicleRegistration: { type: String, trim: true }
  },
  items: [{
    _id: false,
    deliveryItem: { type: mongoose.Schema.Types.ObjectId, required: true },
    poItem: { type: mongoose.Schema.Types.ObjectId },
    description: String,
    quantity: { type: Number, required: true, min: 0 }
  }],
  notes: { type: String, trim: true },
  recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  recordedAt: { type: Date, default: Date.now }
});

const DeliverySchema = new Schema<IDelivery>({
  grvNumber: {
    type: String,
    unique: true,
    sparse: true // Allow multiple pending deliveries without GRV numbers
  },
  purchaseOrder: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'PurchaseOrder',
    required: true
  },
  supplier: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'SupplierProfile',
    required: true
  },
  deliveryNoteNumber: {
    type: String,
    trim: true
  },
  deliveryDate: {
    type: Date,
    required: true
  },
  expectedDeliveryDate: {
    type: Date
  },
  receivedAtSite: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Site'
  },
  receivedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  receivedAt: Date,
  deliveredBy: {
    name: { type: String, trim: true },
    idNumber: { type: String, trim: true },
    company: { type: String, trim: true },
    vehicleRegistration: { type: String, trim: true },
    contactNumber: { type: String, trim: true },
    signedAt: Date
  },
  items: [DeliveryItemSchema],
  isPartialDelivery: {
    type: Boolean,
    default: false
  },
  isFinalDelivery: {
    type: Boolean,
    default: false
  },
  status: {
    type: String,
    enum: ['pending', 'received', 'inspected', 'accepted', 'partially_accepted', 'rejected'],
    default: 'pending'
  },
  inspectedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  inspectedAt: Date,
  inspectedByName: { type: String, trim: true },
  inspectedByDepartment: { type: String, trim: true },
  witnesses: {
    mt: { type: String, trim: true },
    security: { type: String, trim: true },
    sheq: { type: String, trim: true }
  },
  hasHazardousMaterials: { type: Boolean, default: false },
  msdsReference: { type: String, trim: true },
  returnDeadline: { type: Date },
  returns: [DeliveryReturnSchema],
  notes: String,
  attachments: [{
    fileName: String,
    filePath: String,
    uploadedAt: { type: Date, default: Date.now }
  }],
  isDeleted: {
    type: Boolean,
    default: false
  }
}, {
  timestamps: true
});

// Generate GRV number before saving (only for non-pending deliveries)
DeliverySchema.pre('save', async function(next) {
  // For pending deliveries, don't generate GRV number
  if (this.status === 'pending') {
    // Don't set grvNumber for pending deliveries
    return next();
  }

  next();
});

// Numbering runs on `pre('validate')`, not `pre('save')`: Mongoose validates
// before user save hooks, so a required number field assigned in `pre('save')`
// fails validation and the hook never runs at all.
DeliverySchema.pre('validate', async function () {
  // A GRV number is issued once the delivery stops being pending, whether it
  // arrives that way or is moved there later.
  const status = this.status as string;
  if (status !== 'pending' && !this.grvNumber) {
    this.grvNumber = await nextNumber(this, { type: 'delivery', prefix: 'GRV' });
  }
});

export default mongoose.model<IDelivery>('Delivery', DeliverySchema);
