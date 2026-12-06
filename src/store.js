const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = path.join(__dirname, '..', 'data');
const STATE_FILE = path.join(DATA_DIR, 'state.json');

function createDefaultState() {
  const hasMeta = Boolean((process.env.META_ACCESS_TOKEN || '').trim());
  return {
    brandName: 'InstaFlow',
    mode: hasMeta ? 'production' : 'simulation',
    auth: {
      username: (process.env.ADMIN_USER || 'admin').trim(),
      passwordHash: '',
      sessionSecret: crypto.randomBytes(32).toString('hex')
    },
    settings: {
      deliveryEngine: hasMeta ? 'auto' : 'zapier', // 'auto' | 'zapier' | 'meta' | 'zernio'
      igUsername: 'kledianevalandro.oficial',
      zernio: {
        apiKey: (process.env.ZERNIO_API_KEY || '').trim(),
        accountId: (process.env.ZERNIO_ACCOUNT_ID || '6b0a29dcf7834dd15c6cb5c4').trim(),
        webhookSecret: (process.env.ZERNIO_WEBHOOK_SECRET || '').trim(),
        baseUrl: 'https://zernio.com/api/v1'
      },
      zapier: {
        enabled: true,
        inboundSecret: 'zp_' + crypto.randomBytes(12).toString('hex'),
        outboundDmUrl: (process.env.ZAPIER_OUTBOUND_DM_URL || '').trim(),
        outboundCommentUrl: (process.env.ZAPIER_OUTBOUND_COMMENT_URL || '').trim(),
        outboundEventUrl: (process.env.ZAPIER_OUTBOUND_EVENT_URL || '').trim()
      },
      defaultReply: {
        enabled: false,
        text: 'Oi {{first_name}}! Recebi sua mensagem e já vou te responder por aqui 😊',
        flowId: '',
        onlyOncePer24h: true
      },
      welcomeMessage: {
        enabled: true,
        text: 'Olá {{first_name}}! Seja bem-vindo(a)! Como posso te ajudar hoje?',
        flowId: 'flow_welcome'
      },
      storyMentionReply: {
        enabled: true,
        text: 'Obrigada por me mencionar no seu Story, {{first_name}}! ❤️',
        flowId: ''
      },
      conversationStarters: [
        { id: 'cs_1', title: 'Quero saber os preços', flowId: 'flow_welcome' },
        { id: 'cs_2', title: 'Receber material gratuito', flowId: 'flow_comment_offer' }
      ],
      mainMenu: [
        { id: 'mm_1', title: 'Ver Oferta', type: 'flow', flowId: 'flow_welcome', url: '' },
        { id: 'mm_2', title: 'Falar com Suporte', type: 'flow', flowId: 'flow_welcome', url: '' }
      ]
    },
    botFields: [
      { id: 'bf_1', name: 'Link da Oferta', key: 'link_oferta', value: 'https://mentoriamvt.com/' },
      { id: 'bf_2', name: 'Cupom Desconto', key: 'cupom', value: 'INSTA10' }
    ],
    growthTools: [
      { id: 'gt_1', name: 'Link Bio / Oferta Principal', type: 'ref_url', refParam: 'oferta', flowId: 'flow_welcome', clicks: 0, active: true }
    ],
    rules: [
      { id: 'rule_1', name: 'Notificar Zapier quando virar VIP', trigger: 'tag_added', triggerValue: 'VIP', actionType: 'zapier_webhook', actionValue: 'novo_vip', active: true }
    ],
    stats: {
      commentsReplied: 0,
      storiesReplied: 0,
      dmsSent: 0,
      zapierEvents: 0,
      sequencesSent: 0,
      broadcastsSent: 0
    },
    tags: [
      { id: 'tag_lead', name: 'Lead', color: '#6366f1' },
      { id: 'tag_hot', name: 'Interessado', color: '#f59e0b' },
      { id: 'tag_vip', name: 'VIP', color: '#10b981' },
      { id: 'tag_support', name: 'Suporte', color: '#ec4899' }
    ],
    customFields: [
      { id: 'cf_email', name: 'E-mail', key: 'email', type: 'email', description: 'E-mail capturado no fluxo' },
      { id: 'cf_whatsapp', name: 'WhatsApp', key: 'whatsapp', type: 'phone', description: 'Telefone / WhatsApp do contato' },
      { id: 'cf_interesse', name: 'Interesse', key: 'interesse', type: 'text', description: 'Produto ou oferta de interesse' }
    ],
    flows: [
      {
        id: 'flow_welcome',
        name: 'Fluxo de Boas-Vindas e Oferta',
        folder: 'Principal',
        active: true,
        updatedAt: Date.now(),
        stats: { runs: 0, completed: 0 },
        triggers: [
          {
            id: 'trig_dm_preco',
            type: 'dm',
            matchType: 'contains',
            keywords: ['PRECO', 'VALOR', 'PLANOS'],
            excludeKeywords: [],
            postId: '',
            publicReplies: [],
            autoLike: false,
            refParam: '',
            active: true
          }
        ],
        startNodeId: 'node_start',
        nodes: [
          {
            id: 'node_start',
            type: 'start',
            label: 'Gatilho Inicial',
            x: 60,
            y: 120,
            data: {},
            nextNodeId: 'node_msg_1'
          },
          {
            id: 'node_msg_1',
            type: 'message',
            label: 'Boas-vindas',
            x: 320,
            y: 120,
            data: {
              text: 'Olá {{first_name}}! 👋 Como posso te ajudar hoje? Escolha uma opção abaixo:',
              mediaUrl: '',
              mediaType: 'none',
              buttons: [
                { id: 'b1', title: 'Ver Oferta', type: 'next', nextNodeId: 'node_msg_offer', url: '', targetFlowId: '' },
                { id: 'b2', title: 'Falar com Suporte', type: 'next', nextNodeId: 'node_act_support', url: '', targetFlowId: '' }
              ],
              quickReplies: []
            },
            nextNodeId: ''
          },
          {
            id: 'node_msg_offer',
            type: 'message',
            label: 'Enviar Oferta + Input',
            x: 640,
            y: 40,
            data: {
              text: 'Perfeito! Nossos planos começam a partir de R$ 97. Clique abaixo para acessar ou deixe seu e-mail para receber o bônus:',
              mediaUrl: '',
              mediaType: 'none',
              buttons: [
                { id: 'b3', title: 'Acessar Oferta ↗', type: 'url', nextNodeId: '', url: 'https://mentoriamvt.com/', targetFlowId: '' },
                { id: 'b4', title: 'Receber Bônus', type: 'next', nextNodeId: 'node_input_email', url: '', targetFlowId: '' }
              ],
              quickReplies: []
            },
            nextNodeId: ''
          },
          {
            id: 'node_input_email',
            type: 'user_input',
            label: 'Capturar E-mail',
            x: 960,
            y: 40,
            data: {
              prompt: 'Qual é o seu melhor e-mail para eu enviar o acesso?',
              fieldKey: 'email',
              inputType: 'email',
              retryMessage: 'Hmm, esse e-mail parece inválido. Pode enviar novamente? (Ex: nome@email.com)',
              nextNodeId: 'node_act_lead'
            },
            nextNodeId: 'node_act_lead'
          },
          {
            id: 'node_act_lead',
            type: 'action',
            label: 'Marcar Lead + Zapier',
            x: 1260,
            y: 40,
            data: {
              actions: [
                { type: 'add_tag', key: '', value: 'Lead' },
                { type: 'zapier_webhook', key: 'lead_captured', value: '' }
              ]
            },
            nextNodeId: 'node_msg_thanks'
          },
          {
            id: 'node_msg_thanks',
            type: 'message',
            label: 'Confirmação',
            x: 1540,
            y: 40,
            data: {
              text: 'Tudo certo, {{first_name}}! Enviamos para {{email}} ✅',
              buttons: [],
              quickReplies: []
            },
            nextNodeId: ''
          },
          {
            id: 'node_act_support',
            type: 'action',
            label: 'Tag Suporte + Pausar Bot',
            x: 640,
            y: 260,
            data: {
              actions: [
                { type: 'add_tag', key: '', value: 'Suporte' },
                { type: 'pause_bot', key: '', value: 'true' }
              ]
            },
            nextNodeId: 'node_msg_support'
          },
          {
            id: 'node_msg_support',
            type: 'message',
            label: 'Aviso de Suporte',
            x: 960,
            y: 260,
            data: {
              text: 'Certo! Já sinalizei aqui e logo responderemos você pessoalmente por aqui.',
              buttons: [],
              quickReplies: []
            },
            nextNodeId: ''
          }
        ]
      },
      {
        id: 'flow_comment_offer',
        name: 'Automação de Comentário (QUERO)',
        folder: 'Comentários',
        active: true,
        updatedAt: Date.now(),
        stats: { runs: 0, completed: 0 },
        triggers: [
          {
            id: 'trig_comment_quero',
            type: 'comment',
            matchType: 'contains',
            keywords: ['QUERO', 'EU QUERO', 'LINK'],
            excludeKeywords: [],
            postId: '',
            publicReplies: [
              'Te enviei as informações no Direct! 😊',
              'Acabei de mandar no seu Direct! Dá uma olhada ✨',
              'Enviado na sua DM! 🚀'
            ],
            autoLike: true,
            refParam: '',
            active: true
          }
        ],
        startNodeId: 'node_start',
        nodes: [
          {
            id: 'node_start',
            type: 'start',
            label: 'Comentário no Post/Reel',
            x: 60,
            y: 120,
            data: {},
            nextNodeId: 'node_act_tag'
          },
          {
            id: 'node_act_tag',
            type: 'action',
            label: 'Tag Interessado',
            x: 320,
            y: 120,
            data: {
              actions: [{ type: 'add_tag', key: '', value: 'Interessado' }]
            },
            nextNodeId: 'node_msg_1'
          },
          {
            id: 'node_msg_1',
            type: 'message',
            label: 'DM Automática',
            x: 600,
            y: 120,
            data: {
              text: 'Oi {{first_name}}! Vi seu comentário. Clique abaixo para escolher o que você precisa:',
              buttons: [
                { id: 'cb1', title: 'Ir para Oferta', type: 'flow', nextNodeId: '', url: '', targetFlowId: 'flow_welcome' }
              ],
              quickReplies: []
            },
            nextNodeId: ''
          }
        ]
      }
    ],
    keywords: [
      {
        id: 'kw_story_1',
        keywords: ['EU QUERO'],
        matchType: 'contains',
        channel: 'story',
        flowId: 'flow_welcome',
        active: true
      }
    ],
    sequences: [
      {
        id: 'seq_followup',
        name: 'Follow-up 24h (Recuperação)',
        active: true,
        steps: [
          {
            id: 'seq_step_1',
            delayAmount: 10,
            delayUnit: 'minutes',
            flowId: '',
            text: 'Oi {{first_name}}, passando só para saber se conseguiu ver o link que te mandei! 😉'
          }
        ]
      }
    ],
    contacts: [],
    broadcasts: [],
    logs: []
  };
}

function migrateLegacyAutomations(parsed, baseState) {
  if (!Array.isArray(parsed.automations) || parsed.automations.length === 0) return;
  for (const old of parsed.automations) {
    const flowId = `flow_legacy_${old.id}`;
    if (baseState.flows.some(f => f.id === flowId)) continue;
    const buttons = Array.isArray(old.buttons) ? old.buttons : [];
    const mappedButtons = buttons.map((b, idx) => ({
      id: b.id || `btn_${idx}`,
      title: b.title || 'Opção',
      type: b.url ? 'url' : (old.flowId ? 'flow' : 'next'),
      url: b.url || '',
      targetFlowId: old.flowId || '',
      nextNodeId: b.replyText ? `node_reply_${idx}` : ''
    }));
    const nodes = [
      { id: 'node_start', type: 'start', label: 'Gatilho Migrado', x: 60, y: 120, data: {}, nextNodeId: 'node_msg_1' },
      {
        id: 'node_msg_1',
        type: 'message',
        label: 'Mensagem DM',
        x: 340,
        y: 120,
        data: {
          text: old.dmText || 'Olá!',
          buttons: mappedButtons,
          quickReplies: []
        },
        nextNodeId: old.flowId ? 'node_goto' : ''
      }
    ];
    if (old.flowId) {
      nodes.push({
        id: 'node_goto',
        type: 'goto_flow',
        label: 'Continuar Fluxo',
        x: 640,
        y: 120,
        data: { targetFlowId: old.flowId, targetNodeId: '' },
        nextNodeId: ''
      });
    }
    buttons.forEach((b, idx) => {
      if (b.replyText) {
        nodes.push({
          id: `node_reply_${idx}`,
          type: 'message',
          label: `Resposta ${b.title}`,
          x: 640,
          y: 240 + idx * 120,
          data: { text: b.replyText, buttons: [], quickReplies: [] },
          nextNodeId: ''
        });
      }
    });
    baseState.flows.push({
      id: flowId,
      name: `Migrado: ${old.type.toUpperCase()} (${old.keyword || 'Qualquer'})`,
      folder: 'Migrados',
      active: old.active !== false,
      updatedAt: Date.now(),
      stats: { runs: 0, completed: 0 },
      triggers: [
        {
          id: `trig_${old.id}`,
          type: old.type || 'dm',
          matchType: 'contains',
          keywords: old.keyword ? String(old.keyword).split(',').map(k => k.trim()).filter(Boolean) : [],
          excludeKeywords: [],
          postId: '',
          publicReplies: old.publicReply ? [old.publicReply] : [],
          autoLike: false,
          refParam: '',
          active: old.active !== false
        }
      ],
      startNodeId: 'node_start',
      nodes
    });
  }
}

function loadState() {
  const defaults = createDefaultState();
  try {
    if (fs.existsSync(STATE_FILE)) {
      const raw = fs.readFileSync(STATE_FILE, 'utf8');
      const parsed = JSON.parse(raw);

      // If it's already the new v2 schema
      if (parsed.settings && parsed.tags && parsed.customFields) {
        return {
          ...defaults,
          ...parsed,
          auth: { ...defaults.auth, ...(parsed.auth || {}) },
          settings: {
            ...defaults.settings,
            ...(parsed.settings || {}),
            zernio: { ...defaults.settings.zernio, ...(parsed.settings?.zernio || {}) },
            zapier: { ...defaults.settings.zapier, ...(parsed.settings?.zapier || {}) },
            defaultReply: { ...defaults.settings.defaultReply, ...(parsed.settings?.defaultReply || {}) },
            welcomeMessage: { ...defaults.settings.welcomeMessage, ...(parsed.settings?.welcomeMessage || {}) }
          },
          stats: { ...defaults.stats, ...(parsed.stats || {}) },
          flows: Array.isArray(parsed.flows) ? parsed.flows : defaults.flows,
          botFields: Array.isArray(parsed.botFields) ? parsed.botFields : defaults.botFields,
          growthTools: Array.isArray(parsed.growthTools) ? parsed.growthTools : defaults.growthTools,
          rules: Array.isArray(parsed.rules) ? parsed.rules : defaults.rules,
          keywords: Array.isArray(parsed.keywords) ? parsed.keywords : defaults.keywords,
          sequences: Array.isArray(parsed.sequences) ? parsed.sequences : defaults.sequences,
          contacts: Array.isArray(parsed.contacts) ? parsed.contacts : [],
          broadcasts: Array.isArray(parsed.broadcasts) ? parsed.broadcasts : [],
          logs: Array.isArray(parsed.logs) ? parsed.logs.slice(0, 100) : []
        };
      }

      // Migrate legacy v1 schema
      defaults.mode = parsed.mode || defaults.mode;
      defaults.stats = { ...defaults.stats, ...(parsed.stats || {}) };
      if (Array.isArray(parsed.contacts)) {
        defaults.contacts = parsed.contacts.map(c => ({
          id: String(c.id),
          username: c.username || 'Seguidor',
          firstName: c.username || 'Seguidor',
          lastName: '',
          source: 'legacy',
          subscribed: true,
          botPaused: false,
          lastInteraction: c.lastInteraction || Date.now(),
          createdAt: c.lastInteraction || Date.now(),
          tags: [],
          customFields: {},
          sequences: [],
          awaitingInput: null,
          messages: []
        }));
      }
      migrateLegacyAutomations(parsed, defaults);
      return defaults;
    }
  } catch (err) {
    console.error('Erro ao carregar state.json, usando estado padrão:', err.message);
  }
  return defaults;
}

const state = loadState();

function persistState() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf8');
  } catch (err) {
    console.error('Erro ao salvar state.json:', err.message);
  }
}

function addLog(type, summary, detail = null) {
  state.logs.unshift({
    id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    type,
    summary,
    detail,
    timestamp: Date.now()
  });
  if (state.logs.length > 100) {
    state.logs.length = 100;
  }
  persistState();
}

function getActive24hContacts() {
  const limit = Date.now() - 24 * 60 * 60 * 1000;
  return state.contacts.filter(c => c.subscribed !== false && (c.lastInteraction || 0) >= limit);
}

module.exports = {
  state,
  persistState,
  addLog,
  getActive24hContacts,
  createDefaultState
};
