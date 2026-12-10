/**
 * IMAP Draft Engine Server (Node.js + Express + ImapFlow)
 * Appends RFC 822 formatted cold email drafts into Gmail / Outlook IMAP Drafts folders.
 * Includes AI Follow-Up Engine (3-Step Sequence) via OpenRouter API.
 *
 * Follow-Up Sequence:
 *   Step 1: 1 day  after original cold email sent
 *   Step 2: 3 days after step 1 draft created
 *   Step 3: 5 days after step 2 draft created
 */

const express = require('express');
const cors = require('cors');
const { ImapFlow } = require('imapflow');
const nodemailer = require('nodemailer');
const MailComposer = require('nodemailer/lib/mail-composer');
const DB = require('./db');
const https = require('https');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3005;

app.set('trust proxy', 1);
app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname)));

// ─────────────────────────────────────────
// UTILITIES
// ─────────────────────────────────────────

async function detectDraftsMailbox(client) {
  try {
    const mailboxes = await client.list();
    for (const box of mailboxes) {
      if (box.flags && (box.flags.has('\\Drafts') || box.specialUse === '\\Drafts')) return box.path;
    }
    for (const cand of ['[Gmail]/Drafts', 'Drafts', 'INBOX.Drafts', 'Draft']) {
      const found = mailboxes.find(m => m.path.toLowerCase() === cand.toLowerCase());
      if (found) return found.path;
    }
    return 'Drafts';
  } catch (err) {
    return 'Drafts';
  }
}

async function detectSentMailbox(client) {
  try {
    const mailboxes = await client.list();
    for (const box of mailboxes) {
      if (box.flags && (box.flags.has('\\Sent') || box.specialUse === '\\Sent')) return box.path;
    }
    for (const cand of ['[Gmail]/Sent Mail', 'Sent', 'Sent Items', 'INBOX.Sent']) {
      const found = mailboxes.find(m => m.path.toLowerCase() === cand.toLowerCase());
      if (found) return found.path;
    }
    return 'Sent';
  } catch (err) {
    return 'Sent';
  }
}

async function buildRfc822Message({ fromName, fromEmail, toEmail, subject, bodyText, bodyHtml, messageId, inReplyTo, references }) {
  const opts = {
    from: fromName ? `"${fromName}" <${fromEmail}>` : fromEmail,
    to: toEmail,
    subject,
    text: bodyText || (bodyHtml || '').replace(/<[^>]+>/g, '')
  };
  if (bodyHtml) opts.html = bodyHtml;
  if (messageId) opts.messageId = messageId;
  if (inReplyTo) opts.inReplyTo = inReplyTo;
  if (references) opts.references = references;
  const mail = new MailComposer(opts);
  return await mail.compile().build();
}

function fillTemplateVars(str, ctx) {
  let out = str || '';
  Object.keys(ctx).forEach(k => {
    const rx = new RegExp(`{{\\s*${k}\\s*}}`, 'gi');
    out = out.replace(rx, ctx[k] ?? '');
  });
  return out;
}

const TRANSPARENT_PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64'
);

function buildTrackedHtml(plainText, pixelUrl) {
  const escaped = (plainText || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\r?\n/g, '<br>');
  return `<div>${escaped}</div><img src="${pixelUrl}" width="1" height="1" alt="" style="display:none;width:1px;height:1px;border:0;" />`;
}

function callOpenRouter(apiKey, messages, model = 'openai/gpt-4o-mini') {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ model, messages, max_tokens: 800, temperature: 0.7 });
    const options = {
      hostname: 'openrouter.ai',
      path: '/api/v1/chat/completions',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
        'HTTP-Referer': 'https://emaildrafter.app',
        'X-Title': 'Cold Email Draft Generator'
      }
    };
    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          if (parsed.error) return reject(new Error(parsed.error.message || JSON.stringify(parsed.error)));
          resolve((parsed.choices?.[0]?.message?.content || '').trim());
        } catch (e) {
          reject(new Error('Failed to parse OpenRouter response: ' + data.slice(0, 200)));
        }
      });
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

// ─────────────────────────────────────────
// 1. Create Draft Campaign
// POST /api/campaigns
// ─────────────────────────────────────────
app.post('/api/campaigns', (req, res) => {
  const { title, accounts, leads, template, valueProp, senderName, draftMode = true } = req.body;

  if (!leads || !Array.isArray(leads) || leads.length === 0) {
    return res.status(400).json({ error: 'Leads array is required' });
  }

  if (accounts && Array.isArray(accounts)) {
    accounts.forEach(acc => DB.upsertAccount(acc));
  }

  const seenEmails = new Set();
  const uniqueLeads = [];
  leads.forEach(l => {
    const em = (l.email || '').trim().toLowerCase();
    if (em && seenEmails.has(em)) return;
    if (em) seenEmails.add(em);
    uniqueLeads.push(l);
  });

  const campaignId = 'camp_' + Date.now();
  const status = draftMode ? 'draft' : 'running';

  DB.createCampaign({
    id: campaignId,
    title: title || `Cold Email Campaign - ${new Date().toLocaleDateString()}`,
    status,
    template: template || {},
    valueProp: valueProp || '',
    senderName: senderName || '',
    leads: uniqueLeads
  });

  return res.status(201).json({ success: true, campaignId, status, message: 'Campaign stored.' });
});

// ─────────────────────────────────────────
// 2. Save Drafts to IMAP
// POST /api/campaigns/:id/save-drafts
// ─────────────────────────────────────────
app.post('/api/campaigns/:id/save-drafts', async (req, res) => {
  const { id } = req.params;
  const {
    force = false,
    imapCredentials = [],
    twoDraftsPerLead = false,
    secondTemplate = null,
    enableTracking = false,
    trackingBaseUrl = '',
    skipExistingDrafts = false,
    template = null,
    valueProp = undefined,
    senderName = undefined
  } = req.body;
  const resolvedBaseUrl = (trackingBaseUrl || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');

  let campaign = DB.getCampaign(id);
  if (!campaign) return res.status(404).json({ error: 'Campaign not found' });
  if (template && (template.subject || template.body)) {
    DB.updateCampaignTemplate(id, { template, valueProp, senderName });
    campaign = DB.getCampaign(id);
  }
  if (campaign.status !== 'draft' && !force) return res.status(400).json({ error: `Campaign status is ${campaign.status}` });
  if (campaign.draft_breakdown && campaign.draft_breakdown.length > 0 && !force) {
    return res.json({ success: true, message: 'Drafts already generated', summary: campaign.draft_breakdown });
  }

  let accounts = imapCredentials.length > 0 ? imapCredentials : DB.getAllAccounts();
  if (!accounts || accounts.length === 0) return res.status(400).json({ error: 'No IMAP accounts configured.' });

  accounts.forEach(acc => DB.upsertAccount(acc));

  const summary = [];
  const warnings = [];
  const batchDrafts = [];

  const accountLeadMap = new Map();
  accounts.forEach(acc => {
    const accId = DB.upsertAccount(acc);
    accountLeadMap.set(accId, { account: acc, accountId: accId, leads: [] });
  });

  const accList = Array.from(accountLeadMap.keys());
  campaign.leads.forEach((lead, i) => {
    accountLeadMap.get(accList[i % accList.length]).leads.push(lead);
  });

  const saveResult = await executeSaveDraftsParallel({
    id,
    campaign,
    accountLeadMap,
    twoDraftsPerLead,
    secondTemplate,
    enableTracking,
    resolvedBaseUrl,
    skipExistingDrafts: !!skipExistingDrafts
  });

  return res.json({
    success: true,
    message: `Generated ${saveResult.summary.reduce((a, b) => a + b.draftsAdded, 0)} drafts.`,
    summary: saveResult.summary,
    latestBatch: saveResult.latestBatch,
    warnings: saveResult.warnings.length > 0 ? saveResult.warnings : undefined
  });
});

const saveDraftsJobs = new Map();

async function collectExistingTodayDraftsMap(accountLeadMap) {
  const existingMap = new Map(); // toEmailLower -> { accountEmail, toEmail, subject, messageId }
  await Promise.all(Array.from(accountLeadMap.values()).map(async ({ account }) => {
    const user = (account.user || account.email || '').trim();
    const pass = account.password || account.appPassword;
    const host = account.host || 'imap.gmail.com';
    const port = account.port || 993;
    if (!user || !pass) return;

    const client = new ImapFlow({
      host, port, secure: true, auth: { user, pass }, logger: false,
      connectionTimeout: 20000, greetingTimeout: 20000, socketTimeout: 30000
    });
    try {
      await client.connect();
      const draftsFolder = await detectDraftsMailbox(client);
      await client.mailboxOpen(draftsFolder, { readOnly: true });
      let uids = [];
      try {
        uids = await client.search({ since: new Date(Date.now() - 2 * 86400000) }, { uid: true });
      } catch {
        uids = await client.search({ all: true }, { uid: true });
      }
      uids.sort((a, b) => a - b);
      const slice = uids.slice(-500);
      if (slice.length > 0) {
        for await (const msg of client.fetch(slice.join(','), { envelope: true, internalDate: true, uid: true }, { uid: true })) {
          if (!msg?.envelope) continue;
          const internalIso = msg.internalDate && !Number.isNaN(new Date(msg.internalDate).getTime())
            ? new Date(msg.internalDate).toISOString()
            : null;
          const envIso = msg.envelope.date && !Number.isNaN(new Date(msg.envelope.date).getTime())
            ? new Date(msg.envelope.date).toISOString()
            : null;
          if (!isSameUtcOrLocalDay(internalIso) && !isSameUtcOrLocalDay(envIso)) continue;
          const toList = (msg.envelope.to || []).map(t => (t.address || '').trim().toLowerCase()).filter(Boolean);
          for (const addr of toList) {
            if (!existingMap.has(addr)) {
              existingMap.set(addr, {
                accountEmail: user,
                toEmail: addr,
                subject: msg.envelope.subject || '',
                messageId: msg.envelope.messageId || null
              });
            }
          }
        }
      }
      await client.logout();
    } catch {
      try { await client.logout(); } catch {}
    }
  }));
  return existingMap;
}

async function executeSaveDraftsParallel({
  id,
  campaign,
  accountLeadMap,
  twoDraftsPerLead,
  secondTemplate,
  enableTracking,
  resolvedBaseUrl,
  skipExistingDrafts = false,
  job = null
}) {
  const summary = [];
  const warnings = [];
  const batchDrafts = [];
  const existingTodayMap = skipExistingDrafts ? await collectExistingTodayDraftsMap(accountLeadMap) : new Map();

  await Promise.all(Array.from(accountLeadMap.entries()).map(async ([accId, { account, leads }]) => {
    if (leads.length === 0) return;
    const user = account.user || account.email;
    const pass = account.password || account.appPassword;
    const host = account.host || 'imap.gmail.com';
    const port = account.port || 993;

    if (!pass) {
      warnings.push(`${user} skipped: no password.`);
      summary.push({ accountId: accId, email: user, draftsAdded: 0, status: 'failed_missing_password' });
      if (job) job.processedLeads += leads.length;
      return;
    }

    let client = null;
    let draftsFolder = null;
    let draftsAdded = 0;

    const connectImap = async () => {
      if (client && client.usable) return;
      if (client) {
        try { await client.logout(); } catch {}
      }
      client = new ImapFlow({
        host,
        port,
        secure: true,
        auth: { user, pass },
        logger: false,
        connectionTimeout: 20000,
        greetingTimeout: 20000,
        socketTimeout: 30000
      });
      await client.connect();
      draftsFolder = await detectDraftsMailbox(client);
    };

    const appendWithRetry = async (rawMime) => {
      try {
        await connectImap();
        await client.append(draftsFolder, rawMime, ['\\Draft']);
      } catch (err) {
        try { if (client) await client.logout(); } catch {}
        client = null;
        await connectImap();
        await client.append(draftsFolder, rawMime, ['\\Draft']);
      }
    };

    try {
      await connectImap();

      for (const lead of leads) {
        try {
          const toEmail = Array.isArray(lead.emails) && lead.emails.length > 0
            ? lead.emails.join(', ')
            : (lead.email || '');

          if (skipExistingDrafts && existingTodayMap.size > 0) {
            const candidateAddrs = toEmail.split(/[,;]+/).map(e => e.trim().toLowerCase()).filter(Boolean);
            const matchedExisting = candidateAddrs.map(a => existingTodayMap.get(a)).find(Boolean);
            if (matchedExisting) {
              batchDrafts.push(matchedExisting);
              if (job) job.skippedCount = (job.skippedCount || 0) + 1;
              if (job) {
                job.processedLeads++;
                job.draftsAddedTotal = batchDrafts.length;
              }
              continue;
            }
          }

          const ctx = {
            first_name: lead.first_name || lead.firstName || 'there',
            company_name: lead.company_name || lead.company || 'your team',
            email: toEmail,
            trigger: lead.trigger_note || lead.trigger || 'doing great work',
            value_prop: campaign.value_prop || '',
            sender_name: campaign.sender_name || account.senderName || user
          };

          const rawSubject = campaign.template?.subject || 'Quick idea for {{company_name}}';
          const rawBody = campaign.template?.body || 'Hi {{first_name}},\n\nNoticed {{company_name}} has been {{trigger}}.\n\n{{value_prop}}\n\nBest,\n{{sender_name}}';

          const subject = fillTemplateVars(rawSubject, ctx);
          const body = fillTemplateVars(rawBody, ctx);
          const fromName = campaign.sender_name || user.split('@')[0];
          const domain = (user.split('@')[1] || 'localhost').trim();
          const uniqueToken = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
          const msgId1 = `<draft1-${uniqueToken}@${domain}>`;

          let bodyHtml1;
          if (enableTracking) {
            const tid1 = `trk_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
            DB.saveTrackingRecord({
              id: tid1,
              campaignId: id,
              leadEmail: toEmail,
              leadName: ctx.first_name,
              companyName: ctx.company_name,
              accountEmail: user,
              subject,
              draftNumber: 1,
              messageId: msgId1
            });
            bodyHtml1 = buildTrackedHtml(body, `${resolvedBaseUrl}/api/track/open/${tid1}.png`);
          }

          const rawMime1 = await buildRfc822Message({
            fromName,
            fromEmail: user, toEmail, subject,
            bodyText: body,
            bodyHtml: bodyHtml1,
            messageId: msgId1
          });

          await appendWithRetry(rawMime1);
          draftsAdded++;
          batchDrafts.push({ accountEmail: user, toEmail, subject, messageId: msgId1 });

          if (twoDraftsPerLead && secondTemplate && secondTemplate.body && secondTemplate.body.trim()) {
            const customSubj2 = secondTemplate.subject ? fillTemplateVars(secondTemplate.subject, ctx).trim() : '';
            const subject2 = customSubj2 || (subject.toLowerCase().startsWith('re:') ? subject : `Re: ${subject}`);
            const body2 = fillTemplateVars(secondTemplate.body, ctx);
            const msgId2 = `<draft2-${uniqueToken}@${domain}>`;

            let bodyHtml2;
            if (enableTracking) {
              const tid2 = `trk_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
              DB.saveTrackingRecord({
                id: tid2,
                campaignId: id,
                leadEmail: toEmail,
                leadName: ctx.first_name,
                companyName: ctx.company_name,
                accountEmail: user,
                subject: subject2,
                draftNumber: 2,
                messageId: msgId2
              });
              bodyHtml2 = buildTrackedHtml(body2, `${resolvedBaseUrl}/api/track/open/${tid2}.png`);
            }

            const rawMime2 = await buildRfc822Message({
              fromName,
              fromEmail: user, toEmail, subject: subject2,
              bodyText: body2,
              bodyHtml: bodyHtml2,
              messageId: msgId2,
              inReplyTo: msgId1,
              references: msgId1
            });

            await appendWithRetry(rawMime2);
            draftsAdded++;
            batchDrafts.push({ accountEmail: user, toEmail, subject: subject2, messageId: msgId2 });
          }

          DB.updateLeadDraftAccount(lead.id, accId);
        } catch (leadErr) {
          warnings.push(`${user} (${lead.email || lead.id}): ${leadErr.message}`);
        }
        if (job) {
          job.processedLeads++;
          job.draftsAddedTotal = batchDrafts.length;
        }
      }

      try { await client.logout(); } catch {}
      summary.push({
        accountId: accId,
        email: user,
        draftsAdded,
        draftsFolder,
        status: draftsAdded > 0 ? 'success' : 'failed'
      });
    } catch (err) {
      try { if (client) await client.logout(); } catch {}
      warnings.push(`${user}: ${err.message}`);
      summary.push({ accountId: accId, email: user, draftsAdded, status: 'failed', error: err.message });
      if (job) job.processedLeads += leads.length;
    }
  }));

  DB.updateCampaignDraftBreakdown(id, summary);
  const successAccounts = Array.from(new Set([
    ...summary.filter(s => s.status === 'success').map(s => s.email),
    ...batchDrafts.map(d => d.accountEmail).filter(Boolean)
  ]));
  if (batchDrafts.length > 0) {
    DB.saveCampaignDraftsManifest(id, { accounts: successAccounts, drafts: batchDrafts });
  }
  const latestBatch = batchDrafts.length > 0
    ? DB.saveLatestDraftBatch({
        campaignId: id,
        title: campaign.title,
        accounts: successAccounts,
        drafts: batchDrafts
      })
    : null;

  return { summary, latestBatch, warnings };
}

// Background save-drafts endpoints (avoids Nginx 60s 504 timeouts on large lead lists)
app.post('/api/campaigns/:id/start-save-drafts', async (req, res) => {
  const { id } = req.params;
  const {
    force = false,
    imapCredentials = [],
    twoDraftsPerLead = false,
    secondTemplate = null,
    enableTracking = false,
    trackingBaseUrl = '',
    skipExistingDrafts = false,
    template = null,
    valueProp = undefined,
    senderName = undefined
  } = req.body || {};
  const resolvedBaseUrl = (trackingBaseUrl || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');

  let campaign = DB.getCampaign(id);
  if (!campaign) return res.status(404).json({ error: 'Campaign not found' });
  if (template && (template.subject || template.body)) {
    DB.updateCampaignTemplate(id, { template, valueProp, senderName });
    campaign = DB.getCampaign(id);
  }
  if (campaign.status !== 'draft' && !force) {
    return res.status(400).json({ error: `Campaign status is ${campaign.status}` });
  }

  let accounts = imapCredentials.length > 0 ? imapCredentials : DB.getAllAccounts();
  if (!accounts || accounts.length === 0) {
    return res.status(400).json({ error: 'No IMAP accounts configured.' });
  }

  const accountLeadMap = new Map();
  accounts.forEach(acc => {
    const accId = DB.upsertAccount(acc);
    accountLeadMap.set(accId, { account: acc, accountId: accId, leads: [] });
  });

  const accList = Array.from(accountLeadMap.keys());
  campaign.leads.forEach((lead, i) => {
    accountLeadMap.get(accList[i % accList.length]).leads.push(lead);
  });

  const job = {
    campaignId: id,
    status: 'running',
    totalLeads: campaign.leads.length,
    processedLeads: 0,
    draftsAddedTotal: 0,
    summary: [],
    latestBatch: null,
    warnings: [],
    error: null
  };
  saveDraftsJobs.set(id, job);

  setImmediate(async () => {
    try {
      const result = await executeSaveDraftsParallel({
        id,
        campaign,
        accountLeadMap,
        twoDraftsPerLead,
        secondTemplate,
        enableTracking,
        resolvedBaseUrl,
        skipExistingDrafts: !!skipExistingDrafts,
        job
      });
      job.summary = result.summary;
      job.latestBatch = result.latestBatch;
      job.warnings = result.warnings;
      job.status = 'completed';
    } catch (err) {
      job.status = 'error';
      job.error = err.message;
    }
  });

  return res.json({ success: true, job });
});

app.get('/api/campaigns/:id/save-drafts-status', (req, res) => {
  const job = saveDraftsJobs.get(req.params.id);
  if (!job) return res.status(404).json({ success: false, error: 'Save-drafts job not found' });
  return res.json({ success: true, job });
});

// ─────────────────────────────────────────
// 3. Launch Campaign
// POST /api/campaigns/:id/launch-draft
// ─────────────────────────────────────────
app.post('/api/campaigns/:id/launch-draft', (req, res) => {
  const campaign = DB.markCampaignSent(req.params.id);
  if (!campaign) return res.status(404).json({ error: 'Campaign not found' });
  return res.json({
    success: true,
    campaign: {
      id: campaign.id,
      status: campaign.status,
      sent_at: campaign.sent_at,
      draft_breakdown: campaign.draft_breakdown
    }
  });
});

// ─────────────────────────────────────────
// 3b. Open Rate Tracking Pixel & Stats
// ─────────────────────────────────────────
app.get('/api/track/open/:trackingId', (req, res) => {
  const cleanId = (req.params.trackingId || '').replace(/\.png$/i, '');
  if (cleanId) {
    DB.recordOpenHit(cleanId, { userAgent: req.headers['user-agent'] || '' });
  }
  res.set({
    'Content-Type': 'image/png',
    'Content-Length': TRANSPARENT_PIXEL_PNG.length,
    'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
    'Pragma': 'no-cache',
    'Expires': '0'
  });
  return res.status(200).send(TRANSPARENT_PIXEL_PNG);
});

app.get('/api/tracking', (req, res) => {
  const campaignId = req.query.campaignId || null;
  const result = DB.getTrackingStats(campaignId);
  return res.json({ success: true, ...result });
});

// Anchor tracking records to actual IMAP Sent timestamps (only for the chosen campaign's accounts)
app.post('/api/tracking/sync-sent', async (req, res) => {
  const { campaignId = null, imapCredentials = [], maxEmailsPerAccount = 150 } = req.body || {};

  if (!campaignId) {
    return res.status(400).json({ error: 'Please select a specific campaign first.' });
  }

  const records = DB.getTrackingRecordsForSync(campaignId);
  if (!records || records.length === 0) {
    return res.json({ success: true, matchedCount: 0, accountsChecked: 0, ...DB.getTrackingStats(campaignId) });
  }

  let accounts = imapCredentials.length > 0 ? imapCredentials : DB.getAllAccounts();
  if (!accounts || accounts.length === 0) {
    return res.status(400).json({ error: 'No sender accounts configured.' });
  }

  const relevantEmails = new Set(records.map(r => (r.account_email || '').toLowerCase()).filter(Boolean));
  const camp = DB.getCampaign(campaignId);
  if (camp && Array.isArray(camp.draft_breakdown)) {
    camp.draft_breakdown.forEach(b => {
      if (b && b.email && b.status === 'success') relevantEmails.add(b.email.toLowerCase());
    });
  }
  const targetAccounts = accounts.filter(a => relevantEmails.has((a.user || a.email || '').toLowerCase()));
  if (targetAccounts.length === 0) {
    return res.json({ success: true, matchedCount: 0, accountsChecked: 0, ...DB.getTrackingStats(campaignId) });
  }

  const normalizeSubj = s => String(s || '').replace(/^(re|fwd):\s*/i, '').trim().toLowerCase();
  const earliestCreatedMs = records.reduce((min, r) => {
    const t = r.created_at ? new Date(r.created_at).getTime() : Date.now();
    return t < min ? t : min;
  }, Date.now());
  const sinceDate = new Date(earliestCreatedMs - 86400000);

  let matchedCount = 0;
  let accountsChecked = 0;
  const warnings = [];

  for (const account of targetAccounts) {
    const user = (account.user || account.email || '').trim();
    const pass = account.password || account.appPassword;
    const host = account.host || 'imap.gmail.com';
    const port = account.port || 993;
    if (!pass) {
      warnings.push(`${user}: No app password — skipped.`);
      continue;
    }

    const accRecords = records.filter(r => (r.account_email || '').toLowerCase() === user.toLowerCase());
    const client = new ImapFlow({ host, port, secure: true, auth: { user, pass }, logger: false });

    try {
      await client.connect();
      accountsChecked++;
      const sentFolder = await detectSentMailbox(client);
      await client.mailboxOpen(sentFolder, { readOnly: true });

      let uids;
      try {
        uids = await client.search({ since: sinceDate });
      } catch {
        uids = await client.search({ all: true });
      }

      const limited = uids.slice(-maxEmailsPerAccount);
      for (const uid of limited) {
        try {
          const msg = await client.fetchOne(uid, { envelope: true });
          if (!msg?.envelope?.date) continue;

          const sentDate = new Date(msg.envelope.date);
          const sentMs = sentDate.getTime();
          const envMsgId = msg.envelope.messageId || '';
          const envSubjNorm = normalizeSubj(msg.envelope.subject);
          const toAddresses = (msg.envelope.to || []).map(t => (t.address || '').toLowerCase()).filter(Boolean);
          if (toAddresses.length === 0) continue;

          // Match by exact Message-ID first, then by recipient + subject, then draft #1 fallback
          let match = envMsgId ? accRecords.find(r => r.message_id && r.message_id === envMsgId) : null;
          if (!match) {
            match = accRecords.find(r => {
              const leadEmail = (r.lead_email || '').toLowerCase();
              const createdMs = r.created_at ? new Date(r.created_at).getTime() : 0;
              return toAddresses.includes(leadEmail) &&
                sentMs >= createdMs - 60000 &&
                normalizeSubj(r.subject) === envSubjNorm;
            });
          }
          if (!match) {
            match = accRecords.find(r => {
              const leadEmail = (r.lead_email || '').toLowerCase();
              const createdMs = r.created_at ? new Date(r.created_at).getTime() : 0;
              return !r.actual_sent_at &&
                (r.draft_number || 1) === 1 &&
                toAddresses.includes(leadEmail) &&
                sentMs >= createdMs - 60000;
            });
          }

          if (match) {
            DB.anchorTrackingSentTime(match.id, sentDate.toISOString(), envMsgId || null);
            match.actual_sent_at = sentDate.toISOString();
            matchedCount++;
          }
        } catch {
          // skip single message fetch errors
        }
      }

      await client.logout();
    } catch (err) {
      warnings.push(`${user}: ${err.message}`);
    }
  }

  return res.json({
    success: true,
    matchedCount,
    accountsChecked,
    warnings,
    ...DB.getTrackingStats(campaignId)
  });
});

// ─────────────────────────────────────────
// 4. List & Get Campaigns
// ─────────────────────────────────────────
app.get('/api/campaigns', (req, res) => {
  return res.json({ success: true, campaigns: DB.getAllCampaignsSummary() });
});

app.get('/api/campaigns/:id', (req, res) => {
  const campaign = DB.getCampaign(req.params.id);
  if (!campaign) return res.status(404).json({ error: 'Campaign not found' });
  return res.json({ success: true, campaign });
});

// ─────────────────────────────────────────
// 5. AI Follow-Up Engine — 3-Step Sequence
// POST /api/followups/scan
//
// Step 1 → 1 day  after original cold email sent
// Step 2 → 3 days after step 1 drafted
// Step 3 → 5 days after step 2 drafted
// ─────────────────────────────────────────
app.post('/api/followups/scan', async (req, res) => {
  const { imapCredentials = [], maxEmailsPerAccount = 50, openRouterApiKey } = req.body;

  if (!openRouterApiKey) return res.status(400).json({ error: 'OpenRouter API key is required.' });

  // days to wait since the PREVIOUS event before triggering each step
  const STEP_DELAYS = { 1: 1, 2: 3, 3: 5 };
  const MAX_STEPS = 3;

  let accounts = imapCredentials.length > 0 ? imapCredentials : DB.getAllAccounts();
  if (!accounts || accounts.length === 0) return res.status(400).json({ error: 'No sender accounts configured.' });

  const now = new Date();
  const daysSince = d => d ? (now - new Date(d)) / 86400000 : 0;

  const stepPrompts = {
    1: (subject, body) =>
      `You are an expert cold email copywriter. Write a short, casual FIRST follow-up (under 60 words) to a cold email that received no reply. Be friendly and brief — just checking in. Output ONLY the email body, no subject line.\n\nOriginal subject: ${subject}\nOriginal body excerpt: ${body || '(unavailable)'}`,

    2: (subject) =>
      `Write a SECOND follow-up email (under 70 words) for a cold email that still has no reply. Add a short, compelling value point. Be conversational, not pushy. Output ONLY the email body, no subject line.\n\nOriginal subject: ${subject}`,

    3: (subject) =>
      `Write a SHORT, polite "final attempt" breakup email (under 50 words). This is the last follow-up in the sequence. Leave the door open. No hard sell. Output ONLY the email body, no subject line.\n\nOriginal subject: ${subject}`
  };

  const stepSubject = {
    1: s => `Re: ${s}`,
    2: s => `Re: ${s}`,
    3: s => `[Last note] ${s}`
  };

  const results = [];

  for (const account of accounts) {
    const user = account.user || account.email;
    const pass = account.password || account.appPassword;
    const host = account.host || 'imap.gmail.com';
    const port = account.port || 993;

    const ar = { email: user, emailsScanned: 0, coldEmailsFound: 0, step1Drafted: 0, step2Drafted: 0, step3Drafted: 0, skipped: 0, errors: [] };

    if (!pass) { ar.errors.push('No app password — skipped.'); results.push(ar); continue; }

    const client = new ImapFlow({ host, port, secure: true, auth: { user, pass }, logger: false });

    try {
      await client.connect();
      const sentFolder  = await detectSentMailbox(client);
      const draftsFolder = await detectDraftsMailbox(client);

      await client.mailboxOpen(sentFolder, { readOnly: true });

      let uids;
      try {
        uids = await client.search({ since: new Date(Date.now() - 30 * 86400000) });
      } catch {
        uids = await client.search({ all: true });
      }

      const limited = uids.slice(-maxEmailsPerAccount);
      ar.emailsScanned = limited.length;

      for (const uid of limited) {
        try {
          const msg = await client.fetchOne(uid, { envelope: true });
          if (!msg?.envelope) continue;

          const { envelope } = msg;
          const sentDate  = envelope.date ? new Date(envelope.date) : null;
          const toEmail   = envelope.to?.[0]?.address || '';
          const subject   = envelope.subject || '';
          const messageId = envelope.messageId || String(uid);

          // Determine current follow-up step for this email
          const fuState    = DB.getFollowupState(user, messageId);
          const currentStep = fuState ? fuState.step : 0;

          if (currentStep >= MAX_STEPS) { ar.skipped++; continue; }

          const nextStep = currentStep + 1;

          // Check delay condition
          let ready = false;
          if (nextStep === 1) {
            ready = sentDate && daysSince(sentDate) >= STEP_DELAYS[1];
          } else {
            ready = fuState && daysSince(fuState.lastFollowupAt) >= STEP_DELAYS[nextStep];
          }

          if (!ready) { ar.skipped++; continue; }

          // Step 1 only: classify with AI to confirm it's a cold email
          let bodyText = '';
          if (nextStep === 1) {
            try {
              const bm = await client.fetchOne(uid, { bodyParts: ['1', 'TEXT'] });
              const parts = bm?.bodyParts;
              if (parts) {
                const part = parts.get('1') || parts.get('TEXT') || parts.values().next().value;
                if (part) bodyText = part.toString().slice(0, 1000);
              }
            } catch { /* body optional */ }

            let isCold = false;
            try {
              const resp = await callOpenRouter(openRouterApiKey, [{
                role: 'user',
                content: `Is this a cold outreach/prospecting email? Reply ONLY "YES" or "NO".\n\nSubject: ${subject}\nTo: ${toEmail}\nBody: ${bodyText || '(unavailable)'}`
              }]);
              isCold = resp.toUpperCase().startsWith('YES');
            } catch (e) {
              ar.errors.push(`AI classify uid ${uid}: ${e.message}`);
              continue;
            }

            if (!isCold) { ar.skipped++; continue; }
            ar.coldEmailsFound++;
          }

          // Generate follow-up body
          let followUpBody = '';
          try {
            followUpBody = await callOpenRouter(openRouterApiKey, [{
              role: 'user',
              content: stepPrompts[nextStep](subject, bodyText)
            }]);
          } catch (e) {
            ar.errors.push(`AI generate step ${nextStep} uid ${uid}: ${e.message}`);
            continue;
          }

          const followUpSubject = stepSubject[nextStep](subject);

          // Append to Drafts
          try {
            await client.mailboxOpen(draftsFolder);
            const rawMime = await buildRfc822Message({
              fromName: user.split('@')[0], fromEmail: user, toEmail,
              subject: followUpSubject,
              bodyText: followUpBody,
              bodyHtml: followUpBody.replace(/\n/g, '<br>'),
              inReplyTo: messageId, references: messageId
            });
            await client.append(draftsFolder, rawMime, ['\\Draft']);

            DB.saveFollowup({
              fromAccount: user, toEmail,
              originalSubject: subject, originalMessageId: messageId,
              followUpSubject, followUpBody, step: nextStep
            });

            if (nextStep === 1) ar.step1Drafted++;
            if (nextStep === 2) ar.step2Drafted++;
            if (nextStep === 3) ar.step3Drafted++;

            // Re-open Sent for next loop iteration
            await client.mailboxOpen(sentFolder, { readOnly: true });
          } catch (e) {
            ar.errors.push(`Append error step ${nextStep} uid ${uid}: ${e.message}`);
          }

        } catch (e) {
          ar.errors.push(`Msg error uid ${uid}: ${e.message}`);
        }
      }

      await client.logout();
    } catch (e) {
      ar.errors.push(`IMAP connect failed: ${e.message}`);
    }

    results.push(ar);
  }

  const totalScanned = results.reduce((a, r) => a + r.emailsScanned, 0);
  const totalCold    = results.reduce((a, r) => a + r.coldEmailsFound, 0);
  const totalStep1   = results.reduce((a, r) => a + r.step1Drafted, 0);
  const totalStep2   = results.reduce((a, r) => a + r.step2Drafted, 0);
  const totalStep3   = results.reduce((a, r) => a + r.step3Drafted, 0);

  return res.json({
    success: true,
    message: `Scanned ${totalScanned} emails. ${totalCold} cold found. Drafted: ${totalStep1}+${totalStep2}+${totalStep3} follow-ups (step 1+2+3).`,
    summary: { totalScanned, totalCold, totalDrafted: totalStep1 + totalStep2 + totalStep3, totalStep1, totalStep2, totalStep3 },
    sequence: { step1Days: 1, step2Days: 3, step3Days: 5 },
    accountResults: results
  });
});

// ─────────────────────────────────────────
// 6. Get All Follow-Ups
// GET /api/followups
// ─────────────────────────────────────────
app.get('/api/followups', (req, res) => {
  return res.json({ success: true, followups: DB.getAllFollowups() });
});

// ─────────────────────────────────────────
// 7. Drafts Sender (IMAP Drafts -> SMTP with Delay) & Daily Sent Log
// ─────────────────────────────────────────

function resolveSmtpConfig(account) {
  const user = (account.user || account.email || '').trim();
  const pass = account.password || account.appPassword || '';
  const imapHost = (account.host || '').toLowerCase();
  const domain = (user.split('@')[1] || '').toLowerCase();

  if (account.smtpHost) {
    const port = Number(account.smtpPort) || 465;
    return {
      host: account.smtpHost,
      port,
      secure: port === 465,
      auth: { user, pass }
    };
  }

  if (imapHost.includes('gmail') || domain === 'gmail.com' || domain === 'googlemail.com') {
    return { host: 'smtp.gmail.com', port: 465, secure: true, auth: { user, pass } };
  }
  if (imapHost.includes('yahoo') || domain.includes('yahoo.')) {
    return { host: 'smtp.mail.yahoo.com', port: 465, secure: true, auth: { user, pass } };
  }
  if (imapHost.includes('outlook') || imapHost.includes('office365') || domain.includes('outlook.') || domain.includes('hotmail.') || domain.includes('live.')) {
    return { host: 'smtp.office365.com', port: 587, secure: false, auth: { user, pass } };
  }

  const guessedHost = imapHost ? imapHost.replace(/^imap\./i, 'smtp.') : `smtp.${domain || 'gmail.com'}`;
  return { host: guessedHost, port: 465, secure: true, auth: { user, pass } };
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function buildLatestBatchMatcher(batch) {
  if (!batch || !Array.isArray(batch.drafts) || batch.drafts.length === 0) return null;
  const msgIds = new Set(batch.drafts.map(d => d.messageId).filter(Boolean));
  const fallbackKeys = new Set(
    batch.drafts.map(d => `${(d.accountEmail || '').toLowerCase()}|${(d.toEmail || '').toLowerCase()}|${d.subject || ''}`)
  );
  const allowedAccounts = new Set((batch.accounts || []).map(a => a.toLowerCase()));
  return {
    allowedAccounts,
    matches(accountEmail, msg) {
      const accLower = (accountEmail || '').toLowerCase();
      if (allowedAccounts.size > 0 && !allowedAccounts.has(accLower)) return false;
      const mid = msg?.envelope?.messageId;
      if (msgIds.size > 0) {
        return !!(mid && msgIds.has(mid));
      }
      const toStr = (msg?.envelope?.to || []).map(t => (t.address || '').toLowerCase()).filter(Boolean).join(', ');
      const subj = msg?.envelope?.subject || '';
      return fallbackKeys.has(`${accLower}|${toStr}|${subj}`);
    }
  };
}

function buildCampaignMatcher(campaignId) {
  const camp = DB.getCampaign(campaignId);
  if (!camp) return null;
  if (camp.drafts_manifest && Array.isArray(camp.drafts_manifest.drafts) && camp.drafts_manifest.drafts.length > 0) {
    return buildLatestBatchMatcher(camp.drafts_manifest);
  }
  const latest = DB.getLatestDraftBatch();
  if (latest && latest.campaignId === campaignId && Array.isArray(latest.drafts) && latest.drafts.length > 0) {
    return buildLatestBatchMatcher(latest);
  }
  // Fallback for older campaigns saved before drafts_manifest: match by accounts + lead emails
  const allowedAccounts = new Set(
    (camp.draft_breakdown || [])
      .filter(b => b && b.email && b.status === 'success')
      .map(b => b.email.toLowerCase())
  );
  const leadEmails = new Set();
  (camp.leads || []).forEach(l => {
    if (Array.isArray(l.emails)) {
      l.emails.forEach(e => leadEmails.add(String(e || '').trim().toLowerCase()));
    } else if (l.email) {
      String(l.email).split(/[,;]+/).forEach(e => {
        const cleaned = e.trim().toLowerCase();
        if (cleaned) leadEmails.add(cleaned);
      });
    }
  });
  return {
    allowedAccounts,
    matches(accountEmail, msg) {
      const accLower = (accountEmail || '').toLowerCase();
      if (allowedAccounts.size > 0 && !allowedAccounts.has(accLower)) return false;
      if (leadEmails.size === 0) return true;
      const toList = (msg?.envelope?.to || []).map(t => (t.address || '').toLowerCase()).filter(Boolean);
      return toList.some(addr => leadEmails.has(addr));
    }
  };
}

app.get('/api/drafts/latest-batch', (req, res) => {
  return res.json({ success: true, batch: DB.getLatestDraftBatch() });
});

// List drafts currently in IMAP Drafts folders for selected accounts
app.post('/api/drafts/list', async (req, res) => {
  const { imapCredentials = [], limitPerAccount = 500, onlyToday = false, latestBatchOnly = false, campaignId = null } = req.body || {};
  let accounts = imapCredentials.length > 0 ? imapCredentials : DB.getAllAccounts();
  if (!accounts || accounts.length === 0) {
    return res.status(400).json({ error: 'No sender accounts selected or configured.' });
  }

  const batchMatcher = campaignId
    ? buildCampaignMatcher(campaignId)
    : (latestBatchOnly ? buildLatestBatchMatcher(DB.getLatestDraftBatch()) : null);
  if (batchMatcher && batchMatcher.allowedAccounts.size > 0) {
    const filteredAccs = accounts.filter(a => batchMatcher.allowedAccounts.has((a.user || a.email || '').trim().toLowerCase()));
    if (filteredAccs.length > 0) accounts = filteredAccs;
  }

  const results = await Promise.all(accounts.map(async (account) => {
    const user = (account.user || account.email || '').trim();
    const pass = account.password || account.appPassword;
    const host = account.host || 'imap.gmail.com';
    const port = account.port || 993;

    if (!user || !pass) {
      return { email: user || '(unknown)', drafts: [], error: 'Missing email or app password.' };
    }

    const client = new ImapFlow({ host, port, secure: true, auth: { user, pass }, logger: false });
    try {
      await client.connect();
      const draftsFolder = await detectDraftsMailbox(client);
      await client.mailboxOpen(draftsFolder, { readOnly: true });

      let uids = [];
      if (onlyToday) {
        try {
          uids = await client.search({ since: new Date(Date.now() - 2 * 86400000) }, { uid: true });
        } catch {
          uids = await client.search({ all: true }, { uid: true });
        }
      } else {
        uids = await client.search({ all: true }, { uid: true });
      }
      uids.sort((a, b) => a - b);
      const slice = uids.slice(-limitPerAccount);
      const drafts = [];
      let newestDate = null;

      if (slice.length > 0) {
        for await (const msg of client.fetch(slice.join(','), { envelope: true, internalDate: true, uid: true }, { uid: true })) {
          try {
            if (!msg || !msg.envelope) continue;
            const toList = (msg.envelope.to || []).map(t => t.address).filter(Boolean);
            const internalIso = msg.internalDate && !Number.isNaN(new Date(msg.internalDate).getTime())
              ? new Date(msg.internalDate).toISOString()
              : null;
            const envIso = msg.envelope.date && !Number.isNaN(new Date(msg.envelope.date).getTime())
              ? new Date(msg.envelope.date).toISOString()
              : null;
            const iso = internalIso || envIso;
            if (iso && (!newestDate || new Date(iso) > new Date(newestDate))) {
              newestDate = iso;
            }
            if (onlyToday && !isSameUtcOrLocalDay(internalIso) && !isSameUtcOrLocalDay(envIso)) continue;
            if (batchMatcher && !batchMatcher.matches(user, msg)) continue;

            drafts.push({
              uid: msg.uid,
              accountEmail: user,
              to: toList.join(', '),
              subject: msg.envelope.subject || '(No Subject)',
              date: iso,
              messageId: msg.envelope.messageId || null
            });
          } catch {
            // skip unreadable draft
          }
        }
      }

      await client.logout();
      drafts.sort((a, b) => b.uid - a.uid);
      return { email: user, draftsFolder, totalInFolder: uids.length, newestDate, drafts, error: null };
    } catch (err) {
      try { await client.logout(); } catch {}
      return { email: user, drafts: [], error: err.message };
    }
  }));

  return res.json({ success: true, accounts: results });
});

// Rewrite Message-ID and Date in RFC 822 headers so Gmail treats the sent message
// as distinct from the Draft (preventing draft deletion from removing the Sent copy).
function prepareRawForSend(rawBuffer, userEmail) {
  const rawStr = Buffer.isBuffer(rawBuffer) ? rawBuffer.toString('utf8') : String(rawBuffer);
  const sepMatch = rawStr.match(/\r?\n\r?\n/);
  const sepIdx = sepMatch ? sepMatch.index : -1;
  const eol = rawStr.includes('\r\n') ? '\r\n' : '\n';

  const headerPart = sepIdx >= 0 ? rawStr.slice(0, sepIdx) : rawStr;
  const bodyPart = sepIdx >= 0 ? rawStr.slice(sepIdx) : '';

  const domain = (userEmail.split('@')[1] || 'gmail.com').trim();
  const freshMsgId = `<sent-${Date.now()}-${Math.random().toString(36).slice(2, 10)}@${domain}>`;
  const freshDate = new Date().toUTCString();

  // Remove existing Message-ID and Date headers (including folded lines)
  const lines = headerPart.split(/\r?\n/);
  const filtered = [];
  let skipFolded = false;
  for (const line of lines) {
    if (/^[ \t]/.test(line) && skipFolded) {
      continue;
    }
    skipFolded = false;
    if (/^(message-id|date):/i.test(line)) {
      skipFolded = true;
      continue;
    }
    filtered.push(line);
  }

  filtered.push(`Date: ${freshDate}`);
  filtered.push(`Message-ID: ${freshMsgId}`);

  return {
    raw: Buffer.from(filtered.join(eol) + bodyPart, 'utf8'),
    messageId: freshMsgId
  };
}

// Send a single draft by IMAP UID via SMTP, delete from Drafts, and log to sent_emails
async function sendSingleImapDraft(account, uid, deleteAfterSend = true) {
  const user = (account.user || account.email || '').trim();
  const pass = account.password || account.appPassword;
  const host = account.host || 'imap.gmail.com';
  const port = account.port || 993;

  if (!user || !pass) {
    throw new Error(`Missing email or app password for ${user || 'account'}.`);
  }

  const client = new ImapFlow({ host, port, secure: true, auth: { user, pass }, logger: false });
  let toAddresses = [];
  let subject = '(No Subject)';
  let rawSource = null;

  try {
    await client.connect();
    const draftsFolder = await detectDraftsMailbox(client);
    await client.mailboxOpen(draftsFolder, { readOnly: !deleteAfterSend });

    const msg = await client.fetchOne(String(uid), { source: true, envelope: true }, { uid: true });
    if (!msg || !msg.source) {
      throw new Error(`Draft UID ${uid} not found in ${draftsFolder}.`);
    }

    rawSource = msg.source;
    toAddresses = (msg.envelope?.to || []).map(t => t.address).filter(Boolean);
    subject = msg.envelope?.subject || '(No Subject)';

    if (toAddresses.length === 0) {
      throw new Error(`Draft "${subject}" has no recipient (To) address.`);
    }

    const { raw: preparedRaw, messageId: freshMsgId } = prepareRawForSend(rawSource, user);
    const smtpConfig = resolveSmtpConfig(account);
    const transporter = nodemailer.createTransport(smtpConfig);
    const info = await transporter.sendMail({
      envelope: { from: user, to: toAddresses },
      raw: preparedRaw
    });

    // Non-Gmail SMTP servers may not auto-save to Sent; append if not Gmail
    if (!smtpConfig.host.includes('gmail.com')) {
      try {
        const sentFolder = await detectSentMailbox(client);
        await client.append(sentFolder, preparedRaw, ['\\Seen']);
      } catch (appendErr) {
        console.warn(`Could not append to Sent folder for ${user}:`, appendErr.message);
      }
    }

    if (deleteAfterSend) {
      try {
        await client.mailboxOpen(draftsFolder, { readOnly: false });
        await client.messageDelete(String(uid), { uid: true });
      } catch (delErr) {
        console.warn(`Could not delete draft UID ${uid} after send:`, delErr.message);
      }
    }

    await client.logout();

    const { record } = DB.recordSentEmail({
      accountEmail: user,
      toEmail: toAddresses.join(', '),
      subject,
      messageId: info.messageId || freshMsgId,
      sentAt: new Date().toISOString(),
      source: 'draft_send'
    });

    return record;
  } catch (err) {
    try { await client.logout(); } catch {}
    throw err;
  }
}

// ── Background Draft Send Job (continues on VPS even if browser closes) ──
const draftSendJob = {
  id: null,
  status: 'idle', // idle | running | stopping | completed | stopped | error
  startedAt: null,
  finishedAt: null,
  delayMs: 2000,
  onlyToday: true,
  deleteAfterSend: true,
  total: 0,
  processed: 0,
  sentCount: 0,
  failedCount: 0,
  currentAccount: null,
  currentTo: null,
  currentSubject: null,
  statusText: 'Idle',
  items: []
};

function getPublicJobStatus() {
  return {
    id: draftSendJob.id,
    status: draftSendJob.status,
    startedAt: draftSendJob.startedAt,
    finishedAt: draftSendJob.finishedAt,
    delayMs: draftSendJob.delayMs,
    onlyToday: draftSendJob.onlyToday,
    deleteAfterSend: draftSendJob.deleteAfterSend,
    total: draftSendJob.total,
    processed: draftSendJob.processed,
    sentCount: draftSendJob.sentCount,
    failedCount: draftSendJob.failedCount,
    currentAccount: draftSendJob.currentAccount,
    currentTo: draftSendJob.currentTo,
    currentSubject: draftSendJob.currentSubject,
    statusText: draftSendJob.statusText,
    items: draftSendJob.items.map(it => ({
      accountEmail: it.accountEmail,
      uid: it.uid,
      to: it.to,
      subject: it.subject,
      date: it.date || null,
      status: it.status,
      error: it.error || null
    }))
  };
}

function toDubaiDay(dateInput) {
  if (!dateInput) return null;
  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dubai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(d);
}

function isSameUtcOrLocalDay(isoStr) {
  const dDay = toDubaiDay(isoStr);
  if (!dDay) return false;
  return dDay === toDubaiDay(new Date());
}

async function runDraftSendJob(accountMap, delayMs, deleteAfterSend) {
  try {
    // Group items by account so all selected accounts send in parallel,
    // while each account respects delayMs (2s) between its own sends.
    const byAccount = new Map();
    for (const item of draftSendJob.items) {
      const key = (item.accountEmail || '').toLowerCase();
      if (!byAccount.has(key)) byAccount.set(key, []);
      byAccount.get(key).push(item);
    }

    const totalAccounts = byAccount.size;
    draftSendJob.statusText = `Sending in parallel across ${totalAccounts} account(s) (${(delayMs / 1000).toFixed(1)}s delay per account)...`;

    await Promise.all(Array.from(byAccount.entries()).map(async ([accKey, accItems]) => {
      const account = accountMap.get(accKey);
      if (!account) {
        accItems.forEach(item => {
          item.status = 'failed';
          item.error = `Credentials missing for ${item.accountEmail}`;
          draftSendJob.failedCount++;
          draftSendJob.processed++;
        });
        return;
      }

      const user = (account.user || account.email || '').trim();
      const pass = account.password || account.appPassword;
      const host = account.host || 'imap.gmail.com';
      const port = account.port || 993;
      const smtpBase = resolveSmtpConfig(account);

      let client = null;
      let draftsFolder = null;
      let sentFolder = null;
      let transporter = nodemailer.createTransport({
        ...smtpBase,
        pool: true,
        maxConnections: 1,
        maxMessages: 200,
        connectionTimeout: 20000,
        greetingTimeout: 20000,
        socketTimeout: 30000
      });

      const ensureConnected = async () => {
        if (client && client.usable) return;
        if (client) {
          try { await client.logout(); } catch {}
        }
        client = new ImapFlow({
          host,
          port,
          secure: true,
          auth: { user, pass },
          logger: false,
          connectionTimeout: 20000,
          greetingTimeout: 20000,
          socketTimeout: 30000
        });
        await client.connect();
        draftsFolder = await detectDraftsMailbox(client);
        if (!smtpBase.host.includes('gmail.com')) {
          sentFolder = await detectSentMailbox(client);
        }
        await client.mailboxOpen(draftsFolder, { readOnly: !deleteAfterSend });
      };

      const sendItemWithConn = async (item) => {
        await ensureConnected();
        const msg = await client.fetchOne(String(item.uid), { source: true, envelope: true }, { uid: true });
        if (!msg || !msg.source) {
          throw new Error(`Draft UID ${item.uid} not found in ${draftsFolder}.`);
        }
        const toAddresses = (msg.envelope?.to || []).map(t => t.address).filter(Boolean);
        const subject = msg.envelope?.subject || item.subject || '(No Subject)';
        if (toAddresses.length === 0) {
          throw new Error(`Draft "${subject}" has no recipient (To) address.`);
        }

        const { raw: preparedRaw, messageId: freshMsgId } = prepareRawForSend(msg.source, user);
        const info = await transporter.sendMail({
          envelope: { from: user, to: toAddresses },
          raw: preparedRaw
        });

        if (!smtpBase.host.includes('gmail.com') && sentFolder) {
          try {
            await client.append(sentFolder, preparedRaw, ['\\Seen']);
          } catch {}
        }

        if (deleteAfterSend) {
          try {
            await client.messageDelete(String(item.uid), { uid: true });
          } catch (delErr) {
            console.warn(`Could not delete draft UID ${item.uid} after send:`, delErr.message);
          }
        }

        DB.recordSentEmail({
          accountEmail: user,
          toEmail: toAddresses.join(', '),
          subject,
          messageId: info.messageId || freshMsgId,
          sentAt: new Date().toISOString(),
          source: 'draft_send'
        });
      };

      try {
        for (let i = 0; i < accItems.length; i++) {
          if (draftSendJob.status === 'stopping') return;

          const item = accItems[i];
          item.status = 'sending';
          draftSendJob.currentAccount = item.accountEmail;
          draftSendJob.currentTo = item.to;
          draftSendJob.currentSubject = item.subject;
          draftSendJob.statusText = `Parallel (${totalAccounts} accs): ${draftSendJob.sentCount}/${draftSendJob.total} sent — sending ${item.accountEmail} → ${item.to}...`;

          try {
            await sendItemWithConn(item);
            item.status = 'sent';
            draftSendJob.sentCount++;
          } catch (err) {
            // Reset connections and retry once on transient socket/auth drops
            try { if (client) await client.logout(); } catch {}
            client = null;
            try {
              transporter.close();
              transporter = nodemailer.createTransport({
                ...smtpBase,
                pool: true,
                maxConnections: 1,
                maxMessages: 200,
                connectionTimeout: 20000,
                greetingTimeout: 20000,
                socketTimeout: 30000
              });
              await sendItemWithConn(item);
              item.status = 'sent';
              draftSendJob.sentCount++;
            } catch (retryErr) {
              item.status = 'failed';
              item.error = retryErr.message;
              draftSendJob.failedCount++;
            }
          }

          draftSendJob.processed++;

          if (i < accItems.length - 1 && draftSendJob.status !== 'stopping' && delayMs > 0) {
            draftSendJob.statusText = `Parallel (${totalAccounts} accs): ${draftSendJob.sentCount}/${draftSendJob.total} sent (${(delayMs / 1000).toFixed(1)}s delay per account)...`;
            await sleep(delayMs);
          }
        }
      } finally {
        try { if (client) await client.logout(); } catch {}
        try { transporter.close(); } catch {}
      }
    }));

    draftSendJob.status = draftSendJob.status === 'stopping' ? 'stopped' : 'completed';
    draftSendJob.finishedAt = new Date().toISOString();
    draftSendJob.statusText = draftSendJob.status === 'stopped'
      ? `Stopped by user (${draftSendJob.sentCount} sent).`
      : `Finished: ${draftSendJob.sentCount} sent${draftSendJob.failedCount ? `, ${draftSendJob.failedCount} failed` : ''}.`;
  } catch (err) {
    draftSendJob.status = 'error';
    draftSendJob.finishedAt = new Date().toISOString();
    draftSendJob.statusText = `Error: ${err.message}`;
  }
}

app.get('/api/drafts/job-status', (req, res) => {
  return res.json({ success: true, job: getPublicJobStatus() });
});

app.post('/api/drafts/stop-job', (req, res) => {
  if (draftSendJob.status === 'running') {
    draftSendJob.status = 'stopping';
    draftSendJob.statusText = 'Stopping after current email...';
  }
  return res.json({ success: true, job: getPublicJobStatus() });
});

app.post('/api/drafts/start-job', async (req, res) => {
  if (draftSendJob.status === 'running' || draftSendJob.status === 'stopping') {
    return res.status(409).json({ success: false, error: 'A background send job is already running.', job: getPublicJobStatus() });
  }

  const {
    imapCredentials = [],
    items = null,
    delayMs = 2000,
    onlyToday = true,
    latestBatchOnly = false,
    campaignId = null,
    deleteAfterSend = true,
    tzOffsetMinutes = 0
  } = req.body || {};

  let accounts = imapCredentials.length > 0 ? imapCredentials : DB.getAllAccounts();
  if (!accounts || accounts.length === 0) {
    return res.status(400).json({ success: false, error: 'No sender accounts selected or configured.' });
  }

  const batchMatcher = campaignId
    ? buildCampaignMatcher(campaignId)
    : (latestBatchOnly ? buildLatestBatchMatcher(DB.getLatestDraftBatch()) : null);
  if (batchMatcher && batchMatcher.allowedAccounts.size > 0) {
    const filteredAccs = accounts.filter(a => batchMatcher.allowedAccounts.has((a.user || a.email || '').trim().toLowerCase()));
    if (filteredAccs.length > 0) accounts = filteredAccs;
  }

  const accountMap = new Map();
  accounts.forEach(a => {
    const email = (a.user || a.email || '').trim().toLowerCase();
    if (email) accountMap.set(email, a);
  });

  let queueItems = [];
  if (Array.isArray(items) && items.length > 0) {
    queueItems = items.map(it => ({
      accountEmail: (it.accountEmail || it.account?.email || '').trim(),
      uid: it.uid,
      to: it.to || '',
      subject: it.subject || '(No Subject)',
      date: it.date || null,
      status: 'queued',
      error: null
    }));
  } else {
    // Fetch drafts from IMAP for each selected account on the server
    for (const account of accounts) {
      const user = (account.user || account.email || '').trim();
      const pass = account.password || account.appPassword;
      const host = account.host || 'imap.gmail.com';
      const port = account.port || 993;
      if (!user || !pass) continue;

      const client = new ImapFlow({ host, port, secure: true, auth: { user, pass }, logger: false });
      try {
        await client.connect();
        const draftsFolder = await detectDraftsMailbox(client);
        await client.mailboxOpen(draftsFolder, { readOnly: true });
        let uids = [];
        if (onlyToday) {
          try {
            uids = await client.search({ since: new Date(Date.now() - 2 * 86400000) }, { uid: true });
          } catch {
            uids = await client.search({ all: true }, { uid: true });
          }
        } else {
          uids = await client.search({ all: true }, { uid: true });
        }
        uids.sort((a, b) => a - b);
        const slice = uids.slice(-500);
        if (slice.length > 0) {
          for await (const msg of client.fetch(slice.join(','), { envelope: true, internalDate: true, uid: true }, { uid: true })) {
            try {
              if (!msg?.envelope) continue;
              const toList = (msg.envelope.to || []).map(t => t.address).filter(Boolean);
              if (toList.length === 0) continue;
              const internalIso = msg.internalDate && !Number.isNaN(new Date(msg.internalDate).getTime())
                ? new Date(msg.internalDate).toISOString()
                : null;
              const envIso = msg.envelope.date && !Number.isNaN(new Date(msg.envelope.date).getTime())
                ? new Date(msg.envelope.date).toISOString()
                : null;
              const iso = internalIso || envIso;
              if (onlyToday && !isSameUtcOrLocalDay(internalIso) && !isSameUtcOrLocalDay(envIso)) continue;
              if (batchMatcher && !batchMatcher.matches(user, msg)) continue;

              queueItems.push({
                accountEmail: user,
                uid: msg.uid,
                to: toList.join(', '),
                subject: msg.envelope.subject || '(No Subject)',
                date: iso,
                status: 'queued',
                error: null
              });
            } catch {}
          }
        }
        await client.logout();
      } catch (err) {
        console.warn(`start-job list error for ${user}:`, err.message);
      }
    }
  }

  if (queueItems.length === 0) {
    return res.status(400).json({ success: false, error: 'No matching drafts found to send.' });
  }

  draftSendJob.id = `job_${Date.now()}`;
  draftSendJob.status = 'running';
  draftSendJob.startedAt = new Date().toISOString();
  draftSendJob.finishedAt = null;
  draftSendJob.delayMs = Math.max(0, Number(delayMs) || 2000);
  draftSendJob.onlyToday = !!onlyToday;
  draftSendJob.deleteAfterSend = !!deleteAfterSend;
  draftSendJob.total = queueItems.length;
  draftSendJob.processed = 0;
  draftSendJob.sentCount = 0;
  draftSendJob.failedCount = 0;
  draftSendJob.currentAccount = null;
  draftSendJob.currentTo = null;
  draftSendJob.currentSubject = null;
  draftSendJob.statusText = `Starting background send for ${queueItems.length} draft(s)...`;
  draftSendJob.items = queueItems;

  // Fire-and-forget in Node.js so it keeps running even if browser closes
  setImmediate(() => {
    runDraftSendJob(accountMap, draftSendJob.delayMs, draftSendJob.deleteAfterSend);
  });

  return res.json({ success: true, job: getPublicJobStatus() });
});

app.post('/api/drafts/send-one', async (req, res) => {
  const { account, uid, deleteAfterSend = true } = req.body || {};
  if (!account || uid === undefined || uid === null) {
    return res.status(400).json({ error: 'account and uid are required.' });
  }
  try {
    const sent = await sendSingleImapDraft(account, uid, deleteAfterSend);
    return res.json({ success: true, sent });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Batch send drafts across selected accounts with delayMs (default 2000ms) after each send
app.post('/api/drafts/send-batch', async (req, res) => {
  const { items = [], delayMs = 2000, deleteAfterSend = true } = req.body || {};
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'items array is required.' });
  }

  const results = [];
  for (let i = 0; i < items.length; i++) {
    const { account, uid } = items[i];
    try {
      const sent = await sendSingleImapDraft(account, uid, deleteAfterSend);
      results.push({ success: true, sent });
    } catch (err) {
      results.push({ success: false, email: account?.email, uid, error: err.message });
    }
    if (i < items.length - 1 && delayMs > 0) {
      await sleep(delayMs);
    }
  }

  return res.json({ success: true, results });
});

// Get sent emails grouped by day
app.get('/api/sent-emails', (req, res) => {
  const { day = null, accountEmail = null } = req.query || {};
  return res.json({ success: true, ...DB.getSentEmails({ day: day || null, accountEmail: accountEmail || null }) });
});

// Sync recent Sent folder emails from IMAP into daily sent log
app.post('/api/sent-emails/sync', async (req, res) => {
  const { imapCredentials = [], maxEmailsPerAccount = 50 } = req.body || {};
  const accounts = imapCredentials.length > 0 ? imapCredentials : DB.getAllAccounts();
  if (!accounts || accounts.length === 0) {
    return res.status(400).json({ error: 'No sender accounts selected or configured.' });
  }

  let addedCount = 0;
  const warnings = [];

  for (const account of accounts) {
    const user = (account.user || account.email || '').trim();
    const pass = account.password || account.appPassword;
    const host = account.host || 'imap.gmail.com';
    const port = account.port || 993;

    if (!user || !pass) {
      warnings.push(`${user || 'account'}: Missing app password — skipped.`);
      continue;
    }

    const client = new ImapFlow({ host, port, secure: true, auth: { user, pass }, logger: false });
    try {
      await client.connect();
      const sentFolder = await detectSentMailbox(client);
      await client.mailboxOpen(sentFolder, { readOnly: true });

      const uids = await client.search({ all: true }, { uid: true });
      uids.sort((a, b) => a - b);
      const slice = uids.slice(-maxEmailsPerAccount);

      for (const uid of slice) {
        try {
          const msg = await client.fetchOne(String(uid), { envelope: true }, { uid: true });
          if (!msg?.envelope?.date) continue;
          const toList = (msg.envelope.to || []).map(t => t.address).filter(Boolean);
          if (toList.length === 0) continue;

          const { inserted } = DB.recordSentEmail({
            accountEmail: user,
            toEmail: toList.join(', '),
            subject: msg.envelope.subject || '(No Subject)',
            messageId: msg.envelope.messageId || `imap_${user}_${uid}`,
            sentAt: new Date(msg.envelope.date).toISOString(),
            source: 'imap_sync'
          });
          if (inserted) addedCount++;
        } catch {
          // skip unreadable message
        }
      }

      await client.logout();
    } catch (err) {
      warnings.push(`${user}: ${err.message}`);
    }
  }

  return res.json({ success: true, addedCount, warnings, ...DB.getSentEmails() });
});

module.exports = app;

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`🚀 IMAP Draft Engine + AI Follow-Up Server on http://localhost:${PORT}`);
  });
}
