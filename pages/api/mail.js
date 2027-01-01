import { mailOptions, transporter } from "../../lib/nodemailer";

// What the form sends, and the most we accept for each part
const CONTACT_MESSAGE_FIELDS = {
  name: { label: "Name", max: 100 },
  email: { label: "Email", max: 200 },
  message: { label: "Message", max: 5000 },
};

// At most 3 messages per visitor every 10 minutes. The count lives in this
// server's memory, so it slows down floods but is not a hard guarantee.
const LIMIT = 3;
const WINDOW_MS = 10 * 60 * 1000;
const recentSends = new Map();

const isOverLimit = (req) => {
  const now = Date.now();
  for (const [key, times] of recentSends) {
    if (now - times[times.length - 1] > WINDOW_MS) recentSends.delete(key);
  }
  const visitor = String(
    req.headers["x-real-ip"] || req.socket?.remoteAddress || "unknown"
  );
  const times = (recentSends.get(visitor) || []).filter(
    (time) => now - time < WINDOW_MS
  );
  if (times.length >= LIMIT) return true;
  recentSends.set(visitor, [...times, now]);
  return false;
};

const escapeHtml = (text) =>
  text.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
  );

// Keeps only the known fields, as plain text. Returns null if any is missing,
// too long, or not text.
const readContactForm = (body) => {
  const data = {};
  for (const [key, { max }] of Object.entries(CONTACT_MESSAGE_FIELDS)) {
    const value = body?.[key];
    if (typeof value !== "string" || !value.trim() || value.length > max) {
      return null;
    }
    data[key] = value.trim();
  }
  return /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(data.email) ? data : null;
};

const generateEmailContent = (data) => {
  const fields = Object.entries(CONTACT_MESSAGE_FIELDS);
  const stringData = fields.reduce(
    (str, [key, { label }]) => (str += `${label}: \n${data[key]} \n \n`),
    ""
  );
  const htmlData = fields.reduce((str, [key, { label }]) => {
    const value = escapeHtml(data[key]).replace(/\r?\n/g, "<br>");
    return (str += `<h3 class="form-heading" align="left">${label}</h3><p class="form-answer" align="left">${value}</p>`);
  }, "");

  return {
    text: stringData,
    html: `<!DOCTYPE html><html> <head> <title></title> <meta charset="utf-8"/> <meta name="viewport" content="width=device-width, initial-scale=1"/> <meta http-equiv="X-UA-Compatible" content="IE=edge"/> <style type="text/css"> body, table, td, a{-webkit-text-size-adjust: 100%; -ms-text-size-adjust: 100%;}table{border-collapse: collapse !important;}body{height: 100% !important; margin: 0 !important; padding: 0 !important; width: 100% !important;}@media screen and (max-width: 525px){.wrapper{width: 100% !important; max-width: 100% !important;}.responsive-table{width: 100% !important;}.padding{padding: 10px 5% 15px 5% !important;}.section-padding{padding: 0 15px 50px 15px !important;}}.form-container{margin-bottom: 24px; padding: 20px; border: 1px dashed #ccc;}.form-heading{color: #2a2a2a; font-family: "Helvetica Neue", "Helvetica", "Arial", sans-serif; font-weight: 400; text-align: left; line-height: 20px; font-size: 18px; margin: 0 0 8px; padding: 0;}.form-answer{color: #2a2a2a; font-family: "Helvetica Neue", "Helvetica", "Arial", sans-serif; font-weight: 300; text-align: left; line-height: 20px; font-size: 16px; margin: 0 0 24px; padding: 0;}div[style*="margin: 16px 0;"]{margin: 0 !important;}</style> </head> <body style="margin: 0 !important; padding: 0 !important; background: #fff"> <div style=" display: none; font-size: 1px; color: #fefefe; line-height: 1px;  max-height: 0px; max-width: 0px; opacity: 0; overflow: hidden; " ></div><table border="0" cellpadding="0" cellspacing="0" width="100%"> <tr> <td bgcolor="#ffffff" align="center" style="padding: 10px 15px 30px 15px" class="section-padding" > <table border="0" cellpadding="0" cellspacing="0" width="100%" style="max-width: 500px" class="responsive-table" > <tr> <td> <table width="100%" border="0" cellspacing="0" cellpadding="0"> <tr> <td> <table width="100%" border="0" cellspacing="0" cellpadding="0" > <tr> <td style=" padding: 0 0 0 0; font-size: 16px; line-height: 25px; color: #232323; " class="padding message-content" > <h2>New Contact Message</h2> <div class="form-container">${htmlData}</div></td></tr></table> </td></tr></table> </td></tr></table> </td></tr></table> </body></html>`,
  };
};

const handler = async (req, res) => {
  if (req.method !== "POST") {
    return res.status(400).json({ message: "Bad request" });
  }

  const data = readContactForm(req.body);
  if (!data) {
    return res.status(400).json({ message: "Please check the form" });
  }

  if (isOverLimit(req)) {
    return res.status(429).json({ message: "Too many messages. Try again later" });
  }

  try {
    await transporter.sendMail({
      ...mailOptions,
      ...generateEmailContent(data),
      replyTo: data.email,
      subject: `New message from ${data.name.replace(/\s+/g, " ")}`,
    });

    return res.status(200).json({ success: true });
  } catch (err) {
    console.error(err);
    return res.status(502).json({ message: "Could not send the message" });
  }
};
export default handler;
