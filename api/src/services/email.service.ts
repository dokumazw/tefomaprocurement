import { Resend } from 'resend';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { dirname } from 'path';
import { User } from '../models/index.js';
import {
  getBrandLabel,
  getProductName,
  getAppUrl,
  brandSubject,
  getEmailFromAddress
} from '../lib/branding.js';
import { emailPaths, staffPath } from '../lib/emailLinks.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

// Initialize Resend client lazily
let resend: Resend | null = null;

const getResendClient = (): Resend | null => {
  if (!resend && process.env.RESEND_API_KEY) {
    resend = new Resend(process.env.RESEND_API_KEY);
  }
  return resend;
};

/**
 * Get user's email address from user ID or user object
 */
const getUserEmail = async (userId: any): Promise<string | null> => {
  try {
    if (!userId) return null;

    // If it's already an email string
    if (typeof userId === 'string' && userId.includes('@')) {
      return userId;
    }

    // If it's a user object with email
    if (typeof userId === 'object' && userId.email) {
      return userId.email;
    }

    // If it's an ObjectId, fetch from database
    const user = await User.findById(userId).select('email firstName lastName');
    return user?.email || null;
  } catch (error) {
    console.error('Error getting user email:', error);
    return null;
  }
};

/**
 * Send email notification
 */
const sendEmailNotification = async ({
  emailTo,
  subject,
  headingText,
  subText,
  subSubText,
  actionButtonText,
  actionButtonLink,
  attachments,
  replyTo
}: {
  emailTo?: string | null;
  subject?: string;
  headingText?: string;
  subText?: string;
  subSubText?: string | null;
  actionButtonText?: string;
  actionButtonLink?: string;
  /**
   * Files to send with the message. Needed because Rev 9 clause 6.3.14 requires
   * the purchase order to reach the supplier as a document, not a link they
   * must log in to fetch.
   */
  attachments?: Array<{ filename: string; content: Buffer }>;
  /**
   * Where a reply to this message should go, when that is not the sending
   * address. Set for a supplier's notice raised by a named member of staff
   * (see supplierReplyTo), so the supplier's reply reaches that person.
   */
  replyTo?: string | null;
}): Promise<any> => {
  const resendClient = getResendClient();

  if (!resendClient) {
    console.warn('Resend API key not configured. Email notification skipped.');
    return null;
  }

  if (!emailTo) {
    console.warn('No email address provided. Email notification skipped.');
    return null;
  }

  try {
    // Use generic notification template
    const templatePath = path.join(__dirname, '../templates', 'notificationEmailTemplate.html');

    let emailHtml: string;
    try {
      emailHtml = fs.readFileSync(templatePath, 'utf8');
    } catch (error) {
      console.error('Error loading email template:', error);
      // Fallback to simple HTML if template not found
      emailHtml = getSimpleEmailTemplate(headingText, subText, subSubText, actionButtonText, actionButtonLink);
    }

    // Replace placeholders
    if (headingText) {
      emailHtml = emailHtml.replace(/{heading}/g, headingText);
    }

    if (subText) {
      emailHtml = emailHtml.replace(/{message}/g, subText);
    }

    if (subSubText) {
      // Insert sub message if it exists
      const subMessageHtml = `<p style="margin: 20px 0; color: #666666; font-size: 14px; line-height: 1.6;">${subSubText}</p>`;
      emailHtml = emailHtml.replace('{subMessage}', subMessageHtml);
    } else {
      // Remove sub message placeholder if not provided
      emailHtml = emailHtml.replace('{subMessage}', '');
    }

    // Handle action button
    if (actionButtonText && actionButtonLink) {
      emailHtml = emailHtml.replace(/{buttonText}/g, actionButtonText);
      emailHtml = emailHtml.replace(/{buttonLink}/g, actionButtonLink);
      // Show button section - remove the style attribute that hides it
      emailHtml = emailHtml.replace('style="{buttonSection}"', '');
      emailHtml = emailHtml.replace('{buttonSection}', '');
    } else {
      // Hide button section
      emailHtml = emailHtml.replace(/<!-- Button Start -->[\s\S]*?<!-- Button End -->/g, '');
      emailHtml = emailHtml.replace('{buttonSection}', 'display: none;');
    }

    // Replace company name if exists
    const companyName = getBrandLabel();
    emailHtml = emailHtml.replace(/{companyName}/g, companyName);

    const fromEmail = getEmailFromAddress();

    const { data, error } = await resendClient.emails.send({
      from: fromEmail,
      to: emailTo,
      subject: subject || '',
      html: emailHtml,
      // Omitted entirely when there is nothing to attach: Resend rejects an
      // empty attachments array.
      ...(attachments && attachments.length > 0 ? { attachments } : {}),
      // Left out unless given, so every other email keeps the sending address
      // as its only reply address.
      ...(replyTo ? { reply_to: replyTo } : {})
    });

    if (error) {
      console.error(`Resend rejected email to ${emailTo}:`, error);
      return null;
    }

    console.log(`Email sent to ${emailTo}:`, data?.id ?? 'queued');
    return data;
  } catch (error) {
    console.error('Error sending email notification:', error);
    // Don't throw error - email failures shouldn't break the notification flow
    return null;
  }
};

/**
 * Simple email template fallback
 */
const getSimpleEmailTemplate = (
  heading?: string,
  message?: string,
  subMessage?: string | null,
  buttonText?: string,
  buttonLink?: string
): string => {
  return `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>${heading}</title>
    </head>
    <body style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
      <div style="max-width: 600px; margin: 0 auto; padding: 20px;">
        <h1 style="color: #333;">${heading}</h1>
        <p>${message}</p>
        ${subMessage ? `<p style="color: #666;">${subMessage}</p>` : ''}
        ${buttonText && buttonLink ? `
          <a href="${buttonLink}" style="display: inline-block; padding: 12px 24px; background-color: #007bff; color: white; text-decoration: none; border-radius: 4px; margin-top: 20px;">
            ${buttonText}
          </a>
        ` : ''}
      </div>
    </body>
    </html>
  `;
};

/**
 * Send email notification for a notification object
 */
const sendNotificationEmail = async (notification: any, userEmail: string | null = null): Promise<any> => {
  try {
    const email = userEmail || await getUserEmail(notification.recipient);

    if (!email) {
      console.warn(`No email found for notification ${notification._id}`);
      return null;
    }

    // Map notification types to email content
    const emailContent = getEmailContentForNotification(notification);

    if (!emailContent) {
      return null; // Don't send email for this notification type
    }

    return await sendEmailNotification({
      emailTo: email,
      ...emailContent,
      replyTo: await supplierReplyTo(notification)
    });
  } catch (error) {
    console.error('Error in sendNotificationEmail:', error);
    return null;
  }
};

/**
 * The reply address for a notice going to a supplier: the member of staff
 * whose action raised it (the notice's relatedUser), so that a supplier who
 * answers the email reaches the person dealing with them. Null, meaning no
 * reply address is set, for everything else: notices to staff, notices no one
 * person raised, and a supplier's notice about their own action.
 */
const supplierReplyTo = async (notification: any): Promise<string | null> => {
  try {
    const related = notification?.relatedUser;
    if (!related) return null;

    const recipientId = notification.recipient?._id || notification.recipient;
    const relatedId = related._id || related;
    if (!recipientId || String(recipientId) === String(relatedId)) return null;

    const [recipient, staff] = await Promise.all([
      // Notices sent through notifySupplier say so; any other is checked by role.
      notification.metadata?.isSupplier
        ? Promise.resolve({ role: 'supplier' })
        : User.findById(recipientId).select('role').lean(),
      User.findById(relatedId).select('email role status isDeleted').lean()
    ]);

    if (recipient?.role !== 'supplier') return null;
    if (!staff || staff.role === 'supplier' || staff.isDeleted || staff.status !== 'active') return null;
    return staff.email || null;
  } catch (error) {
    console.error('Error resolving reply address:', error);
    return null;
  }
};

/**
 * Get email content based on notification type
 */
const getEmailContentForNotification = (notification: any): any => {
  const id = String(notification.entityId || '');
  const product = getProductName();

  const contentMap: Record<string, any> = {
    login_successful: {
      subject: brandSubject('Successful login'),
      headingText: 'Successful login',
      subText: `You have successfully signed in to ${product}.`,
      subSubText: notification.metadata?.ipAddress ? `IP address: ${notification.metadata.ipAddress}` : null,
      actionButtonText: 'Open dashboard',
      actionButtonLink: emailPaths.dashboard()
    },

    supplier_added: {
      subject: brandSubject('Welcome — supplier account created'),
      headingText: `Welcome to ${product}`,
      subText: `You have been registered as a supplier on ${product}. ${notification.metadata?.companyName ? `Company: ${notification.metadata.companyName}.` : ''}\n\nSign in to complete your profile and upload KYS compliance documents before you can receive RFQ invitations.`,
      subSubText: notification.metadata?.password
        ? `Your login credentials:\nEmail: ${notification.metadata.email}\nTemporary password: ${notification.metadata.password}\n\nPlease change your password after first sign-in.`
        : null,
      actionButtonText: 'Sign in',
      actionButtonLink: emailPaths.supplierLogin()
    },
    supplier_approved: {
      subject: brandSubject('Supplier account approved'),
      headingText: 'Your supplier account is approved',
      subText: notification.message,
      subSubText: notification.metadata?.notes ? `Notes: ${notification.metadata.notes}` : null,
      actionButtonText: 'Open supplier portal',
      actionButtonLink: emailPaths.supplierDashboard()
    },

    requisition_submitted: {
      subject: brandSubject('Requisition submitted'),
      headingText: 'Requisition submitted',
      subText: notification.message,
      actionButtonText: 'View requisition',
      actionButtonLink: emailPaths.requisition(id)
    },
    requisition_approved: {
      subject: brandSubject('Requisition approved'),
      headingText: 'Requisition approved',
      subText: notification.message,
      actionButtonText: 'View requisition',
      actionButtonLink: emailPaths.requisition(id)
    },
    requisition_rejected: {
      subject: brandSubject('Requisition rejected'),
      headingText: 'Requisition rejected',
      subText: notification.message,
      actionButtonText: 'View requisition',
      actionButtonLink: emailPaths.requisition(id)
    },
    requisition_accepted: {
      subject: brandSubject('Requisition accepted'),
      headingText: 'Requisition accepted',
      subText: notification.message,
      actionButtonText: 'View requisition',
      actionButtonLink: emailPaths.requisition(id)
    },
    requisition_rejected_procurement: {
      subject: brandSubject('Requisition rejected by procurement'),
      headingText: 'Requisition rejected',
      subText: notification.message,
      actionButtonText: 'View requisition',
      actionButtonLink: emailPaths.requisition(id)
    },
    requisition_updated: {
      subject: brandSubject('Requisition updated'),
      headingText: 'Requisition updated',
      subText: notification.message,
      actionButtonText: 'View requisition',
      actionButtonLink: emailPaths.requisition(id)
    },
    requisition_cancelled: {
      subject: brandSubject('Requisition cancelled'),
      headingText: 'Requisition cancelled',
      subText: notification.message,
      actionButtonText: 'View requisition',
      actionButtonLink: emailPaths.requisition(id)
    },
    // Sent by the approval deadline job; the title names the date where there is one.
    requisition_approval_reminder: {
      subject: brandSubject(notification.title || 'Requisition waiting for approval'),
      headingText: notification.title || 'Requisition waiting for approval',
      subText: notification.message,
      actionButtonText: 'View requisition',
      actionButtonLink: emailPaths.requisition(id)
    },
    requisition_cancel_warning: {
      subject: brandSubject(notification.title || 'Requisition about to be cancelled'),
      headingText: notification.title || 'Requisition about to be cancelled',
      subText: notification.message,
      actionButtonText: 'View requisition',
      actionButtonLink: emailPaths.requisition(id)
    },
    requisition_auto_cancelled: {
      subject: brandSubject(notification.title || 'Requisition cancelled automatically'),
      headingText: notification.title || 'Requisition cancelled automatically',
      subText: notification.message,
      actionButtonText: 'View requisition',
      actionButtonLink: emailPaths.requisition(id)
    },
    // Petty cash purchases and requests for more specification detail are both
    // filed against the requisition.
    petty_cash_marked: {
      subject: brandSubject(notification.title || 'Requisition to be bought from petty cash'),
      headingText: notification.title || 'To be bought from petty cash',
      subText: notification.message,
      actionButtonText: 'View requisition',
      actionButtonLink: emailPaths.requisition(id)
    },
    petty_cash_recorded: {
      subject: brandSubject(notification.title || 'Petty cash purchase recorded'),
      headingText: notification.title || 'Petty cash purchase recorded',
      subText: notification.message,
      actionButtonText: 'View requisition',
      actionButtonLink: emailPaths.requisition(id)
    },
    spec_flag_raised: {
      subject: brandSubject(notification.title || 'More detail needed on a requisition'),
      headingText: notification.title || 'More detail needed',
      subText: notification.message,
      actionButtonText: 'Add detail',
      actionButtonLink: emailPaths.requisition(id)
    },
    spec_flag_resolved: {
      subject: brandSubject(notification.title || 'Requisition detail supplied'),
      headingText: notification.title || 'Requisition detail supplied',
      subText: notification.message,
      actionButtonText: 'View requisition',
      actionButtonLink: emailPaths.requisition(id)
    },

    rfq_published: {
      subject: brandSubject(`New RFQ — ${notification.metadata?.rfqNumber || 'invitation'}`),
      headingText: 'New RFQ published',
      subText: notification.message,
      subSubText: notification.metadata?.deadline
        ? `Submission deadline: ${new Date(notification.metadata.deadline).toLocaleDateString()}`
        : null,
      actionButtonText: 'View RFQ & submit quote',
      actionButtonLink: emailPaths.supplierRfqs(id)
    },
    // A supplier's question on an RFQ (to procurement) and its answer (to the
    // supplier, whose reply goes to the officer who answered: see supplierReplyTo).
    rfq_clarification_asked: {
      subject: brandSubject(`Supplier question — ${notification.metadata?.rfqNumber || 'RFQ'}`),
      headingText: 'A supplier asked a question',
      subText: notification.message,
      actionButtonText: 'View and answer',
      actionButtonLink: staffPath(`/rfqs/${id}`)
    },
    rfq_clarification_answered: {
      subject: brandSubject(`Clarification — ${notification.metadata?.rfqNumber || 'RFQ'}`),
      headingText: notification.title || 'Clarification on an RFQ',
      subText: notification.message,
      actionButtonText: 'View RFQ',
      actionButtonLink: emailPaths.supplierRfqs(id)
    },

    quotation_submitted: {
      subject: brandSubject('New quotation received'),
      headingText: 'New quotation received',
      subText: notification.message,
      actionButtonText: 'Review quotation',
      actionButtonLink: emailPaths.quotation(id)
    },
    quotation_accepted: {
      subject: brandSubject('Quotation accepted'),
      headingText: 'Your quotation was accepted',
      subText: notification.message,
      actionButtonText: 'View quotations',
      actionButtonLink: emailPaths.supplierQuotations()
    },
    quotation_rejected: {
      subject: brandSubject('Quotation not selected'),
      headingText: 'Quotation update',
      subText: notification.message,
      actionButtonText: 'View quotations',
      actionButtonLink: emailPaths.supplierQuotations()
    },
    // The requesting department head's decision on procurement's selection.
    quotation_hod_approval_required: {
      subject: brandSubject(notification.title || 'Quotation selected: your approval is needed'),
      headingText: notification.title || 'Your approval is needed',
      subText: notification.message,
      actionButtonText: 'Review selection',
      actionButtonLink: staffPath('/approvals')
    },
    quotation_hod_approved: {
      subject: brandSubject(notification.title || 'Department head approved the selection'),
      headingText: notification.title || 'Selection approved',
      subText: notification.message,
      actionButtonText: notification.entity === 'Quotation' ? 'View quotation' : 'View RFQ',
      actionButtonLink: notification.entity === 'Quotation' ? emailPaths.quotation(id) : staffPath(`/rfqs/${id}`)
    },
    quotation_hod_rejected: {
      subject: brandSubject(notification.title || 'Department head rejected the selection'),
      headingText: notification.title || 'Selection rejected',
      subText: notification.message,
      actionButtonText: notification.entity === 'Quotation' ? 'View quotation' : 'View RFQ',
      actionButtonLink: notification.entity === 'Quotation' ? emailPaths.quotation(id) : staffPath(`/rfqs/${id}`)
    },

    po_created: {
      subject: brandSubject('New purchase order'),
      headingText: 'New purchase order',
      subText: notification.message,
      actionButtonText: notification.metadata?.isSupplier ? 'View purchase order' : 'Review purchase order',
      actionButtonLink: notification.metadata?.isSupplier
        ? emailPaths.supplierPurchaseOrders()
        : emailPaths.purchaseOrder(id)
    },
    po_submitted: {
      subject: brandSubject('Purchase order submitted for approval'),
      headingText: 'PO awaiting approval',
      subText: notification.message,
      actionButtonText: 'Review purchase order',
      actionButtonLink: emailPaths.purchaseOrder(id)
    },
    po_finance_approved: {
      subject: brandSubject('PO approved by finance'),
      headingText: 'PO approved by finance',
      subText: notification.message,
      actionButtonText: 'View purchase order',
      actionButtonLink: emailPaths.purchaseOrder(id)
    },
    po_finance_rejected: {
      subject: brandSubject('PO rejected by finance'),
      headingText: 'PO rejected',
      subText: notification.message,
      actionButtonText: 'View purchase order',
      actionButtonLink: emailPaths.purchaseOrder(id)
    },
    po_coo_approved: {
      subject: brandSubject('Purchase order fully approved'),
      headingText: 'PO fully approved',
      subText: notification.message,
      actionButtonText: 'View purchase order',
      actionButtonLink: notification.metadata?.isSupplier
        ? emailPaths.supplierPurchaseOrders()
        : emailPaths.purchaseOrder(id)
    },
    po_coo_rejected: {
      subject: brandSubject('PO rejected by COO'),
      headingText: 'PO rejected',
      subText: notification.message,
      actionButtonText: 'View purchase order',
      actionButtonLink: emailPaths.purchaseOrder(id)
    },
    // Goes to the supplier as well as to whoever raised the order.
    po_cancelled: {
      subject: brandSubject('Purchase order cancelled'),
      headingText: 'Purchase order cancelled',
      subText: notification.message,
      actionButtonText: 'View purchase order',
      actionButtonLink: notification.metadata?.isSupplier
        ? emailPaths.supplierPurchaseOrders()
        : emailPaths.purchaseOrder(id)
    },

    invoice_submitted: {
      subject: brandSubject('Invoice submitted for review'),
      headingText: 'New invoice',
      subText: notification.message,
      actionButtonText: 'Review invoice',
      actionButtonLink: emailPaths.invoice(id)
    },
    invoice_approved: {
      subject: brandSubject('Invoice approved'),
      headingText: 'Invoice approved',
      subText: notification.message,
      actionButtonText: 'View invoices',
      actionButtonLink: notification.metadata?.isSupplier
        ? emailPaths.supplierInvoices()
        : emailPaths.invoice(id)
    },
    invoice_rejected: {
      subject: brandSubject('Invoice rejected'),
      headingText: 'Invoice rejected',
      subText: notification.message,
      actionButtonText: 'View invoices',
      actionButtonLink: notification.metadata?.isSupplier
        ? emailPaths.supplierInvoices()
        : emailPaths.invoice(id)
    },
    invoice_paid: {
      subject: brandSubject('Payment recorded'),
      headingText: 'Payment recorded',
      subText: notification.message,
      actionButtonText: 'View invoices',
      actionButtonLink: notification.metadata?.isSupplier
        ? emailPaths.supplierInvoices()
        : emailPaths.invoice(id)
    },

    // Also sent to staff about a supplier's onboarding (activation requests and
    // their outcome); those open the supplier's record, since the portal
    // profile page is the supplier's own and refuses staff.
    supplier_status_change: notification.metadata?.audience === 'staff'
      ? {
          subject: brandSubject('Supplier status updated'),
          headingText: 'Supplier status updated',
          subText: notification.message,
          actionButtonText: 'View supplier',
          actionButtonLink: emailPaths.supplier(id)
        }
      : {
          subject: brandSubject('Supplier status updated'),
          headingText: 'Account status changed',
          subText: notification.message,
          actionButtonText: 'View profile',
          actionButtonLink: emailPaths.supplierProfile()
        },

    // From the hourly contract job, to procurement; opens the supplier's Contracts tab.
    supplier_contract_expiring: {
      subject: brandSubject(notification.title || 'Supplier contract expiring'),
      headingText: notification.title || 'Supplier contract expiring',
      subText: notification.message,
      actionButtonText: 'View contracts',
      actionButtonLink: staffPath(`/suppliers/${id}?tab=contracts`)
    },
    supplier_contract_expired: {
      subject: brandSubject(notification.title || 'Supplier contract expired'),
      headingText: notification.title || 'Supplier contract expired',
      subText: notification.message,
      actionButtonText: 'View contracts',
      actionButtonLink: staffPath(`/suppliers/${id}?tab=contracts`)
    },

    goods_received: {
      subject: brandSubject('Goods received'),
      headingText: 'Goods received',
      subText: notification.message,
      subSubText: notification.metadata?.grvNumber ? `GRV number: ${notification.metadata.grvNumber}` : null,
      actionButtonText: 'View requisition',
      actionButtonLink: emailPaths.requisition(id)
    },
    delivery_accepted: {
      subject: brandSubject('Delivery accepted'),
      headingText: 'Delivery accepted',
      subText: notification.message,
      actionButtonText: 'View deliveries',
      actionButtonLink: emailPaths.supplierDeliveries()
    },
    delivery_rejected: {
      subject: brandSubject('Delivery rejected'),
      headingText: 'Delivery rejected',
      subText: notification.message,
      actionButtonText: 'View deliveries',
      actionButtonLink: emailPaths.supplierDeliveries()
    },
    // Procurement's copy is filed against the order, the requester's against
    // their requisition.
    goods_partially_received: {
      subject: brandSubject('Partial delivery received'),
      headingText: notification.title || 'Partial delivery received',
      subText: notification.message,
      actionButtonText: notification.entity === 'PurchaseRequisition' ? 'View requisition' : 'View purchase order',
      actionButtonLink:
        notification.entity === 'PurchaseRequisition' ? emailPaths.requisition(id) : emailPaths.purchaseOrder(id)
    },
    goods_returned: {
      subject: brandSubject('Rejected goods returned'),
      headingText: notification.title || 'Rejected goods returned',
      subText: notification.message,
      actionButtonText: notification.metadata?.isSupplier ? 'View deliveries' : 'View purchase order',
      actionButtonLink: notification.metadata?.isSupplier
        ? emailPaths.supplierDeliveries()
        : notification.entity === 'PurchaseOrder'
        ? emailPaths.purchaseOrder(id)
        : emailPaths.deliveries()
    },
    goods_return_overdue: {
      subject: brandSubject('Rejected goods overdue for return'),
      headingText: notification.title || 'Rejected goods overdue for return',
      subText: notification.message,
      actionButtonText: notification.entity === 'PurchaseOrder' ? 'View purchase order' : 'View deliveries',
      actionButtonLink: notification.entity === 'PurchaseOrder' ? emailPaths.purchaseOrder(id) : emailPaths.deliveries()
    },

    store_requisition_created: {
      subject: brandSubject('New store requisition'),
      headingText: 'New store requisition',
      subText: notification.message,
      actionButtonText: 'Review request',
      actionButtonLink: emailPaths.storeRequisitions()
    },
    store_requisition_approved: {
      subject: brandSubject('Store requisition approved'),
      headingText: 'Store requisition approved',
      subText: notification.message,
      actionButtonText: 'View store requisitions',
      actionButtonLink: emailPaths.storeRequisitions()
    },
    store_requisition_rejected: {
      subject: brandSubject('Store requisition rejected'),
      headingText: 'Store requisition rejected',
      subText: notification.message,
      actionButtonText: 'View store requisitions',
      actionButtonLink: emailPaths.storeRequisitions()
    },
    stock_issued: {
      subject: brandSubject('Stock issued'),
      headingText: 'Stock issued',
      subText: notification.message,
      actionButtonText: 'View store requisitions',
      actionButtonLink: emailPaths.storeRequisitions()
    },

    low_stock: {
      subject: brandSubject('Low stock alert'),
      headingText: 'Low stock alert',
      subText: notification.message,
      actionButtonText: 'View inventory',
      actionButtonLink: emailPaths.inventory()
    },
    rfq_deadline_approaching: {
      subject: brandSubject('RFQ deadline approaching'),
      headingText: 'RFQ deadline approaching',
      subText: notification.message,
      actionButtonText: 'Submit quotation',
      actionButtonLink: emailPaths.supplierRfqs(id)
    }
  };

  return contentMap[notification.type] || null;
};

/**
 * Send a one-time login verification code.
 * Returns true when Resend accepts the message.
 */
const sendOtpEmail = async (emailTo: string, code: string): Promise<boolean> => {
  const product = getProductName();

  const result = await sendEmailNotification({
      emailTo,
      subject: `${code} is your ${product} login code`,
      headingText: 'Your login verification code',
      subText: 'Use the code below to complete your sign-in. It expires in 10 minutes.',
      subSubText: `<strong style="font-size: 28px; letter-spacing: 6px; color: #111827;">${code}</strong>`
    });
  return result != null;
};

const sendPasswordResetEmail = async (
  emailTo: string,
  resetLink: string,
  firstName?: string
): Promise<boolean> => {
  const product = getProductName();
  const greeting = firstName ? `Hi ${firstName},` : 'Hello,';

  const result = await sendEmailNotification({
    emailTo,
    subject: brandSubject('Password reset'),
    headingText: 'Password reset request',
    subText: `${greeting} we received a request to reset your password. Click the button below to choose a new password. This link expires in 1 hour.`,
    subSubText: 'If you did not request this, you can safely ignore this email.',
    actionButtonText: 'Reset password',
    actionButtonLink: resetLink
  });
  return result != null;
};

/**
 * Send the purchase order to the supplier as a PDF (Rev 9 clause 6.3.14).
 *
 * The document is attached rather than linked: the clause requires the supplier
 * to be *sent* the order, and a link would make acting on it conditional on
 * having portal credentials and remembering to log in.
 *
 * Returns false rather than throwing when there is no address or delivery
 * fails, so a mail problem never rolls back a purchase order that was
 * legitimately created. The caller records the outcome.
 */
const sendPurchaseOrderEmail = async (
  po: any,
  pdf: Buffer,
  emailTo?: string | null
): Promise<boolean> => {
  if (!emailTo) {
    console.warn(`No supplier email for PO ${po?.poNumber}; document not sent.`);
    return false;
  }

  const total =
    typeof po?.totalAmount === 'number'
      ? `${po.currency || 'USD'} ${po.totalAmount.toLocaleString('en-ZA', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2
        })}`
      : '';

  // The issuing SBU, not the deployment default: the supplier must see which
  // business unit is ordering.
  const { getDocumentBranding } = await import('./sbuSettings.service.js');
  const issuer = (await getDocumentBranding()).legalName;

  const result = await sendEmailNotification({
    emailTo,
    subject: brandSubject(`Purchase Order ${po?.poNumber || ''}`),
    headingText: `Purchase Order ${po?.poNumber || ''}`,
    subText:
      `Please find attached purchase order ${po?.poNumber || ''} from ${issuer}` +
      `${total ? ` to the value of ${total}` : ''}.`,
    subSubText: 'Kindly acknowledge receipt and confirm the delivery date.',
    actionButtonText: 'View in portal',
    actionButtonLink: `${getAppUrl()}/purchase-orders`,
    attachments: [{ filename: `${po?.poNumber || 'purchase-order'}.pdf`, content: pdf }]
  });

  return Boolean(result);
};

export {
  sendEmailNotification,
  sendPurchaseOrderEmail,
  sendNotificationEmail,
  sendOtpEmail,
  sendPasswordResetEmail,
  getUserEmail
};
