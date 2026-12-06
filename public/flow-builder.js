let activeBuilderFlow = null;
let selectedNodeId = null;
let dragState = null;

const NODE_COLORS = {
  start: { border: 'border-emerald-400', bg: 'bg-emerald-50', badge: 'text-emerald-700', title: 'Gatilho' },
  message: { border: 'border-indigo-400', bg: 'bg-indigo-50', badge: 'text-indigo-700', title: 'Mensagem IG' },
  user_input: { border: 'border-amber-400', bg: 'bg-amber-50', badge: 'text-amber-700', title: 'User Input' },
  condition: { border: 'border-cyan-400', bg: 'bg-cyan-50', badge: 'text-cyan-700', title: 'Condição' },
  delay: { border: 'border-slate-400', bg: 'bg-slate-100', badge: 'text-slate-700', title: 'Atraso' },
  randomizer: { border: 'border-purple-400', bg: 'bg-purple-50', badge: 'text-purple-700', title: 'Randomizador' },
  action: { border: 'border-teal-400', bg: 'bg-teal-50', badge: 'text-teal-700', title: 'Ação' },
  goto_flow: { border: 'border-pink-400', bg: 'bg-pink-50', badge: 'text-pink-700', title: 'Ir p/ Fluxo' }
};

function openFlowBuilder(flowId) {
  const found = (window.appState?.flows || []).find(f => f.id === flowId);
  if (!found) return;
  activeBuilderFlow = JSON.parse(JSON.stringify(found));
  selectedNodeId = activeBuilderFlow.nodes?.[0]?.id || null;

  document.getElementById('sub-flows').classList.add('hidden');
  document.getElementById('sub-keywords').classList.add('hidden');
  document.getElementById('sub-sequences').classList.add('hidden');
  document.getElementById('sub-defaults').classList.add('hidden');
  document.getElementById('sub-builder').classList.remove('hidden');

  document.getElementById('builderFlowName').value = activeBuilderFlow.name;
  document.getElementById('builderFlowActive').checked = activeBuilderFlow.active !== false;

  renderBuilderCanvas();
  renderNodeInspector();
}

function closeFlowBuilder() {
  activeBuilderFlow = null;
  document.getElementById('sub-builder').classList.add('hidden');
  showAutoSubtab('flows');
}

function addNodeToBuilder(type) {
  if (!activeBuilderFlow) return;
  const id = `node_${Date.now()}`;
  const count = activeBuilderFlow.nodes.length;
  const defaults = {
    message: { label: 'Nova Mensagem', data: { text: 'Olá {{first_name}}!', mediaUrl: '', mediaType: 'none', buttons: [], quickReplies: [] } },
    user_input: { label: 'Coletar Dado', data: { prompt: 'Qual é o seu e-mail?', fieldKey: 'email', inputType: 'email', retryMessage: 'Formato inválido, tente novamente.' } },
    condition: { label: 'Verificar Condição', data: { matchAll: true, rules: [{ field: 'tag', operator: 'has', key: '', value: 'Lead' }], trueNodeId: '', falseNodeId: '' } },
    delay: { label: 'Aguardar', data: { amount: 5, unit: 'minutes' } },
    randomizer: { label: 'Teste A/B', data: { branches: [{ id: 'br_a', label: 'Caminho A', percentage: 50, nextNodeId: '' }, { id: 'br_b', label: 'Caminho B', percentage: 50, nextNodeId: '' }] } },
    action: { label: 'Executar Ação', data: { actions: [{ type: 'add_tag', key: '', value: 'Lead' }] } },
    goto_flow: { label: 'Ir para Fluxo', data: { targetFlowId: '' } }
  };
  const def = defaults[type] || defaults.message;
  const node = {
    id,
    type,
    label: def.label,
    x: 160 + (count % 4) * 260,
    y: 120 + Math.floor(count / 4) * 180,
    data: def.data,
    nextNodeId: ''
  };
  activeBuilderFlow.nodes.push(node);
  selectedNodeId = id;
  renderBuilderCanvas();
  renderNodeInspector();
}

function deleteBuilderNode(nodeId) {
  if (!activeBuilderFlow || nodeId === 'node_start') return;
  activeBuilderFlow.nodes = activeBuilderFlow.nodes.filter(n => n.id !== nodeId);
  for (const n of activeBuilderFlow.nodes) {
    if (n.nextNodeId === nodeId) n.nextNodeId = '';
    if (n.data?.trueNodeId === nodeId) n.data.trueNodeId = '';
    if (n.data?.falseNodeId === nodeId) n.data.falseNodeId = '';
    (n.data?.buttons || []).forEach(b => { if (b.nextNodeId === nodeId) b.nextNodeId = ''; });
    (n.data?.quickReplies || []).forEach(q => { if (q.nextNodeId === nodeId) q.nextNodeId = ''; });
    (n.data?.branches || []).forEach(br => { if (br.nextNodeId === nodeId) br.nextNodeId = ''; });
  }
  selectedNodeId = activeBuilderFlow.nodes[0]?.id || null;
  renderBuilderCanvas();
  renderNodeInspector();
}

function getNodeSummary(node) {
  if (node.type === 'start') {
    const trigs = activeBuilderFlow?.triggers || [];
    if (trigs.length === 0) return 'Sem gatilho configurado';
    return trigs.map(t => `${t.type.toUpperCase()}: ${(t.keywords || []).join(', ') || 'Qualquer'}`).join(' | ');
  }
  if (node.type === 'message') return (node.data?.text || 'Mensagem vazia').slice(0, 80);
  if (node.type === 'user_input') return `Pergunta -> {{${node.data?.fieldKey || 'campo'}}}`;
  if (node.type === 'condition') return `${(node.data?.rules || []).length} regra(s) If/Else`;
  if (node.type === 'delay') return `Aguardar ${node.data?.amount || 5} ${node.data?.unit || 'minutes'}`;
  if (node.type === 'randomizer') return `${(node.data?.branches || []).length} caminhos`;
  if (node.type === 'action') return (node.data?.actions || []).map(a => `${a.type}: ${a.value || a.key || ''}`).join(', ') || 'Sem ações';
  if (node.type === 'goto_flow') {
    const tf = (window.appState?.flows || []).find(f => f.id === node.data?.targetFlowId);
    return tf ? `-> ${tf.name}` : 'Selecione um fluxo';
  }
  return '';
}

function renderBuilderCanvas() {
  if (!activeBuilderFlow) return;
  const layer = document.getElementById('flowNodesLayer');
  const svg = document.getElementById('flowEdgesSvg');
  layer.innerHTML = '';
  svg.innerHTML = '';

  const nodeMap = new Map();
  for (const n of activeBuilderFlow.nodes) nodeMap.set(n.id, n);

  const drawEdge = (fromNode, toId, color = '#6366f1', label = '') => {
    const toNode = nodeMap.get(toId);
    if (!fromNode || !toNode) return;
    const x1 = (fromNode.x || 0) + 220;
    const y1 = (fromNode.y || 0) + 46;
    const x2 = (toNode.x || 0);
    const y2 = (toNode.y || 0) + 46;
    const cx = Math.abs(x2 - x1) * 0.5 + 40;
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', `M ${x1} ${y1} C ${x1 + cx} ${y1}, ${x2 - cx} ${y2}, ${x2} ${y2}`);
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', color);
    path.setAttribute('stroke-width', '2.2');
    svg.appendChild(path);
    if (label) {
      const txt = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      txt.setAttribute('x', String((x1 + x2) / 2));
      txt.setAttribute('y', String((y1 + y2) / 2 - 6));
      txt.setAttribute('fill', color);
      txt.setAttribute('font-size', '11');
      txt.setAttribute('font-weight', '600');
      txt.textContent = label;
      svg.appendChild(txt);
    }
  };

  for (const n of activeBuilderFlow.nodes) {
    if (n.nextNodeId) drawEdge(n, n.nextNodeId, '#6366f1');
    if (n.type === 'message') {
      (n.data?.buttons || []).forEach(b => {
        if (b.nextNodeId) drawEdge(n, b.nextNodeId, '#8b5cf6', b.title);
      });
      (n.data?.quickReplies || []).forEach(q => {
        if (q.nextNodeId) drawEdge(n, q.nextNodeId, '#ec4899', q.title);
      });
    }
    if (n.type === 'condition') {
      if (n.data?.trueNodeId) drawEdge(n, n.data.trueNodeId, '#10b981', 'Sim');
      if (n.data?.falseNodeId) drawEdge(n, n.data.falseNodeId, '#ef4444', 'Não');
    }
    if (n.type === 'randomizer') {
      (n.data?.branches || []).forEach(br => {
        if (br.nextNodeId) drawEdge(n, br.nextNodeId, '#a855f7', `${br.label} (${br.percentage}%)`);
      });
    }

    const theme = NODE_COLORS[n.type] || NODE_COLORS.message;
    const el = document.createElement('div');
    el.className = `flow-node absolute w-[220px] bg-white rounded-xl border-2 ${theme.border} shadow-sm cursor-move select-none ${selectedNodeId === n.id ? 'selected' : ''}`;
    el.style.left = `${n.x || 0}px`;
    el.style.top = `${n.y || 0}px`;
    el.innerHTML = `
      <div class="px-3 py-1.5 ${theme.bg} rounded-t-[10px] flex items-center justify-between border-b border-slate-100">
        <span class="text-[11px] font-bold uppercase ${theme.badge}">${theme.title}</span>
        ${n.id !== 'node_start' ? `<button onclick="event.stopPropagation(); deleteBuilderNode('${n.id}')" class="text-slate-400 hover:text-red-500 text-xs">✕</button>` : ''}
      </div>
      <div class="p-3 space-y-1">
        <div class="font-bold text-xs text-slate-900 truncate">${escapeHtml(n.label || theme.title)}</div>
        <div class="text-[11px] text-slate-500 line-clamp-3">${escapeHtml(getNodeSummary(n))}</div>
      </div>
    `;
    el.onmousedown = (e) => {
      selectedNodeId = n.id;
      dragState = { node: n, startX: e.clientX, startY: e.clientY, origX: n.x || 0, origY: n.y || 0 };
      renderBuilderCanvas();
      renderNodeInspector();
    };
    layer.appendChild(el);
  }
}

document.addEventListener('mousemove', (e) => {
  if (!dragState) return;
  dragState.node.x = Math.max(10, dragState.origX + (e.clientX - dragState.startX));
  dragState.node.y = Math.max(10, dragState.origY + (e.clientY - dragState.startY));
  renderBuilderCanvas();
});

document.addEventListener('mouseup', () => {
  dragState = null;
});

function nodeSelectOptions(selectedId, excludeId) {
  const nodes = (activeBuilderFlow?.nodes || []).filter(n => n.id !== excludeId && n.type !== 'start');
  return '<option value="">Fim do fluxo</option>' +
    nodes.map(n => `<option value="${n.id}" ${n.id === selectedId ? 'selected' : ''}>${escapeHtml(n.label)} (${n.type})</option>`).join('');
}

function renderNodeInspector() {
  const box = document.getElementById('nodeInspector');
  if (!activeBuilderFlow || !selectedNodeId) {
    box.innerHTML = '<p class="text-xs text-slate-400">Selecione um bloco no canvas.</p>';
    return;
  }
  const node = activeBuilderFlow.nodes.find(n => n.id === selectedNodeId);
  if (!node) return;

  let html = `
    <div class="space-y-3">
      <div class="flex items-center justify-between border-b border-slate-100 pb-2">
        <span class="text-xs font-bold uppercase text-indigo-600">${NODE_COLORS[node.type]?.title || node.type}</span>
        <span class="text-[10px] text-slate-400">${node.id}</span>
      </div>
      <div>
        <label class="text-[11px] font-semibold text-slate-500">Título do Bloco</label>
        <input value="${escapeHtml(node.label || '')}" oninput="updateNodeField('label', this.value)" class="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs" />
      </div>
  `;

  if (node.type === 'start') {
    const trigs = activeBuilderFlow.triggers || [];
    html += `<div class="space-y-2 pt-2 border-t border-slate-100">
      <div class="flex items-center justify-between">
        <span class="text-xs font-bold text-slate-700">Gatilhos deste Fluxo</span>
        <button onclick="addTriggerToFlow()" class="text-xs text-indigo-600 font-semibold">+ Gatilho</button>
      </div>`;
    trigs.forEach((t, idx) => {
      html += `
        <div class="p-2.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2 text-xs">
          <div class="flex justify-between items-center">
            <select onchange="updateTrigger(${idx}, 'type', this.value)" class="rounded border border-slate-200 px-2 py-1 bg-white">
              <option value="comment" ${t.type === 'comment' ? 'selected' : ''}>Comentário Post/Reel</option>
              <option value="story" ${t.type === 'story' ? 'selected' : ''}>Resposta/Menção Story</option>
              <option value="dm" ${t.type === 'dm' ? 'selected' : ''}>Mensagem na DM</option>
              <option value="ref" ${t.type === 'ref' ? 'selected' : ''}>Ref URL (ig.me)</option>
              <option value="zapier" ${t.type === 'zapier' ? 'selected' : ''}>Webhook Zapier</option>
            </select>
            <button onclick="removeTrigger(${idx})" class="text-red-500 text-xs">Remover</button>
          </div>
          <select onchange="updateTrigger(${idx}, 'matchType', this.value)" class="w-full rounded border border-slate-200 px-2 py-1 bg-white">
            <option value="contains" ${t.matchType === 'contains' ? 'selected' : ''}>Contém palavra-chave</option>
            <option value="exact" ${t.matchType === 'exact' ? 'selected' : ''}>Correspondência exata</option>
            <option value="starts_with" ${t.matchType === 'starts_with' ? 'selected' : ''}>Começa com</option>
            <option value="any" ${t.matchType === 'any' ? 'selected' : ''}>Qualquer texto / comentário</option>
          </select>
          <input placeholder="Palavras-chave (separadas por vírgula)" value="${escapeHtml((t.keywords || []).join(', '))}" oninput="updateTriggerList(${idx}, 'keywords', this.value)" class="w-full rounded border border-slate-200 px-2 py-1 bg-white" />
          <input placeholder="Excluir se contiver (separadas por vírgula)" value="${escapeHtml((t.excludeKeywords || []).join(', '))}" oninput="updateTriggerList(${idx}, 'excludeKeywords', this.value)" class="w-full rounded border border-slate-200 px-2 py-1 bg-white" />
          ${t.type === 'comment' ? `
            <input placeholder="ID do Post/Reel (vazio = qualquer post)" value="${escapeHtml(t.postId || '')}" oninput="updateTrigger(${idx}, 'postId', this.value)" class="w-full rounded border border-slate-200 px-2 py-1 bg-white" />
            <label class="flex items-center gap-1.5 text-[11px] text-slate-600"><input type="checkbox" ${t.autoLike ? 'checked' : ''} onchange="updateTrigger(${idx}, 'autoLike', this.checked)" /> Curtir comentário automaticamente</label>
            <textarea rows="2" placeholder="Respostas públicas aleatórias (1 por linha)" oninput="updateTriggerLines(${idx}, 'publicReplies', this.value)" class="w-full rounded border border-slate-200 px-2 py-1 bg-white">${escapeHtml((t.publicReplies || []).join('\n'))}</textarea>
          ` : ''}
        </div>`;
    });
    html += `</div>`;
  }

  if (node.type === 'message') {
    const btns = node.data?.buttons || [];
    const qrs = node.data?.quickReplies || [];
    const cards = node.data?.cards || [];
    html += `
      <div>
        <label class="text-[11px] font-semibold text-slate-500">Texto da Mensagem (use {{first_name}}, {{username}}, {{cupom}})</label>
        <textarea rows="4" oninput="updateNodeData('text', this.value)" class="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs">${escapeHtml(node.data?.text || '')}</textarea>
      </div>
      <div class="grid grid-cols-2 gap-2">
        <select onchange="updateNodeData('mediaType', this.value)" class="rounded-lg border border-slate-200 px-2 py-1.5 text-xs">
          <option value="none" ${node.data?.mediaType === 'none' ? 'selected' : ''}>Sem mídia</option>
          <option value="image" ${node.data?.mediaType === 'image' ? 'selected' : ''}>Imagem</option>
          <option value="video" ${node.data?.mediaType === 'video' ? 'selected' : ''}>Vídeo</option>
          <option value="audio" ${node.data?.mediaType === 'audio' ? 'selected' : ''}>Áudio</option>
        </select>
        <input placeholder="URL da mídia (https://...)" value="${escapeHtml(node.data?.mediaUrl || '')}" oninput="updateNodeData('mediaUrl', this.value)" class="rounded-lg border border-slate-200 px-2 py-1.5 text-xs" />
      </div>
      <div class="space-y-2 pt-2 border-t border-slate-100">
        <div class="flex justify-between items-center">
          <span class="text-xs font-bold text-slate-700">Botões (até 3)</span>
          <button onclick="addNodeButton()" class="text-xs text-indigo-600 font-semibold">+ Botão</button>
        </div>
        ${btns.map((b, idx) => `
          <div class="p-2 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5 text-xs">
            <div class="flex gap-1">
              <input placeholder="Texto (máx 20)" maxlength="20" value="${escapeHtml(b.title || '')}" oninput="updateNodeButton(${idx}, 'title', this.value)" class="flex-1 rounded border border-slate-200 px-2 py-1 bg-white" />
              <button onclick="removeNodeButton(${idx})" class="text-red-500 px-1">✕</button>
            </div>
            <select onchange="updateNodeButton(${idx}, 'type', this.value)" class="w-full rounded border border-slate-200 px-2 py-1 bg-white">
              <option value="next" ${b.type === 'next' ? 'selected' : ''}>Ir para Próximo Bloco</option>
              <option value="url" ${b.type === 'url' ? 'selected' : ''}>Abrir Link (URL)</option>
              <option value="flow" ${b.type === 'flow' ? 'selected' : ''}>Iniciar Outro Fluxo</option>
            </select>
            ${b.type === 'url'
              ? `<input placeholder="https://..." value="${escapeHtml(b.url || '')}" oninput="updateNodeButton(${idx}, 'url', this.value)" class="w-full rounded border border-slate-200 px-2 py-1 bg-white" />`
              : b.type === 'flow'
                ? `<select onchange="updateNodeButton(${idx}, 'targetFlowId', this.value)" class="w-full rounded border border-slate-200 px-2 py-1 bg-white">${(window.appState?.flows || []).map(f => `<option value="${f.id}" ${f.id === b.targetFlowId ? 'selected' : ''}>${escapeHtml(f.name)}</option>`).join('')}</select>`
                : `<select onchange="updateNodeButton(${idx}, 'nextNodeId', this.value)" class="w-full rounded border border-slate-200 px-2 py-1 bg-white">${nodeSelectOptions(b.nextNodeId, node.id)}</select>`
            }
          </div>
        `).join('')}
      </div>
      <div class="space-y-2 pt-2 border-t border-slate-100">
        <div class="flex justify-between items-center">
          <span class="text-xs font-bold text-slate-700">Respostas Rápidas (Quick Replies)</span>
          <button onclick="addQuickReply()" class="text-xs text-pink-600 font-semibold">+ Quick Reply</button>
        </div>
        ${qrs.map((q, idx) => `
          <div class="p-2 rounded-lg bg-pink-50/50 border border-pink-200 space-y-1 text-xs">
            <div class="flex gap-1">
              <input placeholder="Texto (máx 20)" maxlength="20" value="${escapeHtml(q.title || '')}" oninput="updateQuickReply(${idx}, 'title', this.value)" class="flex-1 rounded border border-slate-200 px-2 py-1 bg-white" />
              <button onclick="removeQuickReply(${idx})" class="text-red-500 px-1">✕</button>
            </div>
            <select onchange="updateQuickReply(${idx}, 'nextNodeId', this.value)" class="w-full rounded border border-slate-200 px-2 py-1 bg-white">${nodeSelectOptions(q.nextNodeId, node.id)}</select>
          </div>
        `).join('')}
      </div>
      <div class="space-y-2 pt-2 border-t border-slate-100">
        <div class="flex justify-between items-center">
          <span class="text-xs font-bold text-slate-700">Carrossel / Cards (${cards.length})</span>
          <button onclick="addCarouselCard()" class="text-xs text-indigo-600 font-semibold">+ Card</button>
        </div>
        ${cards.map((c, idx) => `
          <div class="p-2 rounded-lg bg-slate-50 border border-slate-200 space-y-1 text-xs">
            <div class="flex gap-1">
              <input placeholder="Título do Card" value="${escapeHtml(c.title || '')}" oninput="updateCarouselCard(${idx}, 'title', this.value)" class="flex-1 rounded border border-slate-200 px-2 py-1 bg-white" />
              <button onclick="removeCarouselCard(${idx})" class="text-red-500 px-1">✕</button>
            </div>
            <input placeholder="Subtítulo" value="${escapeHtml(c.subtitle || '')}" oninput="updateCarouselCard(${idx}, 'subtitle', this.value)" class="w-full rounded border border-slate-200 px-2 py-1 bg-white" />
            <input placeholder="URL da Imagem" value="${escapeHtml(c.imageUrl || '')}" oninput="updateCarouselCard(${idx}, 'imageUrl', this.value)" class="w-full rounded border border-slate-200 px-2 py-1 bg-white" />
          </div>
        `).join('')}
      </div>
    `;
  }

  if (node.type === 'user_input') {
    html += `
      <div>
        <label class="text-[11px] font-semibold text-slate-500">Pergunta ao usuário</label>
        <textarea rows="2" oninput="updateNodeData('prompt', this.value)" class="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs">${escapeHtml(node.data?.prompt || '')}</textarea>
      </div>
      <div class="grid grid-cols-2 gap-2">
        <div>
          <label class="text-[11px] font-semibold text-slate-500">Salvar no Campo</label>
          <input value="${escapeHtml(node.data?.fieldKey || 'email')}" oninput="updateNodeData('fieldKey', this.value)" class="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs" />
        </div>
        <div>
          <label class="text-[11px] font-semibold text-slate-500">Validação</label>
          <select onchange="updateNodeData('inputType', this.value)" class="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs">
            <option value="text" ${node.data?.inputType === 'text' ? 'selected' : ''}>Texto livre</option>
            <option value="email" ${node.data?.inputType === 'email' ? 'selected' : ''}>E-mail</option>
            <option value="phone" ${node.data?.inputType === 'phone' ? 'selected' : ''}>Telefone / WhatsApp</option>
            <option value="number" ${node.data?.inputType === 'number' ? 'selected' : ''}>Número</option>
          </select>
        </div>
      </div>
      <div>
        <label class="text-[11px] font-semibold text-slate-500">Mensagem se inválido</label>
        <input value="${escapeHtml(node.data?.retryMessage || '')}" oninput="updateNodeData('retryMessage', this.value)" class="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs" />
      </div>
    `;
  }

  if (node.type === 'condition') {
    const r = (node.data?.rules || [])[0] || { field: 'tag', operator: 'has', key: '', value: '' };
    html += `
      <div class="p-2.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2 text-xs">
        <select onchange="updateCondRule(0, 'field', this.value)" class="w-full rounded border border-slate-200 px-2 py-1 bg-white">
          <option value="tag" ${r.field === 'tag' ? 'selected' : ''}>Contato possui Tag</option>
          <option value="custom_field" ${r.field === 'custom_field' ? 'selected' : ''}>Campo Personalizado</option>
          <option value="window_24h" ${r.field === 'window_24h' ? 'selected' : ''}>Dentro da Janela 24h</option>
        </select>
        ${r.field === 'custom_field' ? `<input placeholder="Chave do campo (ex: email)" value="${escapeHtml(r.key || '')}" oninput="updateCondRule(0, 'key', this.value)" class="w-full rounded border border-slate-200 px-2 py-1 bg-white" />` : ''}
        <select onchange="updateCondRule(0, 'operator', this.value)" class="w-full rounded border border-slate-200 px-2 py-1 bg-white">
          <option value="has" ${r.operator === 'has' ? 'selected' : ''}>Contém / Possui / Igual</option>
          <option value="not_has" ${r.operator === 'not_has' ? 'selected' : ''}>Não possui</option>
          <option value="exists" ${r.operator === 'exists' ? 'selected' : ''}>Preenchido</option>
        </select>
        <input placeholder="Valor (ex: Lead)" value="${escapeHtml(r.value || '')}" oninput="updateCondRule(0, 'value', this.value)" class="w-full rounded border border-slate-200 px-2 py-1 bg-white" />
      </div>
      <div>
        <label class="text-[11px] font-semibold text-emerald-600">Se Verdadeiro (Sim) →</label>
        <select onchange="updateNodeData('trueNodeId', this.value)" class="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs">${nodeSelectOptions(node.data?.trueNodeId, node.id)}</select>
      </div>
      <div>
        <label class="text-[11px] font-semibold text-red-600">Se Falso (Não) →</label>
        <select onchange="updateNodeData('falseNodeId', this.value)" class="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs">${nodeSelectOptions(node.data?.falseNodeId, node.id)}</select>
      </div>
    `;
  }

  if (node.type === 'delay') {
    html += `
      <div class="grid grid-cols-2 gap-2">
        <input type="number" min="1" value="${node.data?.amount || 5}" oninput="updateNodeData('amount', Number(this.value))" class="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs" />
        <select onchange="updateNodeData('unit', this.value)" class="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs">
          <option value="seconds" ${node.data?.unit === 'seconds' ? 'selected' : ''}>Segundos</option>
          <option value="minutes" ${node.data?.unit === 'minutes' ? 'selected' : ''}>Minutos</option>
          <option value="hours" ${node.data?.unit === 'hours' ? 'selected' : ''}>Horas</option>
        </select>
      </div>
    `;
  }

  if (node.type === 'randomizer') {
    const branches = node.data?.branches || [];
    html += branches.map((br, idx) => `
      <div class="p-2 rounded-lg bg-slate-50 border border-slate-200 space-y-1 text-xs">
        <div class="flex gap-2">
          <input value="${escapeHtml(br.label || '')}" oninput="updateRandBranch(${idx}, 'label', this.value)" class="flex-1 rounded border border-slate-200 px-2 py-1 bg-white" />
          <input type="number" value="${br.percentage || 50}" oninput="updateRandBranch(${idx}, 'percentage', Number(this.value))" class="w-16 rounded border border-slate-200 px-2 py-1 bg-white" />%
        </div>
        <select onchange="updateRandBranch(${idx}, 'nextNodeId', this.value)" class="w-full rounded border border-slate-200 px-2 py-1 bg-white">${nodeSelectOptions(br.nextNodeId, node.id)}</select>
      </div>
    `).join('');
  }

  if (node.type === 'action') {
    const actions = node.data?.actions || [];
    html += `
      <div class="space-y-2">
        <div class="flex justify-between items-center">
          <span class="text-xs font-bold text-slate-700">Ações</span>
          <button onclick="addNodeAction()" class="text-xs text-indigo-600 font-semibold">+ Ação</button>
        </div>
        ${actions.map((a, idx) => `
          <div class="p-2 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5 text-xs">
            <div class="flex gap-1">
              <select onchange="updateNodeAction(${idx}, 'type', this.value)" class="flex-1 rounded border border-slate-200 px-2 py-1 bg-white">
                <option value="add_tag" ${a.type === 'add_tag' ? 'selected' : ''}>Adicionar Tag</option>
                <option value="remove_tag" ${a.type === 'remove_tag' ? 'selected' : ''}>Remover Tag</option>
                <option value="set_field" ${a.type === 'set_field' ? 'selected' : ''}>Definir Campo</option>
                <option value="subscribe_sequence" ${a.type === 'subscribe_sequence' ? 'selected' : ''}>Inscrever em Sequência</option>
                <option value="pause_bot" ${a.type === 'pause_bot' ? 'selected' : ''}>Pausar Bot (Humano)</option>
                <option value="zapier_webhook" ${a.type === 'zapier_webhook' ? 'selected' : ''}>Disparar Webhook Zapier</option>
                <option value="notify_admin" ${a.type === 'notify_admin' ? 'selected' : ''}>Notificar Admin</option>
              </select>
              <button onclick="removeNodeAction(${idx})" class="text-red-500 px-1">✕</button>
            </div>
            ${a.type === 'set_field' || a.type === 'zapier_webhook' ? `<input placeholder="Chave / Nome Evento" value="${escapeHtml(a.key || '')}" oninput="updateNodeAction(${idx}, 'key', this.value)" class="w-full rounded border border-slate-200 px-2 py-1 bg-white" />` : ''}
            <input placeholder="Valor (Tag, texto ou ID sequência)" value="${escapeHtml(a.value || '')}" oninput="updateNodeAction(${idx}, 'value', this.value)" class="w-full rounded border border-slate-200 px-2 py-1 bg-white" />
          </div>
        `).join('')}
      </div>
    `;
  }

  if (node.type === 'goto_flow') {
    html += `
      <div>
        <label class="text-[11px] font-semibold text-slate-500">Fluxo de Destino</label>
        <select onchange="updateNodeData('targetFlowId', this.value)" class="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs">
          <option value="">Selecione...</option>
          ${(window.appState?.flows || []).filter(f => f.id !== activeBuilderFlow.id).map(f => `<option value="${f.id}" ${f.id === node.data?.targetFlowId ? 'selected' : ''}>${escapeHtml(f.name)}</option>`).join('')}
        </select>
      </div>
    `;
  }

  if (!['condition', 'randomizer', 'goto_flow'].includes(node.type)) {
    html += `
      <div class="pt-2 border-t border-slate-100">
        <label class="text-[11px] font-semibold text-slate-500">Próximo Bloco Automático →</label>
        <select onchange="updateNodeField('nextNodeId', this.value)" class="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs">
          ${nodeSelectOptions(node.nextNodeId, node.id)}
        </select>
      </div>
    `;
  }

  html += `</div>`;
  box.innerHTML = html;
}

function currentSelectedNode() {
  return activeBuilderFlow?.nodes.find(n => n.id === selectedNodeId);
}

function updateNodeField(field, val) {
  const n = currentSelectedNode();
  if (!n) return;
  n[field] = val;
  renderBuilderCanvas();
}

function updateNodeData(key, val) {
  const n = currentSelectedNode();
  if (!n) return;
  n.data = n.data || {};
  n.data[key] = val;
  renderBuilderCanvas();
}

function addTriggerToFlow() {
  activeBuilderFlow.triggers = activeBuilderFlow.triggers || [];
  activeBuilderFlow.triggers.push({ id: `trig_${Date.now()}`, type: 'dm', matchType: 'contains', keywords: [], excludeKeywords: [], postId: '', publicReplies: [], active: true });
  renderNodeInspector();
  renderBuilderCanvas();
}

function removeTrigger(idx) {
  activeBuilderFlow.triggers.splice(idx, 1);
  renderNodeInspector();
  renderBuilderCanvas();
}

function updateTrigger(idx, key, val) {
  activeBuilderFlow.triggers[idx][key] = val;
  renderNodeInspector();
  renderBuilderCanvas();
}

function updateTriggerList(idx, key, val) {
  activeBuilderFlow.triggers[idx][key] = val.split(',').map(s => s.trim()).filter(Boolean);
  renderBuilderCanvas();
}

function updateTriggerLines(idx, key, val) {
  activeBuilderFlow.triggers[idx][key] = val.split('\n').map(s => s.trim()).filter(Boolean);
}

function addNodeButton() {
  const n = currentSelectedNode();
  if (!n) return;
  n.data.buttons = n.data.buttons || [];
  if (n.data.buttons.length >= 3) return;
  n.data.buttons.push({ id: `btn_${Date.now()}`, title: 'Botão', type: 'next', nextNodeId: '', url: '', targetFlowId: '' });
  renderNodeInspector();
  renderBuilderCanvas();
}

function removeNodeButton(idx) {
  currentSelectedNode().data.buttons.splice(idx, 1);
  renderNodeInspector();
  renderBuilderCanvas();
}

function updateNodeButton(idx, key, val) {
  currentSelectedNode().data.buttons[idx][key] = val;
  if (key === 'type') renderNodeInspector();
  renderBuilderCanvas();
}

function addQuickReply() {
  const n = currentSelectedNode();
  n.data.quickReplies = n.data.quickReplies || [];
  if (n.data.quickReplies.length >= 13) return;
  n.data.quickReplies.push({ id: `qr_${Date.now()}`, title: 'Opção', nextNodeId: '' });
  renderNodeInspector();
  renderBuilderCanvas();
}

function removeQuickReply(idx) {
  currentSelectedNode().data.quickReplies.splice(idx, 1);
  renderNodeInspector();
  renderBuilderCanvas();
}

function updateQuickReply(idx, key, val) {
  currentSelectedNode().data.quickReplies[idx][key] = val;
  renderBuilderCanvas();
}

function addCarouselCard() {
  const n = currentSelectedNode();
  n.data.cards = n.data.cards || [];
  if (n.data.cards.length >= 10) return;
  n.data.cards.push({ title: 'Título do Produto', subtitle: 'Descrição curta', imageUrl: '', buttons: [] });
  renderNodeInspector();
  renderBuilderCanvas();
}

function removeCarouselCard(idx) {
  currentSelectedNode().data.cards.splice(idx, 1);
  renderNodeInspector();
  renderBuilderCanvas();
}

function updateCarouselCard(idx, key, val) {
  currentSelectedNode().data.cards[idx][key] = val;
}

function updateCondRule(idx, key, val) {
  const n = currentSelectedNode();
  n.data.rules = n.data.rules || [{ field: 'tag', operator: 'has', key: '', value: '' }];
  n.data.rules[idx][key] = val;
  if (key === 'field') renderNodeInspector();
  renderBuilderCanvas();
}

function updateRandBranch(idx, key, val) {
  currentSelectedNode().data.branches[idx][key] = val;
  renderBuilderCanvas();
}

function addNodeAction() {
  const n = currentSelectedNode();
  n.data.actions = n.data.actions || [];
  n.data.actions.push({ type: 'add_tag', key: '', value: '' });
  renderNodeInspector();
  renderBuilderCanvas();
}

function removeNodeAction(idx) {
  currentSelectedNode().data.actions.splice(idx, 1);
  renderNodeInspector();
  renderBuilderCanvas();
}

function updateNodeAction(idx, key, val) {
  currentSelectedNode().data.actions[idx][key] = val;
  if (key === 'type') renderNodeInspector();
  renderBuilderCanvas();
}

async function saveBuilderFlow() {
  if (!activeBuilderFlow) return;
  activeBuilderFlow.name = document.getElementById('builderFlowName').value.trim() || 'Fluxo sem nome';
  activeBuilderFlow.active = document.getElementById('builderFlowActive').checked;

  await fetch(`/api/flows/${activeBuilderFlow.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(activeBuilderFlow)
  });
  await window.loadState();
  alert('Fluxo salvo com sucesso!');
}
