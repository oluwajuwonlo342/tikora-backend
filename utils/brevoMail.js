// ==========================================
// Brevo transactional email via HTTP API
// Works on Render (uses port 443, not blocked like SMTP ports 25/465/587)
//
// Required env vars:
//   BREVO_API_KEY : Brevo > SMTP & API > API Keys tab
//   EMAIL_FROM    : a sender verified in Brevo
// ==========================================

const BREVO_URL = "https://api.brevo.com/v3/smtp/email";

export const escapeHtml = (value = "") =>
  String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

// Converts HTML into clean plain text so receiving mail servers (Yahoo, Outlook, Gmail)
// do not greylist or silently drop HTML-only transactional emails.
const htmlToPlainText = (html = "") =>
  String(html)
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<a\s+[^>]*href=["']([^"']+)["'][^>]*>(.*?)<\/a>/gi, "$2 ($1)")
    .replace(/<\/(p|div|h[1-6]|li|tr|br)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/**
 * @param {Object} options
 * @param {string} options.to
 * @param {string} [options.toName]
 * @param {string} options.subject
 * @param {string} options.html
 * @param {string} [options.text]
 * @param {string} [options.replyTo]
 * @param {Array<{name: string, content: string}>} [options.attachments] content = base64 string
 * @param {string} [options.senderName]
 */
export const sendBrevoEmail = async ({
  to,
  toName,
  subject,
  html,
  text,
  replyTo,
  attachments = [],
  senderName = "Tikora",
}) => {
  if (!process.env.BREVO_API_KEY) {
    throw new Error("BREVO_API_KEY is not set.");
  }

  if (!process.env.EMAIL_FROM) {
    throw new Error("EMAIL_FROM is not set.");
  }

  const cleanTo = String(to || "").trim().toLowerCase();
  const senderEmail = String(process.env.EMAIL_FROM).trim();

  const payload = {
    sender: { name: senderName, email: senderEmail },
    replyTo: { email: replyTo || senderEmail, name: senderName },
    to: [toName ? { email: cleanTo, name: String(toName).trim() } : { email: cleanTo }],
    subject: String(subject || "").trim(),
    htmlContent: html,
    textContent: text || htmlToPlainText(html),
  };

  if (attachments.length > 0) {
    payload.attachment = attachments.map((file) => ({
      name: file.name,
      content: file.content,
    }));
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);

  try {
    const response = await fetch(BREVO_URL, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        "api-key": process.env.BREVO_API_KEY,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      throw new Error(
        `Brevo API ${response.status}: ${data.message || JSON.stringify(data)}`
      );
    }

    return data; // { messageId: "..." }
  } finally {
    clearTimeout(timeout);
  }
};
