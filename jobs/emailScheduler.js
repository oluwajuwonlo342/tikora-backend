import cron from "node-cron";
import User from "../models/User.js";
import Event from "../models/Event.js";
import { sendBrevoEmail, escapeHtml } from "../utils/brevoMail.js";

const getClientUrl = () => {
  const raw = process.env.CLIENT_URL || "";
  return raw.split(",")[0].trim().replace(/\/+$/, "");
};

// Fetch upcoming published events for email digests
const getUpcomingEvents = async (limit = 4) => {
  return await Event.find({
    status: "published",
    date: { $gte: new Date() },
  })
    .sort({ date: 1 })
    .limit(limit)
    .lean();
};

// Build clean HTML cards for upcoming events
const buildEventsHtml = (events) => {
  if (!events.length) {
    return "<p style='color: #555;'>Stay tuned—exciting new events are coming soon on Tikora!</p>";
  }

  const baseUrl = getClientUrl();

  return events
    .map(
      (ev) => `
      <div style="margin-bottom: 16px; padding: 15px; background: #ffffff; border: 1px solid #eeeeee; border-radius: 10px; text-align: left;">
        <h3 style="margin: 0 0 6px; color: #111;">${escapeHtml(ev.title)}</h3>
        <p style="margin: 0 0 8px; color: #555; font-size: 14px;">
          📅 ${new Date(ev.date).toLocaleDateString("en-NG", {
            timeZone: "Africa/Lagos",
            weekday: "short",
            month: "short",
            day: "numeric",
          })} &nbsp;|&nbsp; 📍 ${escapeHtml(ev.venue)}, ${escapeHtml(ev.location)}
        </p>
        ${
          baseUrl
            ? `<a href="${baseUrl}/events/${ev._id}" style="color: #ff5a36; font-weight: bold; text-decoration: none;">Get Tickets →</a>`
            : ""
        }
      </div>
    `
    )
    .join("");
};

// Send bulk emails in safe batches using your Brevo HTTP API helper
const sendBulkCampaign = async ({ subject, heading, message }) => {
  try {
    const users = await User.find({
      email: { $exists: true, $ne: "" },
      isActive: { $ne: false },
    })
      .select("name email")
      .lean();

    if (!users.length) return;

    const events = await getUpcomingEvents(4);
    const eventsHtml = buildEventsHtml(events);

    const BATCH_SIZE = 20;
    for (let i = 0; i < users.length; i += BATCH_SIZE) {
      const batch = users.slice(i, i + BATCH_SIZE);

      await Promise.allSettled(
        batch.map((user) =>
          sendBrevoEmail({
            to: user.email,
            toName: user.name || undefined,
            senderName: "Tikora Events",
            subject,
            html: `
              <div style="font-family: sans-serif; padding: 20px; background: #f9f9f9;">
                <div style="max-width: 600px; margin: auto; background: #ffffff; padding: 28px; border-radius: 14px; border: 1px solid #eee;">
                  <h2 style="color: #ff5a36; margin-top: 0;">${escapeHtml(heading)}</h2>
                  <p style="color: #111;">Hi <strong>${escapeHtml(user.name || "there")}</strong>,</p>
                  <p style="line-height: 1.6; color: #444;">${escapeHtml(message)}</p>
                  <hr style="border: none; border-top: 1px solid #eee; margin: 22px 0;" />
                  <h4 style="margin-bottom: 12px; color: #111;">Upcoming Events You Might Love:</h4>
                  ${eventsHtml}
                  <p style="font-size: 12px; color: #888; margin-top: 24px; text-align: center;">
                    You received this email because you have an account on Tikora.
                  </p>
                </div>
              </div>
            `,
          })
        )
      );
    }

    console.log(`✅ Campaign "${subject}" processed for ${users.length} users.`);
  } catch (error) {
    console.error(`❌ Error running campaign "${subject}":`, error.message);
  }
};

export const startEmailScheduler = () => {
  const options = { timezone: "Africa/Lagos" };

  // =========================================================
  // 1. EVERY WEEKEND (Friday at 4:00 PM Lagos Time)
  // =========================================================
  cron.schedule(
    "0 16 * * 5",
    () => {
      sendBulkCampaign({
        subject: "🎉 Your Weekend Plans Are Ready!",
        heading: "Make This Weekend Unforgettable",
        message:
          "Looking for concerts, parties, tech meetups, or hangouts this weekend? Grab your tickets early on Tikora before they sell out.",
      });
    },
    options
  );

  // =========================================================
  // 2. EVERY MONTH (1st day of every month at 9:00 AM)
  // =========================================================
  cron.schedule(
    "0 9 1 * *",
    () => {
      const monthName = new Date().toLocaleString("en-NG", {
        month: "long",
        timeZone: "Africa/Lagos",
      });

      sendBulkCampaign({
        subject: `✨ Top Events Happening This ${monthName}`,
        heading: `Welcome to ${monthName}!`,
        message: `A brand new month means fresh experiences. Here are the hottest upcoming events lined up across Nigeria this ${monthName}.`,
      });
    },
    options
  );

  // =========================================================
  // 3. FESTIVE & IMPORTANT DAYS (Checked daily at 8:00 AM)
  // =========================================================
  cron.schedule(
    "0 8 * * *",
    () => {
      const now = new Date(
        new Date().toLocaleString("en-US", { timeZone: "Africa/Lagos" })
      );
      const month = now.getMonth() + 1;
      const day = now.getDate();

      const specialDays = {
        "1-1": {
          subject: "🎆 Happy New Year from Tikora!",
          heading: "Cheers to an Amazing New Year!",
          message:
            "Wishing you a year filled with unforgettable memories, music, growth, and celebration. Kick off the year with great events near you!",
        },
        "2-14": {
          subject: "❤️ Happy Valentine's Day!",
          heading: "Celebrate Love & Good Vibes Today",
          message:
            "Whether it's a date night, concert, or hangout with friends, find last-minute Valentine's experiences on Tikora.",
        },
        "10-1": {
          subject: "🇳🇬 Happy Independence Day, Nigeria!",
          heading: "Celebrating Unity, Culture & Freedom",
          message:
            "Happy Independence Day! Explore special Independence concerts, parties, and cultural events happening around you.",
        },
        "12-25": {
          subject: "🎄 Merry Christmas from Tikora!",
          heading: "Season's Greetings & Detty December Vibes!",
          message:
            "Wishing you joy, peace, and celebration this Christmas. Check out the biggest holiday shows and parties still open for booking.",
        },
        "12-31": {
          subject: "🥂 Ready for Tonight's Crossover & NYE Parties?",
          heading: "End the Year in Style!",
          message:
            "Count down to midnight at the best crossover services, concerts, and New Year's Eve parties near you.",
        },
      };

      const todayKey = `${month}-${day}`;
      if (specialDays[todayKey]) {
        sendBulkCampaign(specialDays[todayKey]);
      }
    },
    options
  );

  console.log("⏰ Automated email scheduler initialized (Africa/Lagos).");
};
