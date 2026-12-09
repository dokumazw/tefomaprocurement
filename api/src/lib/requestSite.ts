import { Site } from '../models/index.js';

/**
 * The site a request is raised for.
 *
 * A requisition carries two sites. `site` is the store that serves it: where
 * stock is checked, issued from and delivered to. `forSite` is the site the
 * request is raised for, which is what its cost is reported against. They are
 * kept apart so that choosing a site on the form never changes how stores
 * handle the request.
 */

const idOf = (value: any): string => String(value?._id ?? value ?? '');

/**
 * The site to record on a new request: the one chosen, when it is in use, or
 * the store's own site when none was chosen. Null when the chosen site does
 * not exist or is inactive, for the caller to refuse.
 */
export async function resolveRequestSite(chosenSiteId: unknown, storeSiteId: any): Promise<any | null> {
  if (!chosenSiteId) return storeSiteId;
  const site = await Site.findOne({ _id: chosenSiteId, isDeleted: false, status: 'active' }).select('_id').lean();
  return site?._id || null;
}

/**
 * The site an order's cost belongs to: the site its request was raised for;
 * for a request from before that was recorded, the request's own site; and
 * for an order with no request, where it is delivered. '' when none is known.
 */
export function expenditureSiteId(order: any, requisition: any): string {
  return idOf(requisition?.forSite) || idOf(requisition?.site) || idOf(order?.deliverToSite);
}
