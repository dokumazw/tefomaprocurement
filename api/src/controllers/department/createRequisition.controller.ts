import type { Request, Response } from 'express';
import { PurchaseRequisition } from '../../models/index.js';
import { createAuditLog } from '../../middleware/index.js';
import { resolveSiteId } from '../../lib/siteScope.js';
import { resolveRequestSite } from '../../lib/requestSite.js';
import {
  checkItemAvailability,
  suggestAction
} from '../../services/inventoryAvailability.service.js';
import { validateRequisition } from '@fossil/shared';
import { refuseInvalid } from '../../lib/validation.js';
import { sanitiseEquipment, sanitiseAttachments } from '../../services/lineAttachments.service.js';
import { submitRequisitionForApproval } from '../../services/requisitionApproval.service.js';

const createRequisition = async (req: Request, res: Response): Promise<any> => {
  try {
    const {
      title,
      workOrder,
      description, // Used as justification
      urgency, // Maps to priority
      items,
      justification,
      priority,
      requiredDate,
      notes,
      status
    } = req.body;

    // A draft needs a title and whole lines; submitting also needs an item.
    const isSubmitting = status === 'pending';
    if (refuseInvalid(res, validateRequisition(req.body, { submit: isSubmitting }))) return;

    // Calculate estimated prices and process items
    const siteId = await resolveSiteId(req.user, req.body.siteId);

    // The site the request is raised for. It is what the cost is reported
    // against; stock still comes from the store above.
    const forSiteId = await resolveRequestSite(req.body.forSiteId, siteId);
    if (!forSiteId) {
      const message = 'This site is no longer in use. Choose another';
      return res.status(400).json({ success: false, message, errors: { forSiteId: message } });
    }

    const processedItems: any[] = [];
    for (const item of items || []) {
      const line: any = {
        item: item.item || item.itemId,
        package: item.package,
        description: item.description,
        category: item.category,
        specification: item.specification || item.specifications,
        quantity: item.quantity || 1,
        unit: item.unit || 'Each',
        estimatedUnitPrice: item.estimatedUnitPrice || 0,
        estimatedTotalPrice: item.estimatedUnitPrice
          ? item.estimatedUnitPrice * item.quantity
          : 0
      };

      // Optional machine identification + data-plate photos
      line.equipment = sanitiseEquipment(item.equipment);

      const attachments = sanitiseAttachments(item.attachments, req.user!._id);
      if (!attachments.ok) {
        return res.status(400).json({ success: false, message: attachments.message });
      }
      line.attachments = attachments.value;

      if (line.item) {
        const { atSite, elsewhere, total } = await checkItemAvailability(line.item, siteId);
        const suggestion = suggestAction(line.quantity, { atSite, elsewhere });
        line.storeAvailability = {
          available: total >= line.quantity,
          quantityAvailable: total,
          quantityAtSite: suggestion.quantityAtSite,
          quantityAtOtherSites: suggestion.quantityAtOtherSites,
          suggestedAction: suggestion.suggestedAction,
          checkedAt: new Date()
        };
      }

      processedItems.push(line);
    }

    // The number comes from the model's atomic counter when it is saved. It
    // used to be "how many requisitions + 1", worked out here, which gave two
    // requisitions raised at the same moment the same number.

    // Map urgency to priority if needed
    let mappedPriority = priority || 'medium';
    if (urgency === 'high') mappedPriority = 'high';
    else if (urgency === 'normal') mappedPriority = 'medium';

    const requisition = await PurchaseRequisition.create({
      title: title || 'Untitled Requisition',
      workOrder: workOrder?.trim() || undefined,
      site: siteId,
      forSite: forSiteId,
      department: req.user!.department || null,
      requestedBy: req.user!._id,
      items: processedItems,
      justification: justification || description || '',
      priority: mappedPriority,
      requiredDate: requiredDate ? new Date(requiredDate) : undefined,
      notes,
      // Created as a draft either way; submitting is the same step as
      // submitting a saved draft, below.
      status: 'draft'
    });

    await createAuditLog({
      action: 'create',
      entity: 'PurchaseRequisition',
      entityId: requisition._id,
      user: req.user,
      description: `Created requisition: ${requisition.requisitionNumber}`,
      newData: { title, itemCount: processedItems.length, priority: mappedPriority },
      req
    });

    // Submitted from the form: the budget check, the notifications, and for a
    // head's own request the department approval, exactly as for a draft.
    if (isSubmitting) {
      const { requisition: submitted, message, budgetCheck } = await submitRequisitionForApproval(requisition, req);
      return res.status(201).json({ success: true, message, data: submitted, budgetCheck });
    }

    res.status(201).json({
      success: true,
      data: requisition
    });
  } catch (error: any) {
    console.error('Create requisition error:', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Server error'
    });
  }
};

export default createRequisition;
