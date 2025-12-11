// server.js
require('dotenv').config();
const express = require('express');
const bodyParser = require('body-parser');
const crypto = require('crypto');
const axios = require('axios');

const app = express();

// Required for signature verification
app.use(bodyParser.json({
  verify: (req, res, buf) => {
    req.rawBody = buf;
  }
}));

const PORT = process.env.PORT || 3000;
const VERIFY_TOKEN = process.env.VERIFY_TOKEN || 'taazalife123';
const PAGE_ACCESS_TOKEN = process.env.PAGE_ACCESS_TOKEN || '';
const APP_SECRET = process.env.APP_SECRET || '';

// Simple dedupe storage
const recentProcessed = new Set();
setInterval(() => recentProcessed.clear(), 1000 * 60 * 60);

// ----------------------------
// VERIFY WEBHOOK (GET)
// ----------------------------
app.get('/webhook', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  if (mode === 'subscribe' && token === VERIFY_TOKEN) {
    console.log("Webhook verified successfully!");
    return res.status(200).send(challenge);
  }

  return res.sendStatus(403);
});

// ----------------------------
// VERIFY SIGNATURE (optional)
// ----------------------------
function verifySignature(req) {
  if (!APP_SECRET) return true;
  const signature = req.headers['x-hub-signature-256'];
  if (!signature) return false;

  const expected = "sha256=" + crypto
    .createHmac("sha256", APP_SECRET)
    .update(req.rawBody)
    .digest("hex");

  return crypto.timingSafeEqual(
    Buffer.from(signature),
    Buffer.from(expected)
  );
}

// ----------------------------
// HANDLE WEBHOOK (POST)
// ----------------------------
app.post('/webhook', async (req, res) => {
  res.sendStatus(200);

  try {
    if (!verifySignature(req)) {
      console.warn("Invalid signature!");
      return;
    }

    const body = req.body;

    if (body.object !== 'page') return;

    for (const entry of body.entry) {
      for (const change of entry.changes) {
        if (change.field === "feed") {
          const val = change.value;

          if (val.comment_id) {
            await handleComment(val.comment_id, val);
          }
        }
      }
    }

  } catch (err) {
    console.error("Webhook POST error:", err);
  }
});

// ----------------------------
// EXTRACT CATEGORY + BUDGET
// ----------------------------
const KNOWN_CATEGORIES = [
  'earbuds','earphone','earphones','headphone','headphones',
  'phone','mobile','smartphone','laptop','watch','smartwatch',
  'charger','powerbank','camera'
];

function extractBudgetAndCategory(text) {
  if (!text) return { category: null, budget: null };
  text = text.toLowerCase();

  let category = null;
  for (const c of KNOWN_CATEGORIES) {
    if (text.includes(c)) {
      category = c;
      break;
    }
  }

  let budget = null;
  const num = text.match(/([0-9]{3,7})/);
  if (num) budget = parseInt(num[1]);

  const k = text.match(/([0-9]{1,2})k/);
  if (k) budget = parseInt(k[1]) * 1000;

  return { category, budget };
}

// ----------------------------
// AMAZON FALLBACK SEARCH URL
// ----------------------------
function buildAmazonSearch(category, budget) {
  const q = encodeURIComponent(`${category} under ${budget} best`);
  const tag = process.env.AMAZON_PARTNER_TAG || "taazalife-21";

  return `https://www.amazon.in/s?k=${q}&tag=${tag}`;
}

// ----------------------------
// HANDLE COMMENT
// ----------------------------
async function handleComment(commentId, value) {
  if (!commentId) return;
  if (recentProcessed.has(commentId)) return;
  recentProcessed.add(commentId);

  try {
    const url = `https://graph.facebook.com/${commentId}?fields=id,message,from&access_token=${PAGE_ACCESS_TOKEN}`;
    const r = await axios.get(url);
    const text = r.data.message || "";

    const { category, budget } = extractBudgetAndCategory(text);

    if (category || budget) {
      const link = buildAmazonSearch(category || "best product", budget || "");
      const reply = `Aapke liye best ${category || 'products'} ${budget ? 'under ₹' + budget : ''} 👇\n${link}\n\nAgar chahen to main top 3 options bhi bhej sakta hoon.`;

      await replyToComment(commentId, reply);
      return;
    }

    const fallback = `Dhanyavaad! Aap apna budget ya product category bataye — main best options share karunga.`;
    await replyToComment(commentId, fallback);

  } catch (err) {
    console.error("handleComment error:", err.response?.data || err.message);
  }
}

// ----------------------------
// POST COMMENT REPLY
// ----------------------------
async function replyToComment(commentId, message) {
  try {
    const url = `https://graph.facebook.com/${commentId}/comments`;
    await axios.post(url, {
      message,
      access_token: PAGE_ACCESS_TOKEN
    });
    console.log("Replied:", message.slice(0, 50));
  } catch (err) {
    console.error("Reply error:", err.response?.data || err.message);
  }
}

// ----------------------------
// HOME ROUTE
// ----------------------------
app.get('/', (req, res) => {
  res.send("TaazaLife Auto Reply Bot is running!");
});

// ----------------------------
app.listen(PORT, () => {
  console.log("Server running on port", PORT);
});
