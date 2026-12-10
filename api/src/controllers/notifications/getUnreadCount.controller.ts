import type { Request, Response } from 'express';
import { Notification } from '../../models/index.js';
import { countedUnreadQuery } from '../../models/Notification.model.js';

const getUnreadCount = async (req: Request, res: Response): Promise<any> => {
  try {
    // Sign-in notices are left out: they are listed, but not counted.
    const count = await Notification.countDocuments(countedUnreadQuery(req.user!._id));

    res.status(200).json({
      success: true,
      count
    });
  } catch (error) {
    console.error('Get unread count error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error'
    });
  }
};

export default getUnreadCount;
