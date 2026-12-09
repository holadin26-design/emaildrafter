/**
 * Pure JavaScript Database Engine (Vercel Read-Only File System Compliant)
 * Stores tables: campaigns, leads, accounts, followups with in-memory & /tmp fallback for Vercel Serverless.
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

const isVercel = process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME;
const DB_FILE = isVercel ? path.join(os.tmpdir(), 'campaigns.json') : path.join(__dirname, 'campaigns.json');

// In-Memory Fallback State for Serverless Cold Starts
let memoryStore = {
  accounts: [],
  campaigns: [],
  leads: [],
  followups: [],
  tracking: [],
  sent_emails: [],
  latest_draft_batch: null
};

const EMAIL_REGEX = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;

function extractLeadEmails(lead) {
  if (!lead || typeof lead !== 'object') return [];
  const primaryKeys = ['email', 'email_address', 'to'];
  const emailColKeyRegex = /(?:^|_)(?:e?mail\w*|to)(?:_?\d+)?$/i;
  const ignoreKeyRegex = /^(?:sender|from|assigned_account|account|id|campaign_id)/i;

  const seen = new Set();
  const emails = [];

  const addValue = (val) => {
    if (typeof val !== 'string') return;
    val.split(/[,;]+/).forEach(part => {
      const cleaned = part.trim();
      if (!cleaned) return;
      if (EMAIL_REGEX.test(cleaned)) {
        const lower = cleaned.toLowerCase();
        if (!seen.has(lower)) {
          seen.add(lower);
          emails.push(cleaned);
        }
      }
    });
  };

  if (Array.isArray(lead.emails)) {
    lead.emails.forEach(e => addValue(String(e)));
  }

  primaryKeys.forEach(k => {
    if (lead[k] !== undefined) addValue(String(lead[k]));
  });

  Object.keys(lead).forEach(k => {
    if (ignoreKeyRegex.test(k)) return;
    if (emailColKeyRegex.test(k) || /email/i.test(k)) {
      addValue(String(lead[k]));
    }
  });

  Object.keys(lead).forEach(k => {
    if (ignoreKeyRegex.test(k)) return;
    const val = lead[k];
    if (typeof val === 'string' && EMAIL_REGEX.test(val.trim())) {
      addValue(val);
    }
  });

  return emails;
}

function readDB() {
  try {
    if (fs.existsSync(DB_FILE)) {
      const raw = fs.readFileSync(DB_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      // Ensure followups, tracking, and sent_emails collections exist on old data
      if (!parsed.followups) parsed.followups = [];
      if (!parsed.tracking) parsed.tracking = [];
      if (!parsed.sent_emails) parsed.sent_emails = [];
      if (parsed.latest_draft_batch === undefined) parsed.latest_draft_batch = null;
      memoryStore = parsed;
    }
  } catch (err) {
    console.warn('Vercel DB Read Warning (using memory store):', err.message);
  }
  return memoryStore;
}

function writeDB(data) {
  memoryStore = data;
  try {
    fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2));
  } catch (err) {
    // Read-only filesystem on Vercel - graceful fallback to memoryStore
    console.warn('Vercel File System Read-Only (persisted in memory state):', err.message);
  }
}

module.exports = {
  upsertAccount(acc) {
    const data = readDB();
    const id = acc.id || acc.email;
    const idx = data.accounts.findIndex(a => a.id === id || a.email === acc.email);
    const now = new Date().toISOString();

    const accountObj = {
      id: id,
      email: acc.email,
      password: acc.password || '',
      host: acc.host || (acc.email.includes('@gmail.com') ? 'imap.gmail.com' : 'imap.mail.yahoo.com'),
      port: acc.port || 993,
      created_at: now
    };

    if (idx >= 0) {
      data.accounts[idx] = { ...data.accounts[idx], ...accountObj };
    } else {
      data.accounts.push(accountObj);
    }

    writeDB(data);
    return id;
  },

  getAllAccounts() {
    return readDB().accounts;
  },

  getAccountByEmail(email) {
    return readDB().accounts.find(a => a.email === email);
  },

  createCampaign({ id, title, status = 'draft', template, valueProp, senderName, leads = [] }) {
    const data = readDB();
    const now = new Date().toISOString();

    const campaignObj = {
      id: id,
      title: title || `Campaign - ${new Date().toLocaleDateString()}`,
      status: status,
      template: template || {},
      draft_breakdown: [],
      value_prop: valueProp || '',
      sender_name: senderName || '',
      created_at: now
    };

    data.campaigns.push(campaignObj);

    leads.forEach((l, idx) => {
      const extractedEmails = extractLeadEmails(l);
      const joinedEmail = extractedEmails.length > 0 ? extractedEmails.join(', ') : (l.email || '');
      data.leads.push({
        id: `${id}_lead_${idx}`,
        campaign_id: id,
        first_name: l.first_name || l.firstName || '',
        company_name: l.company_name || l.company || '',
        email: joinedEmail,
        emails: extractedEmails,
        trigger_note: l.trigger || l.trigger_note || '',
        raw_row: { ...l },
        draft_account_id: null,
        status: 'pending',
        created_at: now
      });
    });

    writeDB(data);
    return id;
  },

  getCampaign(id) {
    const data = readDB();
    const campaign = data.campaigns.find(c => c.id === id);
    if (!campaign) return null;

    const leads = data.leads.filter(l => l.campaign_id === id);
    return {
      ...campaign,
      leads: leads
    };
  },

  updateCampaignDraftBreakdown(id, breakdownSummary) {
    const data = readDB();
    const campaign = data.campaigns.find(c => c.id === id);
    if (campaign) {
      campaign.draft_breakdown = breakdownSummary;
      writeDB(data);
    }
  },

  updateCampaignStatus(id, status) {
    const data = readDB();
    const campaign = data.campaigns.find(c => c.id === id);
    if (campaign) {
      campaign.status = status;
      writeDB(data);
    }
  },

  getAllCampaignsSummary() {
    const data = readDB();
    const leadCounts = new Map();
    for (const l of (data.leads || [])) {
      leadCounts.set(l.campaign_id, (leadCounts.get(l.campaign_id) || 0) + 1);
    }
    return (data.campaigns || [])
      .map(c => ({
        id: c.id,
        title: c.title,
        status: c.status,
        template: c.template || {},
        value_prop: c.value_prop || '',
        sender_name: c.sender_name || '',
        draft_breakdown: c.draft_breakdown || [],
        lead_count: leadCounts.get(c.id) || 0,
        created_at: c.created_at
      }))
      .reverse();
  },

  updateCampaignTemplate(id, { template, valueProp, senderName } = {}) {
    const data = readDB();
    const campaign = data.campaigns.find(c => c.id === id);
    if (!campaign) return null;
    if (template) campaign.template = template;
    if (valueProp !== undefined) campaign.value_prop = valueProp;
    if (senderName !== undefined) campaign.sender_name = senderName;
    writeDB(data);
    return campaign;
  },

  saveCampaignDraftsManifest(id, { accounts = [], drafts = [] }) {
    const data = readDB();
    const campaign = data.campaigns.find(c => c.id === id);
    if (!campaign) return null;
    campaign.drafts_manifest = {
      updatedAt: new Date().toISOString(),
      accounts: Array.from(new Set(accounts.map(a => String(a || '').trim().toLowerCase()).filter(Boolean))),
      drafts: drafts.map(d => ({
        accountEmail: (d.accountEmail || '').trim().toLowerCase(),
        toEmail: (d.toEmail || '').trim().toLowerCase(),
        subject: d.subject || '',
        messageId: d.messageId || null
      }))
    };
    writeDB(data);
    return campaign.drafts_manifest;
  },

  updateLeadDraftAccount(leadId, accountId) {
    const data = readDB();
    const lead = data.leads.find(l => l.id === leadId);
    if (lead) {
      lead.draft_account_id = accountId;
      writeDB(data);
    }
  },

  // --- Follow-Up Methods (Multi-Step Sequence) ---

  // Get follow-up state for an email thread: returns { step, lastFollowupAt } or null
  getFollowupState(fromAccount, originalMessageId) {
    const data = readDB();
    if (!data.followups) return null;
    const records = data.followups.filter(f =>
      f.fromAccount === fromAccount && f.originalMessageId === originalMessageId
    );
    if (records.length === 0) return null;
    // Return highest step
    records.sort((a, b) => b.step - a.step);
    return { step: records[0].step, lastFollowupAt: records[0].savedAt };
  },

  // Save a follow-up with its step number (1, 2, or 3)
  saveFollowup({ fromAccount, toEmail, originalSubject, originalMessageId, followUpSubject, followUpBody, step }) {
    const data = readDB();
    if (!data.followups) data.followups = [];

    // Prevent duplicate for same step
    const exists = data.followups.find(f =>
      f.fromAccount === fromAccount &&
      f.originalMessageId === originalMessageId &&
      f.step === step
    );
    if (exists) return exists.id;

    const id = 'fu_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5);
    data.followups.push({
      id,
      fromAccount,
      toEmail,
      originalSubject,
      originalMessageId,
      followUpSubject,
      followUpBody,
      step: step || 1,
      savedAt: new Date().toISOString()
    });

    writeDB(data);
    return id;
  },

  getAllFollowups() {
    const data = readDB();
    return data.followups || [];
  },

  saveTrackingRecord({ id, campaignId, leadEmail, leadName, companyName, accountEmail, subject, draftNumber = 1, messageId = '' }) {
    const data = readDB();
    if (!data.tracking) data.tracking = [];
    data.tracking.push({
      id,
      campaign_id: campaignId,
      lead_email: leadEmail || '',
      lead_name: leadName || '',
      company_name: companyName || '',
      account_email: accountEmail || '',
      subject: subject || '',
      draft_number: draftNumber,
      message_id: messageId || '',
      sent_message_id: null,
      actual_sent_at: null,
      raw_hits: 0,
      opens: 0,
      hit_events: [],
      draft_previewed_at: null,
      first_opened_at: null,
      last_opened_at: null,
      created_at: new Date().toISOString()
    });
    writeDB(data);
    return id;
  },

  markCampaignSent(campaignId) {
    const data = readDB();
    const camp = data.campaigns.find(c => c.id === campaignId);
    if (!camp) return null;
    const now = new Date().toISOString();
    camp.status = 'running';
    if (!camp.sent_at) camp.sent_at = now;
    writeDB(data);
    return camp;
  },

  recordOpenHit(trackingId, meta = {}) {
    const POST_SEND_BUFFER_MS = 120000;
    const OPEN_DEDUP_MS = 60000;
    const data = readDB();
    if (!data.tracking) return { counted: false, reason: 'no_tracking_store' };
    const rec = data.tracking.find(t => t.id === trackingId);
    if (!rec) return { counted: false, reason: 'not_found' };

    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    rec.raw_hits = (rec.raw_hits || 0) + 1;
    if (!Array.isArray(rec.hit_events)) rec.hit_events = [];
    rec.hit_events.push({ at: now, ua: (meta.userAgent || '').slice(0, 120) });
    if (rec.hit_events.length > 100) rec.hit_events = rec.hit_events.slice(-100);

    // If anchored to actual IMAP Sent time, ignore hits before actual_sent_at + 2 min buffer
    if (rec.actual_sent_at) {
      const sentMs = new Date(rec.actual_sent_at).getTime();
      if (nowMs < sentMs + POST_SEND_BUFFER_MS) {
        writeDB(data);
        return { counted: false, reason: 'before_post_send_buffer' };
      }
      if (rec.last_opened_at && (nowMs - new Date(rec.last_opened_at).getTime()) < OPEN_DEDUP_MS) {
        writeDB(data);
        return { counted: false, reason: 'dedup_60s' };
      }
      rec.opens = (rec.opens || 0) + 1;
      if (!rec.first_opened_at) rec.first_opened_at = now;
      rec.last_opened_at = now;
      writeDB(data);
      return { counted: true, opens: rec.opens };
    }

    // Fallback before IMAP sync: skip 1st trigger (draft opened to send)
    if (rec.raw_hits === 1 && (rec.opens || 0) === 0) {
      rec.draft_previewed_at = now;
      const camp = (data.campaigns || []).find(c => c.id === rec.campaign_id);
      if (camp) {
        camp.status = 'running';
        if (!camp.sent_at) camp.sent_at = now;
      }
      writeDB(data);
      return { counted: false, reason: 'first_trigger_marked_sent' };
    }

    // Ignore Gmail proxy burst hits within 90 seconds of draft_previewed_at
    if (rec.draft_previewed_at) {
      const elapsedMs = nowMs - new Date(rec.draft_previewed_at).getTime();
      if (elapsedMs < 90000) {
        writeDB(data);
        return { counted: false, reason: 'within_90s_draft_burst' };
      }
    }

    rec.opens = (rec.opens || 0) + 1;
    if (!rec.first_opened_at) rec.first_opened_at = now;
    rec.last_opened_at = now;
    writeDB(data);
    return { counted: true, opens: rec.opens };
  },

  getTrackingRecordsForSync(campaignId = null) {
    const data = readDB();
    const all = data.tracking || [];
    return campaignId ? all.filter(r => r.campaign_id === campaignId) : all;
  },

  anchorTrackingSentTime(trackingId, actualSentAt, sentMessageId = null) {
    const POST_SEND_BUFFER_MS = 120000;
    const OPEN_DEDUP_MS = 60000;
    const data = readDB();
    if (!data.tracking) return null;
    const rec = data.tracking.find(t => t.id === trackingId);
    if (!rec) return null;

    rec.actual_sent_at = actualSentAt;
    if (sentMessageId) rec.sent_message_id = sentMessageId;

    const cutoffMs = new Date(actualSentAt).getTime() + POST_SEND_BUFFER_MS;

    if (Array.isArray(rec.hit_events) && rec.hit_events.length > 0) {
      let opens = 0;
      let firstOpenedAt = null;
      let lastOpenedAt = null;
      let lastCountedMs = 0;

      for (const h of rec.hit_events) {
        const t = new Date(h.at).getTime();
        if (Number.isNaN(t) || t < cutoffMs) continue;
        if (lastCountedMs && (t - lastCountedMs) < OPEN_DEDUP_MS) continue;
        opens++;
        if (!firstOpenedAt) firstOpenedAt = h.at;
        lastOpenedAt = h.at;
        lastCountedMs = t;
      }

      rec.opens = opens;
      rec.first_opened_at = firstOpenedAt;
      rec.last_opened_at = lastOpenedAt;
    } else if (rec.opens > 0 && rec.last_opened_at) {
      // Legacy record without hit_events: drop opens if all occurred before actual_sent_at + buffer
      if (new Date(rec.last_opened_at).getTime() < cutoffMs) {
        rec.opens = 0;
        rec.first_opened_at = null;
        rec.last_opened_at = null;
      }
    }

    const camp = (data.campaigns || []).find(c => c.id === rec.campaign_id);
    if (camp) {
      camp.status = 'running';
      if (!camp.sent_at || new Date(actualSentAt) < new Date(camp.sent_at)) {
        camp.sent_at = actualSentAt;
      }
    }

    writeDB(data);
    return rec;
  },

  getTrackingStats(campaignId = null) {
    const data = readDB();
    const allRecords = data.tracking || [];
    const records = campaignId
      ? allRecords.filter(r => r.campaign_id === campaignId)
      : allRecords;

    const campMap = new Map((data.campaigns || []).map(c => [c.id, c]));
    const enriched = records.map(r => {
      const camp = campMap.get(r.campaign_id);
      return {
        ...r,
        campaign_title: camp ? camp.title : '',
        campaign_status: camp ? camp.status : 'unknown',
        sent_at: camp ? (camp.sent_at || null) : null
      };
    });

    const totalTracked = enriched.length;
    const sentCount = enriched.filter(r => r.actual_sent_at || r.draft_previewed_at || (r.raw_hits || 0) >= 1 || (r.opens || 0) > 0).length;
    const uniqueOpened = enriched.filter(r => r.opens > 0).length;
    const totalOpens = enriched.reduce((sum, r) => sum + (r.opens || 0), 0);
    const openRate = sentCount > 0 ? Number(((uniqueOpened / sentCount) * 100).toFixed(1)) : 0;

    const trackedCampaignIds = new Set(allRecords.map(r => r.campaign_id));
    const campaigns = (data.campaigns || [])
      .filter(c => trackedCampaignIds.has(c.id))
      .map(c => ({
        id: c.id,
        title: c.title,
        status: c.status,
        sent_at: c.sent_at || null,
        created_at: c.created_at
      }))
      .reverse();

    return {
      stats: { totalTracked, sentCount, uniqueOpened, totalOpens, openRate },
      records: enriched.slice().reverse(),
      campaigns
    };
  },

  recordSentEmail({ accountEmail, toEmail, subject, messageId = null, sentAt = null, source = 'draft_send' }) {
    const data = readDB();
    if (!data.sent_emails) data.sent_emails = [];

    const isoDate = sentAt ? new Date(sentAt).toISOString() : new Date().toISOString();
    const accLower = (accountEmail || '').trim().toLowerCase();

    // Deduplicate if same messageId + account already logged
    if (messageId) {
      const existing = data.sent_emails.find(
        e => e.message_id === messageId && (e.account_email || '').toLowerCase() === accLower
      );
      if (existing) return { record: existing, inserted: false };
    }

    const dubaiDay = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Dubai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date(isoDate));

    const rec = {
      id: `sent_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      account_email: (accountEmail || '').trim(),
      to_email: (toEmail || '').trim(),
      subject: subject || '(No Subject)',
      message_id: messageId || null,
      sent_at: isoDate,
      day: dubaiDay,
      source: source || 'draft_send'
    };

    data.sent_emails.push(rec);
    // Keep most recent 2000 sent records to avoid unbounded file growth
    if (data.sent_emails.length > 2000) {
      data.sent_emails = data.sent_emails.slice(-2000);
    }
    writeDB(data);
    return { record: rec, inserted: true };
  },

  getSentEmails({ day = null, accountEmail = null } = {}) {
    const data = readDB();
    let list = (data.sent_emails || []).slice();

    if (accountEmail) {
      const accLower = accountEmail.trim().toLowerCase();
      list = list.filter(e => (e.account_email || '').toLowerCase() === accLower);
    }

    // Sort newest first
    list.sort((a, b) => new Date(b.sent_at).getTime() - new Date(a.sent_at).getTime());

    const toDubaiDay = (iso) => {
      if (!iso) return 'unknown';
      const dt = new Date(iso);
      if (Number.isNaN(dt.getTime())) return 'unknown';
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Dubai',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      }).format(dt);
    };

    // Group by day (YYYY-MM-DD in Asia/Dubai)
    const dayMap = new Map();
    for (const item of list) {
      const d = item.sent_at ? toDubaiDay(item.sent_at) : (item.day || 'unknown');
      if (!dayMap.has(d)) {
        dayMap.set(d, { day: d, count: 0, accounts: {}, emails: [] });
      }
      const bucket = dayMap.get(d);
      bucket.count++;
      const acc = item.account_email || 'unknown';
      bucket.accounts[acc] = (bucket.accounts[acc] || 0) + 1;
      bucket.emails.push(item);
    }

    let days = Array.from(dayMap.values()).sort((a, b) => b.day.localeCompare(a.day));
    if (day) {
      days = days.filter(d => d.day === day);
      list = list.filter(e => (e.sent_at ? toDubaiDay(e.sent_at) : (e.day || '')) === day);
    }

    return {
      total: list.length,
      days,
      emails: list
    };
  },

  saveLatestDraftBatch({ campaignId, title, accounts = [], drafts = [] }) {
    const data = readDB();
    data.latest_draft_batch = {
      campaignId: campaignId || null,
      title: title || '',
      createdAt: new Date().toISOString(),
      accounts: Array.from(new Set(accounts.map(a => String(a || '').trim().toLowerCase()).filter(Boolean))),
      drafts: drafts.map(d => ({
        accountEmail: (d.accountEmail || '').trim().toLowerCase(),
        toEmail: (d.toEmail || '').trim().toLowerCase(),
        subject: d.subject || '',
        messageId: d.messageId || null
      }))
    };
    writeDB(data);
    return data.latest_draft_batch;
  },

  getLatestDraftBatch() {
    const data = readDB();
    return data.latest_draft_batch || null;
  }
};
