/**
 * Cold Email Campaign Generator & IMAP Draft Engine
 * Multi-Account Round-Robin Draft Distribution (100% Client-Side + Local Node IMAP Engine)
 */

(function () {
  'use strict';

  // API Backend Config (Served unified on same origin /api)
  const API_BASE_URL = '/api';

  // State Management
  const state = {
    accounts: [], // Array of { id, email, password, host, port, selected, sendSelected }
    csvText: '',
    parsedContacts: [],
    headers: [],
    drafts: [],
    loadedDrafts: [],
    isSendingDrafts: false,
    stopSendingRequested: false,
    activeInput: null,
    activeFilter: 'ALL',
    currentCampaignId: null,
    loadedCampaignIdForRedraft: null
  };

  // DOM Element Selectors
  const DOM = {
    // Accounts
    accountEmailInput: document.getElementById('account-email-input'),
    accountPassInput: document.getElementById('account-pass-input'),
    addAccountBtn: document.getElementById('add-account-btn'),
    accountsTagsList: document.getElementById('accounts-tags-list'),
    accountsCount: document.getElementById('accounts-count'),
    loadPresetAccountsBtn: document.getElementById('load-preset-accounts-btn'),

    // Global Config
    valuePropInput: document.getElementById('value-prop-input'),
    senderNameInput: document.getElementById('sender-name-input'),

    // CSV
    csvInput: document.getElementById('csv-input'),
    csvFileInput: document.getElementById('csv-file-input'),
    loadSampleBtn: document.getElementById('load-sample-btn'),
    csvStatusBadge: document.getElementById('csv-status-badge'),
    csvMetrics: document.getElementById('csv-metrics'),

    // Template Editor
    tagsBar: document.getElementById('tags-bar'),
    templateSubject: document.getElementById('template-subject'),
    templateBody: document.getElementById('template-body'),
    resetTemplateBtn: document.getElementById('reset-template-btn'),

    // Actions & Output
    generateBtn: document.getElementById('generate-btn'),
    saveImapDraftsBtn: document.getElementById('save-imap-drafts-btn'),
    imapBreakdownCard: document.getElementById('imap-breakdown-card'),
    campaignStatusBadge: document.getElementById('campaign-status-badge'),
    launchCampaignBtn: document.getElementById('launch-campaign-btn'),
    breakdownList: document.getElementById('breakdown-list'),

    outputSection: document.getElementById('output-section'),
    draftsCountText: document.getElementById('drafts-count-text'),
    accountFilterTabs: document.getElementById('account-filter-tabs'),
    draftsList: document.getElementById('drafts-list'),
    copyVisibleBtn: document.getElementById('copy-visible-btn'),
    copyAllBtn: document.getElementById('copy-all-btn'),
    toastContainer: document.getElementById('toast-container')
  };

  // Default Template
  const DEFAULT_TEMPLATE = {
    subject: 'Quick idea for {{company_name}}',
    body: `Hi {{first_name}},

Noticed {{company_name}} has been {{trigger}}.

{{value_prop}}

Worth a quick 15-min call to see if it's a fit?

Best,
{{sender_name}}`
  };

  // Sample CSV Data
  const SAMPLE_CSV = `first_name, company_name, email, trigger
Sarah, Acme Corp, sarah@acme.com, expanding into the EMEA region
David, TechFlow, david@techflow.io, recent Series B funding announcement
Elena, Nexus AI, elena@nexus.ai, launching a new developer platform
Marcus, CloudScale, marcus@cloudscale.net, scaling the engineering leadership team
Jessica, Vantage Labs, jessica@vantage.co, opening a new Austin headquarters
Liam, Pulse Metrics, liam@pulse.io, featured on TechCrunch startup showcase`;

  // Real Sender Gmail Accounts Preset List
  const SAMPLE_ACCOUNTS = [
    { email: 'cody.ridemarketing@gmail.com', password: 'ueqy rnys zvvh ilfv', senderName: 'Cody Franklin' },
    { email: 'Brandon.dooutbound@gmail.com', password: 'kpvz xdzr uhqm dst', senderName: 'Brandon Hill' },
    { email: 'steven.domarketing@gmail.com', password: 'dtyk dgwj symr ymis', senderName: 'Steven Tores' },
    { email: 'Ethan.dooutbound@gmail.com', password: 'ruds uwdo ynpi oser', senderName: 'Ethan Parker' },
    { email: 'colde.domarketing@gmail.com', password: 'abas oqtt rtjx lhgb', senderName: 'Cole Dawson' },
    { email: 'derek.ridemarketing@gmail.com', password: 'mcqm fggp kyfp chpe', senderName: 'Derek Houston' },
    { email: 'Kyle.ridemarketing@gmail.com', password: 'fnws fzuj tvhs ovbf', senderName: 'Kyle Brenan' },
    { email: 'Daniel.dooutbound@gmail.com', password: 'ewnq hjhl ncta lkbz', senderName: 'Daniel Brooks' },
    { email: 'Kyle.rdiemarketing@gmail.com', password: 'lpfz kduk ulsx bunk', senderName: 'Kyle' },
    { email: 'liam.dooutbound@gmail.com', password: 'mvgl knxw uegk xjvg', senderName: 'Liam Parker' },
    { email: 'tanner.dooutbound@gmail.com', password: 'mhfs epop xzsb bogj', senderName: 'Tanner Bishop' },
    { email: 'colton.dooutbound@gmail.com', password: 'qcks qkte nshw dzho', senderName: 'Colton Reeves' },
    { email: 'David.ridemarketing@gmail.com', password: 'gqbe ppfr wvmf ylfk', senderName: 'David Allen' },
    { email: 'hughes.dooutbound@gmail.com', password: 'qrcs nwnw ngbz ggli', senderName: 'Evan Hughes' },
    { email: 'justin.ridemarketing@gmail.com', password: 'pdrq nqqkfnvuliud', senderName: 'Justin Palmer' },
    { email: 'Travis.dooutbound@gmail.com', password: 'bloh regt wmeg vqey', senderName: 'Travis Moore' },
    { email: 'oliver.ridemarketing@gmail.com', password: 'ocuv tbwe cftd medx', senderName: 'Oliver Johnson' },
    { email: 'garret.dooutbound@gmail.com', password: 'uben lqpk tfbq vgdo', senderName: 'Garrett Boone' },
    { email: 'cody.dooutbound@gmail.com', password: 'mzlk mrco qlgk qrod', senderName: 'Cody Reynolds' },
    { email: 'Chris.dooutbound@gmail.com', password: 'fqiz tzst oelw gaqa', senderName: 'Chris Benett' },
    { email: 'Michael.ridemarketing@gmail.com', password: 'nvae ndko owzq zodk', senderName: 'Michael Stone' },
    { email: 'jasonboosttt@gmail.com', password: 'rwds bqht xrvq ovkt', senderName: 'Jason Boost' },
    { email: 'connorworkes@gmail.com', password: 'jjym wfvz orhf khkg', senderName: 'Connor Works' },
    { email: 'william.ridemarketing@gmail.com', password: 'eftm otbi ccwj oibk', senderName: 'William Hughes' },
    { email: 'owen.digitale@gmail.com', password: 'cquh lwug bdjn xmuo', senderName: 'Owen Digital' },
    { email: 'samuelonlinee@gmail.com', password: 'zlsq gbie jjnu oeaf', senderName: 'Samuel Online' },
    { email: 'David.dooutbound@gmail.com', password: 'eyjk dvmz bqbd fybn', senderName: 'David Harns' },
    { email: 'garrett.dooutbound@gmail.com', password: 'xttp jxad mxpz yhqo', senderName: 'Garrett Boone' },
    { email: 'Derek.dooutbound@gmail.com', password: 'acxp yfwx ruzu ckxs', senderName: 'Derek Kim' },
    { email: 'Matthew.ridemarketing@gmail.com', password: 'kzdd lehs dcyj vusk', senderName: 'Mathew Baker' },
    { email: 'brett.ridemarketing@gmail.com', password: 'fwkn iptm nnlj oufl', senderName: 'Brett Harmon' },
    { email: 'ryanonlineee@gmail.com', password: 'xdwt bzim lzit abxp', senderName: 'Ryan Online' },
    { email: 'lucasdigitalee@gmail.com', password: 'cedv snea gvvs vxig', senderName: 'Lucas Digital' },
    { email: 'zacharyonlinee@gmail.com', password: 'vxdw syci gwoz drho', senderName: 'Zachary Online' },
    { email: 'jason.onlineeee@gmail.com', password: 'rglc sqob hcrz ppbk', senderName: 'Jason Online' },
    { email: 'jake.dooutbound@gmail.com', password: 'fihp pibt rkpn qcqe', senderName: 'Jake Outbound' },
    { email: 'ladinkhann@yahoo.com', password: 'blmvdantuofdrufx', senderName: 'Ladin Khan' },
    { email: 'bendigitalee@gmail.com', password: 'bbvx nlgm tywu kgnm', senderName: 'Ben Digital' },
    { email: 'chrisdigitales@gmail.com', password: 'zxop kphs jgvz qdqt', senderName: 'Chris Digital' },
    { email: 'dylandigitalee@gmail.com', password: 'dorr uxhi pjvr fhat', senderName: 'Dylan Digital' },
    { email: 'masondigitale@gmail.com', password: 'sqnc mezr wgub xsjr', senderName: 'Mason Digital' },
    { email: 'logandigitale@gmail.com', password: 'hfwg qcsq xjqf wteq', senderName: 'Logan Digital' },
    { email: 'ethanonlinee@gmail.com', password: 'rjrq wfhp imcm wmgf', senderName: 'Ethan Online' }
  ];

  // Initialize App
  function init() {
    loadSavedAccounts();
    setupEventListeners();
    trackFocusedInput();

    // Auto load sample CSV on first launch if empty
    if (!DOM.csvInput.value.trim()) {
      DOM.csvInput.value = SAMPLE_CSV;
      handleCSVUpdate();
    }
  }

  // --- ACCOUNTS MANAGEMENT ---
  function normalizeAccount(acc) {
    if (typeof acc === 'string') {
      return {
        email: acc.trim(),
        password: '',
        host: acc.endsWith('@gmail.com') ? 'imap.gmail.com' : 'imap.mail.yahoo.com',
        port: 993,
        selected: true
      };
    }
    const email = (acc.email || acc.id || '').trim();
    return {
      email: email,
      password: (acc.password || '').trim(),
      host: acc.host || (email.endsWith('@gmail.com') ? 'imap.gmail.com' : 'imap.mail.yahoo.com'),
      port: acc.port || 993,
      selected: acc.selected !== false,
      sendSelected: acc.sendSelected !== undefined ? acc.sendSelected : (acc.selected !== false)
    };
  }

  function getSelectedAccounts() {
    return state.accounts.filter(a => a.selected !== false);
  }

  function loadSavedAccounts() {
    try {
      const saved = localStorage.getItem('cold_email_imap_accounts') || localStorage.getItem('cold_email_accounts');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          state.accounts = parsed.map(normalizeAccount).filter(a => a.email.length > 0);
        }
      }
    } catch (e) {
      console.error('Failed to load accounts from localStorage', e);
    }

    if (!state.accounts || state.accounts.length === 0) {
      state.accounts = SAMPLE_ACCOUNTS.map(normalizeAccount);
    }
    renderAccounts();
  }

  function saveAccounts() {
    try {
      localStorage.setItem('cold_email_imap_accounts', JSON.stringify(state.accounts));
    } catch (e) {
      console.error('Failed to save accounts', e);
    }
    renderAccounts();
  }

  function addAccount(emailVal, passVal) {
    const emailEl = document.getElementById('account-email-input');
    const passEl = document.getElementById('account-pass-input');

    const cleanEmail = (emailVal !== undefined ? emailVal : (emailEl ? emailEl.value : '')).trim();
    const cleanPass = (passVal !== undefined ? passVal : (passEl ? passEl.value : '')).trim();

    if (!cleanEmail) {
      showToast('Please enter an email address.', 'info');
      return;
    }

    const existingIdx = state.accounts.findIndex(a => a.email.toLowerCase() === cleanEmail.toLowerCase());
    if (existingIdx >= 0) {
      state.accounts[existingIdx].password = cleanPass;
      showToast(`Updated password for ${cleanEmail}`, 'info');
    } else {
      state.accounts.push({
        email: cleanEmail,
        password: cleanPass,
        host: cleanEmail.toLowerCase().endsWith('@gmail.com') ? 'imap.gmail.com' : 'imap.mail.yahoo.com',
        port: 993,
        selected: true
      });
      showToast(`Added account ${cleanEmail}`, 'success');
    }

    if (emailEl) emailEl.value = '';
    if (passEl) passEl.value = '';
    saveAccounts();
  }

  function removeAccount(index) {
    const removed = state.accounts.splice(index, 1);
    saveAccounts();
    if (removed.length > 0) {
      showToast(`Removed ${removed[0].email}`, 'info');
    }
  }

  function renderAccounts() {
    const countEl = document.getElementById('accounts-count') || DOM.accountsCount;
    const selectedCountEl = document.getElementById('accounts-selected-count');
    const listEl = document.getElementById('accounts-tags-list') || DOM.accountsTagsList;

    const selectedCount = getSelectedAccounts().length;
    if (countEl) countEl.textContent = state.accounts.length;
    if (selectedCountEl) selectedCountEl.textContent = selectedCount;
    if (!listEl) return;

    listEl.innerHTML = '';

    if (state.accounts.length === 0) {
      listEl.innerHTML = `<span class="helper-text">No accounts added. Please add at least 1 sender account above.</span>`;
      return;
    }

    state.accounts.forEach((acc, idx) => {
      const isSelected = acc.selected !== false;
      const chip = document.createElement('label');
      chip.className = `account-chip${isSelected ? '' : ' unselected'}`;
      chip.title = isSelected ? 'Included in draft creation (click to exclude)' : 'Excluded from draft creation (click to include)';
      chip.innerHTML = `
        <input type="checkbox" class="account-select-checkbox" ${isSelected ? 'checked' : ''}>
        <span>✉ ${escapeHTML(acc.email)} ${acc.password ? '🔑' : '⚠️ No pass'}</span>
        <button class="remove-account-btn" type="button" title="Remove account">&times;</button>
      `;
      chip.querySelector('.account-select-checkbox').addEventListener('change', (e) => {
        state.accounts[idx].selected = e.target.checked;
        saveAccounts();
      });
      chip.querySelector('.remove-account-btn').addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        removeAccount(idx);
      });
      listEl.appendChild(chip);
    });

    if (typeof renderSendAccounts === 'function') {
      renderSendAccounts();
    }
  }

  // --- CSV PARSER ---
  function parseCSV(text) {
    const lines = [];
    let curLine = '';
    let inQuotes = false;

    for (let i = 0; i < text.length; i++) {
      const char = text[i];
      const nextChar = text[i + 1];

      if (char === '"') {
        if (inQuotes && nextChar === '"') {
          curLine += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if ((char === '\n' || char === '\r') && !inQuotes) {
        if (char === '\r' && nextChar === '\n') {
          i++;
        }
        lines.push(curLine);
        curLine = '';
      } else {
        curLine += char;
      }
    }
    if (curLine) lines.push(curLine);

    const validLines = lines.filter(l => l.trim().length > 0);
    if (validLines.length === 0) {
      return { headers: [], rows: [] };
    }

    const headers = parseCSVLine(validLines[0]).map(h => h.trim());
    const rows = [];
    for (let i = 1; i < validLines.length; i++) {
      const fields = parseCSVLine(validLines[i]);
      const rowObj = {};
      headers.forEach((h, idx) => {
        const key = h.toLowerCase().replace(/[^a-z0-9_]/g, '_');
        rowObj[key] = fields[idx] !== undefined ? fields[idx].trim() : '';
        rowObj[h] = fields[idx] !== undefined ? fields[idx].trim() : '';
      });
      rows.push(rowObj);
    }

    return { headers, rows };
  }

  function parseCSVLine(line) {
    const fields = [];
    let curField = '';
    let inQuotes = false;

    for (let i = 0; i < line.length; i++) {
      const char = line[i];
      const nextChar = line[i + 1];

      if (char === '"') {
        if (inQuotes && nextChar === '"') {
          curField += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (char === ',' && !inQuotes) {
        fields.push(curField);
        curField = '';
      } else {
        curField += char;
      }
    }
    fields.push(curField);
    return fields;
  }

  // --- CSV EVENT HANDLING & DYNAMIC TAGS ---
  function handleCSVUpdate() {
    const text = DOM.csvInput.value;
    state.csvText = text;

    const { headers, rows } = parseCSV(text);
    state.headers = headers;
    state.parsedContacts = rows;

    if (rows.length > 0) {
      DOM.csvStatusBadge.textContent = `✓ ${rows.length} Contacts Detected`;
      DOM.csvStatusBadge.className = 'status-badge active';
      DOM.csvMetrics.textContent = `${rows.length} contacts (${headers.length} columns)`;
    } else {
      DOM.csvStatusBadge.textContent = 'Awaiting CSV';
      DOM.csvStatusBadge.className = 'status-badge muted';
      DOM.csvMetrics.textContent = '0 contacts detected';
    }

    updateDynamicTagPills(headers);
  }

  function updateDynamicTagPills(headers) {
    const standardTags = ['first_name', 'company_name', 'trigger', 'email'];
    const specialTags = ['assigned_account', 'value_prop', 'sender_name'];

    const allHeaderKeys = new Set(standardTags);
    headers.forEach(h => {
      const cleanKey = h.toLowerCase().replace(/[^a-z0-9_]/g, '_');
      if (cleanKey) allHeaderKeys.add(cleanKey);
    });

    DOM.tagsBar.innerHTML = '';

    allHeaderKeys.forEach(tag => {
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.className = 'tag-pill';
      pill.dataset.tag = tag;
      pill.textContent = `{{${tag}}}`;
      pill.addEventListener('click', () => insertTag(`{{${tag}}}`));
      DOM.tagsBar.appendChild(pill);
    });

    specialTags.forEach(tag => {
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.className = 'tag-pill tag-pill-special';
      pill.dataset.tag = tag;
      pill.textContent = `{{${tag}}}`;
      pill.addEventListener('click', () => insertTag(`{{${tag}}}`));
      DOM.tagsBar.appendChild(pill);
    });
  }

  // --- TAG INSERTION ---
  function trackFocusedInput() {
    state.activeInput = DOM.templateBody;

    DOM.templateSubject.addEventListener('focus', () => {
      state.activeInput = DOM.templateSubject;
    });
    DOM.templateBody.addEventListener('focus', () => {
      state.activeInput = DOM.templateBody;
    });
  }

  function insertTag(tagString) {
    const target = state.activeInput || DOM.templateBody;
    target.focus();

    const start = target.selectionStart;
    const end = target.selectionEnd;
    const val = target.value;

    target.value = val.substring(0, start) + tagString + val.substring(end);
    target.selectionStart = target.selectionEnd = start + tagString.length;
    
    showToast(`Inserted ${tagString}`, 'info');
  }

  // --- DEDUPLICATION & METRICS ---
  const EMAIL_REGEX = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;

  function extractRowEmails(row) {
    if (!row || typeof row !== 'object') return [];
    const primaryKeys = ['email', 'email_address', 'to'];
    const emailColKeyRegex = /(?:^|_)(?:e?mail\w*|to)(?:_?\d+)?$/i;
    const ignoreKeyRegex = /^(?:sender|from|assigned_account|account)/i;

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

    primaryKeys.forEach(k => {
      if (row[k] !== undefined) addValue(String(row[k]));
    });

    Object.keys(row).forEach(k => {
      if (ignoreKeyRegex.test(k)) return;
      if (emailColKeyRegex.test(k) || /email/i.test(k)) {
        addValue(String(row[k]));
      }
    });

    Object.keys(row).forEach(k => {
      if (ignoreKeyRegex.test(k)) return;
      const val = row[k];
      if (typeof val === 'string' && EMAIL_REGEX.test(val.trim())) {
        addValue(val);
      }
    });

    return emails;
  }

  function deduplicateRows(rows) {
    const seen = new Set();
    const unique = [];
    let dupCount = 0;

    rows.forEach(row => {
      const emails = extractRowEmails(row);
      const emailKey = emails.length > 0
        ? emails.map(e => e.toLowerCase()).join(',')
        : (getFieldValue(row, ['email', 'email_address', 'to']) || '').trim().toLowerCase();
      if (emailKey) {
        if (seen.has(emailKey)) {
          dupCount++;
          return; // Skip duplicate email
        }
        seen.add(emailKey);
      }
      unique.push(row);
    });

    return { uniqueRows: unique, duplicateCount: dupCount };
  }

  function updateMetricsDisplay(uniqueCount, dupCount) {
    const totalLeadsEl = document.getElementById('metric-total-leads');
    const totalAccountsEl = document.getElementById('metric-total-accounts');
    const leadShareEl = document.getElementById('metric-lead-share');
    const duplicatesRemovedEl = document.getElementById('metric-duplicates-removed');

    const selectedAccounts = getSelectedAccounts();
    const accCount = selectedAccounts.length || 1;
    const avgShare = uniqueCount > 0 ? (uniqueCount / accCount).toFixed(1) : '0';

    if (totalLeadsEl) totalLeadsEl.textContent = uniqueCount;
    if (totalAccountsEl) totalAccountsEl.textContent = selectedAccounts.length;
    if (leadShareEl) leadShareEl.textContent = `${avgShare}/acc`;
    if (duplicatesRemovedEl) duplicatesRemovedEl.textContent = dupCount;
  }

  // --- CLIENT-SIDE DRAFT GENERATION ---
  function generateCampaign() {
    const { rows } = parseCSV(DOM.csvInput.value);
    if (rows.length === 0) {
      showToast('Please paste or load CSV data before generating.', 'info');
      return;
    }

    const selectedAccounts = getSelectedAccounts();
    if (selectedAccounts.length === 0) {
      showToast('Please select at least 1 sender account for creating drafts.', 'info');
      return;
    }

    // Deduplicate leads by email
    const { uniqueRows, duplicateCount } = deduplicateRows(rows);

    updateMetricsDisplay(uniqueRows.length, duplicateCount);

    const valueProp = DOM.valuePropInput.value.trim();
    const senderName = DOM.senderNameInput.value.trim();
    const rawSubject = DOM.templateSubject.value;
    const rawBody = DOM.templateBody.value;

    const twoDraftsToggle = document.getElementById('two-drafts-toggle');
    const twoDraftsPerLead = !!(twoDraftsToggle && twoDraftsToggle.checked);
    const rawSubject2El = document.getElementById('template-subject-2');
    const rawBody2El = document.getElementById('template-body-2');
    const rawSubject2 = rawSubject2El ? rawSubject2El.value : '';
    const rawBody2 = rawBody2El ? rawBody2El.value : '';

    const drafts = [];

    uniqueRows.forEach((row, idx) => {
      const accIdx = idx % selectedAccounts.length;
      const assignedAccObj = selectedAccounts[accIdx];
      const assignedAccount = assignedAccObj.email;
      
      const firstName = getFieldValue(row, ['first_name', 'firstname', 'first', 'name']);
      const companyName = getFieldValue(row, ['company_name', 'company', 'organization', 'org']);
      const extractedEmails = extractRowEmails(row);
      const email = extractedEmails.length > 0
        ? extractedEmails.join(', ')
        : getFieldValue(row, ['email', 'email_address', 'to']);
      const trigger = getFieldValue(row, ['trigger', 'note', 'custom_note', 'reason']);

      const context = {
        first_name: firstName || 'there',
        company_name: companyName || 'your team',
        email: email || '',
        trigger: trigger || 'doing great work',
        assigned_account: assignedAccount,
        value_prop: valueProp,
        sender_name: senderName
      };

      Object.keys(row).forEach(k => {
        const keyClean = k.toLowerCase().replace(/[^a-z0-9_]/g, '_');
        if (!context[keyClean]) {
          context[keyClean] = row[k];
        }
      });

      const filledSubject = fillTemplate(rawSubject, context);
      const filledBody = fillTemplate(rawBody, context);
      const contactName = firstName ? `${firstName} (${companyName || 'Lead'})` : (companyName || email || `Lead #${idx + 1}`);

      drafts.push({
        id: drafts.length + 1,
        contactName,
        contactEmail: email,
        companyName: companyName,
        subject: filledSubject,
        body: filledBody,
        assignedAccount: assignedAccount,
        accountIndex: accIdx,
        threadLabel: twoDraftsPerLead ? 'Draft 1 · Thread Starter' : ''
      });

      if (twoDraftsPerLead && rawBody2.trim()) {
        const customSubj2 = rawSubject2 ? fillTemplate(rawSubject2, context).trim() : '';
        const filledSubject2 = customSubj2 || (filledSubject.toLowerCase().startsWith('re:') ? filledSubject : `Re: ${filledSubject}`);
        const filledBody2 = fillTemplate(rawBody2, context);

        drafts.push({
          id: drafts.length + 1,
          contactName,
          contactEmail: email,
          companyName: companyName,
          subject: filledSubject2,
          body: filledBody2,
          assignedAccount: assignedAccount,
          accountIndex: accIdx,
          threadLabel: 'Draft 2 · Same Thread'
        });
      }
    });

    state.drafts = drafts;
    state.activeFilter = 'ALL';

    renderCampaignResults();
    
    if (duplicateCount > 0) {
      showToast(`Generated ${drafts.length} drafts (${duplicateCount} duplicate email filtered)`, 'success');
    } else {
      showToast(`Generated ${drafts.length} drafts distributed across ${selectedAccounts.length} selected account(s)!`, 'success');
    }
  }

  function getFieldValue(row, possibleKeys) {
    for (const key of possibleKeys) {
      if (row[key] !== undefined && row[key] !== '') {
        return row[key];
      }
    }
    return '';
  }

  function fillTemplate(template, context) {
    let result = template;
    Object.keys(context).forEach(key => {
      const regex = new RegExp(`{{\\s*${key}\\s*}}`, 'gi');
      result = result.replace(regex, context[key] || '');
    });
    return result;
  }

  // --- GMAIL LINK GENERATOR ---
  function buildGmailComposeUrl(toEmail, subject, body, accountEmail) {
    const encodedTo = encodeURIComponent(toEmail || '');
    const encodedSubject = encodeURIComponent(subject || '');
    const encodedBody = encodeURIComponent(body || '');
    const encodedAcc = encodeURIComponent(accountEmail || '');

    return `https://mail.google.com/mail/u/${encodedAcc}/?view=cm&fs=1&to=${encodedTo}&su=${encodedSubject}&body=${encodedBody}`;
  }

  // --- SAVE DRAFTS DIRECTLY TO REAL IMAP FOLDERS VIA BACKEND ---
  async function saveDraftsToIMAP() {
    const { rows } = parseCSV(DOM.csvInput.value);
    if (rows.length === 0) {
      showToast('Please paste or load CSV data.', 'info');
      return;
    }

    const selectedAccounts = getSelectedAccounts();
    if (selectedAccounts.length === 0) {
      showToast('Please select at least 1 sender account for creating drafts.', 'info');
      return;
    }

    const twoDraftsToggle = document.getElementById('two-drafts-toggle');
    const twoDraftsPerLead = !!(twoDraftsToggle && twoDraftsToggle.checked);
    const subj2El = document.getElementById('template-subject-2');
    const body2El = document.getElementById('template-body-2');
    const secondTemplate = twoDraftsPerLead
      ? { subject: subj2El ? subj2El.value : '', body: body2El ? body2El.value : '' }
      : null;

    if (twoDraftsPerLead && (!secondTemplate.body || !secondTemplate.body.trim())) {
      showToast('Please enter a body for Draft 2 (or uncheck 2 drafts per lead).', 'info');
      return;
    }

    showToast('Saving emails to selected account Drafts folders via IMAP...', 'info');
    DOM.saveImapDraftsBtn.disabled = true;
    DOM.saveImapDraftsBtn.textContent = '⏳ Saving Drafts to IMAP...';

    try {
      // Step 1: Create Campaign
      const createRes = await fetch(`${API_BASE_URL}/campaigns`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: `Campaign - ${new Date().toLocaleDateString()}`,
          accounts: selectedAccounts,
          leads: rows,
          template: {
            subject: DOM.templateSubject.value,
            body: DOM.templateBody.value
          },
          valueProp: DOM.valuePropInput.value,
          senderName: DOM.senderNameInput.value,
          draftMode: true
        })
      });

      const createData = await createRes.json();
      if (!createData.success) throw new Error(createData.error || 'Failed to create campaign');

      state.currentCampaignId = createData.campaignId;

      // Step 2: Trigger IMAP Draft Appends
      const trackingToggle = document.getElementById('enable-tracking-toggle');
      const trackingUrlEl = document.getElementById('tracking-base-url');
      const skipExistingEl = document.getElementById('skip-existing-drafts-toggle');
      const enableTracking = !!(trackingToggle && trackingToggle.checked);
      const trackingBaseUrl = (trackingUrlEl && trackingUrlEl.value.trim()) || window.location.origin;
      const skipExistingDrafts = skipExistingEl ? skipExistingEl.checked : true;

      const saveData = await runSaveDraftsJobWithPolling(
        createData.campaignId,
        {
          force: true,
          imapCredentials: selectedAccounts,
          twoDraftsPerLead,
          secondTemplate,
          enableTracking,
          trackingBaseUrl,
          skipExistingDrafts
        },
        DOM.saveImapDraftsBtn,
        'Saving Drafts'
      );

      // Also generate preview
      generateCampaign();

      // Render Breakdown Widget
      renderImapBreakdown(saveData.summary, rows.length);
      if (saveData.latestBatch && typeof applyLatestBatchSelection === 'function') {
        applyLatestBatchSelection(saveData.latestBatch);
      }
      if (typeof loadSavedCampaignsList === 'function') loadSavedCampaignsList();
      if (enableTracking) loadTrackingStats();
      showToast(`Drafts created directly in IMAP mailboxes!`, 'success');

      if (saveData.warnings && saveData.warnings.length > 0) {
        showToast(saveData.warnings[0], 'info');
      }

    } catch (err) {
      console.error('IMAP Error:', err);
      showToast(`IMAP Engine Warning: ${err.message}`, 'info');
    } finally {
      DOM.saveImapDraftsBtn.disabled = false;
      DOM.saveImapDraftsBtn.innerHTML = `
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"></path>
          <polyline points="17 21 17 13 7 13 7 21"></polyline>
          <polyline points="7 3 7 8 15 8"></polyline>
        </svg>
        Save Drafts to Real IMAP Folders`;
    }
  }

  // --- LAUNCH CAMPAIGN ---
  async function launchCampaign(explicitCampaignId) {
    const filterEl = document.getElementById('tracking-campaign-filter');
    const targetId = (typeof explicitCampaignId === 'string' && explicitCampaignId)
      ? explicitCampaignId
      : ((filterEl && filterEl.value) || state.currentCampaignId);

    if (!targetId) {
      showToast('Please save drafts to IMAP or select a campaign first.', 'info');
      return;
    }

    try {
      const res = await fetch(`${API_BASE_URL}/campaigns/${encodeURIComponent(targetId)}/launch-draft`, {
        method: 'POST'
      });
      const data = await res.json();
      if (data.success) {
        if (targetId === state.currentCampaignId) {
          DOM.campaignStatusBadge.textContent = 'Status: RUNNING';
          DOM.campaignStatusBadge.className = 'status-badge active';
        }
        const timerBadge = document.getElementById('tracking-timer-badge');
        if (timerBadge) {
          timerBadge.textContent = 'Sent · 10s Timer Active';
          timerBadge.className = 'status-badge active';
        }
        showToast('Campaign marked as Sent! Opens will be counted after 10 seconds.', 'success');
        loadTrackingStats();
      } else {
        showToast(data.error || 'Failed to mark campaign as sent.', 'info');
      }
    } catch (err) {
      showToast(`Failed to launch: ${err.message}`, 'info');
    }
  }

  // --- OPEN RATE TRACKING DASHBOARD (REAL OPENS ONLY) ---
  let lastTrackingRecords = [];

  async function loadTrackingStats() {
    try {
      const filterEl = document.getElementById('tracking-campaign-filter');
      const selectedId = filterEl ? filterEl.value : '';
      const url = selectedId
        ? `${API_BASE_URL}/tracking?campaignId=${encodeURIComponent(selectedId)}`
        : `${API_BASE_URL}/tracking`;

      const res = await fetch(url);
      const data = await res.json();
      if (!data.success) return;

      if (filterEl && Array.isArray(data.campaigns)) {
        const prev = filterEl.value;
        filterEl.innerHTML = `<option value="">All Campaigns (${data.campaigns.length})</option>`;
        data.campaigns.forEach(c => {
          const opt = document.createElement('option');
          opt.value = c.id;
          const tag = c.sent_at ? 'Sent' : 'Draft';
          opt.textContent = `${c.title} [${tag}]`;
          filterEl.appendChild(opt);
        });
        if (prev && data.campaigns.some(c => c.id === prev)) {
          filterEl.value = prev;
        }
      }

      const records = data.records || [];
      lastTrackingRecords = records;

      // Deduplicate by lead (use Draft #1 so unsent Draft #2 never duplicates or inflates opens)
      const byLead = new Map();
      records.forEach(r => {
        const key = `${r.campaign_id}::${(r.lead_email || r.id).toLowerCase()}`;
        const existing = byLead.get(key);
        if (!existing || (r.draft_number || 1) === 1) {
          byLead.set(key, r);
        }
      });
      const leadRecords = Array.from(byLead.values());

      const totalLeads = leadRecords.length;
      const sentLeads = leadRecords.filter(r => r.actual_sent_at || r.draft_previewed_at || (r.raw_hits || 0) >= 1 || (r.opens || 0) > 0).length;
      const openedLeads = leadRecords.filter(r => (r.opens || 0) > 0);
      const totalOpens = openedLeads.reduce((sum, r) => sum + (r.opens || 0), 0);
      const openRate = sentLeads > 0 ? Number(((openedLeads.length / sentLeads) * 100).toFixed(1)) : 0;

      const timerBadge = document.getElementById('tracking-timer-badge');
      if (timerBadge) {
        const anchoredCount = leadRecords.filter(r => r.actual_sent_at).length;
        timerBadge.textContent = anchoredCount > 0
          ? `IMAP Synced (${anchoredCount} sent)`
          : 'Real Opens Only';
        timerBadge.className = 'status-badge active';
      }

      const totalEl = document.getElementById('track-total-count');
      const uniqueEl = document.getElementById('track-unique-opens');
      const opensEl = document.getElementById('track-total-opens');
      const rateEl = document.getElementById('track-open-rate');
      const listEl = document.getElementById('tracking-list');

      if (totalEl) totalEl.textContent = `${sentLeads} / ${totalLeads}`;
      if (uniqueEl) uniqueEl.textContent = openedLeads.length;
      if (opensEl) opensEl.textContent = totalOpens;
      if (rateEl) rateEl.textContent = `${openRate}%`;

      if (!listEl) return;

      if (openedLeads.length === 0) {
        listEl.innerHTML = `<div class="helper-text">No real opens yet.</div>`;
        return;
      }

      listEl.innerHTML = '';
      openedLeads.slice(0, 100).forEach(rec => {
        const row = document.createElement('div');
        row.className = 'breakdown-item';

        const when = rec.last_opened_at ? new Date(rec.last_opened_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
        const countLabel = rec.opens > 1 ? `Opened ${rec.opens}x` : 'Opened';
        const statusText = when ? `${countLabel} · ${when}` : countLabel;
        const companyPart = rec.company_name ? ` (${rec.company_name})` : '';

        row.innerHTML = `
          <div class="breakdown-header">
            <span class="breakdown-email">${escapeHTML((rec.lead_email || rec.lead_name || 'Lead') + companyPart)}</span>
            <span class="status-badge active">${escapeHTML(statusText)}</span>
          </div>
          <div class="helper-text">${escapeHTML(rec.subject || '')}</div>
        `;
        listEl.appendChild(row);
      });
    } catch (err) {
      console.error('Failed to load tracking stats:', err);
    }
  }

  async function syncSentFromImap() {
    const syncBtn = document.getElementById('sync-sent-imap-btn');
    const filterEl = document.getElementById('tracking-campaign-filter');
    const selectedId = filterEl ? filterEl.value : '';

    if (!selectedId) {
      showToast('Select a specific campaign from the dropdown first so only its accounts are synced.', 'error');
      return;
    }

    const campaignAccountEmails = new Set(
      lastTrackingRecords
        .filter(r => r.campaign_id === selectedId && r.account_email)
        .map(r => r.account_email.toLowerCase())
    );

    const imapCredentials = state.accounts
      .filter(acc => campaignAccountEmails.size === 0 || campaignAccountEmails.has((acc.email || '').toLowerCase()))
      .map(acc => ({
        email: acc.email,
        password: acc.password,
        host: acc.host || 'imap.gmail.com',
        port: acc.port || 993
      }));

    if (syncBtn) {
      syncBtn.disabled = true;
      syncBtn.textContent = '🔄 Syncing...';
    }

    try {
      const res = await fetch(`${API_BASE_URL}/tracking/sync-sent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          campaignId: selectedId,
          imapCredentials
        })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast('IMAP Sent sync failed: ' + (data.error || 'Unknown error'), 'error');
        return;
      }

      showToast(`Synced ${data.matchedCount} sent email(s) across ${data.accountsChecked} campaign account(s).`, 'success');
      await loadTrackingStats();
    } catch (err) {
      console.error('IMAP Sent sync failed:', err);
      showToast('IMAP Sent sync failed: ' + err.message, 'error');
    } finally {
      if (syncBtn) {
        syncBtn.disabled = false;
        syncBtn.textContent = '🔄 Sync Sent (IMAP)';
      }
    }
  }

  // --- RENDER IMAP BREAKDOWN WIDGET ---
  function renderImapBreakdown(summary, totalLeads) {
    DOM.imapBreakdownCard.classList.remove('hidden');
    DOM.breakdownList.innerHTML = '';

    if (!summary || summary.length === 0) return;

    summary.forEach(item => {
      const pct = Math.round((item.draftsAdded / totalLeads) * 100) || 0;
      const el = document.createElement('div');
      el.className = 'breakdown-item';
      el.innerHTML = `
        <div class="breakdown-header">
          <span class="breakdown-email">✉ ${escapeHTML(item.email)}</span>
          <span class="breakdown-count">${item.draftsAdded} drafts (${pct}%)</span>
        </div>
        <div class="progress-bar">
          <div class="progress-fill" style="width: ${pct}%"></div>
        </div>
      `;
      DOM.breakdownList.appendChild(el);
    });
  }

  // --- RENDER CAMPAIGN RESULTS ---
  function renderCampaignResults() {
    DOM.outputSection.classList.remove('hidden');
    DOM.outputSection.scrollIntoView({ behavior: 'smooth' });

    renderFilterTabs();
    renderDraftCards();
  }

  function renderFilterTabs() {
    DOM.accountFilterTabs.innerHTML = '';

    const allTab = document.createElement('button');
    allTab.className = `filter-tab ${state.activeFilter === 'ALL' ? 'active' : ''}`;
    allTab.innerHTML = `All Accounts <span class="badge">${state.drafts.length}</span>`;
    allTab.addEventListener('click', () => {
      state.activeFilter = 'ALL';
      renderFilterTabs();
      renderDraftCards();
    });
    DOM.accountFilterTabs.appendChild(allTab);

    const selectedAccounts = getSelectedAccounts();
    selectedAccounts.forEach(acc => {
      const email = acc.email;
      const count = state.drafts.filter(d => d.assignedAccount === email).length;
      const tab = document.createElement('button');
      tab.className = `filter-tab ${state.activeFilter === email ? 'active' : ''}`;
      tab.innerHTML = `${escapeHTML(email)} <span class="badge">${count}</span>`;
      tab.addEventListener('click', () => {
        state.activeFilter = email;
        renderFilterTabs();
        renderDraftCards();
      });
      DOM.accountFilterTabs.appendChild(tab);
    });
  }

  function renderDraftCards() {
    DOM.draftsList.innerHTML = '';

    const visibleDrafts = state.activeFilter === 'ALL'
      ? state.drafts
      : state.drafts.filter(d => d.assignedAccount === state.activeFilter);

    const selectedCount = getSelectedAccounts().length;
    DOM.draftsCountText.textContent = state.activeFilter === 'ALL'
      ? `${state.drafts.length} total drafts distributed across ${selectedCount} selected account(s)`
      : `${visibleDrafts.length} drafts assigned to ${state.activeFilter}`;

    if (visibleDrafts.length === 0) {
      DOM.draftsList.innerHTML = `<div class="helper-text padding-md">No drafts found for this filter view.</div>`;
      return;
    }

    visibleDrafts.forEach((draft) => {
      const gmailUrl = buildGmailComposeUrl(draft.contactEmail, draft.subject, draft.body, draft.assignedAccount);

      const card = document.createElement('div');
      card.className = 'draft-card';
      card.innerHTML = `
        <div class="draft-header">
          <div class="contact-info">
            <span class="contact-name">${escapeHTML(draft.contactName)}</span>
            ${draft.threadLabel ? `<span class="draft-thread-badge">${escapeHTML(draft.threadLabel)}</span>` : ''}
            ${draft.contactEmail ? `<span class="contact-email">${escapeHTML(draft.contactEmail)}</span>` : ''}
          </div>
          <div class="draft-account-badge" title="Draft assigned to this sender inbox">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"></path>
            </svg>
            Sender: ${escapeHTML(draft.assignedAccount)}
          </div>
        </div>

        <div class="draft-subject-box">
          <div class="draft-subject-label">Subject Line</div>
          <div class="draft-subject-text">${escapeHTML(draft.subject)}</div>
        </div>

        <div class="draft-body-box">${escapeHTML(draft.body)}</div>

        <div class="draft-controls">
          <button class="btn btn-secondary btn-sm copy-draft-btn" type="button">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
              <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
            </svg>
            Copy Draft
          </button>
          
          <a href="${gmailUrl}" target="_blank" rel="noopener noreferrer" class="btn btn-gmail btn-sm">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"></path>
              <polyline points="22,6 12,13 2,6"></polyline>
            </svg>
            Open in Gmail (${escapeHTML(draft.assignedAccount.split('@')[0])})
          </a>
        </div>
      `;

      card.querySelector('.copy-draft-btn').addEventListener('click', () => {
        copyToClipboard(`Subject: ${draft.subject}\n\n${draft.body}`);
        showToast(`Copied draft for ${draft.contactName}!`, 'success');
      });

      DOM.draftsList.appendChild(card);
    });
  }

  // --- CLIPBOARD ACTIONS ---
  function copyToClipboard(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).catch(err => {
        fallbackCopyText(text);
      });
    } else {
      fallbackCopyText(text);
    }
  }

  function fallbackCopyText(text) {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    try {
      document.execCommand('copy');
    } catch (err) {
      console.error('Fallback copy failed', err);
    }
    document.body.removeChild(textarea);
  }

  function copyDraftsList(draftsToCopy, label) {
    if (draftsToCopy.length === 0) {
      showToast('No drafts available to copy.', 'info');
      return;
    }

    const formattedText = draftsToCopy.map((d, idx) => {
      return `=== DRAFT ${idx + 1} | Sender: ${d.assignedAccount} | To: ${d.contactEmail || d.contactName} ===
Subject: ${d.subject}

${d.body}`;
    }).join('\n\n' + '-'.repeat(40) + '\n\n');

    copyToClipboard(formattedText);
    showToast(`Copied ${draftsToCopy.length} drafts (${label}) to clipboard!`, 'success');
  }

  // --- TOAST NOTIFICATIONS ---
  function showToast(message, type = 'info') {
    const toast = document.createElement('div');
    toast.className = `toast ${type === 'gmail' ? 'toast-gmail' : ''}`;
    
    let icon = `✓`;
    if (type === 'info') icon = `ℹ`;
    if (type === 'gmail') icon = `✉`;

    toast.innerHTML = `<span>${icon}</span> <span>${escapeHTML(message)}</span>`;
    DOM.toastContainer.appendChild(toast);

    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(10px)';
      toast.style.transition = 'all 0.3s ease';
      setTimeout(() => toast.remove(), 300);
    }, 3000);
  }

  // --- UTILS ---
  function escapeHTML(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  // --- EVENT LISTENERS ---
  function setupEventListeners() {
    const emailInput = document.getElementById('account-email-input') || DOM.accountEmailInput;
    const passInput = document.getElementById('account-pass-input') || DOM.accountPassInput;
    const addBtn = document.getElementById('add-account-btn') || DOM.addAccountBtn;

    if (addBtn) {
      addBtn.addEventListener('click', () => {
        addAccount();
      });
    }

    if (emailInput) {
      emailInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          addAccount();
        }
      });
    }

    if (passInput) {
      passInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          addAccount();
        }
      });
    }

    DOM.loadPresetAccountsBtn.addEventListener('click', () => {
      state.accounts = SAMPLE_ACCOUNTS.map(normalizeAccount);
      saveAccounts();
      showToast(`Loaded ${SAMPLE_ACCOUNTS.length} sender accounts`, 'success');
    });

    const selectAllBtn = document.getElementById('select-all-accounts-btn');
    if (selectAllBtn) {
      selectAllBtn.addEventListener('click', () => {
        state.accounts.forEach(a => { a.selected = true; });
        saveAccounts();
        handleCSVUpdate();
      });
    }

    const deselectAllBtn = document.getElementById('deselect-all-accounts-btn');
    if (deselectAllBtn) {
      deselectAllBtn.addEventListener('click', () => {
        state.accounts.forEach(a => { a.selected = false; });
        saveAccounts();
        handleCSVUpdate();
      });
    }

    const twoDraftsToggle = document.getElementById('two-drafts-toggle');
    const secondDraftSection = document.getElementById('second-draft-section');
    if (twoDraftsToggle && secondDraftSection) {
      twoDraftsToggle.addEventListener('change', (e) => {
        secondDraftSection.classList.toggle('hidden', !e.target.checked);
      });
    }

    const trackingToggle = document.getElementById('enable-tracking-toggle');
    const trackingConfigSection = document.getElementById('tracking-config-section');
    const trackingBaseUrlInput = document.getElementById('tracking-base-url');
    if (trackingBaseUrlInput && (!trackingBaseUrlInput.value || /^https?:\/\/\d+\.\d+\.\d+\.\d+/i.test(trackingBaseUrlInput.value))) {
      trackingBaseUrlInput.value = /^https?:\/\/\d+\.\d+\.\d+\.\d+/i.test(window.location.origin)
        ? 'https://mail.zyloco.store'
        : window.location.origin;
    }
    if (trackingToggle && trackingConfigSection) {
      trackingToggle.addEventListener('change', (e) => {
        trackingConfigSection.classList.toggle('hidden', !e.target.checked);
      });
    }

    const markSentBtn = document.getElementById('mark-sent-btn');
    if (markSentBtn) {
      markSentBtn.addEventListener('click', () => launchCampaign());
    }

    const trackingFilter = document.getElementById('tracking-campaign-filter');
    if (trackingFilter) {
      trackingFilter.addEventListener('change', loadTrackingStats);
    }

    const trackingMultiOnly = document.getElementById('tracking-multi-only');
    if (trackingMultiOnly) {
      trackingMultiOnly.addEventListener('change', loadTrackingStats);
    }

    const syncSentBtn = document.getElementById('sync-sent-imap-btn');
    if (syncSentBtn) {
      syncSentBtn.addEventListener('click', syncSentFromImap);
    }

    const refreshTrackingBtn = document.getElementById('refresh-tracking-btn');
    if (refreshTrackingBtn) {
      refreshTrackingBtn.addEventListener('click', loadTrackingStats);
    }

    loadTrackingStats();
    setupSendDraftsAndDailySentListeners();
    loadDailySentEmails();

    const accountsFileInput = document.getElementById('accounts-csv-file-input');
    if (accountsFileInput) {
      accountsFileInput.addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = (evt) => {
          const text = evt.target.result;
          const { rows } = parseCSV(text);
          let addedCount = 0;
          rows.forEach(r => {
            const email = getFieldValue(r, ['email', 'email_address', 'user', 'to']);
            const pass = getFieldValue(r, ['app_password', 'password', 'pass', 'app_pass']);
            if (email) {
              addAccount(email, pass);
              addedCount++;
            }
          });
          showToast(`Imported ${addedCount} accounts from ${file.name}`, 'success');
        };
        reader.readAsText(file);
      });
    }

    DOM.csvInput.addEventListener('input', handleCSVUpdate);
    DOM.loadSampleBtn.addEventListener('click', () => {
      DOM.csvInput.value = SAMPLE_CSV;
      handleCSVUpdate();
      showToast('Loaded sample CSV data', 'success');
    });

    DOM.csvFileInput.addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (evt) => {
        DOM.csvInput.value = evt.target.result;
        handleCSVUpdate();
        showToast(`Loaded ${file.name}`, 'success');
      };
      reader.readAsText(file);
    });

    DOM.resetTemplateBtn.addEventListener('click', () => {
      DOM.templateSubject.value = DEFAULT_TEMPLATE.subject;
      DOM.templateBody.value = DEFAULT_TEMPLATE.body;
      showToast('Reset template to default', 'info');
    });

    DOM.generateBtn.addEventListener('click', generateCampaign);
    DOM.saveImapDraftsBtn.addEventListener('click', saveDraftsToIMAP);
    DOM.launchCampaignBtn.addEventListener('click', launchCampaign);

    DOM.copyVisibleBtn.addEventListener('click', () => {
      const visible = state.activeFilter === 'ALL'
        ? state.drafts
        : state.drafts.filter(d => d.assignedAccount === state.activeFilter);
      copyDraftsList(visible, state.activeFilter === 'ALL' ? 'All Accounts' : state.activeFilter);
    });

    DOM.copyAllBtn.addEventListener('click', () => {
      copyDraftsList(state.drafts, 'All Accounts');
    });

    // --- Follow-Up Engine ---
    const fuScanBtn = document.getElementById('fu-scan-btn');
    if (fuScanBtn) {
      fuScanBtn.addEventListener('click', runFollowUpScan);
    }
  }

  // ===========================
  // AI FOLLOW-UP ENGINE
  // ===========================
  async function runFollowUpScan() {
    const fuScanBtn = document.getElementById('fu-scan-btn');
    const fuResultsSection = document.getElementById('followup-results-section');
    const fuSummaryRow = document.getElementById('fu-summary-row');
    const fuAccountResults = document.getElementById('fu-account-results');

    const apiKey = (document.getElementById('fu-api-key') || {}).value || '';
    const delayDays = parseInt((document.getElementById('fu-delay-days') || {}).value || '3', 10);
    const maxEmails = parseInt((document.getElementById('fu-max-emails') || {}).value || '50', 10);

    if (!apiKey) {
      showToast('Please enter your OpenRouter API key to use AI Follow-Ups.', 'info');
      return;
    }

    if (state.accounts.length === 0) {
      showToast('Please add at least one sender account before scanning.', 'info');
      return;
    }

    // Update button to loading state
    fuScanBtn.disabled = true;
    fuScanBtn.innerHTML = `<span class="spinner-inline"></span> Scanning & Drafting Follow-Ups... (this may take a few minutes)`;

    try {
      const imapCredentials = state.accounts.map(acc => ({
        email: acc.email,
        password: acc.password,
        host: acc.host || 'imap.gmail.com',
        port: acc.port || 993
      }));

      const resp = await fetch(`${API_BASE_URL}/followups/scan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imapCredentials,
          followUpDelayDays: delayDays,
          maxEmailsPerAccount: maxEmails,
          openRouterApiKey: apiKey
        })
      });

      const data = await resp.json();

      if (!resp.ok || !data.success) {
        showToast('Follow-up scan failed: ' + (data.error || 'Unknown error'), 'error');
        return;
      }

      // Render summary metrics
      const summary = data.summary || {};
      fuSummaryRow.innerHTML = `
        <div class="fu-metric-card">
          <span class="fu-metric-value">${summary.totalScanned || 0}</span>
          <span class="fu-metric-label">Sent Emails Scanned</span>
        </div>
        <div class="fu-metric-card">
          <span class="fu-metric-value">${summary.totalCold || 0}</span>
          <span class="fu-metric-label">Cold Emails Found</span>
        </div>
        <div class="fu-metric-card">
          <span class="fu-metric-value">${summary.totalDrafted || 0}</span>
          <span class="fu-metric-label">Follow-Ups Drafted</span>
        </div>
      `;

      // Render per-account results
      fuAccountResults.innerHTML = '';
      (data.accountResults || []).forEach(acc => {
        const hasErrors = acc.errors && acc.errors.length > 0;
        const errorsHtml = hasErrors
          ? `<div class="fu-errors">⚠️ ${acc.errors.slice(0, 3).map(e => escapeHTML(e)).join('<br>')}</div>`
          : '';

        fuAccountResults.innerHTML += `
          <div class="fu-account-result">
            <div class="fu-account-header">
              <span class="fu-account-email">📧 ${escapeHTML(acc.email)}</span>
              <div class="fu-account-stats">
                <span class="fu-stat">Scanned: <span>${acc.emailsScanned}</span></span>
                <span class="fu-stat warning">Cold: <span>${acc.coldEmailsFound}</span></span>
                <span class="fu-stat success">Drafted: <span>${acc.followUpsDrafted}</span></span>
                <span class="fu-stat">Skipped: <span>${acc.skipped || 0}</span></span>
              </div>
            </div>
            ${errorsHtml}
          </div>
        `;
      });

      fuResultsSection.classList.remove('hidden');

      if (summary.totalDrafted > 0) {
        showToast(`✅ ${summary.totalDrafted} follow-up drafts saved across your Gmail accounts!`, 'success');
      } else if (summary.totalCold === 0) {
        showToast(`Scan complete — no cold emails found older than ${delayDays} days.`, 'info');
      } else {
        showToast(`Found ${summary.totalCold} cold emails but no follow-ups drafted. Check account errors below.`, 'info');
      }

    } catch (err) {
      showToast('Network error during follow-up scan: ' + err.message, 'error');
    } finally {
      fuScanBtn.disabled = false;
      fuScanBtn.innerHTML = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg> Scan Sent Emails & Draft AI Follow-Ups`;
    }
  }

  // --- SEND DRAFTS (2s DELAY) & DAILY SENT EMAILS ---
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

  function isSameLocalDay(isoStr) {
    const dDay = toDubaiDay(isoStr);
    if (!dDay) return false;
    return dDay === toDubaiDay(new Date());
  }

  function applySameDayFilterToDrafts() {
    const onlyTodayEl = document.getElementById('only-today-drafts');
    const onlyToday = onlyTodayEl ? onlyTodayEl.checked : true;
    state.loadedDrafts.forEach(d => {
      if (d.status === 'sent') return;
      if (!d.to) {
        d.checked = false;
        return;
      }
      d.checked = onlyToday ? isSameLocalDay(d.date) : true;
    });
  }

  function getSendSelectedAccounts() {
    return state.accounts.filter(a => a.sendSelected !== false);
  }

  function renderSendAccounts() {
    const listEl = document.getElementById('send-accounts-list');
    const selectedCountEl = document.getElementById('send-accounts-selected-count');
    const totalCountEl = document.getElementById('send-accounts-total-count');
    const accountFilterEl = document.getElementById('sent-account-filter');

    if (totalCountEl) totalCountEl.textContent = state.accounts.length;
    if (selectedCountEl) selectedCountEl.textContent = getSendSelectedAccounts().length;

    if (accountFilterEl) {
      const prev = accountFilterEl.value;
      accountFilterEl.innerHTML = '<option value="">All Accounts</option>';
      state.accounts.forEach(acc => {
        const opt = document.createElement('option');
        opt.value = acc.email;
        opt.textContent = acc.email;
        accountFilterEl.appendChild(opt);
      });
      if (prev && state.accounts.some(a => a.email === prev)) {
        accountFilterEl.value = prev;
      }
    }

    if (!listEl) return;
    listEl.innerHTML = '';

    if (state.accounts.length === 0) {
      listEl.innerHTML = '<span class="helper-text">No accounts added yet. Add sender accounts in Step 1 above.</span>';
      return;
    }

    state.accounts.forEach((acc, idx) => {
      const isSelected = acc.sendSelected !== false;
      const chip = document.createElement('label');
      chip.className = `account-chip${isSelected ? '' : ' unselected'}`;
      chip.title = isSelected ? 'Will send drafts from this account' : 'Excluded from sending drafts';
      chip.innerHTML = `
        <input type="checkbox" class="send-account-checkbox" ${isSelected ? 'checked' : ''}>
        <span>✉ ${escapeHTML(acc.email)} ${acc.password ? '🔑' : '⚠️ No pass'}</span>
      `;
      chip.querySelector('.send-account-checkbox').addEventListener('change', (e) => {
        state.accounts[idx].sendSelected = e.target.checked;
        saveAccounts();
      });
      listEl.appendChild(chip);
    });
  }

  function renderLoadedDrafts(hasLoadedOnce = false, metaInfo = null) {
    const container = document.getElementById('loaded-drafts-container');
    const listEl = document.getElementById('loaded-drafts-list');
    const summaryEl = document.getElementById('loaded-drafts-summary');
    if (!container || !listEl || !summaryEl) return;

    if (state.loadedDrafts.length === 0) {
      if (!hasLoadedOnce) {
        container.classList.add('hidden');
        listEl.innerHTML = '';
        return;
      }
      container.classList.remove('hidden');
      const onlyTodayEl = document.getElementById('only-today-drafts');
      const onlyToday = onlyTodayEl ? onlyTodayEl.checked : true;
      summaryEl.textContent = onlyToday
        ? `0 drafts added today (${toDubaiDay(new Date())} Dubai time)`
        : '0 drafts found in selected accounts';

      const accDetails = (metaInfo && Array.isArray(metaInfo.accounts) ? metaInfo.accounts : [])
        .map(a => {
          if (a.error) return `<div style="color:#ef4444; font-size:0.8rem;">• ${escapeHTML(a.email)}: ${escapeHTML(a.error)}</div>`;
          const newestStr = a.newestDate
            ? new Date(a.newestDate).toLocaleString([], { timeZone: 'Asia/Dubai', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) + ' Dubai'
            : 'none';
          return `<div style="color:var(--text-muted); font-size:0.8rem;">• ${escapeHTML(a.email)}: ${a.totalInFolder || 0} total in Drafts (newest: ${escapeHTML(newestStr)})</div>`;
        })
        .join('');

      listEl.innerHTML = `
        <div style="padding:10px; display:flex; flex-direction:column; gap:6px;">
          <div class="helper-text">${onlyToday ? 'No drafts matched today (Dubai time).' : 'No drafts found in the selected accounts.'}</div>
          ${accDetails}
          ${onlyToday ? '<button id="load-all-older-drafts-btn" class="btn btn-secondary btn-sm" type="button" style="align-self:flex-start; margin-top:4px;">Load All Drafts (Include Older)</button>' : ''}
        </div>
      `;
      const loadAllBtn = document.getElementById('load-all-older-drafts-btn');
      if (loadAllBtn) {
        loadAllBtn.addEventListener('click', () => {
          if (onlyTodayEl) onlyTodayEl.checked = false;
          loadImapDrafts();
        });
      }
      return;
    }

    container.classList.remove('hidden');
    const checkedCount = state.loadedDrafts.filter(d => d.checked && d.status !== 'sent').length;
    const sentCount = state.loadedDrafts.filter(d => d.status === 'sent').length;
    summaryEl.textContent = `${state.loadedDrafts.length} drafts loaded (${checkedCount} queued, ${sentCount} sent)`;

    listEl.innerHTML = '';
    state.loadedDrafts.forEach((d, idx) => {
      const row = document.createElement('div');
      row.className = 'breakdown-item';
      row.style.cssText = 'display:flex; align-items:center; justify-content:space-between; gap:10px; padding:8px 10px;';

      let statusBadge = d.isToday
        ? '<span class="status-badge">Today · Queued</span>'
        : `<span class="status-badge" style="opacity:0.65;">Older (${d.date ? new Date(d.date).toLocaleDateString() : 'no date'})</span>`;
      if (d.status === 'sending') statusBadge = '<span class="status-badge active">Sending...</span>';
      if (d.status === 'sent') statusBadge = '<span class="status-badge" style="background:rgba(16,185,129,0.18);color:#10b981;">✓ Sent</span>';
      if (d.status === 'failed') statusBadge = `<span class="status-badge" style="background:rgba(239,68,68,0.18);color:#ef4444;" title="${escapeHTML(d.error || '')}">Failed</span>`;

      row.innerHTML = `
        <label style="display:flex; align-items:center; gap:8px; flex:1; min-width:0; cursor:pointer;">
          <input type="checkbox" class="draft-queue-checkbox" ${d.checked ? 'checked' : ''} ${d.status === 'sent' || state.isSendingDrafts ? 'disabled' : ''}>
          <div style="min-width:0; flex:1;">
            <div style="font-size:0.85rem; font-weight:600; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">
              ${escapeHTML(d.subject || '(No Subject)')}
            </div>
            <div style="font-size:0.76rem; color:var(--text-muted); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">
              From: ${escapeHTML(d.accountEmail)} → To: ${escapeHTML(d.to || '(no recipient)')}
            </div>
          </div>
        </label>
        ${statusBadge}
      `;

      row.querySelector('.draft-queue-checkbox').addEventListener('change', (e) => {
        state.loadedDrafts[idx].checked = e.target.checked;
        renderLoadedDrafts();
      });

      listEl.appendChild(row);
    });
  }

  async function loadImapDrafts() {
    const selected = getSendSelectedAccounts();
    if (selected.length === 0) {
      showToast('Please select at least 1 account to load drafts from.', 'info');
      return [];
    }

    const loadBtn = document.getElementById('load-imap-drafts-btn');
    const badge = document.getElementById('send-drafts-status-badge');
    if (loadBtn) {
      loadBtn.disabled = true;
      loadBtn.textContent = '⏳ Loading Drafts...';
    }
    if (badge) badge.textContent = 'Loading...';

    const onlyTodayEl = document.getElementById('only-today-drafts');
    const onlyToday = onlyTodayEl ? onlyTodayEl.checked : true;
    const onlyLatestEl = document.getElementById('only-latest-batch-drafts');
    const latestBatchOnly = onlyLatestEl ? onlyLatestEl.checked : true;
    const sendCampSelect = document.getElementById('send-campaign-select');
    const campaignId = sendCampSelect && sendCampSelect.value ? sendCampSelect.value : null;

    try {
      const res = await fetch(`${API_BASE_URL}/drafts/list`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imapCredentials: selected, limitPerAccount: 500, onlyToday, latestBatchOnly, campaignId })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to load drafts');
      }

      const accMap = new Map(selected.map(a => [a.email.toLowerCase(), a]));
      const loaded = [];
      const errors = [];

      (data.accounts || []).forEach(accRes => {
        if (accRes.error) {
          errors.push(`${accRes.email}: ${accRes.error}`);
        }
        const accObj = accMap.get((accRes.email || '').toLowerCase()) || selected.find(a => a.email === accRes.email);
        (accRes.drafts || []).forEach(dr => {
          const isToday = isSameLocalDay(dr.date);
          loaded.push({
            account: accObj,
            accountEmail: accRes.email,
            uid: dr.uid,
            to: dr.to,
            subject: dr.subject,
            date: dr.date,
            isToday,
            messageId: dr.messageId,
            checked: Boolean(dr.to),
            status: 'pending',
            error: null
          });
        });
      });

      state.loadedDrafts = loaded;
      applySameDayFilterToDrafts();
      renderLoadedDrafts(true, data);

      if (badge) badge.textContent = `${loaded.length} Drafts Ready`;
      if (errors.length > 0) {
        showToast(errors[0], 'info');
      } else if (loaded.length === 0) {
        showToast('No drafts found in the selected accounts\' Drafts folders.', 'info');
      } else {
        showToast(`Loaded ${loaded.length} draft(s) from ${selected.length} account(s).`, 'success');
      }
      return loaded;
    } catch (err) {
      if (badge) badge.textContent = 'Error';
      showToast(`Load Drafts Error: ${err.message}`, 'info');
      return [];
    } finally {
      if (loadBtn) {
        loadBtn.disabled = false;
        loadBtn.textContent = '📥 Load Drafts from Selected Accounts';
      }
    }
  }

  let jobPollTimer = null;

  function applyJobStatusToUI(job) {
    if (!job) return;
    const sendBtn = document.getElementById('send-imap-drafts-btn');
    const stopBtn = document.getElementById('stop-send-drafts-btn');
    const loadBtn = document.getElementById('load-imap-drafts-btn');
    const badge = document.getElementById('send-drafts-status-badge');
    const progressBox = document.getElementById('send-progress-box');
    const progressText = document.getElementById('send-progress-text');
    const progressCount = document.getElementById('send-progress-count');
    const progressBar = document.getElementById('send-progress-bar');

    const isRunning = job.status === 'running' || job.status === 'stopping';
    state.isSendingDrafts = isRunning;

    if (sendBtn) sendBtn.disabled = isRunning;
    if (loadBtn) loadBtn.disabled = isRunning;
    if (stopBtn) stopBtn.classList.toggle('hidden', !isRunning);

    if (job.total > 0 && progressBox) {
      progressBox.classList.remove('hidden');
      if (progressText) progressText.textContent = job.statusText || 'Running in background on VPS...';
      if (progressCount) progressCount.textContent = `${job.processed} / ${job.total}`;
      if (progressBar) progressBar.style.width = `${Math.round((job.processed / job.total) * 100)}%`;
    }

    if (badge) {
      if (job.status === 'running') badge.textContent = `Sending (${job.processed}/${job.total})`;
      else if (job.status === 'stopping') badge.textContent = 'Stopping...';
      else if (job.status === 'completed') badge.textContent = `Done (${job.sentCount} sent)`;
      else if (job.status === 'stopped') badge.textContent = `Stopped (${job.sentCount} sent)`;
      else if (job.status === 'error') badge.textContent = 'Error';
    }

    if (Array.isArray(job.items) && job.items.length > 0) {
      const statusMap = new Map(job.items.map(it => [`${(it.accountEmail || '').toLowerCase()}:${it.uid}`, it]));
      if (state.loadedDrafts.length > 0) {
        state.loadedDrafts.forEach(d => {
          const match = statusMap.get(`${(d.accountEmail || '').toLowerCase()}:${d.uid}`);
          if (match) {
            d.status = match.status === 'queued' ? 'pending' : match.status;
            d.error = match.error || null;
            if (match.status === 'sent') d.checked = false;
          }
        });
      } else {
        state.loadedDrafts = job.items.map(it => ({
          accountEmail: it.accountEmail,
          uid: it.uid,
          to: it.to,
          subject: it.subject,
          date: it.date,
          isToday: isSameLocalDay(it.date),
          checked: it.status === 'queued',
          status: it.status === 'queued' ? 'pending' : it.status,
          error: it.error || null
        }));
      }
      renderLoadedDrafts();
    }
  }

  async function pollBackgroundSendJob() {
    try {
      const res = await fetch(`${API_BASE_URL}/drafts/job-status`);
      const data = await res.json();
      if (!data.success || !data.job) return;

      const job = data.job;
      applyJobStatusToUI(job);

      if (job.status === 'running' || job.status === 'stopping') {
        loadDailySentEmails();
        if (!jobPollTimer) {
          jobPollTimer = setTimeout(() => {
            jobPollTimer = null;
            pollBackgroundSendJob();
          }, 1200);
        }
      } else if (job.status !== 'idle') {
        loadDailySentEmails();
        if (jobPollTimer) {
          clearTimeout(jobPollTimer);
          jobPollTimer = null;
        }
      }
    } catch {
      // ignore transient poll errors
    }
  }

  async function sendImapDrafts() {
    if (state.isSendingDrafts) return;

    const selected = getSendSelectedAccounts();
    if (selected.length === 0) {
      showToast('Please select at least 1 account to send drafts from.', 'info');
      return;
    }

    const delayInput = document.getElementById('send-delay-seconds');
    const deleteCheckbox = document.getElementById('delete-draft-after-send');
    const onlyTodayEl = document.getElementById('only-today-drafts');
    const onlyLatestEl = document.getElementById('only-latest-batch-drafts');
    const sendCampSelect = document.getElementById('send-campaign-select');
    const delaySec = Math.max(0, Number(delayInput ? delayInput.value : 2) || 2);
    const delayMs = Math.round(delaySec * 1000);
    const deleteAfterSend = deleteCheckbox ? deleteCheckbox.checked : true;
    const onlyToday = onlyTodayEl ? onlyTodayEl.checked : true;
    const latestBatchOnly = onlyLatestEl ? onlyLatestEl.checked : true;
    const campaignId = sendCampSelect && sendCampSelect.value ? sendCampSelect.value : null;

    let itemsPayload = null;
    if (state.loadedDrafts.length > 0) {
      const queued = state.loadedDrafts.filter(d => d.checked && d.status !== 'sent');
      if (queued.length === 0) {
        showToast('No queued drafts to send. Check at least 1 draft or reload drafts.', 'info');
        return;
      }
      itemsPayload = queued.map(d => ({
        accountEmail: d.accountEmail,
        uid: d.uid,
        to: d.to,
        subject: d.subject,
        date: d.date
      }));
    }

    const sendBtn = document.getElementById('send-imap-drafts-btn');
    if (sendBtn) sendBtn.disabled = true;

    try {
      const res = await fetch(`${API_BASE_URL}/drafts/start-job`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imapCredentials: selected,
          items: itemsPayload,
          delayMs,
          onlyToday,
          latestBatchOnly,
          campaignId,
          deleteAfterSend,
          tzOffsetMinutes: new Date().getTimezoneOffset()
        })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to start background send job');
      }

      applyJobStatusToUI(data.job);
      showToast(`Started background send on VPS (${data.job.total} draft(s), ${delaySec}s delay). You can safely close this tab.`, 'success');
      pollBackgroundSendJob();
    } catch (err) {
      if (sendBtn) sendBtn.disabled = false;
      showToast(`Send Drafts Error: ${err.message}`, 'info');
    }
  }

  function formatDayLabel(dayStr) {
    const todayStr = toDubaiDay(new Date());
    const yestStr = toDubaiDay(Date.now() - 86400000);
    if (dayStr === todayStr) return `Today (${dayStr})`;
    if (dayStr === yestStr) return `Yesterday (${dayStr})`;
    return dayStr;
  }

  async function loadDailySentEmails() {
    const dayFilter = document.getElementById('sent-day-filter');
    const accFilter = document.getElementById('sent-account-filter');
    const listEl = document.getElementById('sent-daily-list');
    const totalEl = document.getElementById('sent-total-count');
    const todayEl = document.getElementById('sent-today-count');
    const daysCountEl = document.getElementById('sent-days-count');
    const todayBadgeEl = document.getElementById('sent-today-badge');

    const selectedDay = dayFilter ? dayFilter.value : '';
    const selectedAcc = accFilter ? accFilter.value : '';

    try {
      const params = new URLSearchParams();
      if (selectedDay) params.set('day', selectedDay);
      if (selectedAcc) params.set('accountEmail', selectedAcc);

      const res = await fetch(`${API_BASE_URL}/sent-emails?${params.toString()}`);
      const data = await res.json();
      if (!data.success) return;

      const todayStr = toDubaiDay(new Date());
      const days = data.days || [];
      const todayBucket = days.find(d => d.day === todayStr);
      const todayCount = todayBucket ? todayBucket.count : 0;

      if (totalEl) totalEl.textContent = data.total || 0;
      if (todayEl) todayEl.textContent = todayCount;
      if (daysCountEl) daysCountEl.textContent = days.length;
      if (todayBadgeEl) todayBadgeEl.textContent = `Today: ${todayCount}`;

      // Populate day dropdown only when viewing All Days so options don't disappear
      if (dayFilter && !selectedDay) {
        dayFilter.innerHTML = '<option value="">All Days</option>';
        days.forEach(d => {
          const opt = document.createElement('option');
          opt.value = d.day;
          opt.textContent = `${formatDayLabel(d.day)} (${d.count})`;
          dayFilter.appendChild(opt);
        });
      }

      if (!listEl) return;
      if (days.length === 0) {
        listEl.innerHTML = '<div class="helper-text">No sent emails logged yet. Send drafts above or click "Sync Sent" to load from IMAP.</div>';
        return;
      }

      listEl.innerHTML = '';
      days.forEach(dayGroup => {
        const accPills = Object.entries(dayGroup.accounts || {})
          .map(([acc, cnt]) => `<span class="status-badge" style="font-size:0.72rem; padding:2px 8px;">${escapeHTML(acc)}: ${cnt}</span>`)
          .join(' ');

        const rowsHtml = (dayGroup.emails || []).map(em => {
          const timeStr = em.sent_at ? new Date(em.sent_at).toLocaleTimeString([], { timeZone: 'Asia/Dubai', hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '';
          return `
            <div class="sent-email-row">
              <span class="sent-row-time">${escapeHTML(timeStr)}</span>
              <span class="sent-row-from" title="${escapeHTML(em.account_email)}">${escapeHTML(em.account_email)}</span>
              <span class="sent-row-to" title="${escapeHTML(em.to_email)}">→ ${escapeHTML(em.to_email)}</span>
              <span class="sent-row-subj" title="${escapeHTML(em.subject)}">${escapeHTML(em.subject)}</span>
            </div>
          `;
        }).join('');

        const card = document.createElement('div');
        card.style.cssText = 'border:1px solid var(--border-color); border-radius:10px; background:var(--bg-input); margin-bottom:10px; overflow:hidden;';
        card.innerHTML = `
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; padding:10px 12px; background:rgba(255,255,255,0.02);">
            <div style="display:flex; align-items:center; gap:8px;">
              <strong>📅 ${escapeHTML(formatDayLabel(dayGroup.day))}</strong>
              <span class="status-badge active">${dayGroup.count} sent</span>
            </div>
            <div style="display:flex; flex-wrap:wrap; gap:6px;">${accPills}</div>
          </div>
          <div>${rowsHtml}</div>
        `;
        listEl.appendChild(card);
      });
    } catch (err) {
      console.error('Failed to load daily sent emails:', err);
    }
  }

  async function syncSentLogFromImap() {
    const selected = getSendSelectedAccounts();
    if (selected.length === 0) {
      showToast('Please select at least 1 account to sync Sent folder.', 'info');
      return;
    }

    const syncBtn = document.getElementById('sync-sent-log-btn');
    if (syncBtn) {
      syncBtn.disabled = true;
      syncBtn.textContent = '⏳ Syncing...';
    }

    try {
      const res = await fetch(`${API_BASE_URL}/sent-emails/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imapCredentials: selected, maxEmailsPerAccount: 50 })
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Sync failed');

      await loadDailySentEmails();
      showToast(`Synced Sent folders (${data.addedCount || 0} new email(s) logged).`, 'success');
      if (data.warnings && data.warnings.length > 0) {
        showToast(data.warnings[0], 'info');
      }
    } catch (err) {
      showToast(`Sync Sent Error: ${err.message}`, 'info');
    } finally {
      if (syncBtn) {
        syncBtn.disabled = false;
        syncBtn.textContent = '🔄 Sync Sent';
      }
    }
  }

  function applyLatestBatchSelection(batch) {
    if (!batch || !Array.isArray(batch.accounts) || batch.accounts.length === 0) return;
    const allowed = new Set(batch.accounts.map(a => String(a || '').trim().toLowerCase()));
    state.accounts.forEach(acc => {
      acc.sendSelected = allowed.has((acc.email || '').trim().toLowerCase());
    });
    state.loadedDrafts = [];
    saveAccounts();
    renderLoadedDrafts(false);
  }

  async function syncLatestDraftedAccounts(showToastMsg = false) {
    try {
      const res = await fetch(`${API_BASE_URL}/drafts/latest-batch`);
      const data = await res.json();
      if (data.success && data.batch) {
        applyLatestBatchSelection(data.batch);
        if (showToastMsg) {
          showToast(`Selected ${data.batch.accounts.length} account(s) from latest drafted batch (${data.batch.drafts?.length || 0} leads).`, 'success');
        }
      } else if (showToastMsg) {
        showToast('No latest drafted batch found yet. Save drafts first.', 'info');
      }
    } catch {}
  }

  function csvEscapeCell(val) {
    const str = String(val === undefined || val === null ? '' : val);
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  }

  let cachedCampaignsSummary = [];

  async function loadSavedCampaignsList() {
    const selectEl = document.getElementById('saved-campaign-select');
    const sendCampSelect = document.getElementById('send-campaign-select');
    if (!selectEl && !sendCampSelect) return;
    try {
      const res = await fetch(`${API_BASE_URL}/campaigns`);
      const data = await res.json();
      if (!data.success) return;

      const list = (data.campaigns || []).filter(c => c.lead_count > 0);
      cachedCampaignsSummary = list;

      const buildOpts = (el, defaultLabel) => {
        if (!el) return;
        const prev = el.value;
        el.innerHTML = `<option value="">${defaultLabel}</option>`;
        list.forEach(c => {
          const opt = document.createElement('option');
          opt.value = c.id;
          const dateStr = c.created_at
            ? new Date(c.created_at).toLocaleString([], { timeZone: 'Asia/Dubai', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
            : '';
          const accCount = Array.isArray(c.draft_breakdown) ? c.draft_breakdown.filter(b => b.status === 'success').length : 0;
          const subjPreview = c.template?.subject ? ` · "${c.template.subject.slice(0, 28)}"` : '';
          opt.textContent = `${c.title} (${c.lead_count} leads${accCount ? `, ${accCount} accs` : ''}${dateStr ? `, ${dateStr}` : ''}${subjPreview})`;
          el.appendChild(opt);
        });
        if (prev) el.value = prev;
      };

      buildOpts(selectEl, 'Select a saved campaign to re-draft...');
      buildOpts(sendCampSelect, 'Latest Drafted Batch (Auto)');
    } catch {}
  }

  async function loadCampaignIntoEditor() {
    const selectEl = document.getElementById('saved-campaign-select');
    const campaignId = selectEl ? selectEl.value : '';
    if (!campaignId) {
      showToast('Please select a saved campaign first.', 'info');
      return;
    }

    try {
      const res = await fetch(`${API_BASE_URL}/campaigns/${encodeURIComponent(campaignId)}`);
      const data = await res.json();
      if (!res.ok || !data.success || !data.campaign) {
        throw new Error(data.error || 'Campaign not found');
      }

      const camp = data.campaign;
      const leads = camp.leads || [];
      if (leads.length === 0) {
        showToast('This campaign has 0 saved leads.', 'info');
        return;
      }

      // Build CSV preserving the exact original columns from when the campaign was first drafted
      const hasRawRows = leads.some(l => l.raw_row && typeof l.raw_row === 'object' && Object.keys(l.raw_row).length > 0);
      let csvLines = [];
      if (hasRawRows) {
        const colSet = new Set();
        leads.forEach(l => {
          if (l.raw_row && typeof l.raw_row === 'object') {
            Object.keys(l.raw_row).forEach(k => colSet.add(k));
          }
        });
        const cols = Array.from(colSet);
        csvLines.push(cols.map(csvEscapeCell).join(','));
        leads.forEach(l => {
          const rowObj = l.raw_row || {};
          csvLines.push(cols.map(c => csvEscapeCell(rowObj[c] !== undefined ? rowObj[c] : '')).join(','));
        });
      } else {
        csvLines.push('first_name,company_name,email,trigger');
        leads.forEach(l => {
          const emailVal = Array.isArray(l.emails) && l.emails.length > 0 ? l.emails.join(', ') : (l.email || '');
          csvLines.push([
            csvEscapeCell(l.first_name || ''),
            csvEscapeCell(l.company_name || ''),
            csvEscapeCell(emailVal),
            csvEscapeCell(l.trigger_note || '')
          ].join(','));
        });
      }
      DOM.csvInput.value = csvLines.join('\n');
      handleCSVUpdate();

      // Load template & variables
      if (camp.template?.subject !== undefined) DOM.templateSubject.value = camp.template.subject;
      if (camp.template?.body !== undefined) DOM.templateBody.value = camp.template.body;
      if (camp.value_prop !== undefined) DOM.valuePropInput.value = camp.value_prop;
      if (camp.sender_name !== undefined) DOM.senderNameInput.value = camp.sender_name;

      // Pre-select the campaign's accounts in Step 1 if recorded
      const campAccs = (camp.draft_breakdown || [])
        .filter(b => b && b.email && b.status === 'success')
        .map(b => b.email.toLowerCase());
      if (campAccs.length > 0) {
        const accSet = new Set(campAccs);
        state.accounts.forEach(a => {
          a.selected = accSet.has((a.email || '').toLowerCase());
        });
        saveAccounts();
      }

      state.loadedCampaignIdForRedraft = camp.id;
      const redraftBar = document.getElementById('redraft-action-bar');
      if (redraftBar) redraftBar.classList.remove('hidden');

      showToast(`Loaded "${camp.title}" (${leads.length} leads). Edit subject/body and click Re-Draft!`, 'success');
    } catch (err) {
      showToast(`Load Campaign Error: ${err.message}`, 'info');
    }
  }

  async function redraftLoadedCampaign() {
    const campaignId = state.loadedCampaignIdForRedraft;
    if (!campaignId) {
      showToast('Load a saved campaign first.', 'info');
      return;
    }

    const selectedAccounts = getSelectedAccounts();
    if (selectedAccounts.length === 0) {
      showToast('Please select at least 1 sender account in Step 1.', 'info');
      return;
    }

    const twoDraftsToggle = document.getElementById('two-drafts-toggle');
    const twoDraftsPerLead = !!(twoDraftsToggle && twoDraftsToggle.checked);
    const subj2El = document.getElementById('template-subject-2');
    const body2El = document.getElementById('template-body-2');
    const secondTemplate = twoDraftsPerLead
      ? { subject: subj2El ? subj2El.value : '', body: body2El ? body2El.value : '' }
      : null;

    const trackingToggle = document.getElementById('enable-tracking-toggle');
    const trackingUrlEl = document.getElementById('tracking-base-url');
    const skipExistingEl = document.getElementById('skip-existing-drafts-toggle');
    const enableTracking = !!(trackingToggle && trackingToggle.checked);
    const trackingBaseUrl = (trackingUrlEl && trackingUrlEl.value.trim()) || window.location.origin;
    const skipExistingDrafts = skipExistingEl ? skipExistingEl.checked : true;

    const redraftBtn = document.getElementById('redraft-campaign-btn');
    if (redraftBtn) {
      redraftBtn.disabled = true;
      redraftBtn.textContent = '⏳ Re-Drafting Campaign to IMAP...';
    }

    try {
      const data = await runSaveDraftsJobWithPolling(
        campaignId,
        {
          force: true,
          imapCredentials: selectedAccounts,
          twoDraftsPerLead,
          secondTemplate,
          enableTracking,
          trackingBaseUrl,
          skipExistingDrafts,
          template: {
            subject: DOM.templateSubject.value,
            body: DOM.templateBody.value
          },
          valueProp: DOM.valuePropInput.value,
          senderName: DOM.senderNameInput.value
        },
        redraftBtn,
        'Re-Drafting'
      );

      generateCampaign();
      renderImapBreakdown(data.summary, state.parsedContacts.length);
      if (data.latestBatch) applyLatestBatchSelection(data.latestBatch);
      loadSavedCampaignsList();
      showToast(`Re-drafted campaign with new subject & copy!`, 'success');
      if (data.warnings && data.warnings.length > 0) {
        showToast(data.warnings[0], 'info');
      }
    } catch (err) {
      showToast(`Re-Draft Error: ${err.message}`, 'info');
    } finally {
      if (redraftBtn) {
        redraftBtn.disabled = false;
        redraftBtn.textContent = '♻ Re-Draft Loaded Campaign with New Subject & Copy';
      }
    }
  }

  async function runSaveDraftsJobWithPolling(campaignId, payload, btnEl, label = 'Saving Drafts') {
    const startRes = await fetch(`${API_BASE_URL}/campaigns/${encodeURIComponent(campaignId)}/start-save-drafts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const startData = await startRes.json();
    if (!startRes.ok || !startData.success) {
      throw new Error(startData.error || 'Failed to start save-drafts job');
    }

    while (true) {
      await new Promise(resolve => setTimeout(resolve, 1200));
      const statusRes = await fetch(`${API_BASE_URL}/campaigns/${encodeURIComponent(campaignId)}/save-drafts-status`);
      const statusData = await statusRes.json();
      if (!statusRes.ok || !statusData.success || !statusData.job) {
        throw new Error(statusData.error || 'Failed to check save-drafts status');
      }
      const job = statusData.job;
      if (btnEl) {
        btnEl.textContent = `⏳ ${label}: ${job.processedLeads || 0} / ${job.totalLeads || 0} leads (${job.draftsAddedTotal || 0} drafts)...`;
      }
      if (job.status === 'completed') {
        return job;
      }
      if (job.status === 'error') {
        throw new Error(job.error || 'Save-drafts job failed');
      }
    }
  }

  function setupSendDraftsAndDailySentListeners() {
    const refreshCampsBtn = document.getElementById('refresh-saved-campaigns-btn');
    if (refreshCampsBtn) refreshCampsBtn.addEventListener('click', loadSavedCampaignsList);

    const loadCampBtn = document.getElementById('load-saved-campaign-btn');
    if (loadCampBtn) loadCampBtn.addEventListener('click', loadCampaignIntoEditor);

    const redraftBtn = document.getElementById('redraft-campaign-btn');
    if (redraftBtn) redraftBtn.addEventListener('click', redraftLoadedCampaign);

    const sendCampSelect = document.getElementById('send-campaign-select');
    if (sendCampSelect) {
      sendCampSelect.addEventListener('change', () => {
        const cid = sendCampSelect.value;
        state.loadedDrafts = [];
        renderLoadedDrafts(false);
        if (!cid) {
          syncLatestDraftedAccounts(false);
          return;
        }
        const camp = cachedCampaignsSummary.find(c => c.id === cid);
        if (camp && Array.isArray(camp.draft_breakdown) && camp.draft_breakdown.length > 0) {
          const allowed = new Set(
            camp.draft_breakdown.filter(b => b && b.email && b.status === 'success').map(b => b.email.toLowerCase())
          );
          if (allowed.size > 0) {
            state.accounts.forEach(acc => {
              acc.sendSelected = allowed.has((acc.email || '').trim().toLowerCase());
            });
            saveAccounts();
          }
        }
      });
    }

    loadSavedCampaignsList();
    const latestAccountsBtn = document.getElementById('select-latest-drafted-accounts-btn');
    if (latestAccountsBtn) {
      latestAccountsBtn.addEventListener('click', () => syncLatestDraftedAccounts(true));
    }

    const sendSelectAllBtn = document.getElementById('send-select-all-btn');
    if (sendSelectAllBtn) {
      sendSelectAllBtn.addEventListener('click', () => {
        state.accounts.forEach(a => { a.sendSelected = true; });
        saveAccounts();
      });
    }

    const sendDeselectAllBtn = document.getElementById('send-deselect-all-btn');
    if (sendDeselectAllBtn) {
      sendDeselectAllBtn.addEventListener('click', () => {
        state.accounts.forEach(a => { a.sendSelected = false; });
        saveAccounts();
      });
    }

    const onlyTodayEl = document.getElementById('only-today-drafts');
    if (onlyTodayEl) {
      onlyTodayEl.addEventListener('change', () => {
        applySameDayFilterToDrafts();
        renderLoadedDrafts();
      });
    }

    const loadDraftsBtn = document.getElementById('load-imap-drafts-btn');
    if (loadDraftsBtn) loadDraftsBtn.addEventListener('click', loadImapDrafts);

    const sendDraftsBtn = document.getElementById('send-imap-drafts-btn');
    if (sendDraftsBtn) sendDraftsBtn.addEventListener('click', sendImapDrafts);

    const stopSendBtn = document.getElementById('stop-send-drafts-btn');
    if (stopSendBtn) {
      stopSendBtn.addEventListener('click', async () => {
        try {
          const res = await fetch(`${API_BASE_URL}/drafts/stop-job`, { method: 'POST' });
          const data = await res.json();
          if (data.success && data.job) applyJobStatusToUI(data.job);
        } catch {}
      });
    }

    const checkAllBtn = document.getElementById('check-all-drafts-btn');
    if (checkAllBtn) {
      checkAllBtn.addEventListener('click', () => {
        state.loadedDrafts.forEach(d => { if (d.status !== 'sent') d.checked = true; });
        renderLoadedDrafts();
      });
    }

    const uncheckAllBtn = document.getElementById('uncheck-all-drafts-btn');
    if (uncheckAllBtn) {
      uncheckAllBtn.addEventListener('click', () => {
        state.loadedDrafts.forEach(d => { if (d.status !== 'sent') d.checked = false; });
        renderLoadedDrafts();
      });
    }

    const dayFilter = document.getElementById('sent-day-filter');
    if (dayFilter) dayFilter.addEventListener('change', loadDailySentEmails);

    const accFilter = document.getElementById('sent-account-filter');
    if (accFilter) accFilter.addEventListener('change', loadDailySentEmails);

    const syncSentLogBtn = document.getElementById('sync-sent-log-btn');
    if (syncSentLogBtn) syncSentLogBtn.addEventListener('click', syncSentLogFromImap);

    const refreshSentLogBtn = document.getElementById('refresh-sent-log-btn');
    if (refreshSentLogBtn) refreshSentLogBtn.addEventListener('click', loadDailySentEmails);

    renderSendAccounts();
    syncLatestDraftedAccounts(false);
    pollBackgroundSendJob();
  }

  document.addEventListener('DOMContentLoaded', init);

})();

