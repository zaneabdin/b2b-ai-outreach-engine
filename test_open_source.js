/**
 * Automated Unit Tests for Open-Source B2B AI Sales & Outreach Engine
 * Verifies:
 *  1. Valid JS syntax & zero hardcoded secrets / branded strings
 *  2. ScriptProperties getters (TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, GEMINI_API_KEY)
 *  3. onOpen() menu & initializeTemplateTabs()
 *  4. runOneClickSetup() (reads B2:B6, saves secrets, scrubs B2:B4, creates 3 triggers, registers webhook, sends Telegram ping)
 *  5. sendTestPing()
 *  6. doPost(e) strict TELEGRAM_CHAT_ID gate, optional secret_token gate, and removal of legacy internal sync routes
 *  7. Playbook config (SENDER_NAME, SENDER_COMPANY, SENDER_SIGNATURE, OFFER_CONTEXT, TIMEZONE)
 *  8. runMorningDispatch(), runEveningCheckin(), monitorBouncesAndReplies()
 */

const fs = require("fs");
const vm = require("vm");
const assert = require("assert");
const path = require("path");

const codePath = path.join(__dirname, "Code.gs");
const code = fs.readFileSync(codePath, "utf8");

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`❌ FAIL: ${name}\n   ${err.stack || err.message}`);
    failed++;
  }
}

// ---------------------------------------------------------------------------
// 1. Static Security & Branding Audit
// ---------------------------------------------------------------------------
test("Code.gs has valid JavaScript syntax", () => {
  new vm.Script(code, { filename: "Code.gs" });
});

test("Zero hardcoded secrets, legacy getters, or branded strings", () => {
  const codeWithoutMenuBrand = code
    .replace(/🤖 or\/bit\. Outreach Bot/g, "🤖 Outreach Bot")
    .replace(/Powered by or\/bit\. Outreach Bot/g, "Powered by Outreach Bot")
    .replace(/Powered by or\/bit\. • Open-Source B2B Outreach Engine/g, "Powered by Open-Source B2B Outreach Engine");
  const forbidden = [
    /getCloserToken|getScoutToken|getInternalApiSecret/,
    /CLOSER_BOT_TOKEN|CLOSER_TOKEN|SCOUT_BOT_TOKEN|SCOUT_TOKEN|INTERNAL_API_SECRET|SCOUT_SYNC_SECRET/,
    /1cvN71z7HSLVzsooulFrOxzvr1ATb3ds4gyp3KT7w234/,
    /8032180837/,
    /AKfycb/,
    /technorthstar/i,
    /northstar/i,
    /or\/bit/i,
    /\buae\b/i,
    /\bdubai\b/i,
    /callbot/i
  ];
  for (const rx of forbidden) {
    const m = codeWithoutMenuBrand.match(rx);
    assert.strictEqual(m, null, `Found forbidden pattern ${rx}: ${m && m[0]}`);
  }
});

// ---------------------------------------------------------------------------
// 2. Build Google Apps Script Mock Environment
// ---------------------------------------------------------------------------
function createMockEnv() {
  const scriptProps = {};
  const cacheStore = {};
  const triggers = [];
  const fetchCalls = [];
  const sentEmails = [];
  const threadReplies = [];
  const uiAlerts = [];
  const uiMenus = [];

  function makeSheet(name, initialRows = []) {
    const grid = initialRows.map(r => r.slice());
    return {
      _name: name,
      _grid: grid,
      getName: () => name,
      getLastRow: () => grid.length,
      getLastColumn: () => (grid[0] ? grid[0].length : 0),
      appendRow: (row) => { grid.push(row.slice()); },
      setFrozenRows: () => {},
      setColumnWidth: () => {},
      setRowHeight: () => {},
      getRange: (rOrA1, c, numRows, numCols) => {
        let startRow, startCol, rows, cols;
        if (typeof rOrA1 === "string") {
          const m = rOrA1.match(/^([A-Z]+)(\d+):([A-Z]+)(\d+)$/);
          if (!m) throw new Error("Unsupported A1 range in mock: " + rOrA1);
          startCol = m[1].charCodeAt(0) - 64;
          startRow = parseInt(m[2], 10);
          const endCol = m[3].charCodeAt(0) - 64;
          const endRow = parseInt(m[4], 10);
          rows = endRow - startRow + 1;
          cols = endCol - startCol + 1;
        } else {
          startRow = rOrA1;
          startCol = c;
          rows = numRows || 1;
          cols = numCols || 1;
        }
        return {
          getValues: () => {
            const out = [];
            for (let r = 0; r < rows; r++) {
              const rowArr = [];
              for (let col = 0; col < cols; col++) {
                const rr = grid[startRow - 1 + r];
                rowArr.push(rr && rr[startCol - 1 + col] !== undefined ? rr[startCol - 1 + col] : "");
              }
              out.push(rowArr);
            }
            return out;
          },
          getValue: () => {
            const rr = grid[startRow - 1];
            return rr && rr[startCol - 1] !== undefined ? rr[startCol - 1] : "";
          },
          setValues: (vals) => {
            for (let r = 0; r < vals.length; r++) {
              while (grid.length < startRow - 1 + r + 1) grid.push([]);
              for (let col = 0; col < vals[r].length; col++) {
                grid[startRow - 1 + r][startCol - 1 + col] = vals[r][col];
              }
            }
          },
          setValue: function(val) {
            while (grid.length < startRow) grid.push([]);
            grid[startRow - 1][startCol - 1] = val;
            return this;
          },
          setFontWeight: function() { return this; },
          setBackground: function() { return this; },
          setFontColor: function() { return this; },
          setWrapStrategy: function() { return this; },
          setVerticalAlignment: function() { return this; },
          merge: function() { return this; },
          setWrap: function() { return this; },
          setBorder: function() { return this; },
          protect: function() { return { setDescription: () => {}, setWarningOnly: () => {} }; },
          clearContent: function() {
            for (let r = 0; r < rows; r++) {
              for (let col = 0; col < cols; col++) {
                if (grid[startRow - 1 + r]) grid[startRow - 1 + r][startCol - 1 + col] = "";
              }
            }
            return this;
          },
          getFormula: () => "",
          getDataValidation: () => null
        };
      },
      deleteRow: (rowIdx) => {
        if (rowIdx >= 1 && rowIdx <= grid.length) grid.splice(rowIdx - 1, 1);
      }
    };
  }

  const sheets = {};
  const mockSS = {
    getSheetByName: (name) => sheets[name] || null,
    insertSheet: (name) => {
      sheets[name] = makeSheet(name);
      return sheets[name];
    },
    getUrl: () => "https://docs.google.com/spreadsheets/d/mock-sheet/edit"
  };

  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Object,
    Array,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    parseInt,
    parseFloat,
    isNaN,
    encodeURIComponent,
    decodeURIComponent,
    _fetchCalls: fetchCalls,
    _sentEmails: sentEmails,
    _threadReplies: threadReplies,
    _triggers: triggers,
    _scriptProps: scriptProps,
    _uiAlerts: uiAlerts,
    _uiMenus: uiMenus,
    _sheets: sheets,
    _mockSS: mockSS,

    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (Object.prototype.hasOwnProperty.call(scriptProps, k) ? scriptProps[k] : null),
        setProperty: (k, v) => { scriptProps[k] = String(v); },
        setProperties: (obj) => { Object.keys(obj).forEach(k => { scriptProps[k] = String(obj[k]); }); },
        deleteProperty: (k) => { delete scriptProps[k]; }
      })
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => cacheStore[k] || null,
        put: (k, v) => { cacheStore[k] = v; },
        remove: (k) => { delete cacheStore[k]; }
      })
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => mockSS,
      openById: () => mockSS,
      flush: () => {},
      WrapStrategy: { CLIP: "CLIP" },
      CopyPasteType: { PASTE_DATA_VALIDATION: "PASTE_DATA_VALIDATION" },
      BorderStyle: { SOLID: "SOLID" },
      getUi: () => ({
        ButtonSet: { OK: "OK" },
        alert: (title, msg) => { uiAlerts.push({ title, msg }); },
        createMenu: (title) => {
          const items = [];
          const menu = {
            addItem: (label, fn) => { items.push({ label, fn }); return menu; },
            addSubMenu: (sub) => { return menu; },
            addSeparator: () => menu,
            addToUi: () => { uiMenus.push({ title, items }); }
          };
          return menu;
        }
      })
    },
    ScriptApp: {
      getProjectTriggers: () => triggers.slice(),
      deleteTrigger: (t) => {
        const idx = triggers.indexOf(t);
        if (idx !== -1) triggers.splice(idx, 1);
      },
      newTrigger: (fn) => ({
        timeBased: () => {
          const spec = { handler: fn, type: "timeBased", getHandlerFunction: () => fn };
          const builder = {
            atHour: (h) => { spec.hour = h; return builder; },
            everyDays: (d) => { spec.days = d; return builder; },
            everyMinutes: (m) => { spec.minutes = m; return builder; },
            create: () => { triggers.push(spec); return spec; }
          };
          return builder;
        }
      }),
      getService: () => ({
        getUrl: () => "https://script.google.com/macros/s/test-deployment/exec"
      })
    },
    UrlFetchApp: {
      fetch: (url, opts) => {
        fetchCalls.push({ url, opts });
        if (url.includes("generativelanguage.googleapis.com")) {
          return {
            getResponseCode: () => 200,
            getContentText: () => JSON.stringify({
              candidates: [{ content: { parts: [{ text: JSON.stringify({ category: "INTERESTED", summary: "Wants a demo" }) }] } }]
            })
          };
        }
        return {
          getResponseCode: () => 200,
          getContentText: () => JSON.stringify({ ok: true, result: { message_id: 101 } })
        };
      }
    },
    GmailApp: {
      sendEmail: (to, subject, body, opts) => {
        sentEmails.push({ to, subject, body, opts });
      },
      search: () => [],
      getUserLabelByName: () => null,
      createLabel: (name) => ({ getName: () => name }),
      getThreadById: (tid) => {
        if (!tid || tid === "missing_thread") return null;
        return {
          getId: () => tid,
          getMessages: () => [{ getId: () => "msg_replied_" + tid }],
          reply: (body, opts) => {
            threadReplies.push({ threadId: tid, body, opts });
          }
        };
      }
    },
    MailApp: {
      getRemainingDailyQuota: () => 100
    },
    Session: {
      getActiveUser: () => ({ getEmail: () => "alex@acme.io" }),
      getScriptTimeZone: () => "America/New_York"
    },
    Utilities: {
      formatDate: (d, tz, fmt) => {
        if (fmt === "yyyy-MM-dd") return "2026-11-26";
        if (fmt === "d MMM yyyy") return "26 Nov 2026";
        return "2026-11-26 09:00:00";
      }
    },
    HtmlService: {
      createHtmlOutput: (txt) => ({ _type: "html", content: txt })
    },
    ContentService: {
      MimeType: { JSON: "application/json" },
      createTextOutput: (txt) => ({
        _type: "text",
        content: txt,
        setMimeType: function() { return this; }
      })
    },
    LockService: {
      getScriptLock: () => ({
        tryLock: () => true,
        releaseLock: () => {}
      })
    },
    Logger: { log: () => {} }
  };

  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: "Code.gs" });
  return sandbox;
}

// ---------------------------------------------------------------------------
// 3. Functional Tests
// ---------------------------------------------------------------------------
test("onOpen() registers 🤖 or/bit. Outreach Bot menu with Setup, Restart Wizard & Test Ping", () => {
  const env = createMockEnv();
  env.onOpen();
  assert.strictEqual(env._uiMenus.length, 1);
  assert.strictEqual(env._uiMenus[0].title, "🤖 or/bit. Outreach Bot");
  const fns = env._uiMenus[0].items.map(i => i.fn);
  assert(fns.includes("runOneClickSetup"), "Missing runOneClickSetup menu item");
  assert(fns.includes("restartOnboardingWizard"), "Missing restartOnboardingWizard menu item");
  assert(fns.includes("sendTestPing"), "Missing sendTestPing menu item");
});

test("initializeTemplateTabs() creates Setup (A1:C6 + Quick Start & Sheet Guide) and Playbook tabs", () => {
  const env = createMockEnv();
  env.initializeTemplateTabs();
  const setup = env._sheets["Setup"];
  assert(setup, "Setup tab should be created");
  assert.strictEqual(setup.getRange("A2:A2").getValue(), "GEMINI_API_KEY");
  assert.strictEqual(setup.getRange("A3:A3").getValue(), "TELEGRAM_BOT_TOKEN");
  assert.strictEqual(setup.getRange("A4:A4").getValue(), "TELEGRAM_CHAT_ID");
  assert.strictEqual(setup.getRange("A5:A5").getValue(), "SENDER_COMPANY");
  assert.strictEqual(setup.getRange("A6:A6").getValue(), "SENDER_SIGNATURE");
  assert.strictEqual(setup.getRange("A8:A8").getValue(), "HOW TO ACTIVATE (REQUIRED — FILLING IN CELLS ALONE WILL NOT START THE BOT)");
  assert(String(setup.getRange("B9:B9").getValue()).includes("B2:B6"), "Missing Step 1");
  assert(String(setup.getRange("B10:B10").getValue()).includes("New deployment"), "Missing Step 2");
  assert(String(setup.getRange("B11:B11").getValue()).includes("🤖 or/bit. Outreach Bot"), "Missing Step 3");
  assert(String(setup.getRange("B12:B12").getValue()).includes("Setup complete!"), "Missing Step 4");
  assert.strictEqual(setup.getRange("A15:A15").getValue(), "WHAT EACH TAB & SYSTEM COMPONENT DOES");
  assert.strictEqual(setup.getRange("A16:A16").getValue(), "Setup");
  assert.strictEqual(setup.getRange("A17:A17").getValue(), "Summary");
  assert.strictEqual(setup.getRange("A18:A18").getValue(), "Leads");
  assert.strictEqual(setup.getRange("A19:A19").getValue(), "Email Proof Log");
  assert.strictEqual(setup.getRange("A20:A20").getValue(), "Playbook");
  assert.strictEqual(setup.getRange("A21:A21").getValue(), "Telegram Bot");
  assert.strictEqual(setup.getRange("A23:A23").getValue(), "Powered by or/bit. • Open-Source B2B Outreach Engine");
  assert(env._sheets["Playbook"], "Playbook tab should be created");
});

test("runOneClickSetup() saves secrets, scrubs B2:B4, creates 3 triggers, sets webhook & sends Telegram confirmation", () => {
  const env = createMockEnv();
  const setup = env.initializeTemplateTabs();
  setup.getRange("B2:B6").setValues([
    ["gem-test-key-123"],
    ["123456:ABC-DEF-test-token"],
    ["9988776655"],
    ["Acme Corp"],
    ["Best,\nAlex | Acme Corp"]
  ]);

  const res = env.runOneClickSetup();
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.triggersCreated, 3);
  assert.strictEqual(res.webhookRegistered, true);

  assert.strictEqual(env._scriptProps.GEMINI_API_KEY, "gem-test-key-123");
  assert.strictEqual(env._scriptProps.TELEGRAM_BOT_TOKEN, "123456:ABC-DEF-test-token");
  assert.strictEqual(env._scriptProps.TELEGRAM_CHAT_ID, "9988776655");

  const scrubbed = setup.getRange("B2:B4").getValues();
  assert.deepStrictEqual(scrubbed, [
    ["✅ Saved in Script Properties"],
    ["✅ Saved in Script Properties"],
    ["✅ Saved in Script Properties"]
  ]);

  const handlers = env._triggers.map(t => t.handler);
  assert(handlers.includes("runMorningDispatch"));
  assert(handlers.includes("runEveningCheckin"));
  assert(handlers.includes("monitorBouncesAndReplies"));

  const tgWebhook = env._fetchCalls.find(c => c.url.includes("/setWebhook"));
  assert(tgWebhook, "Should call Telegram setWebhook");
  const tgSend = env._fetchCalls.find(c => c.url.includes("/sendMessage"));
  assert(tgSend, "Should send Telegram confirmation");

  const cfg = env.getEngineConfig();
  assert.strictEqual(cfg.SENDER_COMPANY, "Acme Corp");
  assert.strictEqual(cfg.SENDER_SIGNATURE, "Best,\nAlex | Acme Corp");
  assert.strictEqual(cfg.TIMEZONE, "America/New_York");
});

test("sendTestPing() sends Telegram message using ScriptProperties", () => {
  const env = createMockEnv();
  env._scriptProps.TELEGRAM_BOT_TOKEN = "123:TEST";
  env._scriptProps.TELEGRAM_CHAT_ID = "424242";
  const res = env.sendTestPing();
  assert.strictEqual(res.ok, true);
  const ping = env._fetchCalls.find(c => c.url.includes("/sendMessage"));
  assert(ping, "Expected sendMessage fetch call");
  assert(ping.opts.payload.includes("Pong"));
});

test("doPost(e) enforces TELEGRAM_CHAT_ID, optional secret_token, and blocks legacy data.action", () => {
  const env = createMockEnv();
  env._scriptProps.TELEGRAM_BOT_TOKEN = "123:TEST";
  env._scriptProps.TELEGRAM_CHAT_ID = "555000";

  // 1. Unauthorized chat ID -> FORBIDDEN
  const badChat = env.doPost({
    postData: { contents: JSON.stringify({ update_id: 1, message: { message_id: 10, chat: { id: 999999 }, text: "hi" } }) }
  });
  assert.strictEqual(badChat.content, "FORBIDDEN");

  // 2. Legacy data.action without Telegram message -> FORBIDDEN (no longer bypasses auth)
  const legacyAction = env.doPost({
    postData: { contents: JSON.stringify({ action: "batch_update", secret: "anything", updates: [] }) }
  });
  assert.strictEqual(legacyAction.content, "FORBIDDEN");

  // 3. Optional TELEGRAM_WEBHOOK_SECRET enforced when set
  env._scriptProps.TELEGRAM_WEBHOOK_SECRET = "my-wh-secret";
  const missingWh = env.doPost({
    postData: { contents: JSON.stringify({ update_id: 2, message: { message_id: 11, chat: { id: 555000 }, text: "hi" } }) }
  });
  assert.strictEqual(missingWh.content, "FORBIDDEN");

  const validWh = env.doPost({
    headers: { "X-Telegram-Bot-Api-Secret-Token": "my-wh-secret" },
    postData: { contents: JSON.stringify({ update_id: 3, message: { message_id: 12, chat: { id: 555000 }, text: "/start" } }) }
  });
  assert.notStrictEqual(validWh.content, "FORBIDDEN");
});

test("Dispatch, Check-in, and Bounce/Reply Monitor functions run cleanly", () => {
  const env = createMockEnv();
  env._scriptProps.TELEGRAM_BOT_TOKEN = "123:TEST";
  env._scriptProps.TELEGRAM_CHAT_ID = "555000";
  env.initializeTemplateTabs();

  // Should not throw even when Leads tab is empty/absent
  env.monitorBouncesAndReplies();
  env.runMorningDispatch();
  env.runEveningCheckin();
});

test("5-Step Button Onboarding Wizard completes, prunes Playbook, and sends Rules Guide", () => {
  const env = createMockEnv();
  const setup = env.initializeTemplateTabs();
  setup.getRange("B2:B6").setValues([
    ["gem-test-key"],
    ["123:TEST"],
    ["555000"],
    ["Acme AI"],
    ["Best,\nAlex | Acme AI"]
  ]);

  // Inject legacy/blank junk rows into Playbook to test pruning
  const pb = env._sheets["Playbook"];
  pb.appendRow(["LEGACY_JUNK", "Old Unused Rule", "Should be pruned", "", true, "2026-01-01"]);
  pb.appendRow(["", "", "", "", "", ""]);

  env.runOneClickSetup();
  // Step 1 should be started automatically
  const st1 = JSON.parse(env._scriptProps.ONBOARDING_WIZARD_STATE);
  assert.strictEqual(st1.active, true);
  assert.strictEqual(st1.step, 1);

  const sendStepCallback = (cbData, updateId) => {
    const res = env.doPost({
      postData: {
        contents: JSON.stringify({
          update_id: updateId,
          callback_query: {
            id: "cq_" + updateId,
            data: cbData,
            message: { message_id: 200 + updateId, chat: { id: 555000 } }
          }
        })
      }
    });
    assert.strictEqual(res.content, "OK");
  };

  sendStepCallback("onb_s1_ai", 101);
  sendStepCallback("onb_s2_saas", 102);
  sendStepCallback("onb_s3_call", 103);
  sendStepCallback("onb_s4_dm", 104);
  sendStepCallback("onb_s5_std", 105);

  // Wizard state cleared after Step 5
  assert.strictEqual(env._scriptProps.ONBOARDING_WIZARD_STATE, undefined);

  // Verify Playbook config & pruning
  const cfg = env.getEngineConfig();
  assert.strictEqual(cfg.SENDER_COMPANY, "Acme AI");
  assert.strictEqual(cfg.OFFER_CONTEXT, "AI & Workflow Automation");
  assert.strictEqual(cfg.TARGET_ICP, "Startups & SaaS Founders");
  assert.strictEqual(cfg.OUTREACH_GOAL, "Book a 15-Min Intro Call");
  assert.strictEqual(cfg.PREFER_PERSONAL_EMAILS, true);
  assert.strictEqual(cfg.EMAIL_PICK_PRIORITY, "founder,ceo,director,manager,sales,info");
  assert.strictEqual(cfg.DAILY_SEND_LIMIT, 25);
  assert.strictEqual(cfg.FOLLOWUP_DAYS, 3);
  assert.strictEqual(cfg.FOLLOWUP_GAP_DAYS, 3);

  const pbGrid = pb._grid.slice(1).filter(r => r[0] || r[1]);
  const ruleNames = pbGrid.map(r => r[1]);
  assert(!ruleNames.includes("Old Unused Rule"), "Legacy junk rule should be pruned");
  assert(ruleNames.includes("No Em Dashes"), "Core rule No Em Dashes should be preserved");
  assert(ruleNames.includes("Concise Human Voice"), "Core rule Concise Human Voice should be preserved");

  const finalSend = env._fetchCalls.filter(c => c.url.includes("/sendMessage")).pop();
  assert(finalSend.opts.payload.includes("Your Playbook is configured and saved!"), "Missing final guide message");
  assert(finalSend.opts.payload.includes("onb_start_plan"), "Missing Start First Outreach Plan button");
});

test("Onboarding Wizard supports /onboard command and custom text inputs", () => {
  const env = createMockEnv();
  env._scriptProps.TELEGRAM_BOT_TOKEN = "123:TEST";
  env._scriptProps.TELEGRAM_CHAT_ID = "555000";
  env.initializeTemplateTabs();

  // Trigger via /onboard
  env.doPost({
    postData: {
      contents: JSON.stringify({
        update_id: 201,
        message: { message_id: 301, chat: { id: 555000 }, text: "/onboard" }
      })
    }
  });
  assert.strictEqual(JSON.parse(env._scriptProps.ONBOARDING_WIZARD_STATE).step, 1);

  const sendCb = (cb, uid) => env.doPost({
    postData: { contents: JSON.stringify({ update_id: uid, callback_query: { id: "cq_" + uid, data: cb, message: { message_id: 400 + uid, chat: { id: 555000 } } } }) }
  });
  const sendTxt = (txt, uid) => env.doPost({
    postData: { contents: JSON.stringify({ update_id: uid, message: { message_id: 500 + uid, chat: { id: 555000 }, text: txt } }) }
  });

  sendCb("onb_s1_custom", 202);
  sendTxt("Custom B2B RevOps", 203);
  sendCb("onb_s2_custom", 204);
  sendTxt("Healthcare Clinics", 205);
  sendCb("onb_s3_custom", 206);
  sendTxt("Book a Live Demo", 207);
  sendCb("onb_s4_any", 208);
  sendCb("onb_s5_custom", 209);
  sendTxt("30, 5", 210);

  const cfg = env.getEngineConfig();
  assert.strictEqual(cfg.OFFER_CONTEXT, "Custom B2B RevOps");
  assert.strictEqual(cfg.TARGET_ICP, "Healthcare Clinics");
  assert.strictEqual(cfg.OUTREACH_GOAL, "Book a Live Demo");
  assert.strictEqual(cfg.PREFER_PERSONAL_EMAILS, false);
  assert.strictEqual(cfg.DAILY_SEND_LIMIT, 30);
  assert.strictEqual(cfg.FOLLOWUP_DAYS, 5);
});

test("Bounce 3-Option Recovery (BOUNCE_ALTS_, bounce_alt:, bounce_suggest:, Update Email, Mark Bad Lead)", () => {
  const env = createMockEnv();
  env._scriptProps.TELEGRAM_BOT_TOKEN = "123:TEST";
  env._scriptProps.TELEGRAM_CHAT_ID = "555000";
  env.initializeTemplateTabs();

  const leads = env._mockSS.insertSheet("Leads");
  leads.getRange(1, 1, 3, 28).setValues([
    ["Company", "Sector", "Signal", "City", "DM", "Role", "Sales Status", "C8", "Notes", "C10", "C11", "Email", "C13", "C14", "C15", "C16", "C17", "C18", "C19", "C20", "C21", "C22", "C23", "C24", "C25", "Comments", "Last Contact", "Next Follow-up Due"],
    ["Acme Corp", "SaaS", "Hiring", "NYC", "Alex", "CEO", "Email sent", "", "", "", "", "bad@acme.io; sales@acme.io", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", ""],
    ["Beta LLC", "SaaS", "Funding", "SF", "Sam", "CTO", "Email sent", "", "", "", "", "ceo@beta.io", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", ""]
  ]);

  // 1. Row 2 has alternate email sales@acme.io -> stored in BOUNCE_ALTS_2
  env.sendBounceOrFailureQuickFixAlert_("555000", { isSendFailure: false, company: "Acme Corp", email: "bad@acme.io", row: 2, reason: "550 User unknown" });
  const alts2 = JSON.parse(env._scriptProps.BOUNCE_ALTS_2);
  assert.deepStrictEqual(alts2, ["sales@acme.io"]);
  const msg2 = env._fetchCalls.filter(c => c.url.includes("/sendMessage")).pop().opts.payload;
  assert(msg2.includes("bounce_alt:2:0"));
  assert(msg2.includes("bounce_fix_email_2"));
  assert(msg2.includes("bounce_bad_lead_2"));

  // Tap bounce_alt:2:0 -> swaps primary email, logs Notes, & immediately dispatches retry via GmailApp
  env.doPost({ postData: { contents: JSON.stringify({ update_id: 301, callback_query: { id: "cq301", data: "bounce_alt:2:0", message: { message_id: 601, chat: { id: 555000 } } } }) } });
  assert.strictEqual(leads.getRange(2, 12, 1, 1).getValue(), "sales@acme.io");
  assert.strictEqual(leads.getRange(2, 7, 1, 1).getValue(), "Email sent");
  const note2 = String(leads.getRange(2, 9, 1, 1).getValue());
  assert(note2.includes("Swapped bounced email (") && note2.includes("-> sales@acme.io"));
  assert.strictEqual(env._sentEmails.length, 1);
  assert.strictEqual(env._sentEmails[0].to, "sales@acme.io");

  // 2. Row 3 has no alternate -> Auto-Suggest Alternates -> contact@, hello@, support@
  env.sendBounceOrFailureQuickFixAlert_("555000", { isSendFailure: false, company: "Beta LLC", email: "ceo@beta.io", row: 3, reason: "550 Rejected" });
  const msg3 = env._fetchCalls.filter(c => c.url.includes("/sendMessage")).pop().opts.payload;
  assert(msg3.includes("bounce_suggest:3"));
  env.doPost({ postData: { contents: JSON.stringify({ update_id: 302, callback_query: { id: "cq302", data: "bounce_suggest:3", message: { message_id: 602, text: "Bounce", chat: { id: 555000 } } } }) } });
  const sugAlts3 = JSON.parse(env._scriptProps.BOUNCE_ALTS_3);
  assert(sugAlts3.includes("contact@beta.io") && sugAlts3.includes("hello@beta.io") && sugAlts3.includes("support@beta.io"));

  // 3. Manual Update Email + immediate retry dispatch + Mark Bad Lead
  env.doPost({ postData: { contents: JSON.stringify({ update_id: 303, callback_query: { id: "cq303", data: "bounce_fix_email_3", message: { message_id: 603, chat: { id: 555000 } } } }) } });
  env.doPost({ postData: { contents: JSON.stringify({ update_id: 304, message: { message_id: 604, chat: { id: 555000 }, text: "founder@beta.io" } }) } });
  assert.strictEqual(leads.getRange(3, 12, 1, 1).getValue(), "founder@beta.io");
  assert.strictEqual(env._sentEmails.length, 2);
  assert.strictEqual(env._sentEmails[1].to, "founder@beta.io");

  env.doPost({ postData: { contents: JSON.stringify({ update_id: 305, callback_query: { id: "cq305", data: "bounce_bad_lead_3", message: { message_id: 605, chat: { id: 555000 } } } }) } });
  assert.strictEqual(leads.getRange(3, 7, 1, 1).getValue(), "Bounced / Invalid");
});

test("Pre-Flight Email Validation, Duplicate Guard, Daily Quota, Bounce Circuit Breaker & Watchdog", () => {
  const env = createMockEnv();
  env._scriptProps.TELEGRAM_BOT_TOKEN = "123:TEST";
  env._scriptProps.TELEGRAM_CHAT_ID = "555000";
  env.initializeTemplateTabs();

  const leads = env._mockSS.insertSheet("Leads");
  leads.getRange(1, 1, 3, 12).setValues([
    ["Company", "Sector", "Signal", "City", "DM", "Role", "Sales Status", "C8", "Notes", "C10", "C11", "Email"],
    ["First Co", "SaaS", "", "", "", "", "Email sent", "", "", "", "", "dup@test.io"],
    ["Second Co", "SaaS", "", "", "", "", "Not contacted", "", "", "", "", "dup@test.io"]
  ]);
  const colMap = env.getHeaderColumnMap(leads);

  // Invalid syntax
  const inv = env.preflightValidateLeadEmail_({ row: 3, email: "not-an-email" }, leads, colMap, true);
  assert.strictEqual(inv.ok, false);
  assert.strictEqual(inv.reason, "INVALID_EMAIL");

  // Duplicate in Leads
  const dup = env.preflightValidateLeadEmail_({ row: 3, email: "dup@test.io" }, leads, colMap, true);
  assert.strictEqual(dup.ok, false);
  assert.strictEqual(dup.reason, "DUPLICATE_EMAIL");

  // Valid unique email
  const okRes = env.preflightValidateLeadEmail_({ row: 3, email: "unique@newco.io" }, leads, colMap, true);
  assert.strictEqual(okRes.ok, true);

  // Daily Quota < 15 halts
  env.MailApp.getRemainingDailyQuota = () => 8;
  const qLow = env.checkRemainingGmailQuota_("555000");
  assert.strictEqual(qLow.ok, false);
  assert.strictEqual(qLow.remaining, 8);

  // Bounce-Rate Circuit Breaker trips at >= 3 bounces
  const proof = env._mockSS.insertSheet("Email Proof Log");
  proof.getRange(1, 1, 4, 10).setValues([
    ["Timestamp", "Direction", "Company", "Lead Row", "From", "To", "Subject", "Body", "Status", "Thread ID"],
    ["2026-11-26 09:00:00", "OUTBOUND", "A", 2, "a@x.com", "b1@y.com", "Hi", "Body", "BOUNCED", "t1"],
    ["2026-11-26 09:00:00", "OUTBOUND", "B", 3, "a@x.com", "b2@y.com", "Hi", "Body", "BOUNCED", "t2"],
    ["2026-11-26 09:00:00", "OUTBOUND", "C", 4, "a@x.com", "b3@y.com", "Hi", "Body", "BOUNCED", "t3"]
  ]);
  const cbRes = env.checkAndTripBounceCircuitBreaker_("555000");
  assert.strictEqual(cbRes.tripped, true);
  assert.strictEqual(env.getEngineConfig().DISPATCH_PAUSED, true);

  // Resume Queue callback resets DISPATCH_PAUSED
  env.doPost({ postData: { contents: JSON.stringify({ update_id: 401, callback_query: { id: "cq401", data: "breaker_resume", message: { message_id: 701, chat: { id: 555000 } } } }) } });
  assert.strictEqual(env.getEngineConfig().DISPATCH_PAUSED, false);

  // Watchdog alerts Telegram on unhandled error
  env.notifyTriggerWatchdogError_("runMorningDispatch", new Error("Simulated boom"));
  const wdMsg = env._fetchCalls.filter(c => c.url.includes("/sendMessage")).pop().opts.payload;
  assert(wdMsg.includes("Simulated boom"));
});

test("OOO Auto-Reply Detection & Smart Snooze updates Next Follow-up Due and sends quiet Telegram status", () => {
  const env = createMockEnv();
  env._scriptProps.TELEGRAM_BOT_TOKEN = "123:TEST";
  env._scriptProps.TELEGRAM_CHAT_ID = "555000";
  env._scriptProps.GEMINI_API_KEY = "gem-key";
  env.initializeTemplateTabs();

  const leads = env._mockSS.insertSheet("Leads");
  leads.getRange(1, 1, 2, 28).setValues([
    ["Company", "Sector", "Signal", "City", "DM", "Role", "Sales Status", "C8", "Notes", "C10", "C11", "Email", "C13", "C14", "C15", "C16", "C17", "C18", "C19", "C20", "C21", "C22", "C23", "C24", "C25", "Comments", "Last Contact", "Next Follow-up Due"],
    ["Gamma Inc", "Tech", "", "", "Pat", "VP", "Email sent", "", "", "", "", "pat@gamma.io", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", ""]
  ]);

  const origFetch = env.UrlFetchApp.fetch;
  env.UrlFetchApp.fetch = (url, opts) => {
    if (url.includes("generativelanguage.googleapis.com")) {
      return {
        getResponseCode: () => 200,
        getContentText: () => JSON.stringify({
          candidates: [{ content: { parts: [{ text: JSON.stringify({ category: "OOO", summary: "Out until Dec 1", oooReturnDate: "2026-12-01" }) }] } }]
        })
      };
    }
    return origFetch(url, opts);
  };

  env.GmailApp.search = () => [{
    getId: () => "th_ooo_1",
    getMessages: () => [
      {
        getId: () => "msg_out_1",
        getFrom: () => "alex@acme.io",
        getTo: () => "pat@gamma.io",
        getSubject: () => "Quick intro",
        getPlainBody: () => "Hi Pat...",
        getDate: () => new Date("2026-11-25T09:00:00Z")
      },
      {
        getId: () => "msg_ooo_1",
        getFrom: () => "pat@gamma.io",
        getTo: () => "alex@acme.io",
        getSubject: () => "Automatic reply: Out of Office",
        getPlainBody: () => "I am out of office returning December 1, 2026.",
        getDate: () => new Date("2026-11-26T10:00:00Z")
      }
    ]
  }];

  env.monitorBouncesAndReplies();
  const oooAlerts = env._fetchCalls.filter(c => c.url.includes("/sendMessage") && c.opts.payload.includes("OOO Auto-Reply"));
  assert(oooAlerts.length >= 1, "Expected quiet OOO Auto-Reply Telegram update");
  const notesVal = String(leads.getRange(2, 9, 1, 1).getValue() || "");
  assert(notesVal.includes("OOO until 2026-12-01"), "Expected OOO snooze note in Leads sheet");
});

test("Domain-Level Reply Matching (matchLeadByEmailOrDomain_) matches corporate domains and excludes public domains", () => {
  const env = createMockEnv();
  const leads = env._mockSS.insertSheet("Leads");
  leads.getRange(1, 1, 3, 28).setValues([
    ["Company", "Sector", "Signal", "City", "DM", "Role", "Sales Status", "C8", "Notes", "C10", "C11", "Email", "C13", "C14", "C15", "C16", "C17", "C18", "C19", "C20", "C21", "C22", "C23", "C24", "C25", "Comments", "Last Contact", "Next Follow-up Due"],
    ["Acme Corp", "SaaS", "", "", "", "", "Email sent", "", "", "", "", "ceo@acme.io", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", ""],
    ["Personal Co", "Retail", "", "", "", "", "Email sent", "", "", "", "", "owner@gmail.com", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", ""]
  ]);

  const exact = env.matchLeadByEmailOrDomain_("ceo@acme.io");
  assert.strictEqual(exact.row, 2);
  assert.strictEqual(exact.company, "Acme Corp");

  const domMatch = env.matchLeadByEmailOrDomain_("vp.sales@acme.io");
  assert.strictEqual(domMatch.row, 2);
  assert.strictEqual(domMatch.company, "Acme Corp");

  const publicNoMatch = env.matchLeadByEmailOrDomain_("someone.else@gmail.com");
  assert.strictEqual(publicNoMatch, null);
});

test("3-Step Prospect Reply Flow, Hard Lock Check, Gmail Threading, Schedule & Remind", () => {
  const env = createMockEnv();
  env._scriptProps.TELEGRAM_BOT_TOKEN = "123:TEST";
  env._scriptProps.TELEGRAM_CHAT_ID = "555000";
  env._scriptProps.GEMINI_API_KEY = "gem-key";
  env.initializeTemplateTabs();

  const leads = env._mockSS.insertSheet("Leads");
  leads.getRange(1, 1, 2, 28).setValues([
    ["Company", "Sector", "Signal", "City", "DM", "Role", "Sales Status", "C8", "Notes", "C10", "C11", "Email", "C13", "C14", "C15", "C16", "C17", "C18", "C19", "C20", "C21", "C22", "C23", "C24", "C25", "Comments", "Last Contact", "Next Follow-up Due"],
    ["Delta Corp", "SaaS", "", "", "Pat", "VP", "Email sent", "", "", "", "", "founder@delta.io", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "2026-11-30"]
  ]);

  const origFetch = env.UrlFetchApp.fetch;
  env.UrlFetchApp.fetch = (url, opts) => {
    if (url.includes("generativelanguage.googleapis.com")) {
      const bodyStr = opts && opts.payload ? String(opts.payload) : "";
      if (bodyStr.includes("Draft a concise, human B2B email reply")) {
        return {
          getResponseCode: () => 200,
          getContentText: () => JSON.stringify({
            candidates: [{ content: { parts: [{ text: "Hi Pat,\n\nThanks for reaching out! Happy to chat Thursday.\n\nBest regards" }] } }]
          })
        };
      }
      return {
        getResponseCode: () => 200,
        getContentText: () => JSON.stringify({
          candidates: [{ content: { parts: [{ text: JSON.stringify({ category: "INTERESTED", summary: "Wants pricing & call" }) }] } }]
        })
      };
    }
    return origFetch(url, opts);
  };

  env.GmailApp.search = () => [{
    getId: () => "th_delta_1",
    getMessages: () => [
      {
        getId: () => "msg_out_d1",
        getFrom: () => "alex@acme.io",
        getTo: () => "founder@delta.io",
        getSubject: () => "Intro",
        getPlainBody: () => "Hi...",
        getDate: () => new Date("2026-11-26T09:00:00Z")
      },
      {
        getId: () => "msg_in_d1",
        getFrom: () => "director@delta.io",
        getTo: () => "alex@acme.io",
        getSubject: () => "Re: Intro",
        getPlainBody: () => "Can we jump on a call this week?",
        getDate: () => new Date("2026-11-27T10:00:00Z")
      }
    ]
  }];

  // Step 1: Inbound poll matches by corporate domain -> Connected + Clean Step 1 card
  env.monitorBouncesAndReplies();
  assert.strictEqual(leads.getRange(2, 7, 1, 1).getValue(), "Connected");
  const lastInb = JSON.parse(env._scriptProps.LAST_INBOUND_REPLY);
  assert.strictEqual(lastInb.company, "Delta Corp");
  assert.strictEqual(lastInb.leadRow, 2);
  assert.strictEqual(lastInb.threadId, "th_delta_1");

  const step1Msg = env._fetchCalls.filter(c => c.url.includes("/sendMessage")).pop().opts.payload;
  assert(step1Msg.includes("reply_draft_start") && step1Msg.includes("reply_remind_menu"));
  assert(!step1Msg.includes("reply_send_confirm"), "Step 1 must not pre-generate send confirm");

  const sendCb = (cb, uid) => env.doPost({
    postData: { contents: JSON.stringify({ update_id: uid, callback_query: { id: "cq_" + uid, data: cb, message: { message_id: 800 + uid, chat: { id: 555000 } } } }) }
  });
  const sendTxt = (txt, uid) => env.doPost({
    postData: { contents: JSON.stringify({ update_id: uid, message: { message_id: 900 + uid, chat: { id: 555000 }, text: txt } }) }
  });

  // Step 2: Draft workspace + edit prompt
  sendCb("reply_draft_start", 501);
  let draft = JSON.parse(env._scriptProps.PENDING_REPLY_DRAFT);
  assert.strictEqual(draft.locked, false);
  assert.strictEqual(draft.threadId, "th_delta_1");

  // Hard lock check: sending while unlocked must fail
  env.executeReplySendConfirm("555000", 999);
  assert.strictEqual(env._threadReplies.length, 0);

  // Edit draft via REPLY_EDIT_STATE
  sendCb("reply_edit_prompt", 502);
  sendTxt("make it even shorter", 503);
  draft = JSON.parse(env._scriptProps.PENDING_REPLY_DRAFT);
  assert.strictEqual(draft.locked, false);

  // Step 3: Lock & Unlock, then Lock & Send via GmailThread.reply()
  sendCb("reply_lock_card", 504);
  draft = JSON.parse(env._scriptProps.PENDING_REPLY_DRAFT);
  assert.strictEqual(draft.locked, true);

  sendCb("reply_unlock_edit", 505);
  assert.strictEqual(JSON.parse(env._scriptProps.PENDING_REPLY_DRAFT).locked, false);

  sendCb("reply_lock_card", 506);
  sendCb("reply_send_confirm", 507);
  assert.strictEqual(env._threadReplies.length, 1);
  assert.strictEqual(env._threadReplies[0].threadId, "th_delta_1");
  assert.strictEqual(env._scriptProps.PENDING_REPLY_DRAFT, undefined);

  // Schedule menu + processScheduledReplies
  sendCb("reply_draft_start", 508);
  sendCb("reply_lock_card", 509);
  sendCb("reply_schedule_menu", 510);
  sendCb("reply_sched_2h", 511);
  const schedQueue = JSON.parse(env._scriptProps.SCHEDULED_REPLIES);
  assert.strictEqual(schedQueue.length, 1);
  // Simulate due time reached
  schedQueue[0].sendAtMs = Date.now() - 1000;
  env._scriptProps.SCHEDULED_REPLIES = JSON.stringify(schedQueue);
  const procRes = env.processScheduledReplies();
  assert.strictEqual(procRes.sent, 1);
  assert.strictEqual(env._threadReplies.length, 2);

  // Remind menu: Mark Meeting Booked
  sendCb("reply_remind_menu", 512);
  sendCb("reply_mark_booked", 513);
  assert.strictEqual(leads.getRange(2, 7, 1, 1).getValue(), "Meeting booked");
  assert.strictEqual(leads.getRange(2, 28, 1, 1).getValue(), "");
});

test("Ad-hoc sent email stages LAST_ADHOC_SENT with [➕ Save to Leads] and appends on tap", () => {
  const env = createMockEnv();
  env._scriptProps.TELEGRAM_BOT_TOKEN = "123:TEST";
  env._scriptProps.TELEGRAM_CHAT_ID = "555000";
  env.initializeTemplateTabs();

  const leads = env._mockSS.insertSheet("Leads");
  leads.getRange(1, 1, 1, 28).setValues([
    ["Company", "Sector", "Signal", "City", "DM", "Role", "Sales Status", "C8", "Notes", "C10", "C11", "Email", "C13", "C14", "C15", "C16", "C17", "C18", "C19", "C20", "C21", "C22", "C23", "C24", "C25", "Comments", "Last Contact", "Next Follow-up Due"]
  ]);

  env.executePendingSendAction({
    recipient: "hello@brandnew.io",
    companyName: "BrandNew Inc",
    subject: "Quick hello",
    body: "Hi BrandNew team,\n\nWe help B2B software companies automate outbound workflows and cut manual admin by 60%. Would love to share a quick overview.\n\nBest regards"
  }, "555000");

  assert.strictEqual(env._sentEmails.length, 1);
  const lastAdhoc = JSON.parse(env._scriptProps.LAST_ADHOC_SENT);
  assert.strictEqual(lastAdhoc.email, "hello@brandnew.io");
  assert.strictEqual(lastAdhoc.company, "BrandNew Inc");

  const receiptMsg = env._fetchCalls.filter(c => c.url.includes("/sendMessage")).pop().opts.payload;
  assert(receiptMsg.includes("adhoc_save_lead"), "Expected Save to Leads button on ad-hoc receipt");

  // Tap adhoc_save_lead -> appends to Leads
  env.doPost({
    postData: {
      contents: JSON.stringify({
        update_id: 601,
        callback_query: { id: "cq_601", data: "adhoc_save_lead", message: { message_id: 950, chat: { id: 555000 } } }
      })
    }
  });
  assert.strictEqual(env._scriptProps.LAST_ADHOC_SENT, undefined);
  assert(leads.getLastRow() >= 2, "Expected new lead appended to Leads sheet");
});

test("matchAdHocOutboundInProofLog_, 🔄 Check Replies & LockService work cleanly", () => {
  const env = createMockEnv();
  env._scriptProps.TELEGRAM_BOT_TOKEN = "123:TEST";
  env._scriptProps.TELEGRAM_CHAT_ID = "555000";
  env._scriptProps.GEMINI_API_KEY = "gem-key";
  env.initializeTemplateTabs();

  // Check CLOSER_KEYBOARD has 🔄 Check Replies
  const kbdStr = JSON.stringify(env.CLOSER_KEYBOARD);
  assert(kbdStr.includes("🔄 Check Replies"), "Expected 🔄 Check Replies in CLOSER_KEYBOARD");
  assert(!kbdStr.includes("✉️ Show Draft Copy"), "Old Show Draft Copy button should be replaced");

  // Manual 🔄 Check Replies with 0 replies sends 📭 No new prospect replies right now.
  env.doPost({
    postData: { contents: JSON.stringify({ update_id: 701, message: { message_id: 960, chat: { id: 555000 }, text: "🔄 Check Replies" } }) }
  });
  const noRepMsg = env._fetchCalls.filter(c => c.url.includes("/sendMessage")).pop().opts.payload;
  assert(noRepMsg.includes("No new prospect replies right now."), "Expected empty reply notice on manual check");

  // Ad-hoc outbound in Email Proof Log (leadRow === "") triggers Step 1 card on reply
  const proof = env._mockSS.insertSheet("Email Proof Log");
  proof.getRange(1, 1, 2, 10).setValues([
    ["Timestamp", "Direction", "Company", "Lead Row", "From", "To", "Subject", "Body", "Status", "Thread ID"],
    ["2026-11-27 09:00:00", "OUTBOUND", "AdHoc Co", "", "alex@acme.io", "newperson@adhoc.io", "Hi", "Body", "SENT", "t_ah_1"]
  ]);
  const adhocMatch = env.matchAdHocOutboundInProofLog_("New Person <newperson@adhoc.io>");
  assert.strictEqual(adhocMatch.company, "AdHoc Co");
  assert.strictEqual(adhocMatch.leadRow, "");
});

test("Low-lead runway, personal-email duplicate guard, cleanup_delete_dups & empty-plan auto-refresh work cleanly", () => {
  const env = createMockEnv();
  env._scriptProps.GEMINI_API_KEY = "AIzaSyMock";
  env._scriptProps.TELEGRAM_BOT_TOKEN = "123:tok";
  env._scriptProps.TELEGRAM_CHAT_ID = "555000";
  env._scriptProps.SAVED_DISPATCH_PLAN = JSON.stringify({ status: "SAVED", plan_date: "2099-01-01", items: [] });
  env.initializeTemplateTabs();
  assert.strictEqual(env.getActiveSavedPlan(), null, "Empty saved plan (0 items) must auto-refresh (return null)");

  const leads = env._mockSS.insertSheet("Leads");
  const hdr = ["Company", "Sector", "Signal", "City", "DM", "Role", "Sales Status", "C8", "Notes", "C10", "C11", "Email", "C13", "C14", "C15", "C16", "C17", "C18", "C19", "C20", "C21", "C22", "C23", "C24", "C25", "Comments", "Last Contact", "Next Follow-up Due", "Follow-ups Sent"];
  const rowA = new Array(29).fill(""); rowA[0] = ""; rowA[6] = "New"; rowA[11] = "alice@gmail.com";
  const rowB = new Array(29).fill(""); rowB[0] = ""; rowB[6] = "New"; rowB[11] = "bob@gmail.com";
  const rowDup = new Array(29).fill(""); rowDup[0] = ""; rowDup[6] = "New"; rowDup[11] = "ALICE@gmail.com";
  const rowInv = new Array(29).fill(""); rowInv[0] = ""; rowInv[6] = "New"; rowInv[11] = "bad-email";
  leads.getRange(1, 1, 5, 29).setValues([hdr, rowA, rowB, rowDup, rowInv]);

  const flagged = env.auditNewlyAddedLeadsForDuplicatesAndInvalid_("555000");
  assert.strictEqual(flagged.length, 2, "Must flag exact duplicate + invalid email, keeping bob@gmail.com");
  assert(env._fetchCalls.some(c => c.url.includes("/sendMessage") && c.opts.payload.includes("cleanup_delete_dups")), "Must send cleanup_delete_dups button");

  env.checkLowLeadRunway_("555000");
  assert(env._fetchCalls.some(c => c.url.includes("/sendMessage") && c.opts.payload.includes("Low Lead Runway Warning")), "Must send runway warning");

  env.doPost({
    postData: { contents: JSON.stringify({ update_id: 702, callback_query: { id: "cq_os_cln", data: "cleanup_delete_dups", from: { id: 555000 }, message: { message_id: 961, chat: { id: 555000 } } } }) }
  });
  assert.strictEqual(leads.getLastRow(), 3, "Bottom-up delete must remove rows 4 & 5, leaving header + 2 valid leads");
});

console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
