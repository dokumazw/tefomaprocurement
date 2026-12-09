import type { Request, Response } from 'express';

import { PurchaseOrder, Quotation, RFQ, PurchaseRequisition, Site } from '../../models/index.js';
import { createAuditLog } from '../../middleware/index.js';
import { notifyUsersByRole } from '../../services/notification.service.js';
import { resolveSiteId } from '../../lib/siteScope.js';
import { checkSupplierEligibility } from '../../services/supplierEligibility.service.js';
import { normalisePaymentBasis, validatePurchaseOrder } from '@fossil/shared';
import { refuseInvalid } from '../../lib/validation.js';

const createPurchaseOrder = async (req: Request, res: Response): Promise<any> => {
  try {
    const {
      quotationId,
      deliverToSiteId,
      deliveryAddress,
      expectedDeliveryDate,
      termsAndConditions,
      notes,
      paymentBasis,
      creditDays
    } = req.body;

    // What was entered first, so a malformed quotation id is refused before it
    // is looked up. The lines come from the quotation and are checked once it loads.
    const input = {
      quotationId,
      deliverToSiteId,
      deliveryAddress,
      expectedDeliveryDate,
      termsAndConditions,
      notes,
      paymentBasis,
      creditDays
    };
    if (refuseInvalid(res, validatePurchaseOrder(input))) return;

    const quotation = await Quotation.findById(quotationId)
      .populate({
        path: 'rfq',
        populate: {
          path: 'purchaseRequisition',
          select: '_id requisitionNumber'
        }
      })
      .populate('supplier');

    if (!quotation || quotation.isDeleted) {
      return res.status(404).json({
        success: false,
        message: 'Quotation not found'
      });
    }

    if (quotation.status !== 'accepted') {
      return res.status(400).json({
        success: false,
        message: 'Can only create PO from accepted quotations'
      });
    }

    // A PO commits company money, so the supplier's standing is re-checked here
    // even though the quotation was already accepted — status can change in between.
    const eligibility = checkSupplierEligibility(quotation.supplier, 'order');
    if (!eligibility.eligible) {
      return res.status(400).json({ success: false, message: eligibility.reason });
    }

    // Check if a PO already exists for this quotation
    const existingPO = await PurchaseOrder.findOne({
      quotation: quotationId,
      isDeleted: false
    });

    if (existingPO) {
      return res.status(400).json({
        success: false,
        message: `A Purchase Order already exists for this quotation. PO Number: ${existingPO.poNumber}`,
        data: existingPO
      });
    }

    if (refuseInvalid(res, validatePurchaseOrder({ ...input, items: quotation.items }))) return;

    // Create PO items from quotation items
    const poItems = quotation.items.map(item => ({
      description: item.description,
      specifications: item.specifications,
      quantity: item.quantity,
      unit: item.unit,
      unitPrice: item.unitPrice,
      totalPrice: item.totalPrice,
      quantityReceived: 0
    }));

    // Get purchaseRequisition from RFQ - fetch RFQ separately if needed
    let purchaseRequisitionId = null;
    let requisitionSiteId = null;
    if (quotation.rfq) {
      const rfqId = quotation.rfq._id || quotation.rfq;
      const rfq = await RFQ.findById(rfqId).select('purchaseRequisition').lean();
      purchaseRequisitionId = rfq?.purchaseRequisition || null;
      if (purchaseRequisitionId) {
        const pr = await PurchaseRequisition.findById(purchaseRequisitionId).select('site');
        requisitionSiteId = pr?.site || null;
      }
    }

    const deliverToSite = await resolveSiteId(
      req.user,
      deliverToSiteId || requisitionSiteId
    );

    let resolvedDeliveryAddress = deliveryAddress;
    if (!resolvedDeliveryAddress && deliverToSite) {
      const site = await Site.findById(deliverToSite);
      if (site?.address) {
        resolvedDeliveryAddress = site.address;
      }
    }

    // The number comes from the model's counter hook (SBU-prefixed, atomic);
    // the currency is the one the supplier quoted in.
    const po = await PurchaseOrder.create({
      quotation: quotation._id,
      rfq: quotation.rfq?._id || quotation.rfq,
      purchaseRequisition: purchaseRequisitionId,
      supplier: quotation.supplier._id,
      createdBy: req.user!._id,
      items: poItems,
      subtotal: quotation.subtotal,
      vatAmount: quotation.vatAmount,
      totalAmount: quotation.totalAmount,
      currency: quotation.currency,
      deliverToSite,
      deliveryAddress: resolvedDeliveryAddress,
      expectedDeliveryDate: new Date(expectedDeliveryDate),
      paymentTerms: quotation.paymentTerms,
      // Cash or credit, when the form said. Left unset otherwise ("Not
      // stated"); credit days are kept only for a credit order.
      ...normalisePaymentBasis(input),
      termsAndConditions,
      notes,
      status: 'draft',
      approvalHistory: [{
        action: 'created',
        by: req.user!._id,
        role: req.user!.role,
        comments: 'Purchase Order created'
      }]
    });

    // Update Purchase Requisition status to 'ordered' if it exists
    if (po.purchaseRequisition) {
      const requisition = await PurchaseRequisition.findById(po.purchaseRequisition);
      if (requisition && requisition.status !== 'ordered' && requisition.status !== 'completed') {
        const previousStatus = requisition.status;
        (requisition as any).status = 'ordered';
        (requisition as any).statusHistory.push({
          action: 'po_created',
          by: req.user!._id,
          role: req.user!.role,
          comments: `Purchase order ${po.poNumber} created`
        });
        await requisition.save();

        await createAuditLog({
          action: 'status_change',
          entity: 'PurchaseRequisition',
          entityId: requisition._id,
          user: req.user,
          description: `Requisition ${requisition.requisitionNumber} status updated to ordered`,
          previousData: { status: previousStatus },
          newData: { status: 'ordered' },
          req
        });
      }
    }

    await createAuditLog({
      action: 'create',
      entity: 'PurchaseOrder',
      entityId: po._id,
      user: req.user,
      description: `Created PO: ${po.poNumber} from quotation ${quotation.quotationNumber}`,
      newData: {
        poNumber: po.poNumber,
        totalAmount: po.totalAmount,
        ...(po.paymentBasis ? { paymentBasis: po.paymentBasis, creditDays: po.creditDays ?? null } : {})
      },
      req
    });

    // The supplier is neither notified nor emailed here. The order is a
    // draft, which their portal does not show, and Rev 9 clause 6.3.14
    // concerns sending the supplier an order they can act on — which only
    // exists once the last required approval lands. Finance or the COO may
    // still reject it. The notice and the send happen in those approval
    // controllers instead, via emailApprovedPurchaseOrderToSupplier().

    // Notify finance and COO for approval
    await notifyUsersByRole(['finance', 'coo'], {
      type: 'po_created',
      title: 'New Purchase Order Created',
      message: `Purchase Order ${po.poNumber} has been created and requires approval.`,
      entity: 'PurchaseOrder',
      entityId: po._id,
      relatedUser: req.user!._id,
      metadata: { poNumber: po.poNumber, totalAmount: po.totalAmount }
    });

    res.status(201).json({
      success: true,
      data: po
    });
  } catch (error: any) {
    console.error('Create PO error:', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Server error'
    });
  }
};

export default createPurchaseOrder;
