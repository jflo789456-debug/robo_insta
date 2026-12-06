const { state, persistState, addLog, getActive24hContacts } = require('./store');

const META_ACCESS_TOKEN = (process.env.META_ACCESS_TOKEN || '').trim();
const IG_USER_ID = (process.env.IG_USER_ID || '').trim();

const recentEventIds = new Map();
function isDuplicateEvent(eventId) {
  if (!eventId) return false;
  const now = Date.now();
  for (const [key, ts] of recentEventIds.entries()) {
    if (now - ts > 10 * 60 * 1000) recentEventIds.delete(key);
  }
  if (recentEventIds.has(eventId)) return true;
  recentEventIds.set(eventId, now);
  return false;
}

function interpolateText(text, contact) {
  if (!text) return '';
  const c = contact || {};
  const cf = c.customFields || {};
  const bfList = state.botFields || [];
  return String(text).replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key) => {
    const k = key.toLowerCase();
    if (k === 'username') return c.username || 'seguidor';
    if (k === 'first_name' || k === 'firstname' || k === 'nome') {
      return c.firstName || c.username || 'amigo(a)';
    }
    if (k === 'last_name' || k === 'lastname') return c.lastName || '';
    if (k === 'id' || k === 'ig_id') return c.id || '';
    if (cf[key] !== undefined && cf[key] !== '') return String(cf[key]);
    if (cf[k] !== undefined && cf[k] !== '') return String(cf[k]);
    const bf = bfList.find(b => b.key === key || b.key === k);
    if (bf && bf.value !== undefined) return String(bf.value);
    return '';
  });
}

function upsertContact(id, data = {}) {
  const cleanId = String(id || '').trim();
  if (!cleanId) return null;
  const now = Date.now();
  let contact = state.contacts.find(c => String(c.id) === cleanId);
  let isNew = false;

  if (!contact) {
    isNew = true;
    const uname = String(data.username || 'Seguidor').trim();
    contact = {
      id: cleanId,
      username: uname,
      firstName: String(data.firstName || uname).trim(),
      lastName: String(data.lastName || '').trim(),
      source: data.source || 'instagram',
      subscribed: true,
      botPaused: false,
      chatStatus: 'open',
      isFollower: Boolean(data.isFollower),
      lastInteraction: now,
      createdAt: now,
      tags: [],
      customFields: {},
      notes: [],
      sequences: [],
      awaitingInput: null,
      messages: []
    };
    state.contacts.unshift(contact);
  } else {
    contact.lastInteraction = now;
    if (data.username && data.username !== 'Seguidor') contact.username = data.username;
    if (data.firstName) contact.firstName = data.firstName;
    if (data.lastName) contact.lastName = data.lastName;
    if (data.source && !contact.source) contact.source = data.source;
    if (data.isFollower !== undefined) contact.isFollower = Boolean(data.isFollower);
    if (data.zernioConversationId) contact.zernioConversationId = data.zernioConversationId;
    if (!contact.chatStatus) contact.chatStatus = 'open';
    if (!Array.isArray(contact.notes)) contact.notes = [];
  }

  persistState();
  return { contact, isNew };
}

function recordMessage(contact, sender, text, channel = 'dm', meta = null) {
  if (!contact) return;
  if (!Array.isArray(contact.messages)) contact.messages = [];
  contact.messages.push({
    id: `m_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    sender, // 'contact' | 'bot' | 'agent'
    text: String(text || ''),
    channel,
    meta,
    timestamp: Date.now()
  });
  if (contact.messages.length > 200) {
    contact.messages = contact.messages.slice(-200);
  }
  persistState();
}

async function postJson(url, body, headers = {}) {
  if (!url) return { skipped: true, reason: 'URL não configurada' };
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body)
    });
    const text = await res.text();
    let data = text;
    try { data = JSON.parse(text); } catch {}
    if (!res.ok) {
      console.error(`Erro HTTP ${res.status} em ${url}:`, text);
    }
    return { ok: res.ok, status: res.status, data };
  } catch (err) {
    console.error(`Falha na requisição para ${url}:`, err.message);
    return { ok: false, error: err.message };
  }
}

async function metaPost(endpoint, body) {
  if (!META_ACCESS_TOKEN) return { skipped: true, reason: 'Sem META_ACCESS_TOKEN' };
  const apiBase = META_ACCESS_TOKEN.startsWith('IG')
    ? 'https://graph.instagram.com/v21.0'
    : 'https://graph.facebook.com/v21.0';
  const url = `${apiBase}/${endpoint}?access_token=${encodeURIComponent(META_ACCESS_TOKEN)}`;
  const res = await postJson(url, body);
  if (!res.ok) {
    addLog('meta_error', `Erro Meta API em ${endpoint} (HTTP ${res.status})`, res.data);
  }
  return res;
}

function getDeliveryEngine() {
  const eng = state.settings?.deliveryEngine || 'auto';
  if (['zapier', 'meta', 'zernio'].includes(eng)) return eng;
  if (state.settings?.zernio?.apiKey) return 'zernio';
  if (state.settings?.zapier?.outboundDmUrl) return 'zapier';
  if (META_ACCESS_TOKEN) return 'meta';
  return 'zapier';
}

async function zernioGet(endpoint) {
  const z = state.settings?.zernio || {};
  const apiKey = (z.apiKey || process.env.ZERNIO_API_KEY || '').trim();
  if (!apiKey) return { ok: false };
  const base = (z.baseUrl || 'https://zernio.com/api/v1').replace(/\/$/, '');
  try {
    const res = await fetch(`${base}/${endpoint.replace(/^\//, '')}`, {
      headers: { Authorization: `Bearer ${apiKey}` }
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, data };
  } catch {
    return { ok: false };
  }
}

async function resolveZernioConversationId(accountId, contact) {
  if (contact.zernioConversationId) return contact.zernioConversationId;
  const res = await zernioGet(`/inbox/conversations?accountId=${encodeURIComponent(accountId)}&limit=50`);
  const list = res.data?.conversations || res.data?.data || [];
  const match = list.find(c =>
    String(c.participantId) === String(contact.id) ||
    (contact.username && String(c.participantUsername || '').toLowerCase() === String(contact.username).toLowerCase())
  );
  if (match?.id || match?._id) {
    contact.zernioConversationId = String(match.id || match._id);
    persistState();
    return contact.zernioConversationId;
  }
  return '';
}

async function zernioPost(endpoint, body) {
  const z = state.settings?.zernio || {};
  const apiKey = (z.apiKey || process.env.ZERNIO_API_KEY || '').trim();
  if (!apiKey) return { skipped: true, reason: 'Sem ZERNIO_API_KEY' };
  const base = (z.baseUrl || 'https://zernio.com/api/v1').replace(/\/$/, '');
  const res = await postJson(`${base}/${endpoint.replace(/^\//, '')}`, body, {
    Authorization: `Bearer ${apiKey}`
  });
  if (!res.ok) {
    addLog('zernio_error', `Erro Zernio API em ${endpoint} (HTTP ${res.status})`, res.data);
  }
  return res;
}

async function sendZapierEvent(eventName, contact, extra = {}, customUrl = '') {
  const url = customUrl || state.settings?.zapier?.outboundEventUrl || '';
  if (state.mode === 'simulation' || !url) {
    state.stats.zapierEvents = (state.stats.zapierEvents || 0) + 1;
    addLog('zapier', `Zapier Event (${eventName}): @${contact?.username || 'sistema'}`, { url: url || '(simulado)', extra });
    return { simulated: state.mode === 'simulation' || !url };
  }
  const payload = {
    event: eventName,
    timestamp: new Date().toISOString(),
    contact: contact ? {
      id: contact.id,
      username: contact.username,
      firstName: contact.firstName,
      tags: contact.tags,
      customFields: contact.customFields
    } : null,
    ...extra
  };
  const res = await postJson(url, payload);
  state.stats.zapierEvents = (state.stats.zapierEvents || 0) + 1;
  addLog('zapier', `Zapier enviado (${eventName}) -> ${res.ok ? 'OK' : 'Erro'}`, payload);
  return res;
}

async function sendOutboundCommentReply(commentId, text, contact, context = {}) {
  const cleanText = interpolateText(text, contact).trim();
  if (!cleanText) return;

  state.stats.commentsReplied = (state.stats.commentsReplied || 0) + 1;
  recordMessage(contact, 'bot', `[Comentário Público] ${cleanText}`, 'comment');

  if (context.simulate || state.mode !== 'production') {
    if (Array.isArray(context.trace)) {
      context.trace.push({ type: 'public_reply', text: cleanText });
    }
    persistState();
    return;
  }

  const engine = getDeliveryEngine();
  const zapCommentUrl = state.settings?.zapier?.outboundCommentUrl;
  if (engine === 'zernio' && context.postId && commentId) {
    const accountId = state.settings?.zernio?.accountId || '';
    await zernioPost(`/inbox/comments/${context.postId}`, { accountId, commentId, message: cleanText });
  } else if (engine === 'zapier' && zapCommentUrl) {
    await postJson(zapCommentUrl, {
      event: 'reply_comment',
      commentId,
      message: cleanText,
      contact: { id: contact.id, username: contact.username }
    });
  } else if (META_ACCESS_TOKEN && commentId) {
    await metaPost(`${commentId}/replies`, { message: cleanText });
  }
  persistState();
}

async function sendOutboundDM(contact, msgData, context = {}) {
  const text = interpolateText(msgData.text || '', contact).trim();
  const buttons = Array.isArray(msgData.buttons) ? msgData.buttons : [];
  const quickReplies = Array.isArray(msgData.quickReplies) ? msgData.quickReplies : [];
  const cards = Array.isArray(msgData.cards) ? msgData.cards : [];
  const mediaUrl = String(msgData.mediaUrl || '').trim();
  const mediaType = msgData.mediaType || 'none';

  if (!text && !mediaUrl && buttons.length === 0 && quickReplies.length === 0 && cards.length === 0) return;

  state.stats.dmsSent = (state.stats.dmsSent || 0) + 1;
  recordMessage(contact, context.isHumanAgent ? 'agent' : 'bot', text || (cards.length ? `[Carrossel: ${cards.length} card(s)]` : `[Mídia: ${mediaType}]`), 'dm', {
    mediaUrl,
    mediaType,
    buttons,
    quickReplies,
    cards
  });

  if (Array.isArray(context.trace)) {
    context.trace.push({
      type: 'dm',
      flowId: context.flowId || '',
      text,
      mediaUrl,
      mediaType,
      cards: cards.map(c => ({
        ...c,
        title: interpolateText(c.title, contact),
        subtitle: interpolateText(c.subtitle, contact)
      })),
      buttons: buttons.map(b => ({ ...b, title: interpolateText(b.title, contact) })),
      quickReplies: quickReplies.map(q => ({ ...q, title: interpolateText(q.title, contact) }))
    });
  }

  if (context.simulate || state.mode !== 'production') {
    persistState();
    return;
  }

  const engine = getDeliveryEngine();
  const zapDmUrl = state.settings?.zapier?.outboundDmUrl;

  if (engine === 'zernio') {
    const accountId = state.settings?.zernio?.accountId || '';
    const zButtons = buttons.slice(0, 3).map(b => {
      const title = String(b.title || 'Opção').slice(0, 20);
      if (b.type === 'url' && /^https?:\/\//i.test(b.url)) {
        return { type: 'web_url', url: b.url, title };
      }
      return {
        type: 'postback',
        title,
        payload: b.type === 'flow' && b.targetFlowId
          ? `GOTO_FLOW:${b.targetFlowId}`
          : `FLOW_NODE:${context.flowId || ''}:${b.nextNodeId || ''}`
      };
    });
    const payload = { accountId, message: text || 'Escolha uma opção:' };
    if (zButtons.length > 0) payload.buttons = zButtons;

    let sentViaPrivateReply = false;
    if (context.commentId && context.postId) {
      const prRes = await zernioPost(`/inbox/comments/${context.postId}/${context.commentId}/private-reply`, payload);
      sentViaPrivateReply = Boolean(prRes.ok);
    }
    if (!sentViaPrivateReply) {
      const convId = context.conversationId || await resolveZernioConversationId(accountId, contact);
      if (convId) {
        await zernioPost(`/inbox/conversations/${convId}/messages`, payload);
      }
    }
    persistState();
    return;
  }

  if (engine === 'zapier' && zapDmUrl) {
    await postJson(zapDmUrl, {
      event: 'send_dm',
      recipientId: contact.id,
      username: contact.username,
      commentId: context.commentId || '',
      message: {
        text,
        mediaUrl,
        mediaType,
        cards,
        buttons,
        quickReplies
      },
      contact: {
        id: contact.id,
        username: contact.username,
        tags: contact.tags,
        customFields: contact.customFields
      }
    });
    persistState();
    return;
  }

  if (META_ACCESS_TOKEN) {
    const recipientObj = context.commentId ? { comment_id: context.commentId } : { id: contact.id };
    const senderEndpoint = IG_USER_ID ? `${IG_USER_ID}/messages` : 'me/messages';

    if (mediaUrl && mediaType !== 'none') {
      await metaPost(senderEndpoint, {
        recipient: recipientObj,
        message: {
          attachment: {
            type: mediaType === 'video' ? 'video' : mediaType === 'audio' ? 'audio' : 'image',
            payload: { url: mediaUrl }
          }
        }
      });
    }

    const templateButtons = buttons.slice(0, 3).map(b => {
      const title = String(b.title || 'Opção').slice(0, 20);
      if (b.type === 'url' && /^https?:\/\//i.test(b.url)) {
        return { type: 'web_url', url: b.url, title };
      }
      return {
        type: 'postback',
        title,
        payload: b.type === 'flow' && b.targetFlowId
          ? `GOTO_FLOW:${b.targetFlowId}`
          : `FLOW_NODE:${context.flowId || ''}:${b.nextNodeId || ''}`
      };
    });

    if (templateButtons.length > 0) {
      const payload = {
        recipient: recipientObj,
        message: {
          attachment: {
            type: 'template',
            payload: {
              template_type: 'button',
              text: (text || 'Escolha uma opção:').slice(0, 640),
              buttons: templateButtons
            }
          }
        }
      };
      if (quickReplies.length > 0) {
        payload.message.quick_replies = quickReplies.slice(0, 13).map(q => ({
          content_type: 'text',
          title: String(q.title || 'Opção').slice(0, 20),
          payload: `FLOW_NODE:${context.flowId || ''}:${q.nextNodeId || ''}`
        }));
      }
      const metaRes = await metaPost(senderEndpoint, payload);
      if (!metaRes.ok && context.commentId && contact.id) {
        await metaPost(senderEndpoint, { ...payload, recipient: { id: contact.id } });
      }
    } else if (text || quickReplies.length > 0) {
      const payload = {
        recipient: recipientObj,
        message: { text: text || 'Escolha uma opção:' }
      };
      if (quickReplies.length > 0) {
        payload.message.quick_replies = quickReplies.slice(0, 13).map(q => ({
          content_type: 'text',
          title: String(q.title || 'Opção').slice(0, 20),
          payload: `FLOW_NODE:${context.flowId || ''}:${q.nextNodeId || ''}`
        }));
      }
      const metaRes = await metaPost(senderEndpoint, payload);
      if (!metaRes.ok && context.commentId && contact.id) {
        await metaPost(senderEndpoint, { ...payload, recipient: { id: contact.id } });
      }
    }
  }
  persistState();
}

function matchesKeywordRule(rule, rawText) {
  const upper = String(rawText || '').trim().toUpperCase();
  const excludeList = Array.isArray(rule.excludeKeywords) ? rule.excludeKeywords : [];
  if (excludeList.some(ex => ex && upper.includes(String(ex).trim().toUpperCase()))) {
    return false;
  }

  const matchType = rule.matchType || 'contains';
  if (matchType === 'any') return true;

  const keywords = Array.isArray(rule.keywords)
    ? rule.keywords.map(k => String(k).trim().toUpperCase()).filter(Boolean)
    : [];

  if (keywords.length === 0) return true;
  if (matchType === 'exact') return keywords.some(kw => upper === kw);
  if (matchType === 'starts_with') return keywords.some(kw => upper.startsWith(kw));
  return keywords.some(kw => upper.includes(kw));
}

function evaluateCondition(conditionData, contact, context = {}) {
  const rules = Array.isArray(conditionData?.rules) ? conditionData.rules : [];
  if (rules.length === 0) return true;
  const matchAll = conditionData.matchAll !== false;

  const results = rules.map(r => {
    const field = r.field || 'tag';
    const op = r.operator || 'has';
    const val = String(r.value || '').trim();
    const key = String(r.key || '').trim();

    if (field === 'tag') {
      const hasTag = (contact.tags || []).some(t => t.toLowerCase() === val.toLowerCase());
      return op === 'not_has' ? !hasTag : hasTag;
    }
    if (field === 'custom_field') {
      const cfVal = String(contact.customFields?.[key] || '');
      if (op === 'exists') return Boolean(cfVal);
      if (op === 'not_exists') return !cfVal;
      if (op === 'contains') return cfVal.toLowerCase().includes(val.toLowerCase());
      if (op === 'not_equals') return cfVal.toLowerCase() !== val.toLowerCase();
      if (op === 'greater_than') return Number(cfVal) > Number(val);
      if (op === 'less_than') return Number(cfVal) < Number(val);
      return cfVal.toLowerCase() === val.toLowerCase();
    }
    if (field === 'is_follower') {
      return op === 'false' ? !contact.isFollower : Boolean(contact.isFollower);
    }
    if (field === 'window_24h') {
      const in24h = (Date.now() - (contact.lastInteraction || 0)) <= 24 * 60 * 60 * 1000;
      return op === 'false' ? !in24h : in24h;
    }
    if (field === 'source') {
      return String(contact.source || '').toLowerCase() === val.toLowerCase();
    }
    return false;
  });

  return matchAll ? results.every(Boolean) : results.some(Boolean);
}

function validateUserInput(inputType, text) {
  const val = String(text || '').trim();
  if (!val) return { valid: false };
  if (inputType === 'email') {
    return { valid: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val), value: val.toLowerCase() };
  }
  if (inputType === 'phone') {
    const digits = val.replace(/\D/g, '');
    return { valid: digits.length >= 8, value: val };
  }
  if (inputType === 'number') {
    const num = Number(val.replace(',', '.'));
    return { valid: !Number.isNaN(num), value: String(num) };
  }
  return { valid: true, value: val };
}

async function evaluateAutomationRules(eventType, contact, triggerValue = '', context = {}) {
  for (const rule of state.rules || []) {
    if (!rule.active || rule.trigger !== eventType) continue;
    if (rule.triggerValue && String(rule.triggerValue).toLowerCase() !== String(triggerValue || '').toLowerCase()) continue;

    if (rule.actionType === 'start_flow' && rule.actionValue) {
      await executeFlow(contact, rule.actionValue, '', context);
    } else if (rule.actionType === 'add_tag' && rule.actionValue) {
      if (!contact.tags.includes(rule.actionValue)) contact.tags.push(rule.actionValue);
    } else if (rule.actionType === 'remove_tag' && rule.actionValue) {
      contact.tags = contact.tags.filter(t => t !== rule.actionValue);
    } else if (rule.actionType === 'zapier_webhook') {
      await sendZapierEvent(rule.actionValue || `rule_${eventType}`, contact, { triggerValue });
    }
    addLog('rule', `Regra "${rule.name}" executada para @${contact.username}`);
  }
}

async function executeActions(actions, contact, context = {}) {
  for (const act of actions || []) {
    const t = act.type;
    if (t === 'add_tag' && act.value) {
      if (!contact.tags.includes(act.value)) {
        contact.tags.push(act.value);
        await evaluateAutomationRules('tag_added', contact, act.value, context);
      }
      if (!state.tags.some(tg => tg.name.toLowerCase() === act.value.toLowerCase())) {
        state.tags.push({ id: `tag_${Date.now()}`, name: act.value, color: '#6366f1' });
      }
      context.trace?.push({ type: 'action', label: `Tag adicionada: ${act.value}` });
    } else if (t === 'remove_tag' && act.value) {
      contact.tags = contact.tags.filter(tg => tg !== act.value);
      context.trace?.push({ type: 'action', label: `Tag removida: ${act.value}` });
    } else if (t === 'set_field' && act.key) {
      contact.customFields[act.key] = interpolateText(act.value || '', contact);
      context.trace?.push({ type: 'action', label: `Campo ${act.key} = ${contact.customFields[act.key]}` });
    } else if (t === 'clear_field' && act.key) {
      delete contact.customFields[act.key];
      context.trace?.push({ type: 'action', label: `Campo ${act.key} limpo` });
    } else if (t === 'pause_bot') {
      contact.botPaused = true;
      context.trace?.push({ type: 'action', label: 'Bot pausado (Atendimento Humano)' });
    } else if (t === 'resume_bot') {
      contact.botPaused = false;
      context.trace?.push({ type: 'action', label: 'Bot reativado' });
    } else if (t === 'subscribe_sequence' && act.value) {
      const seq = state.sequences.find(s => s.id === act.value && s.active);
      if (seq && seq.steps.length > 0 && !contact.sequences.some(cs => cs.sequenceId === seq.id)) {
        const firstStep = seq.steps[0];
        const delayMs = getDelayMs(firstStep.delayAmount || 5, firstStep.delayUnit || 'minutes');
        contact.sequences.push({
          sequenceId: seq.id,
          nextStepIndex: 0,
          nextRunAt: Date.now() + delayMs
        });
        context.trace?.push({ type: 'action', label: `Inscrito na sequência: ${seq.name}` });
      }
    } else if (t === 'unsubscribe_sequence' && act.value) {
      contact.sequences = contact.sequences.filter(cs => cs.sequenceId !== act.value);
    } else if (t === 'zapier_webhook') {
      await sendZapierEvent(act.key || 'flow_action', contact, { value: act.value || '' }, act.webhookUrl || '');
      context.trace?.push({ type: 'action', label: `Zapier Webhook disparado (${act.key || 'flow_action'})` });
    } else if (t === 'notify_admin') {
      addLog('notify', `Notificação: ${interpolateText(act.value || 'Alerta de fluxo', contact)}`, { contactId: contact.id, username: contact.username });
      context.trace?.push({ type: 'action', label: `Admin notificado` });
    }
  }
  persistState();
}

function getDelayMs(amount, unit) {
  const n = Math.max(1, Number(amount || 1));
  if (unit === 'hours') return n * 3600 * 1000;
  if (unit === 'minutes') return n * 60 * 1000;
  return n * 1000;
}

async function executeFlow(contact, flowId, startNodeId = '', context = {}) {
  const flow = state.flows.find(f => f.id === flowId);
  if (!flow || (!flow.active && !context.allowInactive)) return;

  flow.stats = flow.stats || { runs: 0, completed: 0 };
  if (!startNodeId) flow.stats.runs++;

  let currentNodeId = startNodeId || flow.startNodeId || flow.nodes?.[0]?.id;
  let steps = 0;

  while (currentNodeId && steps < 30) {
    steps++;
    const node = (flow.nodes || []).find(n => n.id === currentNodeId);
    if (!node) break;

    if (node.type === 'start') {
      currentNodeId = node.nextNodeId;
      continue;
    }

    if (node.type === 'message') {
      const flowBtns = (node.data?.buttons || []).filter(b => b.type !== 'url');
      const flowQrs = node.data?.quickReplies || [];
      if (flowBtns.length > 0 || flowQrs.length > 0) {
        contact.pendingButtons = {
          flowId: flow.id,
          options: [
            ...flowBtns.map(b => ({ title: interpolateText(b.title, contact), type: b.type, nextNodeId: b.nextNodeId, targetFlowId: b.targetFlowId })),
            ...flowQrs.map(q => ({ title: interpolateText(q.title, contact), type: 'next', nextNodeId: q.nextNodeId, targetFlowId: '' }))
          ]
        };
      } else {
        contact.pendingButtons = null;
      }
      await sendOutboundDM(contact, node.data || {}, { ...context, flowId: flow.id });
      const hasInteractiveButtons = flowBtns.length > 0 || flowQrs.length > 0;
      if (hasInteractiveButtons && !node.nextNodeId) {
        break;
      }
      currentNodeId = node.nextNodeId;
      continue;
    }

    if (node.type === 'user_input') {
      const prompt = node.data?.prompt || 'Por favor, responda abaixo:';
      await sendOutboundDM(contact, { text: prompt }, { ...context, flowId: flow.id });
      contact.awaitingInput = {
        flowId: flow.id,
        nodeId: node.id,
        fieldKey: node.data?.fieldKey || 'resposta',
        inputType: node.data?.inputType || 'text',
        retryMessage: node.data?.retryMessage || 'Resposta inválida, tente novamente:',
        nextNodeId: node.nextNodeId || node.data?.nextNodeId || ''
      };
      persistState();
      break;
    }

    if (node.type === 'condition') {
      const passed = evaluateCondition(node.data, contact, context);
      context.trace?.push({ type: 'condition', label: `${node.label}: ${passed ? 'Sim' : 'Não'}` });
      currentNodeId = passed ? node.data?.trueNodeId : node.data?.falseNodeId;
      continue;
    }

    if (node.type === 'randomizer') {
      const branches = node.data?.branches || [];
      if (branches.length === 0) break;
      const roll = Math.random() * 100;
      let acc = 0;
      let chosen = branches[0];
      for (const br of branches) {
        acc += Number(br.percentage || 0);
        if (roll <= acc) {
          chosen = br;
          break;
        }
      }
      context.trace?.push({ type: 'randomizer', label: `Caminho sorteado: ${chosen.label || 'A'}` });
      currentNodeId = chosen.nextNodeId;
      continue;
    }

    if (node.type === 'action') {
      await executeActions(node.data?.actions || [], contact, context);
      currentNodeId = node.nextNodeId;
      continue;
    }

    if (node.type === 'delay') {
      const ms = getDelayMs(node.data?.amount || 5, node.data?.unit || 'seconds');
      context.trace?.push({ type: 'delay', label: `Atraso de ${node.data?.amount || 5} ${node.data?.unit || 'seconds'}` });
      if (context.simulate) {
        // In simulator, continue immediately after logging the delay
        currentNodeId = node.nextNodeId;
        continue;
      }
      const nextId = node.nextNodeId;
      if (nextId) {
        setTimeout(() => {
          executeFlow(contact, flow.id, nextId, { commentId: context.commentId }).catch(err =>
            console.error('Erro após delay:', err)
          );
        }, Math.min(ms, 24 * 3600 * 1000));
      }
      break;
    }

    if (node.type === 'goto_flow') {
      const targetFlowId = node.data?.targetFlowId;
      if (targetFlowId && targetFlowId !== flow.id) {
        await executeFlow(contact, targetFlowId, node.data?.targetNodeId || '', context);
      }
      break;
    }

    break;
  }

  flow.stats.completed++;
  persistState();
}

function findMatchingFlowTrigger(channel, text, meta = {}) {
  for (const flow of state.flows) {
    if (!flow.active) continue;
    for (const trig of flow.triggers || []) {
      if (trig.active === false) continue;
      if (trig.type !== channel) continue;
      if (channel === 'comment' && trig.postId && meta.postId && trig.postId !== meta.postId) continue;
      if (channel === 'ref' && trig.refParam && meta.refParam !== trig.refParam) continue;
      if (matchesKeywordRule(trig, text)) {
        return { flow, trigger: trig };
      }
    }
  }
  return null;
}

async function handleIncomingEvent(event) {
  const type = event.type || 'dm'; // 'comment' | 'story' | 'dm' | 'ref' | 'zapier_trigger'
  const senderId = String(event.senderId || event.fromId || `sim_${Date.now()}`).trim();
  const username = String(event.username || 'Seguidor').trim();
  const text = String(event.text || '').trim();
  const trace = [];
  const context = {
    simulate: Boolean(event.simulate),
    trace,
    commentId: event.commentId || '',
    postId: event.postId || '',
    conversationId: event.conversationId || ''
  };

  if (event.eventId && !event.simulate && isDuplicateEvent(event.eventId)) {
    return { skipped: true, reason: 'Evento duplicado' };
  }

  const { contact, isNew } = upsertContact(senderId, {
    username,
    firstName: event.firstName || username,
    source: type,
    isFollower: event.isFollower,
    zernioConversationId: event.conversationId || ''
  });

  if (isNew) {
    await evaluateAutomationRules('new_contact', contact, '', context);
  }

  if (type === 'comment') {
    recordMessage(contact, 'contact', `[Comentário] ${text}`, 'comment', { postId: event.postId });
    const match = findMatchingFlowTrigger('comment', text, { postId: event.postId });
    if (!match) {
      addLog('comment', `Comentário de @${username} sem gatilho: "${text}"`);
      return { matched: false, trace, contact };
    }
    const replies = Array.isArray(match.trigger.publicReplies) ? match.trigger.publicReplies.filter(Boolean) : [];
    if (replies.length > 0) {
      const picked = replies[Math.floor(Math.random() * replies.length)];
      await sendOutboundCommentReply(event.commentId, picked, contact, context);
    }
    await executeFlow(contact, match.flow.id, '', context);
    addLog('comment', `Comentário @${username} -> Fluxo "${match.flow.name}"`);
    return { matched: true, flowName: match.flow.name, trace, contact };
  }

  if (type === 'story' || type === 'story_mention') {
    recordMessage(contact, 'contact', `[Story] ${text || 'Menção no Story'}`, 'story');
    state.stats.storiesReplied = (state.stats.storiesReplied || 0) + 1;
    let match = findMatchingFlowTrigger('story', text);
    if (!match) {
      const kwRule = state.keywords.find(k => k.active && (k.channel === 'story' || k.channel === 'all') && matchesKeywordRule(k, text));
      if (kwRule) match = { flow: state.flows.find(f => f.id === kwRule.flowId) };
    }
    if (match?.flow) {
      await executeFlow(contact, match.flow.id, '', context);
      addLog('story', `Story @${username} -> Fluxo "${match.flow.name}"`);
      return { matched: true, flowName: match.flow.name, trace, contact };
    }
    if (state.settings?.storyMentionReply?.enabled) {
      const sm = state.settings.storyMentionReply;
      if (sm.flowId) {
        await executeFlow(contact, sm.flowId, '', context);
      } else if (sm.text) {
        await sendOutboundDM(contact, { text: sm.text }, context);
      }
      return { matched: true, storyMention: true, trace, contact };
    }
    return { matched: false, trace, contact };
  }

  if (type === 'zapier_trigger') {
    const flow = event.flowId
      ? state.flows.find(f => f.id === event.flowId)
      : findMatchingFlowTrigger('zapier', text)?.flow;
    if (!flow) return { matched: false, trace, contact };
    await executeFlow(contact, flow.id, '', context);
    addLog('zapier', `Gatilho Zapier -> Fluxo "${flow.name}" para @${username}`);
    return { matched: true, flowName: flow.name, trace, contact };
  }

  // DM or Quick Reply / Postback
  const payload = String(event.payload || '');
  if (payload.startsWith('FLOW_NODE:')) {
    const [, fId, nId] = payload.split(':');
    contact.pendingButtons = null;
    recordMessage(contact, 'contact', text || '[Botão]', 'dm');
    await executeFlow(contact, fId, nId, { ...context, allowInactive: true });
    return { matched: true, trace, contact };
  }
  if (payload.startsWith('GOTO_FLOW:')) {
    const targetFlowId = payload.replace('GOTO_FLOW:', '');
    contact.pendingButtons = null;
    recordMessage(contact, 'contact', text || '[Botão]', 'dm');
    await executeFlow(contact, targetFlowId, '', { ...context, allowInactive: true });
    return { matched: true, trace, contact };
  }

  recordMessage(contact, 'contact', text, 'dm');

  if (contact.botPaused && !event.simulate) {
    addLog('dm', `DM de @${username} (Bot pausado para atendimento humano)`);
    return { matched: false, paused: true, trace, contact };
  }

  // Pending Buttons fallback (when user types button title or number instead of tapping quick_reply)
  if (contact.pendingButtons && Array.isArray(contact.pendingButtons.options) && contact.pendingButtons.options.length > 0 && text) {
    const clean = text.toLowerCase();
    const opts = contact.pendingButtons.options;
    let chosen = opts.find(o => o.title.toLowerCase() === clean || clean.includes(o.title.toLowerCase()));
    if (!chosen && /^[1-9]$/.test(clean)) {
      chosen = opts[Number(clean) - 1];
    }
    if (chosen) {
      const fId = contact.pendingButtons.flowId;
      contact.pendingButtons = null;
      persistState();
      if (chosen.type === 'flow' && chosen.targetFlowId) {
        await executeFlow(contact, chosen.targetFlowId, '', { ...context, allowInactive: true });
      } else if (chosen.nextNodeId) {
        await executeFlow(contact, fId, chosen.nextNodeId, { ...context, allowInactive: true });
      }
      return { matched: true, buttonTextMatched: chosen.title, trace, contact };
    }
  }

  // User Input awaiting reply
  if (contact.awaitingInput) {
    const awaiting = contact.awaitingInput;
    const check = validateUserInput(awaiting.inputType, text);
    if (!check.valid) {
      await sendOutboundDM(contact, { text: awaiting.retryMessage }, context);
      return { matched: true, awaitingRetry: true, trace, contact };
    }
    contact.customFields[awaiting.fieldKey] = check.value;
    contact.awaitingInput = null;
    persistState();
    trace.push({ type: 'action', label: `Input salvo: ${awaiting.fieldKey} = ${check.value}` });
    if (awaiting.nextNodeId) {
      await executeFlow(contact, awaiting.flowId, awaiting.nextNodeId, context);
    }
    return { matched: true, inputCaptured: true, trace, contact };
  }

  // Ref URL trigger (Growth Tools + Flow triggers)
  if (event.refParam) {
    const gt = (state.growthTools || []).find(g => g.active && g.type === 'ref_url' && g.refParam === event.refParam);
    if (gt && gt.flowId) {
      gt.clicks = (gt.clicks || 0) + 1;
      await executeFlow(contact, gt.flowId, '', context);
      return { matched: true, growthTool: gt.name, trace, contact };
    }
    const refMatch = findMatchingFlowTrigger('ref', text, { refParam: event.refParam });
    if (refMatch) {
      await executeFlow(contact, refMatch.flow.id, '', context);
      return { matched: true, flowName: refMatch.flow.name, trace, contact };
    }
  }

  // Flow DM Trigger
  let match = findMatchingFlowTrigger('dm', text);
  if (!match) {
    const kwRule = state.keywords.find(k => k.active && (k.channel === 'dm' || k.channel === 'all') && matchesKeywordRule(k, text));
    if (kwRule) {
      const f = state.flows.find(fl => fl.id === kwRule.flowId);
      if (f) match = { flow: f };
    }
  }

  if (match?.flow) {
    await executeFlow(contact, match.flow.id, '', context);
    addLog('dm', `DM @${username} -> Fluxo "${match.flow.name}"`);
    return { matched: true, flowName: match.flow.name, trace, contact };
  }

  // Welcome Message (new contact)
  if (isNew && state.settings?.welcomeMessage?.enabled) {
    const wm = state.settings.welcomeMessage;
    if (wm.flowId) {
      await executeFlow(contact, wm.flowId, '', context);
    } else if (wm.text) {
      await sendOutboundDM(contact, { text: wm.text }, context);
    }
    return { matched: true, welcome: true, trace, contact };
  }

  // Default Reply
  if (state.settings?.defaultReply?.enabled) {
    const dr = state.settings.defaultReply;
    const within24h = contact.defaultReplyLastSentAt && (Date.now() - contact.defaultReplyLastSentAt < 24 * 3600 * 1000);
    if (!dr.onlyOncePer24h || !within24h) {
      contact.defaultReplyLastSentAt = Date.now();
      if (dr.flowId) {
        await executeFlow(contact, dr.flowId, '', context);
      } else if (dr.text) {
        await sendOutboundDM(contact, { text: dr.text }, context);
      }
      return { matched: true, defaultReply: true, trace, contact };
    }
  }

  return { matched: false, trace, contact };
}

// Sequence Drip Scheduler (runs every 30s)
let sequenceTimer = null;
function startSequenceScheduler() {
  if (sequenceTimer) return;
  sequenceTimer = setInterval(async () => {
    const now = Date.now();
    const limit24h = now - 24 * 60 * 60 * 1000;
    for (const contact of state.contacts) {
      if (contact.subscribed === false || (contact.lastInteraction || 0) < limit24h) continue;
      if (!Array.isArray(contact.sequences) || contact.sequences.length === 0) continue;

      const remaining = [];
      for (const cs of contact.sequences) {
        if (cs.nextRunAt > now) {
          remaining.push(cs);
          continue;
        }
        const seq = state.sequences.find(s => s.id === cs.sequenceId && s.active);
        if (!seq || !seq.steps[cs.nextStepIndex]) continue;

        const step = seq.steps[cs.nextStepIndex];
        state.stats.sequencesSent = (state.stats.sequencesSent || 0) + 1;
        if (step.flowId) {
          await executeFlow(contact, step.flowId, '', {});
        } else if (step.text) {
          await sendOutboundDM(contact, { text: step.text }, {});
        }

        const nextIdx = cs.nextStepIndex + 1;
        if (seq.steps[nextIdx]) {
          const nextStep = seq.steps[nextIdx];
          remaining.push({
            sequenceId: seq.id,
            nextStepIndex: nextIdx,
            nextRunAt: now + getDelayMs(nextStep.delayAmount || 10, nextStep.delayUnit || 'minutes')
          });
        }
      }
      contact.sequences = remaining;
    }

    // Scheduled Broadcasts
    const limit24 = Date.now() - 24 * 60 * 60 * 1000;
    for (const bc of state.broadcasts || []) {
      if (bc.status !== 'scheduled' || !bc.scheduledAt || bc.scheduledAt > now) continue;
      let targets = state.contacts.filter(c => c.subscribed !== false && (c.lastInteraction || 0) >= limit24);
      if (bc.tagFilter) targets = targets.filter(c => (c.tags || []).includes(bc.tagFilter));
      for (const ct of targets) {
        if (bc.flowId) {
          await executeFlow(ct, bc.flowId, '', {});
        } else if (bc.message) {
          await sendOutboundDM(ct, { text: bc.message, mediaUrl: bc.mediaUrl || '', mediaType: bc.mediaUrl ? 'image' : 'none' }, {});
        }
      }
      bc.status = 'sent';
      bc.sentCount = targets.length;
      state.stats.broadcastsSent = (state.stats.broadcastsSent || 0) + 1;
      addLog('broadcast', `Disparo agendado "${bc.name}" enviado para ${targets.length} contato(s)`);
    }
    persistState();
  }, 30000);
}

module.exports = {
  isDuplicateEvent,
  upsertContact,
  recordMessage,
  sendOutboundDM,
  sendOutboundCommentReply,
  sendZapierEvent,
  executeFlow,
  evaluateAutomationRules,
  handleIncomingEvent,
  startSequenceScheduler,
  getDeliveryEngine,
  getActive24hContacts
};
