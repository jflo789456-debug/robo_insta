const express = require('express');
const path = require('path');
const cors = require('cors');

const { state, persistState, addLog, getActive24hContacts } = require('./src/store');
const {
  hashPassword,
  getAuthConfig,
  checkCredentials,
  createSessionCookieHeader,
  clearSessionCookieHeader,
  getAuthenticatedUser
} = require('./src/auth');
const {
  upsertContact,
  sendOutboundDM,
  sendZapierEvent,
  executeFlow,
  handleIncomingEvent,
  startSequenceScheduler,
  getDeliveryEngine
} = require('./src/engine');

const app = express();
app.use(cors());
app.use(express.json({ limit: '5mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const PORT = process.env.PORT || 3000;
const META_ACCESS_TOKEN = (process.env.META_ACCESS_TOKEN || '').trim();
const VERIFY_TOKEN = (process.env.VERIFY_TOKEN || 'mvt_webhook_2026').trim();
const IG_USER_ID = (process.env.IG_USER_ID || '').trim();

function requireAuth(req, res, next) {
  const user = getAuthenticatedUser(req, state);
  if (!user) {
    return res.status(401).json({ error: 'Não autenticado. Faça login para continuar.' });
  }
  req.authUser = user;
  next();
}

// --- HEALTH ---
app.get('/health', (req, res) => {
  res.json({ ok: true, brand: state.brandName, mode: state.mode });
});

// --- AUTH ---
app.get('/api/auth/status', (req, res) => {
  const session = getAuthenticatedUser(req, state);
  const { username } = getAuthConfig(state);
  res.json({
    authenticated: Boolean(session),
    username: session ? session.user : username,
    brandName: state.brandName || 'InstaFlow'
  });
});

app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body || {};
  if (!checkCredentials(state, username, password)) {
    return res.status(401).json({ error: 'Usuário ou senha inválidos.' });
  }
  const { username: validUser, secret } = getAuthConfig(state);
  res.setHeader('Set-Cookie', createSessionCookieHeader(validUser, secret));
  res.json({ ok: true, username: validUser });
});

app.post('/api/auth/logout', (req, res) => {
  res.setHeader('Set-Cookie', clearSessionCookieHeader());
  res.json({ ok: true });
});

app.post('/api/auth/update', requireAuth, (req, res) => {
  const { newUsername, newPassword } = req.body || {};
  if (newUsername && String(newUsername).trim()) {
    state.auth.username = String(newUsername).trim();
  }
  if (newPassword && String(newPassword).trim()) {
    if (String(newPassword).trim().length < 6) {
      return res.status(400).json({ error: 'A senha deve ter pelo menos 6 caracteres.' });
    }
    state.auth.passwordHash = hashPassword(String(newPassword).trim());
  }
  persistState();
  const { username, secret } = getAuthConfig(state);
  res.setHeader('Set-Cookie', createSessionCookieHeader(username, secret));
  res.json({ ok: true, username });
});

// --- ZERNIO INBOUND WEBHOOK ---
app.post('/api/zernio/webhook', async (req, res) => {
  res.sendStatus(200);
  console.log('📥 Zernio Webhook:', JSON.stringify(req.body));
  if (state.mode !== 'production') return;

  try {
    const b = req.body || {};
    const eventName = String(b.event || b.type || '').toLowerCase();
    const data = b.data || b;

    if (eventName.includes('comment')) {
      const comment = data.comment || data;
      const author = comment.author || comment.from || {};
      if (author.isOwnAccount) return;
      const senderId = String(author.id || author.platformUserId || comment.senderId || '').trim();
      const uname = String(author.username || author.name || 'Seguidor').trim();
      if (!senderId) return;
      if (state.settings?.igUsername && uname.toLowerCase() === state.settings.igUsername.toLowerCase()) return;
      await handleIncomingEvent({
        type: 'comment',
        senderId,
        username: author.username || author.name || 'Seguidor',
        firstName: author.name || author.username || '',
        text: comment.text || comment.message || '',
        commentId: String(comment.id || comment.commentId || ''),
        postId: String(comment.postId || comment.platformPostId || data.post?.platformPostId || data.postId || comment.mediaId || comment.post?.id || data.post?.id || ''),
        eventId: comment.id ? `zernio_comment:${comment.id}` : ''
      });
      return;
    }

    if (eventName.includes('postback') || eventName.includes('message')) {
      const msg = data.message || data;
      if (msg.isFromSelf || msg.direction === 'outbound' || eventName === 'message.sent') return;
      const sender = msg.sender || data.sender || data.contact || {};
      const senderId = String(sender.id || sender.platformUserId || msg.senderId || data.senderId || '').trim();
      const uname = String(sender.username || sender.name || 'Seguidor').trim();
      if (!senderId) return;
      if (state.settings?.igUsername && uname.toLowerCase() === state.settings.igUsername.toLowerCase()) return;
      const convId = String(msg.conversationId || data.conversationId || data.conversation?.id || '');
      const payload = String(b.metadata?.postbackPayload || msg.payload || data.payload || msg.postback?.payload || '');
      const text = String(msg.text || msg.message || data.text || b.metadata?.postbackTitle || msg.postback?.title || '');

      await handleIncomingEvent({
        type: msg.isStoryReply || data.isStory ? 'story' : 'dm',
        senderId,
        username: sender.username || sender.name || 'Seguidor',
        firstName: sender.name || sender.username || '',
        text,
        payload,
        conversationId: convId,
        eventId: msg.id ? `zernio_msg:${msg.id}` : ''
      });
    }
  } catch (err) {
    console.error('Erro no Zernio webhook:', err);
  }
});

// --- ZAPIER INBOUND WEBHOOK ---
app.post('/api/zapier/incoming', async (req, res) => {
  const providedSecret = req.headers['x-zapier-secret'] || req.query.secret || req.body?.secret || '';
  const expectedSecret = state.settings?.zapier?.inboundSecret;
  if (expectedSecret && providedSecret && providedSecret !== expectedSecret) {
    return res.status(403).json({ error: 'Zapier secret inválido.' });
  }

  const b = req.body || {};
  const normalizedType = String(b.type || b.event || b.channel || 'dm').toLowerCase();
  const type = normalizedType.includes('comment')
    ? 'comment'
    : normalizedType.includes('story')
      ? 'story'
      : normalizedType.includes('zapier') || b.flowId
        ? 'zapier_trigger'
        : 'dm';

  try {
    const result = await handleIncomingEvent({
      type,
      senderId: b.senderId || b.fromId || b.user_id || b.ig_id || b.username || `zp_${Date.now()}`,
      username: b.username || b.user_name || 'Seguidor',
      firstName: b.firstName || b.first_name || b.name || '',
      text: b.text || b.message || b.comment || '',
      commentId: b.commentId || b.comment_id || '',
      postId: b.postId || b.media_id || '',
      flowId: b.flowId || '',
      payload: b.payload || '',
      refParam: b.ref || b.refParam || '',
      eventId: b.eventId || b.id || ''
    });
    res.json({ ok: true, result });
  } catch (err) {
    console.error('Erro no Zapier incoming:', err);
    res.status(500).json({ error: err.message });
  }
});

// --- META / HYBRID WEBHOOK ---
app.get('/webhook', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  if (mode === 'subscribe' && token === VERIFY_TOKEN) {
    return res.status(200).send(challenge);
  }
  return res.sendStatus(403);
});

app.post('/webhook', async (req, res) => {
  res.sendStatus(200);
  console.log('📥 Webhook Meta:', JSON.stringify(req.body));
  if (state.mode !== 'production') return;
  if (getDeliveryEngine() === 'zernio') return; // Evita disparo duplo quando o motor ativo é a Zernio

  try {
    // Suporta payload direto estilo Zapier enviado para /webhook
    if (!req.body?.entry && (req.body?.text || req.body?.message || req.body?.type)) {
      await handleIncomingEvent({
        type: req.body.type || 'dm',
        senderId: req.body.senderId || req.body.fromId || req.body.username,
        username: req.body.username || 'Seguidor',
        text: req.body.text || req.body.message || '',
        commentId: req.body.commentId || '',
        postId: req.body.postId || ''
      });
      return;
    }

    const entries = req.body?.entry || [];
    for (const entry of entries) {
      for (const change of entry.changes || []) {
        if (change.field === 'comments') {
          const val = change.value || {};
          const fromId = String(val.from?.id || '').trim();
          if (!fromId || (IG_USER_ID && fromId === IG_USER_ID)) continue;
          await handleIncomingEvent({
            type: 'comment',
            senderId: fromId,
            username: val.from?.username || 'Seguidor',
            text: val.text || '',
            commentId: String(val.id || '').trim(),
            postId: String(val.media?.id || '').trim(),
            eventId: val.id ? `comment:${val.id}` : ''
          });
        } else if (change.field === 'messages' && change.value) {
          await processMetaMessaging(change.value);
        }
      }
      for (const msgEvent of entry.messaging || []) {
        await processMetaMessaging(msgEvent);
      }
    }
  } catch (err) {
    console.error('Erro ao processar webhook:', err);
  }
});

async function processMetaMessaging(msgEvent) {
  const senderId = String(msgEvent?.sender?.id || '').trim();
  if (!senderId || (IG_USER_ID && senderId === IG_USER_ID)) return;
  if (msgEvent?.message?.is_echo) return;

  const isStory = Boolean(
    msgEvent?.message?.reply_to?.story ||
    (msgEvent?.message?.attachments || []).some(a => a.type === 'story_mention')
  );

  await handleIncomingEvent({
    type: isStory ? 'story' : 'dm',
    senderId,
    text: msgEvent?.message?.text || msgEvent?.postback?.title || '',
    payload: msgEvent?.message?.quick_reply?.payload || msgEvent?.postback?.payload || '',
    refParam: msgEvent?.referral?.ref || '',
    eventId: msgEvent?.message?.mid ? `msg:${msgEvent.message.mid}` : ''
  });
}

// --- PROTECTED DASHBOARD API ---
app.get('/api/state', requireAuth, (req, res) => {
  const active24h = getActive24hContacts();
  res.json({
    brandName: state.brandName || 'InstaFlow',
    username: getAuthConfig(state).username,
    tokenConnected: Boolean(META_ACCESS_TOKEN),
    deliveryEngine: getDeliveryEngine(),
    mode: state.mode,
    settings: state.settings,
    stats: {
      ...state.stats,
      totalContacts: state.contacts.length,
      active24hContacts: active24h.length,
      activeFlows: state.flows.filter(f => f.active).length,
      totalFlows: state.flows.length
    },
    tags: state.tags,
    customFields: state.customFields,
    botFields: state.botFields || [],
    growthTools: state.growthTools || [],
    rules: state.rules || [],
    flows: state.flows,
    keywords: state.keywords,
    sequences: state.sequences,
    contacts: state.contacts,
    broadcasts: state.broadcasts,
    logs: state.logs
  });
});

app.post('/api/mode', requireAuth, (req, res) => {
  const { mode } = req.body || {};
  if (mode === 'simulation' || mode === 'production') {
    state.mode = mode;
    addLog('system', `Modo alterado para ${mode === 'production' ? 'Produção' : 'Simulação'}`);
    persistState();
  }
  res.json({ mode: state.mode });
});

app.post('/api/settings', requireAuth, (req, res) => {
  const b = req.body || {};
  if (b.brandName) state.brandName = String(b.brandName).trim();
  if (b.deliveryEngine) state.settings.deliveryEngine = b.deliveryEngine;
  if (b.igUsername !== undefined) state.settings.igUsername = String(b.igUsername).trim().replace(/^@/, '');
  if (b.zernio) {
    state.settings.zernio = { ...state.settings.zernio, ...b.zernio };
  }
  if (b.zapier) {
    state.settings.zapier = { ...state.settings.zapier, ...b.zapier };
  }
  if (b.defaultReply) {
    state.settings.defaultReply = { ...state.settings.defaultReply, ...b.defaultReply };
  }
  if (b.welcomeMessage) {
    state.settings.welcomeMessage = { ...state.settings.welcomeMessage, ...b.welcomeMessage };
  }
  if (b.storyMentionReply) {
    state.settings.storyMentionReply = { ...state.settings.storyMentionReply, ...b.storyMentionReply };
  }
  if (Array.isArray(b.conversationStarters)) {
    state.settings.conversationStarters = b.conversationStarters.slice(0, 4);
  }
  if (Array.isArray(b.mainMenu)) {
    state.settings.mainMenu = b.mainMenu.slice(0, 3);
  }
  persistState();
  res.json({ ok: true, settings: state.settings, brandName: state.brandName });
});

app.post('/api/zapier/test', requireAuth, async (req, res) => {
  const result = await sendZapierEvent('test_ping', {
    id: 'test_user',
    username: 'teste_instaflow',
    firstName: 'Teste',
    tags: ['Lead'],
    customFields: { email: 'teste@exemplo.com' }
  }, { message: 'Ping de teste do InstaFlow' }, req.body?.url || '');
  res.json({ ok: true, result });
});

// --- FLOWS CRUD ---
app.post('/api/flows', requireAuth, (req, res) => {
  const b = req.body || {};
  const flow = {
    id: b.id || `flow_${Date.now()}`,
    name: String(b.name || 'Novo Fluxo').trim(),
    folder: String(b.folder || 'Geral').trim(),
    active: b.active !== false,
    updatedAt: Date.now(),
    stats: b.stats || { runs: 0, completed: 0 },
    triggers: Array.isArray(b.triggers) ? b.triggers : [],
    startNodeId: b.startNodeId || 'node_start',
    nodes: Array.isArray(b.nodes) && b.nodes.length > 0
      ? b.nodes
      : [
          { id: 'node_start', type: 'start', label: 'Gatilho Inicial', x: 60, y: 120, data: {}, nextNodeId: 'node_msg_1' },
          { id: 'node_msg_1', type: 'message', label: 'Mensagem 1', x: 340, y: 120, data: { text: 'Olá {{first_name}}!', buttons: [], quickReplies: [] }, nextNodeId: '' }
        ]
  };
  state.flows.unshift(flow);
  persistState();
  res.json(flow);
});

app.put('/api/flows/:id', requireAuth, (req, res) => {
  const idx = state.flows.findIndex(f => f.id === req.params.id);
  if (idx < 0) return res.status(404).json({ error: 'Fluxo não encontrado.' });
  state.flows[idx] = {
    ...state.flows[idx],
    ...req.body,
    id: state.flows[idx].id,
    updatedAt: Date.now()
  };
  persistState();
  res.json(state.flows[idx]);
});

app.post('/api/flows/:id/duplicate', requireAuth, (req, res) => {
  const orig = state.flows.find(f => f.id === req.params.id);
  if (!orig) return res.status(404).json({ error: 'Fluxo não encontrado.' });
  const copy = JSON.parse(JSON.stringify(orig));
  copy.id = `flow_${Date.now()}`;
  copy.name = `${orig.name} (Cópia)`;
  copy.active = false;
  copy.updatedAt = Date.now();
  copy.stats = { runs: 0, completed: 0 };
  state.flows.unshift(copy);
  persistState();
  res.json(copy);
});

app.delete('/api/flows/:id', requireAuth, (req, res) => {
  state.flows = state.flows.filter(f => f.id !== req.params.id);
  persistState();
  res.json({ ok: true });
});

// --- KEYWORDS ---
app.post('/api/keywords', requireAuth, (req, res) => {
  const b = req.body || {};
  const kw = {
    id: `kw_${Date.now()}`,
    keywords: Array.isArray(b.keywords) ? b.keywords : String(b.keywords || '').split(',').map(s => s.trim()).filter(Boolean),
    matchType: b.matchType || 'contains',
    channel: b.channel || 'all',
    flowId: b.flowId || '',
    active: b.active !== false
  };
  state.keywords.unshift(kw);
  persistState();
  res.json(kw);
});

app.put('/api/keywords/:id', requireAuth, (req, res) => {
  const idx = state.keywords.findIndex(k => k.id === req.params.id);
  if (idx < 0) return res.status(404).json({ error: 'Regra não encontrada.' });
  state.keywords[idx] = { ...state.keywords[idx], ...req.body, id: state.keywords[idx].id };
  persistState();
  res.json(state.keywords[idx]);
});

app.delete('/api/keywords/:id', requireAuth, (req, res) => {
  state.keywords = state.keywords.filter(k => k.id !== req.params.id);
  persistState();
  res.json({ ok: true });
});

// --- BOT FIELDS ---
app.post('/api/bot-fields', requireAuth, (req, res) => {
  const name = String(req.body?.name || '').trim();
  const key = String(req.body?.key || name.toLowerCase().replace(/[^a-z0-9_]/g, '_')).trim();
  const value = String(req.body?.value || '').trim();
  if (!name || !key) return res.status(400).json({ error: 'Nome e chave obrigatórios.' });
  const bf = { id: `bf_${Date.now()}`, name, key, value };
  state.botFields = state.botFields || [];
  state.botFields.push(bf);
  persistState();
  res.json(bf);
});

app.delete('/api/bot-fields/:id', requireAuth, (req, res) => {
  state.botFields = (state.botFields || []).filter(b => b.id !== req.params.id);
  persistState();
  res.json({ ok: true });
});

// --- GROWTH TOOLS (REF URLS) ---
app.post('/api/growth-tools', requireAuth, (req, res) => {
  const b = req.body || {};
  const name = String(b.name || 'Link Ref Instagram').trim();
  const refParam = String(b.refParam || `ref_${Date.now()}`).trim().replace(/[^a-zA-Z0-9_-]/g, '');
  const gt = { id: `gt_${Date.now()}`, name, type: 'ref_url', refParam, flowId: b.flowId || '', clicks: 0, active: true };
  state.growthTools = state.growthTools || [];
  state.growthTools.unshift(gt);
  persistState();
  res.json(gt);
});

app.delete('/api/growth-tools/:id', requireAuth, (req, res) => {
  state.growthTools = (state.growthTools || []).filter(g => g.id !== req.params.id);
  persistState();
  res.json({ ok: true });
});

// --- AUTOMATION RULES ---
app.post('/api/rules', requireAuth, (req, res) => {
  const b = req.body || {};
  const rule = {
    id: `rule_${Date.now()}`,
    name: String(b.name || 'Nova Regra').trim(),
    trigger: b.trigger || 'tag_added',
    triggerValue: String(b.triggerValue || '').trim(),
    actionType: b.actionType || 'start_flow',
    actionValue: String(b.actionValue || '').trim(),
    active: b.active !== false
  };
  state.rules = state.rules || [];
  state.rules.unshift(rule);
  persistState();
  res.json(rule);
});

app.put('/api/rules/:id', requireAuth, (req, res) => {
  const idx = (state.rules || []).findIndex(r => r.id === req.params.id);
  if (idx < 0) return res.status(404).json({ error: 'Regra não encontrada.' });
  state.rules[idx] = { ...state.rules[idx], ...req.body, id: state.rules[idx].id };
  persistState();
  res.json(state.rules[idx]);
});

app.delete('/api/rules/:id', requireAuth, (req, res) => {
  state.rules = (state.rules || []).filter(r => r.id !== req.params.id);
  persistState();
  res.json({ ok: true });
});

// --- SEQUENCES ---
app.post('/api/sequences', requireAuth, (req, res) => {
  const b = req.body || {};
  const seq = {
    id: `seq_${Date.now()}`,
    name: String(b.name || 'Nova Sequência').trim(),
    active: b.active !== false,
    steps: Array.isArray(b.steps) ? b.steps : []
  };
  state.sequences.unshift(seq);
  persistState();
  res.json(seq);
});

app.put('/api/sequences/:id', requireAuth, (req, res) => {
  const idx = state.sequences.findIndex(s => s.id === req.params.id);
  if (idx < 0) return res.status(404).json({ error: 'Sequência não encontrada.' });
  state.sequences[idx] = { ...state.sequences[idx], ...req.body, id: state.sequences[idx].id };
  persistState();
  res.json(state.sequences[idx]);
});

app.delete('/api/sequences/:id', requireAuth, (req, res) => {
  state.sequences = state.sequences.filter(s => s.id !== req.params.id);
  persistState();
  res.json({ ok: true });
});

// --- TAGS & CUSTOM FIELDS ---
app.post('/api/tags', requireAuth, (req, res) => {
  const name = String(req.body?.name || '').trim();
  if (!name) return res.status(400).json({ error: 'Nome da tag obrigatório.' });
  const tag = { id: `tag_${Date.now()}`, name, color: req.body?.color || '#6366f1' };
  state.tags.push(tag);
  persistState();
  res.json(tag);
});

app.delete('/api/tags/:id', requireAuth, (req, res) => {
  state.tags = state.tags.filter(t => t.id !== req.params.id);
  persistState();
  res.json({ ok: true });
});

app.post('/api/custom-fields', requireAuth, (req, res) => {
  const name = String(req.body?.name || '').trim();
  const key = String(req.body?.key || name.toLowerCase().replace(/[^a-z0-9_]/g, '_')).trim();
  if (!name || !key) return res.status(400).json({ error: 'Nome e chave obrigatórios.' });
  const cf = { id: `cf_${Date.now()}`, name, key, type: req.body?.type || 'text', description: req.body?.description || '' };
  state.customFields.push(cf);
  persistState();
  res.json(cf);
});

app.delete('/api/custom-fields/:id', requireAuth, (req, res) => {
  state.customFields = state.customFields.filter(c => c.id !== req.params.id);
  persistState();
  res.json({ ok: true });
});

// --- CONTACTS & LIVE CHAT ---
app.post('/api/contacts', requireAuth, (req, res) => {
  const b = req.body || {};
  const id = String(b.id || `manual_${Date.now()}`).trim();
  const { contact } = upsertContact(id, {
    username: b.username || 'Novo Contato',
    firstName: b.firstName || b.username || 'Novo',
    source: 'manual'
  });
  res.json(contact);
});

app.post('/api/contacts/:id/tags', requireAuth, (req, res) => {
  const contact = state.contacts.find(c => c.id === req.params.id);
  if (!contact) return res.status(404).json({ error: 'Contato não encontrado.' });
  const { tag, action } = req.body || {};
  if (action === 'remove') {
    contact.tags = contact.tags.filter(t => t !== tag);
  } else if (tag && !contact.tags.includes(tag)) {
    contact.tags.push(tag);
  }
  persistState();
  res.json(contact);
});

app.post('/api/contacts/:id/fields', requireAuth, (req, res) => {
  const contact = state.contacts.find(c => c.id === req.params.id);
  if (!contact) return res.status(404).json({ error: 'Contato não encontrado.' });
  contact.customFields = { ...contact.customFields, ...(req.body?.fields || {}) };
  persistState();
  res.json(contact);
});

app.post('/api/contacts/:id/pause', requireAuth, (req, res) => {
  const contact = state.contacts.find(c => c.id === req.params.id);
  if (!contact) return res.status(404).json({ error: 'Contato não encontrado.' });
  contact.botPaused = Boolean(req.body?.paused);
  persistState();
  res.json(contact);
});

app.post('/api/contacts/:id/message', requireAuth, async (req, res) => {
  const contact = state.contacts.find(c => c.id === req.params.id);
  if (!contact) return res.status(404).json({ error: 'Contato não encontrado.' });
  const { text, flowId, mediaUrl } = req.body || {};
  if (flowId) {
    await executeFlow(contact, flowId, '', { isHumanAgent: true });
  } else if (text || mediaUrl) {
    await sendOutboundDM(contact, { text: text || '', mediaUrl: mediaUrl || '', mediaType: mediaUrl ? 'image' : 'none' }, { isHumanAgent: true });
  }
  res.json(contact);
});

app.post('/api/contacts/:id/status', requireAuth, (req, res) => {
  const contact = state.contacts.find(c => c.id === req.params.id);
  if (!contact) return res.status(404).json({ error: 'Contato não encontrado.' });
  contact.chatStatus = req.body?.status === 'closed' ? 'closed' : 'open';
  persistState();
  res.json(contact);
});

app.post('/api/contacts/:id/notes', requireAuth, (req, res) => {
  const contact = state.contacts.find(c => c.id === req.params.id);
  if (!contact) return res.status(404).json({ error: 'Contato não encontrado.' });
  const text = String(req.body?.text || '').trim();
  if (!text) return res.status(400).json({ error: 'Nota vazia.' });
  contact.notes = contact.notes || [];
  contact.notes.unshift({ id: `note_${Date.now()}`, text, timestamp: Date.now() });
  persistState();
  res.json(contact);
});

app.post('/api/contacts/bulk', requireAuth, (req, res) => {
  const { contactIds = [], action, value } = req.body || {};
  const targets = state.contacts.filter(c => contactIds.includes(c.id));
  if (action === 'delete') {
    state.contacts = state.contacts.filter(c => !contactIds.includes(c.id));
  } else {
    for (const c of targets) {
      if (action === 'add_tag' && value && !c.tags.includes(value)) c.tags.push(value);
      if (action === 'remove_tag' && value) c.tags = c.tags.filter(t => t !== value);
    }
  }
  persistState();
  res.json({ ok: true, affected: targets.length });
});

app.delete('/api/contacts/:id', requireAuth, (req, res) => {
  state.contacts = state.contacts.filter(c => c.id !== req.params.id);
  persistState();
  res.json({ ok: true });
});

// --- BROADCAST ---
app.post('/api/broadcast', requireAuth, async (req, res) => {
  const { name, message, flowId, tagFilter, mediaUrl, scheduledAt } = req.body || {};
  if (!message && !flowId && !mediaUrl) {
    return res.status(400).json({ error: 'Informe uma mensagem, imagem ou selecione um fluxo.' });
  }
  let targets = getActive24hContacts();
  if (tagFilter) {
    targets = targets.filter(c => (c.tags || []).includes(tagFilter));
  }

  const schedTs = scheduledAt ? new Date(scheduledAt).getTime() : 0;
  if (schedTs && schedTs > Date.now()) {
    const record = {
      id: `bc_${Date.now()}`,
      name: name || 'Disparo Agendado',
      message: message || '',
      mediaUrl: mediaUrl || '',
      flowId: flowId || '',
      tagFilter: tagFilter || '',
      sentCount: targets.length,
      status: 'scheduled',
      scheduledAt: schedTs,
      mode: state.mode,
      createdAt: Date.now()
    };
    state.broadcasts.unshift(record);
    persistState();
    return res.json({ scheduled: true, sent: targets.length, mode: state.mode, record });
  }

  for (const contact of targets) {
    if (flowId) {
      await executeFlow(contact, flowId, '', {});
    } else {
      await sendOutboundDM(contact, { text: message || '', mediaUrl: mediaUrl || '', mediaType: mediaUrl ? 'image' : 'none' }, {});
    }
  }
  state.stats.broadcastsSent = (state.stats.broadcastsSent || 0) + 1;
  const record = {
    id: `bc_${Date.now()}`,
    name: name || 'Disparo em Massa',
    message: message || '',
    mediaUrl: mediaUrl || '',
    flowId: flowId || '',
    tagFilter: tagFilter || '',
    sentCount: targets.length,
    status: 'sent',
    mode: state.mode,
    createdAt: Date.now()
  };
  state.broadcasts.unshift(record);
  persistState();
  res.json({ sent: targets.length, mode: state.mode, record });
});

// --- SIMULATOR ---
app.post('/api/simulate', requireAuth, async (req, res) => {
  const result = await handleIncomingEvent({
    ...(req.body || {}),
    simulate: true
  });
  res.json(result);
});

// --- BACKUP ---
app.get('/api/backup', requireAuth, (req, res) => {
  const safe = { ...state, auth: { username: state.auth.username } };
  res.setHeader('Content-Disposition', 'attachment; filename="instaflow-backup.json"');
  res.json(safe);
});

app.post('/api/backup/restore', requireAuth, (req, res) => {
  const b = req.body;
  if (!b || !Array.isArray(b.flows)) {
    return res.status(400).json({ error: 'Arquivo de backup inválido.' });
  }
  state.flows = b.flows;
  if (Array.isArray(b.tags)) state.tags = b.tags;
  if (Array.isArray(b.customFields)) state.customFields = b.customFields;
  if (Array.isArray(b.botFields)) state.botFields = b.botFields;
  if (Array.isArray(b.growthTools)) state.growthTools = b.growthTools;
  if (Array.isArray(b.rules)) state.rules = b.rules;
  if (Array.isArray(b.keywords)) state.keywords = b.keywords;
  if (Array.isArray(b.sequences)) state.sequences = b.sequences;
  persistState();
  res.json({ ok: true });
});

startSequenceScheduler();

app.listen(PORT, () => {
  console.log(`🚀 ${state.brandName} rodando na porta ${PORT} | Modo: ${state.mode} | Motor: ${getDeliveryEngine()}`);
});
