import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import PDFDocument from 'pdfkit';

import { Delivery } from '../../models/index.js';
import { createAuditLog } from '../../middleware/index.js';
import { getDocumentBranding } from '../../services/sbuSettings.service.js';
import { buildGoodsReturnNotePdf } from '../../services/goodsReturnDocument.service.js';
import { withReturnDetails } from '../../services/goodsReturn.service.js';
import { mayReadDelivery } from './access.js';

/** A recorded return as a Goods Return Note PDF, for whoever takes the goods to sign. */
const printGoodsReturnNote = async (req: Request, res: Response): Promise<any> => {
  try {
    const { deliveryId, returnId } = req.params;
    if (!mongoose.isValidObjectId(deliveryId) || !mongoose.isValidObjectId(returnId)) {
      return res.status(404).json({ success: false, message: 'Return not found' });
    }

    const delivery: any = await withReturnDetails(Delivery.findById(deliveryId)).lean();
    if (!delivery || delivery.isDeleted || !(await mayReadDelivery(req, delivery))) {
      return res.status(404).json({ success: false, message: 'Return not found' });
    }
    const entry = (delivery.returns || []).find((item: any) => String(item._id) === String(returnId));
    if (!entry) {
      return res.status(404).json({ success: false, message: 'Return not found' });
    }

    await createAuditLog({
      action: 'view',
      entity: 'Delivery',
      entityId: delivery._id,
      entityLabel: entry.returnNumber,
      user: req.user,
      description: `Printed goods return note ${entry.returnNumber}`,
      req
    });

    const branding = await getDocumentBranding();
    const doc = new PDFDocument({ size: 'A4', margin: 45, bufferPages: true });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${entry.returnNumber}.pdf"`);
    doc.pipe(res);

    buildGoodsReturnNotePdf(doc, delivery, entry, branding);

    doc.end();
  } catch (error: any) {
    console.error('Print goods return note error:', error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: 'Server error' });
    } else {
      res.end();
    }
  }
};

export default printGoodsReturnNote;
