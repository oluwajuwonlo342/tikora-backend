// ==========================================
// Brevo transactional email via HTTP API (port 443, works on Render)
//
// Required env vars:
//   BREVO_API_KEY : Brevo > SMTP & API > API Keys tab
//   EMAIL_FROM    : sender on YOUR OWN domain, authenticated in Brevo
//                   (not @gmail.com / @yahoo.com / @outlook.com)
// ==========================================

const BREVO_URL = "https://api.brevo.com/v3/smtp/email";
const TIMEOUT_MS = 15000;
const MAX_RETRIES = 3;
const BATCH_SIZE = 500;

const FREE_DOMAINS = /@(gmail|googlemail|yahoo|ymail|outlook|hotmail|live|icloud|aol)\./i;

export const escapeHtml = (value = "") =>
  String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

export const cleanEmailAddress = (email) =>
  String(email || "").trim().toLowerCase();

export const isValidEmail = (email) =>
  /^[^\s@,;<>]+@[^\s@,;<>]+\.[a-z]{2,}$/.test(cleanEmailAddress(email));

// Plain-text copy of the HTML (helps spam scoring)
const htmlToPlainText = (html = "") =>
  String(html)
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<a\s[^>]*?href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, "$2 ($1)")
    .replace(/<\/(p|div|h[1-6]|li|tr)>|<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&amp;/gi, "&") // decode last to avoid double decoding
    .replace(/[ \t]{2,}/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const getSender = () => {
  if (!process.env.BREVO_API_KEY) throw new Error("BREVO_API_KEY is not set.");
  if (!process.env.EMAIL_FROM) throw new Error("EMAIL_FROM is not set.");

  const email = process.env.EMAIL_FROM.trim();

  if (FREE_DOMAINS.test(email)) {
    console.warn(
      "[mail] EMAIL_FROM is a free mailbox address. Expect spam, delays and missing mail. Use your own authenticated domain."
    );
  }

  return email;
};

// One POST to Brevo. Retries only on 429 (rate limited, so nothing was sent).
// Timeouts are NOT retried, because Brevo may already have accepted the message.
const postToBrevo = async (payload) => {
  for (let attempt = 1; ; attempt++) {
    let response;

    try {
      response = await fetch(BREVO_URL, {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
          "api-key": process.env.BREVO_API_KEY,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      if (error.name === "TimeoutError") {
        throw new Error("Brevo did not respond in time. Check Brevo logs before resending.");
      }
      throw new Error(`Could not reach Brevo: ${error.message}`);
    }

    const data = await response.json().catch(() => ({}));

    if (response.ok) return data;

    if (response.status === 429 && attempt <= MAX_RETRIES) {
      const wait = Number(response.headers.get("x-sib-ratelimit-reset")) || attempt * 2;
      await sleep(Math.min(wait, 30) * 1000);
      continue;
    }

    throw new Error(`Brevo API ${response.status}: ${data.message || JSON.stringify(data)}`);
  }
};

/**
 * Send one email.
 * attachments: [{ name, content }] where content is base64
 */
export const sendBrevoEmail = async ({
  to,
  toName,
  subject,
  html,
  text,
  replyTo,
  attachments = [],
  senderName = "Tickora",
}) => {
  const senderEmail = getSender();
  const cleanTo = cleanEmailAddress(to);

  if (!isValidEmail(cleanTo)) {
    throw new Error(`Invalid recipient email: "${cleanTo}"`);
  }

  const name = String(toName || "").trim();

  const payload = {
    sender: { name: senderName, email: senderEmail },
    replyTo: { email: replyTo || senderEmail, name: senderName },
    to: [name ? { email: cleanTo, name } : { email: cleanTo }],
    subject: String(subject || "").trim(),
    htmlContent: html,
    textContent: text || htmlToPlainText(html),
  };

  if (attachments.length > 0) {
    payload.attachment = attachments.map(({ name, content }) => ({ name, content }));
  }

  const data = await postToBrevo(payload);
  console.log(`[mail] accepted for ${cleanTo}: ${data.messageId}`);
  return data;
};

/**
 * Send the same email to many people. Each person only sees their own address.
 * Returns { sent, failed, invalid, errors }. "sent" means accepted by Brevo.
 */
export const sendBrevoBatch = async ({
  recipients,
  subject,
  html,
  replyTo,
  senderName = "Tickora",
}) => {
  const senderEmail = getSender();
  const unique = [...new Set(recipients.map(cleanEmailAddress).filter(Boolean))];
  const valid = unique.filter(isValidEmail);
  const invalid = unique.filter((email) => !isValidEmail(email));

  let sent = 0;
  let failed = 0;
  const errors = [];

  for (let i = 0; i < valid.length; i += BATCH_SIZE) {
    const chunk = valid.slice(i, i + BATCH_SIZE);

    try {
      await postToBrevo({
        sender: { name: senderName, email: senderEmail },
        replyTo: { email: replyTo || senderEmail, name: senderName },
        subject: String(subject || "").trim(),
        htmlContent: html,
        textContent: htmlToPlainText(html),
        messageVersions: chunk.map((email) => ({ to: [{ email }] })),
      });
      sent += chunk.length;
    } catch (error) {
      failed += chunk.length;
      errors.push(error.message);
      console.error("[mail] batch failed:", error.message);
    }
  }

  return { sent, failed, invalid, errors };
};
