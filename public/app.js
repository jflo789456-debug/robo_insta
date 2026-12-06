window.appState = null;
let selectedChatContactId = null;
let selectedContactIds = new Set();
let liveChatFilter = 'open';

const FLOW_TEMPLATES = [
  {
    id: 'tpl_comment_lead',
    name: 'Comentário → DM com Lead Magnet',
    desc: 'Responde comentário no Post/Reel, envia DM com botão e captura o e-mail para o Zapier.',
    triggers: [{ id: 't1', type: 'comment', matchType: 'contains', keywords: ['QUERO', 'GUIA', 'MATERIAL'], excludeKeywords: [], postId: '', publicReplies: ['Te enviei no Direct! 🚀', 'Dá uma olhada na sua DM! ✨'], autoLike: true, active: true }],
    nodes: [
      { id: 'node_start', type: 'start', label: 'Comentário Post/Reel', x: 60, y: 120, data: {}, nextNodeId: 'n1' },
      { id: 'n1', type: 'message', label: 'Boas-vindas DM', x: 340, y: 120, data: { text: 'Oi {{first_name}}! Vi seu comentário. Quer receber o material agora?', buttons: [{ id: 'b1', title: 'Sim, quero!', type: 'next', nextNodeId: 'n2' }] }, nextNodeId: '' },
      { id: 'n2', type: 'user_input', label: 'Capturar E-mail', x: 640, y: 120, data: { prompt: 'Qual é o seu melhor e-mail?', fieldKey: 'email', inputType: 'email', retryMessage: 'E-mail inválido. Tente novamente:' }, nextNodeId: 'n3' },
      { id: 'n3', type: 'action', label: 'Tag + Zapier', x: 940, y: 120, data: { actions: [{ type: 'add_tag', value: 'Lead' }, { type: 'zapier_webhook', key: 'lead_magnet' }] }, nextNodeId: 'n4' },
      { id: 'n4', type: 'message', label: 'Entrega do Link', x: 1240, y: 120, data: { text: 'Pronto {{first_name}}! Acesse aqui: {{link_oferta}}', buttons: [] }, nextNodeId: '' }
    ]
  },
  {
    id: 'tpl_story_coupon',
    name: 'Menção / Resposta no Story → Cupom',
    desc: 'Envia um cupom de desconto automático quando alguém responde ou menciona você no Story.',
    triggers: [{ id: 't1', type: 'story', matchType: 'any', keywords: [], excludeKeywords: [], active: true }],
    nodes: [
      { id: 'node_start', type: 'start', label: 'Story Reply/Menção', x: 60, y: 120, data: {}, nextNodeId: 'n1' },
      { id: 'n1', type: 'action', label: 'Tag VIP', x: 340, y: 120, data: { actions: [{ type: 'add_tag', value: 'VIP' }] }, nextNodeId: 'n2' },
      { id: 'n2', type: 'message', label: 'Enviar Cupom', x: 640, y: 120, data: { text: 'Obrigada pelo carinho, {{first_name}}! ❤️ Use o cupom {{cupom}} no nosso site: {{link_oferta}}', buttons: [] }, nextNodeId: '' }
    ]
  },
  {
    id: 'tpl_qualify_zapier',
    name: 'Qualificação de Lead → Zapier CRM',
    desc: 'Coleta Nome, E-mail e WhatsApp do seguidor e dispara tudo para o seu Zapier.',
    triggers: [{ id: 't1', type: 'dm', matchType: 'contains', keywords: ['ATENDIMENTO', 'ORCAMENTO', 'CONSULTORIA'], active: true }],
    nodes: [
      { id: 'node_start', type: 'start', label: 'DM Palavra-chave', x: 60, y: 120, data: {}, nextNodeId: 'n1' },
      { id: 'n1', type: 'user_input', label: 'Pedir WhatsApp', x: 340, y: 120, data: { prompt: 'Oi {{first_name}}! Qual o seu WhatsApp com DDD?', fieldKey: 'whatsapp', inputType: 'phone', retryMessage: 'Digite um telefone válido com DDD.' }, nextNodeId: 'n2' },
      { id: 'n2', type: 'user_input', label: 'Pedir E-mail', x: 640, y: 120, data: { prompt: 'E qual é o seu e-mail?', fieldKey: 'email', inputType: 'email', retryMessage: 'E-mail inválido.' }, nextNodeId: 'n3' },
      { id: 'n3', type: 'action', label: 'Enviar p/ Zapier', x: 940, y: 120, data: { actions: [{ type: 'add_tag', value: 'Interessado' }, { type: 'zapier_webhook', key: 'qualified_lead' }] }, nextNodeId: 'n4' },
      { id: 'n4', type: 'message', label: 'Finalização', x: 1240, y: 120, data: { text: 'Perfeito! Recebemos seus dados e já vamos te chamar no WhatsApp ✅', buttons: [] }, nextNodeId: '' }
    ]
  }
];

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options
  });
  if (res.status === 401) {
    showLoginScreen();
    throw new Error('Sessão expirada');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Erro na requisição');
  return data;
}

function showLoginScreen() {
  document.getElementById('loginScreen').classList.remove('hidden');
  document.getElementById('appShell').classList.add('hidden');
}

function showAppShell() {
  document.getElementById('loginScreen').classList.add('hidden');
  document.getElementById('appShell').classList.remove('hidden');
}

async function checkAuth() {
  const res = await fetch('/api/auth/status');
  const data = await res.json();
  document.getElementById('loginBrandTitle').textContent = data.brandName || 'InstaFlow';
  if (data.authenticated) {
    showAppShell();
    await loadState();
  } else {
    showLoginScreen();
  }
}

async function handleLogin(e) {
  e.preventDefault();
  const errEl = document.getElementById('loginError');
  errEl.classList.add('hidden');
  const username = document.getElementById('loginUser').value.trim();
  const password = document.getElementById('loginPass').value;
  try {
    await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password })
    });
    showAppShell();
    await loadState();
  } catch (err) {
    errEl.textContent = err.message;
    errEl.classList.remove('hidden');
  }
}

async function handleLogout() {
  await api('/api/auth/logout', { method: 'POST' });
  showLoginScreen();
}

async function loadState() {
  window.appState = await api('/api/state');
  renderAll();
}
window.loadState = loadState;

function renderAll() {
  const s = window.appState;
  if (!s) return;

  document.getElementById('sidebarBrand').textContent = s.brandName || 'InstaFlow';
  document.getElementById('sidebarUser').textContent = s.username || 'admin';
  document.title = `${s.brandName || 'InstaFlow'} — Automação Instagram`;

  const isProd = s.mode === 'production';
  const modeBadge = document.getElementById('modeBadge');
  modeBadge.textContent = isProd ? '● Modo Produção' : '● Modo Simulação';
  modeBadge.className = isProd
    ? 'px-2.5 py-1 rounded-full text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-200'
    : 'px-2.5 py-1 rounded-full text-xs font-medium bg-amber-50 text-amber-700 border border-amber-200';
  document.getElementById('btnSim').className = !isProd ? 'px-3 py-1 rounded-lg bg-white shadow-sm text-slate-900' : 'px-3 py-1 rounded-lg text-slate-500';
  document.getElementById('btnProd').className = isProd ? 'px-3 py-1 rounded-lg bg-white shadow-sm text-slate-900' : 'px-3 py-1 rounded-lg text-slate-500';
  document.getElementById('engineBadge').textContent = `Motor: ${s.deliveryEngine === 'zernio' ? 'Zernio API' : s.deliveryEngine === 'meta' ? 'Meta API' : 'Zapier'}`;

  // Home stats
  document.getElementById('statTotalContacts').textContent = s.stats.totalContacts;
  document.getElementById('stat24hContacts').textContent = `${s.stats.active24hContacts} na janela 24h`;
  document.getElementById('statActiveFlows').textContent = s.stats.activeFlows;
  document.getElementById('statTotalFlows').textContent = `${s.stats.totalFlows} fluxos no total`;
  document.getElementById('statDms').textContent = s.stats.dmsSent;
  document.getElementById('statComments').textContent = s.stats.commentsReplied;
  document.getElementById('statZapier').textContent = s.stats.zapierEvents || 0;

  // Recent logs
  document.getElementById('recentLogsList').innerHTML = (s.logs || []).slice(0, 20).map(l => `
    <div class="p-2.5 rounded-xl bg-slate-50 border border-slate-100 flex items-center justify-between gap-2">
      <div>
        <span class="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 font-semibold uppercase text-[10px] mr-1.5">${escapeHtml(l.type)}</span>
        <span class="text-slate-700">${escapeHtml(l.summary)}</span>
      </div>
      <span class="text-[10px] text-slate-400 shrink-0">${new Date(l.timestamp).toLocaleTimeString('pt-BR')}</span>
    </div>
  `).join('') || '<p class="text-slate-400">Nenhuma atividade registrada ainda.</p>';

  // Home flows
  document.getElementById('homeFlowsList').innerHTML = s.flows.slice(0, 6).map(f => `
    <div class="p-3 rounded-xl border border-slate-100 hover:bg-slate-50 flex items-center justify-between cursor-pointer" onclick="showTab('automation'); openFlowBuilder('${f.id}')">
      <div>
        <div class="font-semibold text-xs text-slate-900">${escapeHtml(f.name)}</div>
        <div class="text-[11px] text-slate-400">${f.nodes.length} blocos • ${f.stats?.runs || 0} execuções</div>
      </div>
      <span class="px-2 py-0.5 rounded-full text-[10px] font-semibold ${f.active ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}">${f.active ? 'Ativo' : 'Pausado'}</span>
    </div>
  `).join('');

  renderFlowsGrid();
  renderTemplatesGrid();
  renderGrowthTools();
  renderKeywords();
  renderSequences();
  renderRules();
  renderDefaults();
  renderContacts();
  renderLiveChatList();
  renderBroadcasts();
  renderSettings();
}

function showTab(tab) {
  const titles = {
    home: ['Início', 'Visão geral das suas automações no Instagram'],
    contacts: ['Contatos (CRM)', 'Gerencie seguidores, tags e campos personalizados'],
    automation: ['Automação', 'Fluxos visuais, palavras-chave, sequências e padrões'],
    livechat: ['Chat ao Vivo', 'Atendimento humano e histórico completo das DMs'],
    broadcast: ['Disparos (24h)', 'Envio em massa segmentado para contatos na janela de 24h'],
    simulator: ['Simulador', 'Teste seus fluxos, botões, inputs e condições em tempo real'],
    settings: ['Configurações', 'Zapier Webhooks, Tags, Campos, Senha e Backup']
  };
  ['home', 'contacts', 'automation', 'livechat', 'broadcast', 'simulator', 'settings'].forEach(t => {
    document.getElementById('tab-' + t).classList.toggle('hidden', t !== tab);
  });
  document.querySelectorAll('.nav-btn').forEach(b => {
    const active = b.dataset.tab === tab;
    b.className = active
      ? 'nav-btn w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium bg-indigo-50 text-indigo-700'
      : 'nav-btn w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium text-slate-600 hover:bg-slate-100';
  });
  document.getElementById('pageTitle').textContent = titles[tab]?.[0] || '';
  document.getElementById('pageSubtitle').textContent = titles[tab]?.[1] || '';
}

function showAutoSubtab(sub) {
  ['flows', 'templates', 'growth', 'builder', 'keywords', 'sequences', 'rules', 'defaults'].forEach(s => {
    document.getElementById('sub-' + s)?.classList.toggle('hidden', s !== sub);
  });
  document.querySelectorAll('.auto-sub-btn').forEach(b => {
    const active = b.dataset.sub === sub;
    b.className = active
      ? 'auto-sub-btn px-3 py-2 rounded-xl text-xs font-semibold bg-indigo-50 text-indigo-700'
      : 'auto-sub-btn px-3 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100';
  });
}

async function setMode(mode) {
  await api('/api/mode', { method: 'POST', body: JSON.stringify({ mode }) });
  loadState();
}

// --- FLOWS ---
function renderFlowsGrid() {
  const s = window.appState;
  document.getElementById('flowsGrid').innerHTML = s.flows.map(f => {
    const trigLabel = (f.triggers || []).map(t => `${t.type.toUpperCase()}: ${(t.keywords || []).join(', ') || 'Qualquer'}`).join(' • ') || 'Sem gatilho';
    return `
      <div class="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col justify-between gap-4 hover:shadow-md transition">
        <div class="space-y-2">
          <div class="flex items-center justify-between gap-2">
            <span class="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${f.active ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}">${f.active ? 'Ativo' : 'Rascunho'}</span>
            <span class="text-[11px] text-slate-400">${f.nodes.length} blocos</span>
          </div>
          <h3 class="font-bold text-slate-900 text-sm">${escapeHtml(f.name)}</h3>
          <p class="text-xs text-slate-500 truncate">${escapeHtml(trigLabel)}</p>
        </div>
        <div class="flex items-center justify-between pt-3 border-t border-slate-100 text-xs">
          <button onclick="openFlowBuilder('${f.id}')" class="px-3 py-1.5 rounded-lg bg-indigo-50 text-indigo-700 font-semibold hover:bg-indigo-100">Editar Fluxo</button>
          <div class="flex gap-2">
            <button onclick="duplicateFlow('${f.id}')" class="text-slate-500 hover:text-slate-800">Duplicar</button>
            <button onclick="deleteFlow('${f.id}')" class="text-red-500 hover:underline">Excluir</button>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

async function createNewFlowAndOpen() {
  const flow = await api('/api/flows', { method: 'POST', body: JSON.stringify({ name: 'Novo Fluxo Instagram' }) });
  await loadState();
  showTab('automation');
  openFlowBuilder(flow.id);
}

async function saveQuickFlow() {
  const name = document.getElementById('quickFlowName').value.trim() || 'Novo Fluxo';
  const msg = document.getElementById('quickFlowMsg').value.trim() || 'Olá {{first_name}}! Escolha uma opção:';
  const b1 = document.getElementById('quickFlowBtn1').value.trim();
  const r1 = document.getElementById('quickFlowResp1').value.trim();
  const b2 = document.getElementById('quickFlowBtn2').value.trim();
  const r2 = document.getElementById('quickFlowResp2').value.trim();

  const buttons = [];
  const nodes = [
    { id: 'node_start', type: 'start', label: 'Gatilho Inicial', x: 60, y: 120, data: {}, nextNodeId: 'node_msg_1' },
    { id: 'node_msg_1', type: 'message', label: 'Mensagem Inicial', x: 340, y: 120, data: { text: msg, buttons, quickReplies: [] }, nextNodeId: '' }
  ];

  if (b1) {
    buttons.push({ id: 'qb1', title: b1.slice(0, 20), type: 'next', nextNodeId: 'node_reply_1', url: '', targetFlowId: '' });
    nodes.push({ id: 'node_reply_1', type: 'message', label: `Resposta: ${b1}`, x: 640, y: 40, data: { text: r1 || 'Perfeito!', buttons: [], quickReplies: [] }, nextNodeId: '' });
  }
  if (b2) {
    buttons.push({ id: 'qb2', title: b2.slice(0, 20), type: 'next', nextNodeId: 'node_reply_2', url: '', targetFlowId: '' });
    nodes.push({ id: 'node_reply_2', type: 'message', label: `Resposta: ${b2}`, x: 640, y: 220, data: { text: r2 || 'Certo!', buttons: [], quickReplies: [] }, nextNodeId: '' });
  }

  await api('/api/flows', {
    method: 'POST',
    body: JSON.stringify({ name, nodes, active: true })
  });

  document.getElementById('quickFlowName').value = '';
  document.getElementById('quickFlowMsg').value = '';
  document.getElementById('quickFlowBtn1').value = '';
  document.getElementById('quickFlowResp1').value = '';
  document.getElementById('quickFlowBtn2').value = '';
  document.getElementById('quickFlowResp2').value = '';
  await loadState();
}

async function duplicateFlow(id) {
  await api(`/api/flows/${id}/duplicate`, { method: 'POST' });
  loadState();
}

async function deleteFlow(id) {
  if (!confirm('Excluir este fluxo?')) return;
  await api(`/api/flows/${id}`, { method: 'DELETE' });
  loadState();
}

// --- TEMPLATES ---
function renderTemplatesGrid() {
  const el = document.getElementById('templatesGrid');
  if (!el) return;
  el.innerHTML = FLOW_TEMPLATES.map(t => `
    <div class="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col justify-between gap-4">
      <div class="space-y-2">
        <span class="px-2 py-0.5 rounded bg-purple-50 text-purple-700 text-[10px] font-bold uppercase">Modelo ManyChat</span>
        <h4 class="font-bold text-sm text-slate-900">${escapeHtml(t.name)}</h4>
        <p class="text-xs text-slate-500">${escapeHtml(t.desc)}</p>
      </div>
      <button onclick="installTemplate('${t.id}')" class="w-full py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700">Instalar Modelo</button>
    </div>
  `).join('');
}

async function installTemplate(tplId) {
  const tpl = FLOW_TEMPLATES.find(t => t.id === tplId);
  if (!tpl) return;
  const flow = await api('/api/flows', {
    method: 'POST',
    body: JSON.stringify({ name: tpl.name, triggers: tpl.triggers, nodes: tpl.nodes, active: true })
  });
  await loadState();
  openFlowBuilder(flow.id);
}

// --- GROWTH TOOLS ---
function renderGrowthTools() {
  const s = window.appState;
  const gtFlow = document.getElementById('gtFlow');
  if (gtFlow) gtFlow.innerHTML = s.flows.map(f => `<option value="${f.id}">${escapeHtml(f.name)}</option>`).join('');

  const igUser = s.settings?.igUsername || 'seu_instagram';
  const gtList = document.getElementById('growthToolsList');
  if (gtList) {
    gtList.innerHTML = (s.growthTools || []).map(g => {
      const f = s.flows.find(fl => fl.id === g.flowId);
      const url = `https://ig.me/m/${igUser}?ref=${g.refParam}`;
      return `
        <div class="p-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div>
            <div class="font-bold text-slate-900">${escapeHtml(g.name)} <span class="text-slate-400 font-normal">(${g.clicks || 0} cliques)</span></div>
            <code class="text-indigo-700 select-all">${escapeHtml(url)}</code>
            <span class="text-slate-400 ml-2">→ ${escapeHtml(f?.name || 'Sem fluxo')}</span>
          </div>
          <button onclick="deleteGrowthTool('${g.id}')" class="text-red-500 hover:underline">Excluir</button>
        </div>
      `;
    }).join('');
  }

  const csList = document.getElementById('convStartersList');
  if (csList) {
    const starters = s.settings?.conversationStarters || [];
    csList.innerHTML = [0, 1, 2, 3].map(i => {
      const st = starters[i] || { title: '', flowId: '' };
      return `
        <div class="flex gap-2">
          <input id="csTitle${i}" value="${escapeHtml(st.title || '')}" placeholder="Botão ${i + 1}..." class="flex-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs" />
          <select id="csFlow${i}" class="rounded-lg border border-slate-200 px-2 py-1.5 text-xs max-w-[160px]">
            <option value="">Fluxo...</option>
            ${s.flows.map(f => `<option value="${f.id}" ${f.id === st.flowId ? 'selected' : ''}>${escapeHtml(f.name)}</option>`).join('')}
          </select>
        </div>
      `;
    }).join('');
  }

  const mmList = document.getElementById('mainMenuList');
  if (mmList) {
    const menu = s.settings?.mainMenu || [];
    mmList.innerHTML = [0, 1, 2].map(i => {
      const m = menu[i] || { title: '', flowId: '' };
      return `
        <div class="flex gap-2">
          <input id="mmTitle${i}" value="${escapeHtml(m.title || '')}" placeholder="Item ${i + 1}..." class="flex-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs" />
          <select id="mmFlow${i}" class="rounded-lg border border-slate-200 px-2 py-1.5 text-xs max-w-[160px]">
            <option value="">Fluxo...</option>
            ${s.flows.map(f => `<option value="${f.id}" ${f.id === m.flowId ? 'selected' : ''}>${escapeHtml(f.name)}</option>`).join('')}
          </select>
        </div>
      `;
    }).join('');
  }
}

async function createGrowthTool() {
  const name = document.getElementById('gtName').value.trim();
  const refParam = document.getElementById('gtRef').value.trim();
  const flowId = document.getElementById('gtFlow').value;
  if (!name || !flowId) return;
  await api('/api/growth-tools', { method: 'POST', body: JSON.stringify({ name, refParam, flowId }) });
  document.getElementById('gtName').value = '';
  document.getElementById('gtRef').value = '';
  loadState();
}

async function deleteGrowthTool(id) {
  await api(`/api/growth-tools/${id}`, { method: 'DELETE' });
  loadState();
}

async function saveConvStarters() {
  const conversationStarters = [0, 1, 2, 3].map(i => ({
    id: `cs_${i}`,
    title: document.getElementById(`csTitle${i}`).value.trim(),
    flowId: document.getElementById(`csFlow${i}`).value
  })).filter(c => c.title);
  await api('/api/settings', { method: 'POST', body: JSON.stringify({ conversationStarters }) });
  alert('Quebra-gelos salvos!');
  loadState();
}

async function saveMainMenu() {
  const mainMenu = [0, 1, 2].map(i => ({
    id: `mm_${i}`,
    title: document.getElementById(`mmTitle${i}`).value.trim(),
    type: 'flow',
    flowId: document.getElementById(`mmFlow${i}`).value
  })).filter(m => m.title);
  await api('/api/settings', { method: 'POST', body: JSON.stringify({ mainMenu }) });
  alert('Menu Persistente salvo!');
  loadState();
}

// --- RULES ---
function renderRules() {
  const el = document.getElementById('rulesList');
  if (!el) return;
  el.innerHTML = (window.appState?.rules || []).map(r => `
    <div class="bg-white border border-slate-200 rounded-xl p-4 flex items-center justify-between text-xs">
      <div>
        <span class="font-bold text-slate-900">${escapeHtml(r.name)}</span>
        <span class="text-slate-500 ml-2">Quando <strong>${r.trigger}</strong> (${escapeHtml(r.triggerValue || 'qualquer')}) → <strong>${r.actionType}</strong> (${escapeHtml(r.actionValue)})</span>
      </div>
      <div class="flex gap-3">
        <button onclick="toggleRule('${r.id}', ${!r.active})" class="font-semibold ${r.active ? 'text-emerald-600' : 'text-slate-400'}">${r.active ? 'Ativa' : 'Pausada'}</button>
        <button onclick="deleteRule('${r.id}')" class="text-red-500 hover:underline">Excluir</button>
      </div>
    </div>
  `).join('');
}

async function saveRule() {
  const name = document.getElementById('ruleName').value.trim();
  if (!name) return;
  await api('/api/rules', {
    method: 'POST',
    body: JSON.stringify({
      name,
      trigger: document.getElementById('ruleTrigger').value,
      triggerValue: document.getElementById('ruleTriggerVal').value.trim(),
      actionType: document.getElementById('ruleActionType').value,
      actionValue: document.getElementById('ruleActionVal').value.trim()
    })
  });
  document.getElementById('ruleName').value = '';
  loadState();
}

async function toggleRule(id, active) {
  await api(`/api/rules/${id}`, { method: 'PUT', body: JSON.stringify({ active }) });
  loadState();
}

async function deleteRule(id) {
  await api(`/api/rules/${id}`, { method: 'DELETE' });
  loadState();
}

// --- KEYWORDS ---
function renderKeywords() {
  const s = window.appState;
  const sel = document.getElementById('kwFlow');
  sel.innerHTML = s.flows.map(f => `<option value="${f.id}">${escapeHtml(f.name)}</option>`).join('');
  document.getElementById('keywordsList').innerHTML = (s.keywords || []).map(k => {
    const f = s.flows.find(fl => fl.id === k.flowId);
    return `
      <div class="bg-white border border-slate-200 rounded-xl p-4 flex items-center justify-between text-sm">
        <div>
          <span class="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 text-xs font-bold uppercase mr-2">${k.channel}</span>
          <span class="font-bold">${escapeHtml((k.keywords || []).join(', '))}</span>
          <span class="text-xs text-slate-400 ml-2">(${k.matchType}) → ${escapeHtml(f?.name || 'Sem fluxo')}</span>
        </div>
        <button onclick="deleteKeyword('${k.id}')" class="text-xs text-red-500 hover:underline">Excluir</button>
      </div>
    `;
  }).join('');
}

async function saveKeyword() {
  const keywords = document.getElementById('kwText').value.trim();
  if (!keywords) return;
  await api('/api/keywords', {
    method: 'POST',
    body: JSON.stringify({
      keywords,
      matchType: document.getElementById('kwMatch').value,
      channel: document.getElementById('kwChannel').value,
      flowId: document.getElementById('kwFlow').value
    })
  });
  document.getElementById('kwText').value = '';
  loadState();
}

async function deleteKeyword(id) {
  await api(`/api/keywords/${id}`, { method: 'DELETE' });
  loadState();
}

// --- SEQUENCES ---
function renderSequences() {
  const s = window.appState;
  document.getElementById('sequencesList').innerHTML = (s.sequences || []).map(seq => `
    <div class="bg-white border border-slate-200 rounded-xl p-4 flex items-center justify-between">
      <div>
        <div class="font-bold text-sm text-slate-900">${escapeHtml(seq.name)}</div>
        <div class="text-xs text-slate-500">${seq.steps.length} etapa(s) • ${seq.steps[0]?.text || ''}</div>
      </div>
      <button onclick="deleteSequence('${seq.id}')" class="text-xs text-red-500 hover:underline">Excluir</button>
    </div>
  `).join('');
}

async function saveSequence() {
  const name = document.getElementById('seqName').value.trim();
  const text = document.getElementById('seqMsg').value.trim();
  const delayAmount = Number(document.getElementById('seqDelay').value || 15);
  if (!name || !text) return;
  await api('/api/sequences', {
    method: 'POST',
    body: JSON.stringify({ name, steps: [{ id: `st_${Date.now()}`, delayAmount, delayUnit: 'minutes', text }] })
  });
  document.getElementById('seqName').value = '';
  document.getElementById('seqMsg').value = '';
  loadState();
}

async function deleteSequence(id) {
  await api(`/api/sequences/${id}`, { method: 'DELETE' });
  loadState();
}

// --- DEFAULTS ---
function renderDefaults() {
  const s = window.appState;
  const opts = '<option value="">Usar apenas texto acima</option>' + s.flows.map(f => `<option value="${f.id}">${escapeHtml(f.name)}</option>`).join('');
  document.getElementById('defWelcomeFlow').innerHTML = opts;
  document.getElementById('defReplyFlow').innerHTML = opts;
  if (document.getElementById('defStoryFlow')) document.getElementById('defStoryFlow').innerHTML = opts;

  document.getElementById('defWelcomeEnabled').checked = Boolean(s.settings?.welcomeMessage?.enabled);
  document.getElementById('defWelcomeText').value = s.settings?.welcomeMessage?.text || '';
  document.getElementById('defWelcomeFlow').value = s.settings?.welcomeMessage?.flowId || '';

  document.getElementById('defReplyEnabled').checked = Boolean(s.settings?.defaultReply?.enabled);
  document.getElementById('defReplyText').value = s.settings?.defaultReply?.text || '';
  document.getElementById('defReplyFlow').value = s.settings?.defaultReply?.flowId || '';
  if (document.getElementById('defReplyOnce')) document.getElementById('defReplyOnce').checked = Boolean(s.settings?.defaultReply?.onlyOncePer24h);

  if (document.getElementById('defStoryEnabled')) {
    document.getElementById('defStoryEnabled').checked = Boolean(s.settings?.storyMentionReply?.enabled);
    document.getElementById('defStoryText').value = s.settings?.storyMentionReply?.text || '';
    document.getElementById('defStoryFlow').value = s.settings?.storyMentionReply?.flowId || '';
  }
}

async function saveDefaultSettings() {
  await api('/api/settings', {
    method: 'POST',
    body: JSON.stringify({
      welcomeMessage: {
        enabled: document.getElementById('defWelcomeEnabled').checked,
        text: document.getElementById('defWelcomeText').value,
        flowId: document.getElementById('defWelcomeFlow').value
      },
      defaultReply: {
        enabled: document.getElementById('defReplyEnabled').checked,
        text: document.getElementById('defReplyText').value,
        flowId: document.getElementById('defReplyFlow').value,
        onlyOncePer24h: document.getElementById('defReplyOnce')?.checked ?? true
      },
      storyMentionReply: {
        enabled: document.getElementById('defStoryEnabled')?.checked ?? true,
        text: document.getElementById('defStoryText')?.value || '',
        flowId: document.getElementById('defStoryFlow')?.value || ''
      }
    })
  });
  alert('Padrões salvos!');
  loadState();
}

// --- CONTACTS ---
function renderContacts() {
  const s = window.appState;
  const tagSel = document.getElementById('contactTagFilter');
  const prevTag = tagSel.value;
  tagSel.innerHTML = '<option value="">Todas as Tags</option>' + s.tags.map(t => `<option value="${escapeHtml(t.name)}">${escapeHtml(t.name)}</option>`).join('');
  tagSel.value = prevTag;

  const q = (document.getElementById('contactSearch').value || '').toLowerCase();
  const only24h = document.getElementById('contact24hFilter').checked;
  const limit24h = Date.now() - 24 * 60 * 60 * 1000;

  const list = s.contacts.filter(c => {
    if (prevTag && !(c.tags || []).includes(prevTag)) return false;
    if (only24h && (c.lastInteraction || 0) < limit24h) return false;
    if (q) {
      const hay = `${c.username} ${c.firstName} ${JSON.stringify(c.customFields || {})}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  document.getElementById('contactsTableBody').innerHTML = list.map(c => {
    const in24h = (c.lastInteraction || 0) >= limit24h;
    const checked = selectedContactIds.has(c.id) ? 'checked' : '';
    return `
      <tr class="hover:bg-slate-50">
        <td class="px-4 py-3"><input type="checkbox" ${checked} onchange="toggleContactSelection('${c.id}', this.checked)" /></td>
        <td class="px-4 py-3">
          <div class="font-semibold text-slate-900">@${escapeHtml(c.username)}</div>
          <div class="text-xs text-slate-400">${escapeHtml(c.firstName || '')} • ${c.customFields?.email || c.id}</div>
        </td>
        <td class="px-4 py-3 text-xs uppercase text-slate-500">${escapeHtml(c.source || 'dm')}</td>
        <td class="px-4 py-3">
          <div class="flex flex-wrap gap-1">${(c.tags || []).map(t => `<span class="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 text-[11px] font-medium">${escapeHtml(t)}</span>`).join('')}</div>
        </td>
        <td class="px-4 py-3">
          <span class="px-2 py-0.5 rounded-full text-[11px] font-semibold ${in24h ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}">${in24h ? 'Ativa' : 'Expirada'}</span>
        </td>
        <td class="px-4 py-3 text-right space-x-2">
          <button onclick="openContactInChat('${c.id}')" class="text-xs text-indigo-600 font-semibold hover:underline">Abrir Chat</button>
          <button onclick="deleteContact('${c.id}')" class="text-xs text-red-500 hover:underline">Excluir</button>
        </td>
      </tr>
    `;
  }).join('') || '<tr><td colspan="6" class="px-4 py-8 text-center text-slate-400">Nenhum contato encontrado.</td></tr>';

  updateBulkBar();
}

function toggleContactSelection(id, checked) {
  if (checked) selectedContactIds.add(id);
  else selectedContactIds.delete(id);
  updateBulkBar();
}

function toggleSelectAllContacts(checked) {
  selectedContactIds.clear();
  if (checked) (window.appState?.contacts || []).forEach(c => selectedContactIds.add(c.id));
  renderContacts();
}

function updateBulkBar() {
  const bar = document.getElementById('bulkContactsBar');
  if (!bar) return;
  if (selectedContactIds.size === 0) {
    bar.classList.add('hidden');
    return;
  }
  bar.classList.remove('hidden');
  document.getElementById('bulkSelectedCount').textContent = `${selectedContactIds.size} selecionado(s)`;
  document.getElementById('bulkTagSelect').innerHTML = (window.appState?.tags || []).map(t => `<option value="${escapeHtml(t.name)}">${escapeHtml(t.name)}</option>`).join('');
}

async function applyBulkContacts(action) {
  const contactIds = Array.from(selectedContactIds);
  if (contactIds.length === 0) return;
  if (action === 'delete' && !confirm(`Excluir ${contactIds.length} contato(s)?`)) return;
  const value = document.getElementById('bulkTagSelect')?.value || '';
  await api('/api/contacts/bulk', { method: 'POST', body: JSON.stringify({ contactIds, action, value }) });
  selectedContactIds.clear();
  loadState();
}

function exportContactsCsv() {
  const rows = [['ID', 'Username', 'Nome', 'Origem', 'Tags', 'Campos']];
  for (const c of window.appState?.contacts || []) {
    rows.push([c.id, c.username, c.firstName, c.source, (c.tags || []).join('|'), JSON.stringify(c.customFields || {})]);
  }
  const csv = rows.map(r => r.map(v => `"${String(v || '').replace(/"/g, '""')}"`).join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'instaflow-contatos.csv';
  a.click();
}

async function promptAddContact() {
  const username = prompt('Username do Instagram (sem @):');
  if (!username) return;
  await api('/api/contacts', { method: 'POST', body: JSON.stringify({ username }) });
  loadState();
}

async function deleteContact(id) {
  await api(`/api/contacts/${id}`, { method: 'DELETE' });
  loadState();
}

function openContactInChat(id) {
  selectedChatContactId = id;
  showTab('livechat');
  renderLiveChatList();
  renderLiveChatThread();
}

function setChatFilter(f) {
  liveChatFilter = f;
  document.querySelectorAll('.chat-filter-btn').forEach(b => {
    const active = b.dataset.cf === f;
    b.className = active ? 'chat-filter-btn flex-1 py-1 rounded bg-indigo-50 text-indigo-700' : 'chat-filter-btn flex-1 py-1 rounded text-slate-500';
  });
  renderLiveChatList();
}

// --- LIVE CHAT ---
function renderLiveChatList() {
  const s = window.appState;
  const q = (document.getElementById('chatSearch')?.value || '').toLowerCase();
  const contacts = s.contacts.filter(c => {
    if (q && !c.username.toLowerCase().includes(q)) return false;
    if (liveChatFilter === 'paused') return Boolean(c.botPaused);
    if (liveChatFilter === 'closed') return c.chatStatus === 'closed';
    if (liveChatFilter === 'open') return c.chatStatus !== 'closed';
    return true;
  });
  document.getElementById('liveChatContacts').innerHTML = contacts.map(c => {
    const last = (c.messages || [])[c.messages.length - 1];
    const active = selectedChatContactId === c.id;
    return `
      <div onclick="selectedChatContactId='${c.id}'; renderLiveChatList(); renderLiveChatThread();" class="p-3 cursor-pointer hover:bg-slate-50 ${active ? 'bg-indigo-50/70' : ''}">
        <div class="flex justify-between items-center">
          <span class="font-bold text-xs text-slate-900">@${escapeHtml(c.username)}</span>
          ${c.botPaused ? '<span class="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">Humano</span>' : ''}
        </div>
        <p class="text-[11px] text-slate-500 truncate mt-0.5">${escapeHtml(last?.text || 'Sem mensagens')}</p>
      </div>
    `;
  }).join('') || '<p class="p-4 text-xs text-slate-400">Sem conversas.</p>';

  document.getElementById('chatSendFlow').innerHTML = '<option value="">Enviar Fluxo...</option>' +
    s.flows.map(f => `<option value="${f.id}">${escapeHtml(f.name)}</option>`).join('');

  if (selectedChatContactId) renderLiveChatThread();
}

function renderLiveChatThread() {
  const c = window.appState?.contacts.find(ct => ct.id === selectedChatContactId);
  if (!c) return;

  document.getElementById('chatHeader').innerHTML = `
    <div>
      <div class="font-bold text-sm text-slate-900">@${escapeHtml(c.username)}</div>
      <div class="text-[11px] text-slate-400">ID: ${escapeHtml(c.id)}</div>
    </div>
    <div class="flex gap-2">
      <button onclick="toggleChatStatus('${c.id}', '${c.chatStatus === 'closed' ? 'open' : 'closed'}')" class="px-3 py-1 rounded-lg text-xs font-semibold border border-slate-200 hover:bg-slate-50">
        ${c.chatStatus === 'closed' ? 'Reabrir' : '✓ Fechar Chat'}
      </button>
      <button onclick="togglePauseBot('${c.id}', ${!c.botPaused})" class="px-3 py-1 rounded-lg text-xs font-semibold ${c.botPaused ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}">
        ${c.botPaused ? '▶ Reativar Bot' : '⏸ Pausar Bot'}
      </button>
    </div>
  `;

  document.getElementById('chatMessages').innerHTML = (c.messages || []).map(m => {
    const isContact = m.sender === 'contact';
    return `
      <div class="flex ${isContact ? 'justify-start' : 'justify-end'}">
        <div class="max-w-[75%] px-3.5 py-2 rounded-2xl text-xs ${isContact ? 'bg-white border border-slate-200 text-slate-800' : 'bg-indigo-600 text-white'}">
          <div>${escapeHtml(m.text)}</div>
          <div class="text-[9px] opacity-70 mt-1">${m.sender === 'agent' ? 'Você' : m.sender === 'bot' ? 'Bot' : '@' + c.username} • ${new Date(m.timestamp).toLocaleTimeString('pt-BR')}</div>
        </div>
      </div>
    `;
  }).join('') || '<p class="text-xs text-slate-400 text-center mt-8">Nenhuma mensagem nesta conversa.</p>';

  const cfHtml = Object.entries(c.customFields || {}).map(([k, v]) =>
    `<div class="flex justify-between py-1 border-b border-slate-100"><span class="text-slate-500">${escapeHtml(k)}</span><span class="font-semibold">${escapeHtml(v)}</span></div>`
  ).join('');

  document.getElementById('chatContactDetails').innerHTML = `
    <div class="font-bold text-slate-900 text-sm">@${escapeHtml(c.username)}</div>
    <div class="space-y-1.5">
      <div class="font-semibold text-slate-600">Tags</div>
      <div class="flex flex-wrap gap-1">${(c.tags || []).map(t => `<span class="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700">${escapeHtml(t)} <button onclick="removeContactTag('${c.id}','${escapeHtml(t)}')">×</button></span>`).join('')}</div>
      <select onchange="if(this.value){addContactTag('${c.id}', this.value); this.value='';}" class="w-full rounded-lg border border-slate-200 px-2 py-1 mt-1">
        <option value="">+ Adicionar Tag</option>
        ${window.appState.tags.map(t => `<option value="${escapeHtml(t.name)}">${escapeHtml(t.name)}</option>`).join('')}
      </select>
    </div>
    <div class="space-y-1">
      <div class="font-semibold text-slate-600">Campos Personalizados</div>
      ${cfHtml || '<p class="text-slate-400">Nenhum campo preenchido</p>'}
    </div>
    <div class="space-y-1.5 pt-2 border-t border-slate-100">
      <div class="font-semibold text-slate-600">Notas Internas</div>
      <div class="flex gap-1">
        <input id="chatNoteInput" placeholder="Adicionar nota..." class="flex-1 rounded border border-slate-200 px-2 py-1 text-xs" />
        <button onclick="addContactNote('${c.id}')" class="px-2 py-1 rounded bg-amber-100 text-amber-800 font-semibold">+</button>
      </div>
      ${(c.notes || []).map(n => `<div class="p-2 rounded bg-amber-50 border border-amber-200 text-[11px] text-amber-900">${escapeHtml(n.text)}</div>`).join('')}
    </div>
  `;
}

async function toggleChatStatus(id, status) {
  await api(`/api/contacts/${id}/status`, { method: 'POST', body: JSON.stringify({ status }) });
  loadState();
}

async function addContactNote(id) {
  const text = document.getElementById('chatNoteInput')?.value.trim();
  if (!text) return;
  await api(`/api/contacts/${id}/notes`, { method: 'POST', body: JSON.stringify({ text }) });
  loadState();
}

async function togglePauseBot(id, paused) {
  await api(`/api/contacts/${id}/pause`, { method: 'POST', body: JSON.stringify({ paused }) });
  loadState();
}

async function addContactTag(id, tag) {
  await api(`/api/contacts/${id}/tags`, { method: 'POST', body: JSON.stringify({ tag, action: 'add' }) });
  loadState();
}

async function removeContactTag(id, tag) {
  await api(`/api/contacts/${id}/tags`, { method: 'POST', body: JSON.stringify({ tag, action: 'remove' }) });
  loadState();
}

async function sendLiveChatMsg() {
  if (!selectedChatContactId) return;
  const text = document.getElementById('chatInput').value.trim();
  const flowId = document.getElementById('chatSendFlow').value;
  if (!text && !flowId) return;
  await api(`/api/contacts/${selectedChatContactId}/message`, {
    method: 'POST',
    body: JSON.stringify({ text, flowId })
  });
  document.getElementById('chatInput').value = '';
  document.getElementById('chatSendFlow').value = '';
  loadState();
}

// --- BROADCAST ---
function renderBroadcasts() {
  const s = window.appState;
  document.getElementById('bcTagFilter').innerHTML = '<option value="">Todos na janela 24h</option>' +
    s.tags.map(t => `<option value="${escapeHtml(t.name)}">Tag: ${escapeHtml(t.name)}</option>`).join('');
  document.getElementById('bcFlowId').innerHTML = '<option value="">Ou enviar texto livre abaixo</option>' +
    s.flows.map(f => `<option value="${f.id}">Fluxo: ${escapeHtml(f.name)}</option>`).join('');
  updateBroadcastPreview();
  document.getElementById('broadcastHistory').innerHTML = (s.broadcasts || []).map(b => `
    <div class="bg-white border border-slate-200 rounded-xl p-4 flex justify-between items-center text-xs">
      <div>
        <span class="font-bold text-slate-900">${escapeHtml(b.name)}</span>
        <span class="px-2 py-0.5 rounded ml-2 ${b.status === 'scheduled' ? 'bg-amber-50 text-amber-700' : 'bg-emerald-50 text-emerald-700'}">${b.status === 'scheduled' ? 'Agendado' : 'Enviado'}</span>
        <span class="text-slate-400 ml-2">${b.sentCount} contato(s) • ${b.mode}</span>
      </div>
      <span class="text-slate-400">${new Date(b.scheduledAt || b.createdAt).toLocaleString('pt-BR')}</span>
    </div>
  `).join('');
}

function updateBroadcastPreview() {
  const s = window.appState;
  if (!s) return;
  const tag = document.getElementById('bcTagFilter')?.value || '';
  const limit24h = Date.now() - 24 * 60 * 60 * 1000;
  let targets = s.contacts.filter(c => c.subscribed !== false && (c.lastInteraction || 0) >= limit24h);
  if (tag) targets = targets.filter(c => (c.tags || []).includes(tag));
  const el = document.getElementById('bcAudiencePreview');
  if (el) el.textContent = `${targets.length} contato(s) elegíveis`;
}

async function sendBroadcast() {
  const data = await api('/api/broadcast', {
    method: 'POST',
    body: JSON.stringify({
      name: document.getElementById('bcName').value.trim(),
      tagFilter: document.getElementById('bcTagFilter').value,
      flowId: document.getElementById('bcFlowId').value,
      mediaUrl: document.getElementById('bcMediaUrl')?.value.trim() || '',
      scheduledAt: document.getElementById('bcScheduleAt')?.value || '',
      message: document.getElementById('bcMessage').value.trim()
    })
  });
  document.getElementById('bcStatus').textContent = data.scheduled
    ? `Disparo agendado para ${data.sent} contato(s)!`
    : `Enviado para ${data.sent} contato(s) (${data.mode}).`;
  loadState();
}

// --- SIMULATOR ---
function clearSimulator() {
  document.getElementById('simChat').innerHTML = '';
}

async function runSimulation(payloadOverride = null, labelOverride = '') {
  const type = payloadOverride ? 'dm' : document.getElementById('simType').value;
  const username = document.getElementById('simUsername').value.trim() || 'joao_teste';
  const text = payloadOverride ? labelOverride : document.getElementById('simText').value.trim();
  if (!text && !payloadOverride) return;

  const chat = document.getElementById('simChat');
  chat.innerHTML += `<div class="text-right"><span class="inline-block bg-indigo-600 text-white px-3.5 py-2 rounded-2xl text-xs">${escapeHtml(text)}</span></div>`;

  const res = await api('/api/simulate', {
    method: 'POST',
    body: JSON.stringify({
      type,
      senderId: `sim_${username}`,
      username,
      firstName: username.split('_')[0],
      text,
      payload: payloadOverride || ''
    })
  });

  if (!res.matched) {
    chat.innerHTML += `<div class="text-xs text-slate-400">Nenhum gatilho ativo correspondeu a "${escapeHtml(text)}".</div>`;
  } else {
    for (const item of res.trace || []) {
      if (item.type === 'public_reply') {
        chat.innerHTML += `<div><span class="inline-block bg-pink-50 text-pink-800 border border-pink-200 px-3 py-1.5 rounded-xl text-xs"><strong>Comentário Público:</strong> ${escapeHtml(item.text)}</span></div>`;
      } else if (item.type === 'dm') {
        const btns = (item.buttons || []).map(b =>
          b.type === 'url'
            ? `<a href="${escapeHtml(b.url)}" target="_blank" class="px-3 py-1 rounded-lg bg-indigo-50 text-indigo-700 border border-indigo-200 text-xs font-medium">${escapeHtml(b.title)} ↗</a>`
            : `<button onclick="runSimulation('${b.type === 'flow' ? 'GOTO_FLOW:' + b.targetFlowId : 'FLOW_NODE:' + (item.flowId || '') + ':' + b.nextNodeId}', '${escapeHtml(b.title)}')" class="px-3 py-1 rounded-lg bg-indigo-50 text-indigo-700 border border-indigo-200 text-xs font-medium">${escapeHtml(b.title)}</button>`
        ).join(' ');
        chat.innerHTML += `<div class="space-y-1.5"><div class="inline-block bg-white border border-slate-200 px-3.5 py-2 rounded-2xl text-xs">${escapeHtml(item.text)}</div>${btns ? `<div class="flex flex-wrap gap-1.5">${btns}</div>` : ''}</div>`;
      } else {
        chat.innerHTML += `<div class="text-[11px] text-slate-500 italic">⚡ ${escapeHtml(item.label)}</div>`;
      }
    }
  }
  chat.scrollTop = chat.scrollHeight;
  if (!payloadOverride) document.getElementById('simText').value = '';
  loadState();
}

// --- SETTINGS ---
function renderSettings() {
  const s = window.appState;
  const origin = window.location.origin;
  if (document.getElementById('zernioWebhookUrl')) document.getElementById('zernioWebhookUrl').textContent = `${origin}/api/zernio/webhook`;
  if (document.getElementById('setZernioApiKey')) document.getElementById('setZernioApiKey').value = s.settings?.zernio?.apiKey || '';
  if (document.getElementById('setZernioAccountId')) document.getElementById('setZernioAccountId').value = s.settings?.zernio?.accountId || '';
  document.getElementById('zapierInboundUrl').textContent = `${origin}/api/zapier/incoming`;
  document.getElementById('zapierInboundSecret').textContent = s.settings?.zapier?.inboundSecret || '';
  document.getElementById('setDeliveryEngine').value = s.settings?.deliveryEngine || 'zapier';
  if (document.getElementById('setIgUsername')) document.getElementById('setIgUsername').value = s.settings?.igUsername || '';
  document.getElementById('setZapDmUrl').value = s.settings?.zapier?.outboundDmUrl || '';
  document.getElementById('setZapCommentUrl').value = s.settings?.zapier?.outboundCommentUrl || '';
  document.getElementById('setZapEventUrl').value = s.settings?.zapier?.outboundEventUrl || '';
  document.getElementById('setAuthUser').value = s.username || '';

  document.getElementById('settingsTagsList').innerHTML = s.tags.map(t => `
    <span class="px-3 py-1 rounded-full bg-indigo-50 text-indigo-700 text-xs font-semibold flex items-center gap-1.5">
      ${escapeHtml(t.name)} <button onclick="deleteTag('${t.id}')" class="text-red-500">×</button>
    </span>
  `).join('');

  document.getElementById('settingsCfList').innerHTML = s.customFields.map(cf => `
    <div class="flex justify-between items-center p-2 rounded-lg bg-slate-50 border border-slate-100">
      <span><strong>${escapeHtml(cf.name)}</strong> (<code>{{${escapeHtml(cf.key)}}}</code> • ${cf.type})</span>
      <button onclick="deleteCustomField('${cf.id}')" class="text-red-500">Excluir</button>
    </div>
  `).join('');

  if (document.getElementById('settingsBfList')) {
    document.getElementById('settingsBfList').innerHTML = (s.botFields || []).map(bf => `
      <div class="flex justify-between items-center p-2 rounded-lg bg-slate-50 border border-slate-100">
        <span><strong>${escapeHtml(bf.name)}</strong> (<code>{{${escapeHtml(bf.key)}}}</code> = ${escapeHtml(bf.value)})</span>
        <button onclick="deleteBotField('${bf.id}')" class="text-red-500">Excluir</button>
      </div>
    `).join('');
  }
}

async function saveZapierSettings() {
  await api('/api/settings', {
    method: 'POST',
    body: JSON.stringify({
      deliveryEngine: document.getElementById('setDeliveryEngine').value,
      igUsername: document.getElementById('setIgUsername')?.value.trim() || '',
      zernio: {
        apiKey: document.getElementById('setZernioApiKey')?.value.trim() || '',
        accountId: document.getElementById('setZernioAccountId')?.value.trim() || ''
      },
      zapier: {
        outboundDmUrl: document.getElementById('setZapDmUrl').value.trim(),
        outboundCommentUrl: document.getElementById('setZapCommentUrl').value.trim(),
        outboundEventUrl: document.getElementById('setZapEventUrl').value.trim()
      }
    })
  });
  alert('Configurações do Zapier salvas!');
  loadState();
}

async function createBotField() {
  const name = document.getElementById('newBfName').value.trim();
  const value = document.getElementById('newBfValue').value.trim();
  if (!name) return;
  await api('/api/bot-fields', { method: 'POST', body: JSON.stringify({ name, value }) });
  document.getElementById('newBfName').value = '';
  document.getElementById('newBfValue').value = '';
  loadState();
}

async function deleteBotField(id) {
  await api(`/api/bot-fields/${id}`, { method: 'DELETE' });
  loadState();
}

async function restoreBackupFile(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  const text = await file.text();
  const data = JSON.parse(text);
  await api('/api/backup/restore', { method: 'POST', body: JSON.stringify(data) });
  alert('Backup restaurado com sucesso!');
  loadState();
}

async function testZapierPing() {
  const res = await api('/api/zapier/test', { method: 'POST' });
  alert('Teste Zapier executado! Verifique os logs na tela Início.');
  loadState();
}

async function createTag() {
  const name = document.getElementById('newTagName').value.trim();
  if (!name) return;
  await api('/api/tags', { method: 'POST', body: JSON.stringify({ name }) });
  document.getElementById('newTagName').value = '';
  loadState();
}

async function deleteTag(id) {
  await api(`/api/tags/${id}`, { method: 'DELETE' });
  loadState();
}

async function createCustomField() {
  const name = document.getElementById('newCfName').value.trim();
  const type = document.getElementById('newCfType').value;
  if (!name) return;
  await api('/api/custom-fields', { method: 'POST', body: JSON.stringify({ name, type }) });
  document.getElementById('newCfName').value = '';
  loadState();
}

async function deleteCustomField(id) {
  await api(`/api/custom-fields/${id}`, { method: 'DELETE' });
  loadState();
}

async function updateCredentials() {
  const newUsername = document.getElementById('setAuthUser').value.trim();
  const newPassword = document.getElementById('setAuthPass').value;
  await api('/api/auth/update', { method: 'POST', body: JSON.stringify({ newUsername, newPassword }) });
  document.getElementById('setAuthPass').value = '';
  alert('Credenciais atualizadas com sucesso!');
  loadState();
}

checkAuth();
