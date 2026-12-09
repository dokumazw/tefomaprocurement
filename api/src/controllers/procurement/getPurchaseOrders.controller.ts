import type { Request, Response } from 'express';

import { PurchaseOrder } from '../../models/index.js';
import { applyPaymentFilter } from '../../services/purchaseOrderFinancials.service.js';

const getPurchaseOrders = async (req: Request, res: Response): Promise<any> => {
  try {
    const { status, supplierId, search, page = 1, limit = 20 } = req.query as Record<string, any>;
    
    const query: any = { isDeleted: false };
    
    if (status) query.status = status;
    if (supplierId) query.supplier = supplierId;
    if (search) {
      query.poNumber = { $regex: search, $options: 'i' };
    }
    // ?payment=credit | cash | not_stated
    applyPaymentFilter(query, req.query.payment);

    const skip = (page - 1) * limit;
    
    const [orders, total] = await Promise.all([
      PurchaseOrder.find(query)
        // A list row: header, totals and approval flags. Lines and who created
        // or approved the order are on GET /purchase-orders/:id.
        .select('poNumber status financeApproved cooApproved financeApprovedAt cooApprovedAt supplier quotation totalAmount expectedDeliveryDate createdAt paymentBasis creditDays')
        .populate('supplier', 'companyName')
        .populate('quotation', 'quotationNumber currency')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit)),
      PurchaseOrder.countDocuments(query)
    ]);

    res.status(200).json({
      success: true,
      data: orders,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        pages: Math.ceil(total / limit)
      }
    });
  } catch (error: any) {
    console.error('Get POs error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error'
    });
  }
};

export default getPurchaseOrders;
