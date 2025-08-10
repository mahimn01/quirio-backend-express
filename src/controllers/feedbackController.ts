import { Request, Response } from 'express';
import db from '../models';
import emailService from '../lib/emailService';

export const createFeedback = async (req: Request, res: Response) => {
  try {
    const user = (req as any).user;
    if (!user) return res.status(401).json({ error: 'Unauthorized' });

    const { subject, message, category, contactEmail, contactPhone, metadata } = req.body;

    const record = await db.sequelize.models.Feedback.create({
      userId: user.userId,
      subject,
      message,
      category,
      contactEmail,
      contactPhone,
      metadata: metadata || {},
      status: 'open',
    } as any);

    const userRecord = await db.User.findByPk(user.userId);
    const userEmail = userRecord?.email || 'unknown@unknown';
    const fullName = (userRecord as any)?.fullName || 'Unknown User';

    const emailSubject = `QUIRIO FEEDBACK: ${subject || '(no subject)'} [${category || 'general'}]`;
    const text = `New feedback submitted\nUser: ${fullName} (${userEmail})\nUserID: ${user.userId}\nCategory: ${category || 'general'}\nMessage: ${message}\nContact Email: ${contactEmail || '-'}\nContact Phone: ${contactPhone || '-'}\n`;
    const html = `
      <h2>New Feedback Submitted</h2>
      <p><b>User:</b> ${fullName} (${userEmail})</p>
      <p><b>UserID:</b> ${user.userId}</p>
      <p><b>Category:</b> ${category || 'general'}</p>
      <p><b>Subject:</b> ${subject || '(no subject)'}</p>
      <p><b>Message:</b><br/>${String(message || '').replace(/\n/g, '<br/>')}</p>
      <p><b>Contact Email:</b> ${contactEmail || '-'}</p>
      <p><b>Contact Phone:</b> ${contactPhone || '-'}</p>
      <pre style="background:#f6f8fa;padding:12px;border-radius:6px;">${metadata ? JSON.stringify(metadata, null, 2) : '{}'}</pre>
    `;
    await emailService.sendEmail('mahimn.patel.k@gmail.com', emailSubject, text, html);

    return res.json({ message: 'Feedback submitted', id: (record as any).id });
  } catch (error) {
    console.error('createFeedback error', error);
    return res.status(500).json({ error: 'Failed to submit feedback' });
  }
};

export const createSupportRequest = async (req: Request, res: Response) => {
  try {
    const user = (req as any).user;
    if (!user) return res.status(401).json({ error: 'Unauthorized' });

    const { subject, message, urgency, contactEmail, contactPhone, metadata } = req.body;

    const record = await db.sequelize.models.SupportRequest.create({
      userId: user.userId,
      subject,
      message,
      urgency: urgency || 'low',
      contactEmail,
      contactPhone,
      metadata: metadata || {},
      status: 'open',
    } as any);

    const userRecord = await db.User.findByPk(user.userId);
    const userEmail = userRecord?.email || 'unknown@unknown';
    const fullName = (userRecord as any)?.fullName || 'Unknown User';

    const emailSubject = `QUIRIO SUPPORT: ${subject} [${urgency || 'low'}]`;
    const text = `New support request\nUser: ${fullName} (${userEmail})\nUserID: ${user.userId}\nUrgency: ${urgency || 'low'}\nMessage: ${message}\nContact Email: ${contactEmail || '-'}\nContact Phone: ${contactPhone || '-'}\n`;
    const html = `
      <h2>New Support Request</h2>
      <p><b>User:</b> ${fullName} (${userEmail})</p>
      <p><b>UserID:</b> ${user.userId}</p>
      <p><b>Urgency:</b> ${urgency || 'low'}</p>
      <p><b>Subject:</b> ${subject || '(no subject)'}</p>
      <p><b>Message:</b><br/>${String(message || '').replace(/\n/g, '<br/>')}</p>
      <p><b>Contact Email:</b> ${contactEmail || '-'}</p>
      <p><b>Contact Phone:</b> ${contactPhone || '-'}</p>
      <pre style="background:#f6f8fa;padding:12px;border-radius:6px;">${metadata ? JSON.stringify(metadata, null, 2) : '{}'}</pre>
    `;
    await emailService.sendEmail('mahimn.patel.k@gmail.com', emailSubject, text, html);

    return res.json({ message: 'Support request submitted', id: (record as any).id });
  } catch (error) {
    console.error('createSupportRequest error', error);
    return res.status(500).json({ error: 'Failed to submit support request' });
  }
};
