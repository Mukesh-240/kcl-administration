/**
 * All WhatsApp traffic goes through sendWhatsApp_(). Swap providers with
 * Script Property WA_PROVIDER (or Config wa_provider): meta | aisensy | wati.
 * Every attempt — sent, failed, skipped or DRY_RUN — is written to Message Log.
 */

var WA_PHONE_RE = /^91\d{10}$/;
var WA_GRAPH_VERSION = 'v21.0';

/** The only place that touches the network. Tests swap .fetch to prove DRY_RUN never calls it. */
var WA_HTTP = { fetch: function (url, opts) { return UrlFetchApp.fetch(url, opts); } };

/**
 * @return {{ok: boolean, result: string, id: string, error: string}}
 * Never throws: one bad number must not stop a run.
 */
function sendWhatsApp_(toNumber, templateName, paramsArray, employeeId) {
  var to = String(toNumber || '').replace(/\D/g, '');
  var params = (paramsArray || []).map(function (p) { return String(p === null || p === undefined ? '' : p); });
  var entry = { to_number: to, employee_id: employeeId || '', template: templateName, params: params };

  if (!to) return logSend_(entry, 'SKIPPED', '', 'blank_number');
  if (!WA_PHONE_RE.test(to)) return logSend_(entry, 'SKIPPED', '', 'invalid_number');
  if (isDryRun_()) return logSend_(entry, 'DRY_RUN', '', '');

  try {
    var adapter = WA_PROVIDERS[provider_()];
    if (!adapter) throw new Error('Unknown wa_provider "' + provider_() + '"');
    var req = adapter.build(to, templateName, params);
    var res = fetchWithRetry_(req);
    if (res.code >= 200 && res.code < 300) return logSend_(entry, 'SENT', adapter.messageId(res.body), '');
    return logSend_(entry, 'FAILED', '', 'HTTP ' + res.code + ': ' + String(res.body).slice(0, 300));
  } catch (err) {
    return logSend_(entry, 'FAILED', '', String(err && err.message || err).slice(0, 300));
  }
}

/** One retry on 5xx or a thrown error (timeout / network). 4xx is final. */
function fetchWithRetry_(req) {
  var opts = {
    method: 'post',
    contentType: 'application/json',
    headers: req.headers || {},
    payload: JSON.stringify(req.body),
    muteHttpExceptions: true
  };
  for (var attempt = 0; ; attempt++) {
    try {
      var r = WA_HTTP.fetch(req.url, opts);
      var code = r.getResponseCode();
      if (code >= 500 && attempt === 0) { Utilities.sleep(1500); continue; }
      return { code: code, body: r.getContentText() };
    } catch (err) {
      if (attempt > 0) throw err;
      Utilities.sleep(1500);
    }
  }
}

var WA_PROVIDERS = {
  meta: {
    build: function (to, name, params) {
      return {
        url: 'https://graph.facebook.com/' + WA_GRAPH_VERSION + '/' + requiredProp_('WA_PHONE_NUMBER_ID') + '/messages',
        headers: { Authorization: 'Bearer ' + requiredProp_('WA_TOKEN') },
        body: {
          messaging_product: 'whatsapp',
          to: to,
          type: 'template',
          template: {
            name: name,
            language: { code: setting_('language') || 'en' },
            components: [{ type: 'body', parameters: params.map(function (p) { return { type: 'text', text: p }; }) }]
          }
        }
      };
    },
    messageId: function (body) { try { return JSON.parse(body).messages[0].id || ''; } catch (e) { return ''; } }
  },

  // TODO: confirm endpoint — AiSensy campaign API. Each template is sent as a "campaign" named after it.
  aisensy: {
    build: function (to, name, params) {
      return {
        url: 'https://backend.aisensy.com/campaign/t1/api/v2',
        body: { apiKey: requiredProp_('WA_TOKEN'), campaignName: name, destination: to, userName: 'KCL', templateParams: params }
      };
    },
    messageId: function (body) { try { return JSON.parse(body).submitted_message_id || ''; } catch (e) { return ''; } }
  },

  // TODO: confirm endpoint — WATI is per-tenant; WA_API_BASE is e.g. https://live-server-XXXX.wati.io
  wati: {
    build: function (to, name, params) {
      return {
        url: requiredProp_('WA_API_BASE').replace(/\/$/, '') + '/api/v1/sendTemplateMessage?whatsappNumber=' + to,
        headers: { Authorization: 'Bearer ' + requiredProp_('WA_TOKEN') },
        body: {
          template_name: name,
          broadcast_name: name,
          parameters: params.map(function (p, i) { return { name: String(i + 1), value: p }; })
        }
      };
    },
    messageId: function (body) { try { return JSON.parse(body).id || ''; } catch (e) { return ''; } }
  }
};

function logSend_(entry, result, providerId, error) {
  try {
    appendRows_(TAB.MESSAGE_LOG, [{
      timestamp: fmt_(new Date(), 'yyyy-MM-dd HH:mm:ss'),
      to_number: entry.to_number,
      employee_id: entry.employee_id,
      template: entry.template,
      params_json: JSON.stringify(entry.params),
      result: result,
      provider_message_id: providerId,
      error: error
    }]);
  } catch (err) {
    console.error('Message Log write failed: ' + err.message);
  }
  return { ok: result === 'SENT' || result === 'DRY_RUN', result: result, id: providerId, error: error };
}

/** For a message that was never attempted (e.g. manager_not_found). */
function logNotSent_(employeeId, templateName, params, error) {
  return logSend_({ to_number: '', employee_id: employeeId, template: templateName, params: params }, 'SKIPPED', '', error);
}

// ── Template parameter builders: order must match TEMPLATES.md ───────────
// The checklist link is the same for everyone, so it is fixed text in the approved template, not a variable.

function reminderParams_(emp, shiftRow, shiftDate) {
  return [emp.name, shiftRow.shift, displayDate_(shiftDate), fmt_(deadlineAt_(shiftRow, shiftDate), 'HH:mm')];
}

function overdueParams_(emp, shiftRow, shiftDate) {
  return [emp.name, shiftRow.shift, displayDate_(shiftDate), fmt_(deadlineAt_(shiftRow, shiftDate), 'HH:mm')];
}

function receivedParams_(emp, shiftRow, score) {
  return [emp.name, shiftRow.shift, score.tasks_done, score.tasks_total, score.status];
}

function summaryParams_(shift, shiftDate, counts, avgText, link) {
  return [shift, displayDate_(shiftDate), counts.onTime, counts.late, counts.missed, avgText, link];
}
