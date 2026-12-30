/**
 * Testes de ponta a ponta do back-end com os serviços do Google simulados.
 * Uso: npm test
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const { criarAmbiente } = require('./gas-mock');

const SRC = path.join(__dirname, '..', 'src');

let MODO = {};
function carregar(opcoes) {
  const { ctx, estado } = criarAmbiente(Object.assign({}, MODO, opcoes));
  vm.createContext(ctx);
  const arquivos = fs.readdirSync(SRC).filter((f) => f.endsWith('.js')).sort();
  arquivos.forEach((f) => vm.runInContext(fs.readFileSync(path.join(SRC, f), 'utf8'), ctx, { filename: f }));
  // Simula o início de uma nova execução do Apps Script (memória por execução zerada)
  const novaExecucao = () => vm.runInContext(
    'Db.gravar(); _repos = {}; ConfigService._memo = null; Auth._usuario = null; Db._ss = null; Db._sheets = {}; Db._id = null; Utils._props = null; Workflow._cacheAlc = null;', ctx);
  const chamar = (metodo, ...args) => {
    novaExecucao();
    return JSON.parse(ctx.apiCall(metodo, args));
  };
  const ok = (metodo, ...args) => {
    const r = chamar(metodo, ...args);
    if (!r.ok) throw new Error(metodo + ' falhou: ' + r.erro);
    return r.data;
  };
  const falha = (metodo, ...args) => {
    const r = chamar(metodo, ...args);
    assert.strictEqual(r.ok, false, metodo + ' deveria falhar');
    return r.erro;
  };
  return { ctx, estado, ok, falha, novaExecucao, comoUsuario: (e) => { estado.usuarioAtivo = e; } };
}

const testes = [];
const teste = (nome, fn) => testes.push({ nome, fn });

// ------------------------------------------------------------------ utilitários do fluxo
function tarefaAberta(env, procId, etapa) {
  const det = env.ok('detalharProcesso', procId);
  const t = det.tarefas.find((x) => x.etapaCodigo === etapa && (x.status === 'ABERTA' || x.status === 'AGUARDANDO_RETORNO'));
  assert.ok(t, 'esperava tarefa ativa em ' + etapa + '; ativas: ' +
    det.tarefas.filter((x) => ['ABERTA', 'AGUARDANDO_RETORNO', 'AGUARDANDO'].includes(x.status)).map((x) => x.etapaCodigo + ':' + x.status).join(', '));
  return t;
}
function ativas(env, procId) {
  return env.ok('detalharProcesso', procId).tarefas
    .filter((x) => x.status === 'ABERTA' || x.status === 'AGUARDANDO_RETORNO').map((x) => x.etapaCodigo).sort();
}
/** Conteúdo de um campo com formatação (HTML do editor) como texto: parágrafos em linhas. */
const txt = (v) => String(v === undefined || v === null ? '' : v).replace(/<p><br><\/p>/g, '\n').replace(/<\/p>|<br>/g, '\n')
  .replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/\n$/, '');
const arquivo = (nome) => ({ nome, mimeType: 'application/pdf', base64: Buffer.from('conteudo ' + nome).toString('base64') });

function concluirSimples(env, procId, etapa, campos, opcoes) {
  opcoes = opcoes || {};
  const t = tarefaAberta(env, procId, etapa);
  const w = env.ok('abrirTarefa', t.id);
  if (campos) env.ok('salvarCampos', t.id, campos);
  w.checklist.filter((i) => i.obrigatorio).forEach((i) => env.ok('marcarChecklist', t.id, i.id, true));
  if (w.blocos.includes('D')) {
    env.ok('registrarEnvio', t.id, 'Ofício 1', '2026-11-10');
    env.ok('registrarRetorno', t.id, 'Resposta 1', '2026-11-12');
  }
  if (w.blocos.includes('N')) env.ok('registrarEnvio', t.id, 'Despacho 1', '2026-11-10');
  if (w.etapa.documentoTipo && w.blocos.includes('B') && !opcoes.semDoc) {
    if (opcoes.gerar) assinarTudo(env, env.ok('gerarDocumento', procId, w.etapa.documentoTipo, t.id));
    else env.ok('anexarDocumento', procId, w.etapa.documentoTipo, t.id, arquivo(etapa + '.pdf'));
  }
  env.ok('concluirTarefa', t.id, '');
  return t;
}

/** Se o tipo exige assinatura: envia para assinatura e registra todas (simula o SUITE). */
function assinarTudo(env, doc) {
  const exigidas = env.ok('contexto').assinaturasPorTipo[doc.tipoCodigo] || [];
  if (!exigidas.length) return doc;
  env.ok('enviarParaAssinatura', doc.id);
  env.ok('detalharProcesso', doc.processoId).assinaturas.filter((a) => a.documentoId === doc.id)
    .forEach((a) => env.ok('registrarAssinatura', a.id, '2026-11-13'));
  return doc;
}

/** Os 13 incisos do ETP preenchidos (XII marcado como "Não se aplica"). */
function camposEtp(extra) {
  return Object.assign({
    etpNecessidade: 'Necessidade', etpPrevisaoPca: 'Item 12 do PCA 2026', registradoPCA: 'SIM', itemPCA: '12',
    etpRequisitos: 'Requisitos', etpQuantidades: '1.000 UST', etpLevantamentoMercado: 'Mercado',
    contratadaEtice: 'NAO', valorEstimadoEtp: '1500', etpEstimativaValor: 'Média das propostas',
    etpSolucao: 'Solução', etpParcelamento: 'Não parcelada', etpResultados: 'Resultados', etpProvidencias: 'Nenhuma',
    etpCorrelatas: 'Nenhuma', etpImpactosAmbientais: 'Serviço de TI sem impacto ambiental relevante',
    etpImpactosAmbientais_nsa: true, etpPosicionamento: 'Contratação adequada', fonteRecursosEtp: 'Tesouro', formaSolucao: 'pregão eletrônico'
  }, extra || {});
}

/** Todas as seções do TR preenchidas, com um risco. */
function camposTr(extra) {
  return Object.assign({
    vigenciaMeses: 12, subcontratacao: 'Não admitida', trExecucao: 'Execução', trRecebimento: 'Recebimento',
    trLiquidacao: 'Liquidação', trPrazoPagamento: 'Pagamento em 10 dias', trFormaPagamento: 'Crédito em conta',
    especificacaoTecnica: 'Especificação', sla: 'ANS',
    trRiscos: [{ grupo: 'Solução de TI', risco: 'Atraso na entrega', probabilidade: 'Média', impacto: 'Alto', preventiva: 'Cronograma', contingencia: 'Multa', responsavel: 'Fiscal' }]
  }, extra || {});
}

/** Leva um processo novo até a abertura das tarefas paralelas. */
function ateParalelo(env, titulo) {
  const p = env.ok('criarProcesso', { titulo, objeto: 'Serviços de TI' });
  concluirSimples(env, p.id, 'ABRIR_SUITE', { numeroSuite: '123/2026', dataAberturaSuite: '2026-11-10', naturezaObjeto: 'Serviço' });
  concluirSimples(env, p.id, 'DFD', { unidadeDemandante: 'CESOP', descricaoNecessidade: 'x', grauPrioridade: 'Alta', quantidadeDFD: 1, unidadeMedidaDFD: 'Serviço' }, { gerar: true });
  concluirSimples(env, p.id, 'CONSULTA_ETICE', { resultadoConsultaEtice: 'Favorável' });
  concluirSimples(env, p.id, 'ETP', camposEtp(), { gerar: true });
  return p;
}

// ------------------------------------------------------------------ testes
teste('Condicao: avaliador de expressões', () => {
  const { ctx } = carregar();
  const C = ctx.Condicao;
  assert.strictEqual(C.avaliar('', {}), true);
  assert.strictEqual(C.avaliar('a == SIM', { a: 'sim' }), true);
  assert.strictEqual(C.avaliar('a != SIM', { a: 'SIM' }), false);
  assert.strictEqual(C.avaliar('a == SIM && b == NAO', { a: 'SIM', b: 'NAO' }), true);
  assert.strictEqual(C.avaliar('a == SIM && b == NAO', { a: 'SIM', b: 'SIM' }), false);
  assert.strictEqual(C.avaliar('a == X || a == Y', { a: 'Y' }), true);
  assert.strictEqual(C.avaliar('a == "SIM"', { a: 'SIM' }), true);
  assert.throws(() => C.avaliar('a SIM', {}));
});

teste('Setup cria abas, carrega configuração e administrador; é idempotente', () => {
  const env = carregar();
  env.ctx.setup();
  const ss = Object.values(env.estado.planilhas)[0];
  Object.keys(env.ctx.SCHEMA).forEach((n) => assert.ok(ss.getSheetByName(n), 'aba ' + n));
  assert.ok(!ss.getSheetByName('Sheet1'));
  assert.strictEqual(ss.getSheetByName('cfg_Etapas').getLastRow() - 1, env.ctx.Seed.etapas().length + 1, 'carga inicial + ENVIO_CECOC (migração 5)');
  const linhasAntes = ss.getSheetByName('cfg_Transicoes').getLastRow();
  env.novaExecucao();
  env.ctx.setup();
  assert.strictEqual(ss.getSheetByName('cfg_Transicoes').getLastRow(), linhasAntes, 'setup não deve duplicar');
  const ctxApi = env.ok('contexto');
  assert.strictEqual(ctxApi.usuario.papel, 'ADMIN');
});

teste('Configuração do fluxo é consistente (transições, etapas, documentos)', () => {
  const env = carregar();
  env.ctx.setup();
  env.novaExecucao();
  const S = env.ctx.Seed;
  const codigos = new Set(S.etapas().map((e) => e.codigo));
  S.transicoes().forEach((t) => {
    assert.ok(codigos.has(t.origem), 'origem ' + t.origem);
    assert.ok(codigos.has(t.destino), 'destino ' + t.destino);
  });
  const tipos = new Set(S.tiposDocumento().map((t) => t.codigo));
  S.etapas().filter((e) => e.documentoTipo).forEach((e) => assert.ok(tipos.has(e.documentoTipo), 'tipo ' + e.documentoTipo));
  S.campos().forEach((c) => assert.ok(codigos.has(c.etapaCodigo), 'campo ' + c.chave));
  const pastas = new Set(S.pastas().map((p) => p.nome));
  S.tiposDocumento().filter((t) => t.pasta).forEach((t) => assert.ok(pastas.has(t.pasta), 'pasta ' + t.pasta));
  // Toda etapa (exceto FIM) tem saída e toda etapa (exceto a inicial) tem entrada
  S.etapas().forEach((e) => {
    if (e.tipo !== 'FIM') assert.ok(S.transicoes().some((t) => t.origem === e.codigo), 'sem saída: ' + e.codigo);
    if (e.codigo !== 'ABRIR_SUITE') assert.ok(S.transicoes().some((t) => t.destino === e.codigo), 'sem entrada: ' + e.codigo);
  });
});

teste('Autorização: usuário não cadastrado e perfil de consulta', () => {
  const env = carregar();
  env.ctx.setup();
  env.ok('salvarUsuario', { email: 'leitor@orgao.gov.br', nome: 'Leitor', papel: 'CONSULTA' });
  env.comoUsuario('estranho@gmail.com');
  assert.match(env.falha('painel'), /não autorizado/);
  env.comoUsuario('leitor@orgao.gov.br');
  env.ok('painel');
  assert.match(env.falha('criarProcesso', { titulo: 'x', objeto: 'y' }), /permissão/);
  assert.match(env.falha('listarUsuarios'), /permissão/);
  assert.match(env.falha('metodoInexistente'), /inválida/);
});

teste('Criação do processo: número, pastas no Drive e primeira etapa', () => {
  const env = carregar();
  env.ctx.setup();
  const p1 = env.ok('criarProcesso', { titulo: 'Novo contrato SGS', objeto: 'Sustentação do SGS', numeroSuite: '' });
  const p2 = env.ok('criarProcesso', { titulo: 'Outro', objeto: 'Outro objeto' });
  const ano = new Date().getFullYear();
  assert.strictEqual(p1.numero, 'CESOP-' + ano + '-001');
  assert.strictEqual(p1.responsavelTecnico, 'Daniel Boyadijan', 'responsável técnico padrão');
  assert.strictEqual(env.ok('detalharProcesso', p1.numero).processo.id, p1.id, 'busca pelo número (URL)');
  assert.strictEqual(env.ok('detalharProcesso', p1.numero.toLowerCase()).processo.id, p1.id);
  assert.match(env.falha('detalharProcesso', 'CESOP-1900-999'), /não encontrado/);
  const p3 = env.ok('criarProcesso', { titulo: 'T', objeto: 'O', responsavelTecnico: 'Outra Pessoa' });
  assert.strictEqual(p3.responsavelTecnico, 'Outra Pessoa');
  assert.strictEqual(env.ok('atualizarProcesso', p3.id, { responsavelTecnico: 'Fulano' }).responsavelTecnico, 'Fulano');
  assert.strictEqual(p2.numero, 'CESOP-' + ano + '-002');
  const pasta = env.estado.pastas[p1.pastaId];
  assert.ok(pasta.nome.startsWith(p1.numero));
  assert.strictEqual(pasta.filhas().length, env.ctx.Seed.pastas().length);
  assert.deepStrictEqual(ativas(env, p1.id), ['ABRIR_SUITE']);
  assert.strictEqual(env.ok('detalharProcesso', p1.id).processo.fase, 'ABERTURA');
  assert.match(env.falha('criarProcesso', { titulo: '', objeto: 'x' }), /título/);
});

teste('Pendências impedem concluir; campos e checklist liberam', () => {
  const env = carregar();
  env.ctx.setup();
  const p = env.ok('criarProcesso', { titulo: 'T', objeto: 'O' });
  const t = tarefaAberta(env, p.id, 'ABRIR_SUITE');
  assert.match(env.falha('concluirTarefa', t.id, ''), /Preencha o campo "NUP \(Número do Processo no SUITE\)"/);
  env.ok('salvarCampos', t.id, { numeroSuite: '999/2026', dataAberturaSuite: '2026-11-10', naturezaObjeto: 'Serviço', campoNaoPermitido: 'x' });
  const w = env.ok('abrirTarefa', t.id);
  assert.deepStrictEqual(w.pendencias, []);
  assert.strictEqual(w.valores.campoNaoPermitido, undefined, 'campos fora da etapa são ignorados');
  env.ok('concluirTarefa', t.id, 'ok');
  assert.strictEqual(env.ok('detalharProcesso', p.id).processo.numeroSuite, '999/2026');

  const dfd = tarefaAberta(env, p.id, 'DFD');
  env.ok('salvarCampos', dfd.id, { unidadeDemandante: 'CESOP', descricaoNecessidade: 'x', grauPrioridade: 'Alta' });
  const pend = env.ok('abrirTarefa', dfd.id).pendencias.join(' | ');
  assert.ok(!/Documento assinado pelo Secretário/.test(pend), 'assinatura do DFD é cobrada na instrução, não trava a etapa');
  assert.match(pend, /Preencha o campo "Quantidade"/);
  assert.match(pend, /Preencha o campo "Unidade de medição"/);
  const w2 = env.ok('abrirTarefa', dfd.id);
  assert.strictEqual(w2.checklist.length, 1, 'checklist do DFD com um único item');
  assert.ok(!w2.campos.some((c) => c.chave === 'quantidadeEstimadaDFD'));
  assert.ok(w2.campos.find((c) => c.chave === 'unidadeMedidaDFD').opcoes.includes('UST'));
  assert.match(env.falha('salvarCampos', dfd.id, { quantidadeDFD: '10,5' }), /números inteiros/);
  assert.match(env.falha('salvarCampos', dfd.id, { quantidadeDFD: '-3' }), /números inteiros/);
  env.ok('salvarCampos', dfd.id, { quantidadeDFD: '12.000', unidadeMedidaDFD: 'Hora técnica' });
  assert.strictEqual(env.ok('detalharProcesso', p.id).variaveis.quantidadeDFD, '12000');
  assert.ok(!/DFD - Documento/.test(pend), 'documento assinado no SUITE: gerado ao concluir, assinaturas cobradas na instrução');
});

teste('Solicitação externa (consulta ETICE): envio → aguardando retorno → retorno', () => {
  const env = carregar();
  env.ctx.setup();
  const p = env.ok('criarProcesso', { titulo: 'T', objeto: 'O' });
  concluirSimples(env, p.id, 'ABRIR_SUITE', { numeroSuite: '1', dataAberturaSuite: '2026-11-10', naturezaObjeto: 'Serviço' });
  concluirSimples(env, p.id, 'DFD', { unidadeDemandante: 'CESOP', descricaoNecessidade: 'x', grauPrioridade: 'Alta', quantidadeDFD: 1, unidadeMedidaDFD: 'Serviço' });
  const t = tarefaAberta(env, p.id, 'CONSULTA_ETICE');
  env.ok('salvarCampos', t.id, { resultadoConsultaEtice: 'Favorável' });
  assert.deepStrictEqual(env.ok('abrirTarefa', t.id).pendencias, ['Anexe o documento: Consulta prévia ETICE', 'Registre o envio e o retorno da solicitação'],
    'consulta ETICE: a resposta é anexada (sem assinatura no SUITE)');
  assert.match(env.falha('gerarDocumento', p.id, 'CONSULTA_ETICE', t.id), /não é gerado pelo sistema/);
  env.ok('anexarDocumento', p.id, 'CONSULTA_ETICE', t.id, arquivo('resposta-etice.pdf'));
  env.ok('registrarEnvio', t.id, 'Ofício 10/2026', '2026-11-01');
  assert.strictEqual(env.ok('painel').indicadores.aguardandoRetorno, 1);
  assert.match(env.falha('concluirTarefa', t.id, ''), /retorno/);
  env.ok('registrarRetorno', t.id, 'Parecer ETICE', '2026-11-05');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(env.ok('concluirTarefa', t.id, ''))), { aviso: null, incluidos: [] });
  assert.deepStrictEqual(ativas(env, p.id), ['ETP']);
  const docs = env.ok('detalharProcesso', p.id).documentos.filter((d) => d.tipoCodigo === 'CONSULTA_ETICE');
  assert.deepStrictEqual(docs.map((d) => d.origem + ':' + d.status), ['ANEXADO:FINAL']);
  // Assinatura de outra pessoa no anexo
  assert.match(env.falha('assinaturaAnexo', docs[0].id, { signatario: '', data: '2026-11-05' }), /quem assinou/);
  env.ok('assinaturaAnexo', docs[0].id, { signatario: 'Fulano de Tal', cargo: 'Presidente da ETICE', data: '2026-11-05' });
  const ass = env.ok('detalharProcesso', p.id).assinaturas.filter((a) => a.documentoId === docs[0].id);
  assert.deepStrictEqual(ass.map((a) => a.signatario + '|' + a.cargo + '|' + a.status + '|' + a.assinadoEm), ['Fulano de Tal|Presidente da ETICE|ASSINADO|2026-11-05']);
});

teste('Paralelo + decisão NÃO + junção + devolução + instrução + fim (BID = SIM)', () => {
  const env = carregar();
  env.ctx.setup();
  const p = ateParalelo(env, 'Fluxo completo');
  assert.deepStrictEqual(ativas(env, p.id), ['COD_ITEM', 'NATUREZA', 'PESQUISA_PRECO']);
  // Próximas etapas exibidas no pop-up de conclusão
  const natW = env.ok('abrirTarefa', tarefaAberta(env, p.id, 'NATUREZA').id);
  assert.ok(natW.proximas[0].automatica, 'natureza (com a justificativa) segue para a junção');
  const ppW = env.ok('abrirTarefa', tarefaAberta(env, p.id, 'PESQUISA_PRECO').id);
  assert.deepStrictEqual(ppW.proximas.map((x) => x.nome), ['Elaborar Mapa Comparativo']);
  const ciW = env.ok('abrirTarefa', tarefaAberta(env, p.id, 'COD_ITEM').id);
  assert.ok(ciW.proximas[0].automatica, 'junção: continua após as paralelas');

  // Natureza contínua = NÃO -> vai direto para a junção, que fica aguardando
  const nat = tarefaAberta(env, p.id, 'NATUREZA');
  assert.match(env.falha('concluirTarefa', nat.id, ''), /decisão/);
  env.ok('salvarCampos', nat.id, { naturezaContinua: 'NAO' });
  env.ok('concluirTarefa', nat.id, '');
  let det = env.ok('detalharProcesso', p.id);
  assert.ok(det.tarefas.some((t) => t.etapaCodigo === 'JUNCAO_1' && t.status === 'AGUARDANDO'));
  assert.ok(!det.tarefas.some((t) => t.etapaCodigo === 'JUSTIFICATIVA'));

  concluirSimples(env, p.id, 'COD_ITEM', { itensCatalogo: [{ codigo: '12345', referencia: 'Serviço técnico especializado (UST)' }] });
  assert.deepStrictEqual(ativas(env, p.id), ['PESQUISA_PRECO']);

  // Pesquisa de preços
  const pp = tarefaAberta(env, p.id, 'PESQUISA_PRECO');
  assert.match(env.ok('abrirTarefa', pp.id).pendencias.join(), /cotação/);
  [['Fornecedor A', 100], ['Fornecedor B', '110,00'], ['Fornecedor C', 200]].forEach(([f, v]) =>
    env.ok('salvarCotacao', p.id, { item: 'UST', unidade: 'UST', quantidade: 1000, fornecedor: f, valorUnitario: v, fonte: 'Marketplace' }));
  env.ok('anexarDocumento', p.id, 'ORCAMENTO', pp.id, arquivo('cotacoes.pdf'));
  env.ok('concluirTarefa', pp.id, '');

  // Mapa comparativo
  const mapa = env.ok('calcularMapa', p.id, 'MEDIANA');
  assert.strictEqual(mapa.itens.length, 1);
  assert.strictEqual(mapa.itens[0].mediana, 110);
  assert.strictEqual(mapa.itens[0].menor, 100);
  assert.strictEqual(mapa.total, 110000);
  assert.deepStrictEqual(mapa.itens[0].cotacoes.filter((c) => c.destoante).map((c) => c.fornecedor), ['Fornecedor C']);
  assert.strictEqual(env.ok('calcularMapa', p.id, 'MENOR').total, 100000);
  const mt = tarefaAberta(env, p.id, 'MAPA_PRECOS');
  assinarTudo(env, env.ok('gerarMapa', p.id, 'MEDIANA', mt.id));
  assert.strictEqual(env.ok('detalharProcesso', p.id).processo.valorEstimado, 110000);
  env.ok('concluirTarefa', mt.id, '');

  // Devolução: MODALIDADE -> MAPA_PRECOS (NATUREZA/COD_ITEM não são destinos válidos)
  const mod = tarefaAberta(env, p.id, 'MODALIDADE');
  const destinos = env.ok('abrirTarefa', mod.id).destinosDevolucao.map((d) => d.codigo);
  assert.ok(destinos.includes('MAPA_PRECOS') && destinos.includes('ETP'));
  assert.ok(!destinos.includes('NATUREZA') && !destinos.includes('COD_ITEM'));
  assert.match(env.falha('devolverTarefa', mod.id, 'MAPA_PRECOS', ''), /motivo/);
  assert.match(env.falha('devolverTarefa', mod.id, 'COD_ITEM', 'x'), /inválido/);
  env.ok('devolverTarefa', mod.id, 'MAPA_PRECOS', 'Rever método');
  assert.deepStrictEqual(ativas(env, p.id), ['MAPA_PRECOS']);
  concluirSimples(env, p.id, 'MAPA_PRECOS');
  concluirSimples(env, p.id, 'MODALIDADE', { modalidadePesquisa: 'Combinação de parâmetros' });

  // A junção dispara e abre o TR
  det = env.ok('detalharProcesso', p.id);
  assert.deepStrictEqual(ativas(env, p.id), ['TR']);
  assert.ok(det.tarefas.some((t) => t.etapaCodigo === 'JUNCAO_1' && t.status === 'CONCLUIDA'));
  assert.strictEqual(det.processo.fase, 'ESPECIFICACAO');

  concluirSimples(env, p.id, 'TR', camposTr(), { gerar: true });
  // BID vem antes da dotação; acima de US$ 750 mil é pergunta obrigatória quando é BID
  const bid = tarefaAberta(env, p.id, 'BID');
  env.ok('salvarCampos', bid.id, { bid: 'SIM' });
  assert.match(env.falha('concluirTarefa', bid.id, ''), /US\$ 750 mil/);
  env.ok('salvarCampos', bid.id, { acimaLimiteBid: 'NAO' });
  env.ok('concluirTarefa', bid.id, '');
  concluirSimples(env, p.id, 'BID_TRAMITE');
  // Dotação: só código e fonte; a nova linha já vem com a fonte BID
  const wDot = env.ok('abrirTarefa', tarefaAberta(env, p.id, 'DOTACAO').id);
  assert.deepStrictEqual(wDot.campos.map((c) => c.chave), ['dotacoes']);
  assert.strictEqual(wDot.campos[0].padroes.fonte, 'BID');
  concluirSimples(env, p.id, 'DOTACAO', { dotacoes: [{ codigo: '10.1.412.0001', fonte: 'BID' }, { codigo: '', fonte: '' }] });
  assert.deepStrictEqual(JSON.parse(env.ok('detalharProcesso', p.id).variaveis.dotacoes), [{ codigo: '10.1.412.0001', fonte: 'BID' }], 'linhas vazias descartadas');
  // Pré-reserva: dados do processo já preenchidos; a dotação vem da etapa anterior
  const pr = tarefaAberta(env, p.id, 'PRE_RESERVA');
  const wPr = env.ok('abrirTarefa', pr.id);
  assert.strictEqual(wPr.valores.nupPreReserva, '123/2026');
  assert.strictEqual(wPr.valores.modalidadeLicitacao, 'Pregão eletrônico');
  assert.strictEqual(Number(wPr.valores.valorPreReserva), 110000);
  assert.strictEqual(txt(wPr.valores.objetoPreReserva), 'Serviços de TI');
  assert.strictEqual(wPr.valores.regiaoPreReserva, 'GRANDE FORTALEZA');
  assert.match(wPr.automaticos.modalidadeLicitacao, /Elaborar ETP/);
  assert.deepStrictEqual(wPr.pendencias.filter((x) => /Preencha/.test(x)), []);
  assert.strictEqual(wPr.valores.ordenadorDespesa, 'Guilherme França Moraes', 'ordenador de despesa = Secretário');
  assert.strictEqual(wPr.valores.tipoPreReserva, '01 – AQUISIÇÕES (BENS E SERVIÇOS)', 'aquisição já marcada');
  assert.ok(!wPr.campos.some((c) => c.chave === 'acaoOrcamentaria'), 'ação orçamentária = dotação');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(env.ok('contexto').assinaturasPorTipo.PRE_RESERVA.map((a) => a.signatario))), ['Guilherme França Moraes'], 'só o ordenador de despesa assina');
  // Aditivo: exige o nº do contrato
  env.ok('salvarCampos', pr.id, { tipoPreReserva: '02 – ADITIVO DE VALOR DE CONTRATO', ordenadorDespesa: 'Secretário Executivo' });
  assert.match(env.falha('concluirTarefa', pr.id, ''), /Nº do contrato \(aditivo\)/);
  concluirSimples(env, p.id, 'PRE_RESERVA', { contratoAditivo: '12/2025' });

  // Instrução: documentos assinados (FINAL); não objeção BID exigida; ETICE e Justificativa não
  const ins = tarefaAberta(env, p.id, 'INSTRUCAO');
  let w = env.ok('abrirTarefa', ins.id);
  const faltando = w.instrucao.filter((i) => i.exigido && !i.ok).map((i) => i.codigo).sort();
  assert.deepStrictEqual(faltando, []);
  assert.ok(!w.instrucao.find((i) => i.codigo === 'JUSTIFICATIVA').exigido, 'Justificativa não exigida (NÃO contínua)');
  assert.ok(!w.instrucao.find((i) => i.codigo === 'ETICE_CND').exigido, 'docs ETICE não exigidos');
  assert.ok(!w.instrucao.find((i) => i.codigo === 'JUSTIFICATIVA_DIRETA').exigido, 'contratação direta não exigida (BID abaixo de US$ 750 mil)');
  assert.ok(!w.instrucao.find((i) => i.codigo === 'PORTARIA_94').exigido, 'Portaria 94/2024 só para serviço continuado');
  assert.ok(w.instrucao.find((i) => i.codigo === 'BID_NAO_OBJECAO').exigido);
  // Mapa gerado (RASCUNHO) não pode virar FINAL sem as assinaturas
  const mapaRascunho = env.ok('gerarMapa', p.id, 'MEDIA', '');
  assert.match(env.falha('alterarStatusDocumento', mapaRascunho.id, 'FINAL'), /assinado no SUITE/);
  env.ok('marcarChecklist', ins.id, w.checklist[0].id, true);
  w = env.ok('abrirTarefa', ins.id);
  assert.deepStrictEqual(w.pendencias, []);
  env.ok('concluirTarefa', ins.id, '');

  // Pregão (não é contratação direta): após a CECOC vêm a análise da proposta e o parecer
  const cecoc = env.ok('abrirTarefa', tarefaAberta(env, p.id, 'ENVIO_CECOC').id);
  assert.deepStrictEqual(cecoc.proximas.map((x) => x.nome), ['Analisar proposta técnica e financeira']);
  concluirSimples(env, p.id, 'ENVIO_CECOC');
  concluirSimples(env, p.id, 'ANALISE_PROPOSTA', { resultadoAnalise: 'Aprovada' });
  concluirSimples(env, p.id, 'PARECER', { conclusaoParecer: 'Favorável' }, { gerar: true });
  det = env.ok('detalharProcesso', p.id);
  assert.strictEqual(det.processo.status, 'CONCLUIDO');
  assert.strictEqual(det.processo.fase, 'CONCLUIDO');
  assert.deepStrictEqual(ativas(env, p.id), []);
  assert.strictEqual(det.historico, undefined, 'histórico é carregado sob demanda');
  const hist = env.ok('historicoProcesso', p.numero);
  assert.ok(hist.some((h) => h.acao === 'ETAPA_DEVOLVIDA'));
  assert.ok(hist.some((h) => h.acao === 'PROCESSO_CONCLUIDO'));
});

teste('Tela única: operação devolve o processo e a etapa atualizados na mesma chamada', () => {
  const env = carregar();
  env.ctx.setup();
  const p = env.ok('criarProcesso', { titulo: 'Tela', objeto: 'O' });
  // Abertura: escolhe a etapa atual automaticamente; pela URL, pela etapa
  let tela = env.ok('telaProcesso', p.numero, {});
  assert.strictEqual(tela.detalhe.processo.id, p.id);
  assert.strictEqual(tela.tarefa.etapa.codigo, 'ABRIR_SUITE');
  assert.strictEqual(tela.auto, true);
  const futura = env.ok('telaProcesso', p.numero, { etapa: 'ETP' });
  assert.strictEqual(futura.etapaFutura, 'ETP', 'etapa não iniciada abre para adiantar');
  assert.ok(futura.tarefa.antecipada && !futura.tarefa.ativa);
  assert.strictEqual(env.ok('telaProcesso', p.numero, { etapa: 'XYZ' }).etapaNaoIniciada, 'XYZ');
  assert.strictEqual(env.ok('telaProcesso', p.numero, { aba: 'documentos' }).tarefa, null, 'fora da aba Fluxo não monta a etapa');
  // Operação com "tela": resultado + tela na mesma resposta
  const chamar = (m, args, t) => JSON.parse(env.ctx.apiCall(m, args, t));
  env.novaExecucao();
  let r = chamar('salvarCampos', [tela.tarefaId, { numeroSuite: '42/2026', dataAberturaSuite: '2026-11-10', naturezaObjeto: 'Bem' }],
    { processoId: p.id, tarefaId: tela.tarefaId });
  assert.ok(r.ok, r.erro);
  assert.strictEqual(r.data.resultado, true);
  assert.strictEqual(r.data.tela.detalhe.processo.numeroSuite, '42/2026');
  assert.deepStrictEqual(r.data.tela.tarefa.pendencias, []);
  // Concluir com seleção automática: a tela já vem na próxima etapa
  env.novaExecucao();
  r = chamar('concluirTarefa', [tela.tarefaId, ''], { processoId: p.id });
  assert.ok(r.ok, r.erro);
  assert.strictEqual(r.data.tela.tarefa.etapa.codigo, 'DFD');
  // Erro: nada é gravado (tudo ou nada) e a mensagem volta normalmente
  env.novaExecucao();
  const dfd = r.data.tela.tarefaId;
  r = chamar('salvarCampos', [dfd, { unidadeDemandante: 'NAO DEVE GRAVAR', quantidadeDFD: '1,5' }], { processoId: p.id, tarefaId: dfd });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(env.ok('detalharProcesso', p.id).variaveis.unidadeDemandante, undefined);
});

teste('Desempenho: poucas chamadas à planilha por operação e abas com mais de 1000 linhas', () => {
  const env = carregar();
  env.ctx.setup();
  const p = env.ok('criarProcesso', { titulo: 'Perf', objeto: 'O' });
  concluirSimples(env, p.id, 'ABRIR_SUITE', { numeroSuite: '1', dataAberturaSuite: '2026-11-10', naturezaObjeto: 'Serviço' });
  concluirSimples(env, p.id, 'DFD', { unidadeDemandante: 'C', descricaoNecessidade: 'x', grauPrioridade: 'Alta', quantidadeDFD: 1, unidadeMedidaDFD: 'Lote' });
  concluirSimples(env, p.id, 'CONSULTA_ETICE', { resultadoConsultaEtice: 'Favorável' });
  const t = tarefaAberta(env, p.id, 'ETP');
  const medir = (m, ...a) => {
    env.novaExecucao();
    const c0 = Object.assign({}, env.estado.chamadas);
    const r = JSON.parse(env.ctx.apiCall(m, a));
    assert.ok(r.ok, r.erro);
    return Object.keys(c0).reduce((s, k) => s + env.estado.chamadas[k] - c0[k], 0);
  };
  const n = medir('salvarCampos', t.id, camposEtp());
  const limite = MODO.semSheetsApi ? 12 : 4;
  assert.ok(n <= limite, 'salvar o ETP (17 campos) fez ' + n + ' chamadas à planilha (limite ' + limite + ')');
  // Muitas linhas: o histórico passa de 1000 linhas sem erro de "fora da grade"
  for (let i = 0; i < 70; i++) env.ok('salvarCampos', t.id, { etpNecessidade: 'v' + i, etpRequisitos: 'r' + i, etpSolucao: 's' + i });
  env.novaExecucao();
  for (let i = 0; i < 1100; i++) env.ctx.Historico.registrar(p.id, '', 'TESTE', 'linha ' + i);
  env.novaExecucao();
  const ss = Object.values(env.estado.planilhas)[0];
  assert.ok(ss.getSheetByName('Historico').getLastRow() > 1100);
});

teste('Natureza contínua = SIM: justificativa na mesma etapa e documento gerado ao concluir', () => {
  const env = carregar();
  env.ctx.setup();
  const p = ateParalelo(env, 'Contínuo');
  const nat = tarefaAberta(env, p.id, 'NATUREZA');
  env.ok('salvarCampos', nat.id, { naturezaContinua: 'SIM', fundamentacaoContinuidade: '' });
  const pend = env.falha('concluirTarefa', nat.id, '');
  assert.match(pend, /Preencha a seção "Situação atual e destaques da justificativa"/);
  assert.match(pend, /Preencha o campo "Item da Justificativa/);
  env.ok('salvarCampos', nat.id, { fundamentacaoContinuidade: 'Serviço contínuo (art. 6º, XV).', itemJustificativa: 'XXIII. Serviço de manutenção preventiva e corretiva em solução de TI' });
  env.ok('concluirTarefa', nat.id, '');
  assert.deepStrictEqual(ativas(env, p.id), ['COD_ITEM', 'PESQUISA_PRECO']);
  const docJ = env.ok('detalharProcesso', p.id).documentos.find((d) => d.tipoCodigo === 'JUSTIFICATIVA');
  assert.ok(docJ && docJ.origem === 'GERADO', 'justificativa gerada ao concluir');
  assert.ok(env.estado.docs[docJ.fileId].texto.includes('Serviço contínuo (art. 6º, XV).'));
  assert.ok(!env.ok('detalharProcesso', p.id).linhaDoTempo.some((e) => e.codigo === 'JUSTIFICATIVA'), 'etapa antiga fora da linha do tempo');
  concluirSimples(env, p.id, 'COD_ITEM', { itensCatalogo: [{ codigo: '1' }] });
  env.ok('salvarCotacao', p.id, { item: 'X', valorUnitario: 10 });
  // Só 1 cotação: exige a justificativa para menos de 3 cotações
  const ppT = tarefaAberta(env, p.id, 'PESQUISA_PRECO');
  assert.match(env.ok('abrirTarefa', ppT.id).pendencias.join(' | '), /Justificativa para menos de 3 cotações" \(itens: X — 1\)/);
  concluirSimples(env, p.id, 'PESQUISA_PRECO', { justificativaMenos3Cotacoes: 'Mercado restrito: apenas um fornecedor respondeu.' });
  concluirSimples(env, p.id, 'MAPA_PRECOS');
  concluirSimples(env, p.id, 'MODALIDADE', { modalidadePesquisa: 'Notas fiscais (V)' });
  assert.deepStrictEqual(ativas(env, p.id), ['TR']);

  // Devolução do TR para o ETP cancela tudo e recomeça o paralelo
  const tr = tarefaAberta(env, p.id, 'TR');
  env.ok('devolverTarefa', tr.id, 'ETP', 'Rever quantidades');
  assert.deepStrictEqual(ativas(env, p.id), ['ETP']);
  concluirSimples(env, p.id, 'ETP', {});
  assert.deepStrictEqual(ativas(env, p.id), ['COD_ITEM', 'NATUREZA', 'PESQUISA_PRECO']);
});

teste('Diligências, cancelamento e documentos condicionais da ETICE', () => {
  const env = carregar();
  env.ctx.setup();
  const p = env.ok('criarProcesso', { titulo: 'D', objeto: 'O' });
  const d = env.ok('registrarDiligencia', p.id, { numeroDespacho: 'DESPACHO Nº 458/2026/CECOC', origem: 'CECOC', prazo: '2000-01-01' });
  assert.strictEqual(env.ok('painel').diligencias[0].atrasada, true);
  const doc = env.ok('anexarDocumento', p.id, 'RESPOSTA_DESPACHO', '', arquivo('resposta.pdf'));
  const pasta = env.estado.pastas[env.estado.arquivos[doc.fileId].pai];
  assert.strictEqual(pasta.nome, 'Diligências');
  env.ok('responderDiligencia', d.id, 'Respondido', doc.id);
  assert.strictEqual(env.ok('detalharProcesso', p.id).diligencias[0].status, 'RESPONDIDA');

  env.ok('salvarCampos', tarefaAberta(env, p.id, 'ABRIR_SUITE').id, { numeroSuite: '1' });
  env.novaExecucao();
  env.ctx.Variaveis.definir(p.id, 'contratadaEtice', 'SIM', 'ETP');
  env.novaExecucao();
  const ins = env.ctx.Instrucao.verificar(env.ctx.repo('Processos').obter(p.id));
  assert.ok(ins.find((i) => i.codigo === 'ETICE_CND').exigido);

  assert.match(env.falha('alterarStatusProcesso', p.id, 'CANCELADO', ''), /motivo/);
  env.ok('alterarStatusProcesso', p.id, 'CANCELADO', 'Desistência');
  assert.deepStrictEqual(ativas(env, p.id), []);
  assert.match(env.falha('alterarStatusProcesso', p.id, 'EM_ANDAMENTO', 'x'), /não permitida/);
});

teste('Repositório: tipos (número pt-BR, booleano, JSON) e remoção', () => {
  const env = carregar();
  env.ctx.setup();
  env.novaExecucao();
  const p = env.ok('criarProcesso', { titulo: 'R', objeto: 'O' });
  assert.strictEqual(typeof p.pastas, 'object');
  let c = env.ok('salvarCotacao', p.id, { item: 'I', valorUnitario: '1.234,56' });
  c = env.ok('considerarCotacao', c.id, false, 'teste');
  assert.strictEqual(c.valorUnitario, 1234.56);
  assert.strictEqual(c.considerado, false);
  env.ok('removerCotacao', c.id);
  env.novaExecucao();
  assert.strictEqual(env.ctx.repo('PesquisaPrecos').todos().length, 0);
});

teste('ETP: 13 itens obrigatórios, sugestões, valor da solução, documento e assinaturas', () => {
  const env = carregar();
  env.ctx.setup();
  const p = env.ok('criarProcesso', { titulo: 'ETP', objeto: 'Sustentação do SGS' });
  concluirSimples(env, p.id, 'ABRIR_SUITE', { numeroSuite: '777/2026', dataAberturaSuite: '2026-11-10', naturezaObjeto: 'Serviço' });
  concluirSimples(env, p.id, 'DFD', { unidadeDemandante: 'CESOP', descricaoNecessidade: 'Necessidade vinda do DFD',
    quantidadeDFD: 1000, unidadeMedidaDFD: 'UST (Unidade de Serviço Técnico)', grauPrioridade: 'Alta' }, { gerar: true });
  concluirSimples(env, p.id, 'CONSULTA_ETICE', { resultadoConsultaEtice: 'Favorável' });
  const t = tarefaAberta(env, p.id, 'ETP');
  let w = env.ok('abrirTarefa', t.id);

  const secoes = w.campos.filter((c) => c.tipo === 'secaoLei');
  assert.strictEqual(secoes.length, 13);
  // Ordem e numeração do documento da CESOP (1 a 13); todos obrigatórios
  assert.deepStrictEqual(JSON.parse(JSON.stringify(secoes.map((c) => c.chave))), ['etpNecessidade', 'etpRequisitos', 'etpLevantamentoMercado',
    'etpSolucao', 'etpQuantidades', 'etpEstimativaValor', 'etpParcelamento', 'etpCorrelatas', 'etpPrevisaoPca', 'etpResultados',
    'etpProvidencias', 'etpImpactosAmbientais', 'etpPosicionamento']);
  assert.ok(secoes.every((c, i) => c.rotulo.startsWith((i + 1) + ') ')), 'numeração 1) a 13)');
  // 9 e 13 têm texto padrão no modelo (PROFISCO / posicionamento): o campo vira complemento opcional
  assert.deepStrictEqual(JSON.parse(JSON.stringify(secoes.filter((c) => !c.obrigatorio).map((c) => c.chave))), ['etpPrevisaoPca', 'etpPosicionamento']);
  assert.strictEqual(secoes[8].rotulo, '9) DEMONSTRATIVO DA PREVISÃO DA CONTRATAÇÃO');
  assert.ok(secoes.every((c) => !/NSA/.test(c.opcoes)), 'sem "Não se aplica": todos obrigatórios');
  // Campos complementares dentro das seções
  const sec = (ch) => w.campos.find((c) => c.chave === ch).secao;
  assert.deepStrictEqual([sec('valorEstimadoEtp'), sec('registradoPCA'), sec('itemPCA'), sec('contratadaEtice')],
    ['etpEstimativaValor', 'etpPrevisaoPca', 'etpPrevisaoPca', 'etpSolucao']);
  assert.ok(!w.campos.some((c) => c.chave === 'quantidadesEstimadas'), 'campo antigo removido pela migração');

  // Dados do DFD já preenchidos (editáveis), com a origem
  assert.strictEqual(txt(w.valores.etpNecessidade), 'Necessidade vinda do DFD');
  assert.strictEqual(txt(w.valores.etpQuantidades), '1.000 UST', 'milhar e sigla da unidade');
  assert.strictEqual(w.automaticos.etpNecessidade, 'Preenchido a partir de: Elaborar DFD');
  assert.ok(!w.valores.valorEstimadoEtp && !w.automaticos.valorEstimadoEtp, 'sem cotações ainda, sem valor');
  assert.deepStrictEqual(w.sugestoes, {});

  // Pesquisa adiantada: valor estimado = média das cotações (também na contratação direta com a ETICE)
  env.ok('salvarCotacao', p.id, { item: 'UST', quantidade: 10, fornecedor: 'Empresa A', valorUnitario: 100, fonte: 'Marketplace' });
  env.ok('salvarCotacao', p.id, { item: 'UST', quantidade: 10, fornecedor: 'Empresa B', valorUnitario: 200, fonte: 'Painel de Preços / Compras.gov' });
  env.ok('salvarCampos', t.id, { contratadaEtice: 'NAO' });
  w = env.ok('abrirTarefa', t.id);
  assert.strictEqual(Number(w.valores.valorEstimadoEtp), 1500);
  assert.match(w.automaticos.valorEstimadoEtp, /Média da pesquisa de preços \(2 cotação/);
  assert.match(txt(w.valores.etpEstimativaValor), /média aritmética/);
  assert.ok(txt(w.valores.etpEstimativaValor).replace(/\u00a0/g, ' ').includes('UST: 2 cotação(ões); valor unitário médio de R$ 150,00 × 10 = R$ 1.500,00'), txt(w.valores.etpEstimativaValor));
  assert.strictEqual(env.ok('detalharProcesso', p.id).processo.valorEstimado, 1500, 'valor do ETP no processo');
  env.ok('salvarCotacao', p.id, { item: 'UST', quantidade: 10, fornecedor: 'ETICE', valorUnitario: 120 });
  env.ok('salvarCampos', t.id, { contratadaEtice: 'SIM' });
  assert.strictEqual(Number(env.ok('abrirTarefa', t.id).valores.valorEstimadoEtp), 1400, 'ETICE: também a média (100, 200, 120)');
  // Valor alterado pelo usuário é mantido; se a origem mudar depois, aparece a sugestão para atualizar
  env.ok('salvarCampos', t.id, { valorEstimadoEtp: '2.000,00' });
  w = env.ok('abrirTarefa', t.id);
  assert.strictEqual(Number(w.valores.valorEstimadoEtp), 2000);
  assert.ok(!w.sugestoes.valorEstimadoEtp && !w.automaticos.valorEstimadoEtp);
  const d = env.ok('salvarCotacao', p.id, { item: 'UST', quantidade: 10, fornecedor: 'Empresa D', valorUnitario: 160 });
  w = env.ok('abrirTarefa', t.id);
  assert.strictEqual(Number(w.valores.valorEstimadoEtp), 2000);
  assert.strictEqual(w.sugestoes.valorEstimadoEtp.valor, 1450);
  assert.ok(w.sugestoes.valorEstimadoEtp.mudou && /dado de origem mudou/.test(w.sugestoes.valorEstimadoEtp.origem));
  // Usou a sugestão: volta a acompanhar a pesquisa de preços
  env.ok('salvarCampos', t.id, { valorEstimadoEtp: 1450 });
  env.ok('removerCotacao', d.id);
  assert.strictEqual(Number(env.ok('abrirTarefa', t.id).valores.valorEstimadoEtp), 1400);

  // Sem "Não se aplica": a marcação é ignorada e o texto continua obrigatório
  env.ok('salvarCampos', t.id, { etpImpactosAmbientais_nsa: true });
  let det = env.ok('detalharProcesso', p.id);
  assert.strictEqual(det.variaveis.etpImpactosAmbientais_nsa, undefined);
  const pend = env.ok('abrirTarefa', t.id).pendencias.join(' | ');
  assert.match(pend, /Preencha a seção "12\) DESCRIÇÃO DE POSSÍVEIS IMPACTOS/);
  assert.match(pend, /Preencha a seção "2\) DESCRIÇÃO DOS REQUISITOS/);
  assert.ok(!/1\) DESCRIÇÃO DA NECESSIDADE/.test(pend), 'necessidade veio do DFD');

  // Preenche tudo e gera o documento
  env.ok('salvarCampos', t.id, camposEtp({ contratadaEtice: 'NAO', valorEstimadoEtp: '1.500,00' }));
  assert.strictEqual(env.ok('detalharProcesso', p.id).processo.valorEstimado, 1500, 'valor do ETP no processo');
  env.ok('marcarChecklist', t.id, env.ok('abrirTarefa', t.id).checklist[0].id, true);
  const doc = env.ok('gerarDocumento', p.id, 'ETP', t.id);
  const texto = env.estado.docs[doc.fileId].texto;
  ['ESTUDO TÉCNICO PRELIMINAR', '1) DESCRIÇÃO DA NECESSIDADE DA CONTRATAÇÃO', '13) POSICIONAMENTO CONCLUSIVO',
    'Valor estimado da contratação (R$): R$', 'Registrado no PCA (Plano de Contratações Anual)?: Sim',
    'Serviço de TI sem impacto ambiental relevante', 'R$', 'Daniel Boyadijan', 'Thiago Barcelos dos Santos', 'Secretário Executivo de Planejamento e Gestão Interna',
    'SUITE nº 777/2026'].forEach((trecho) => assert.ok(texto.includes(trecho), 'documento deveria conter: ' + trecho));
  assert.ok(texto.indexOf('1) DESCRIÇÃO') < texto.indexOf('2) DESCRIÇÃO DOS REQUISITOS'), 'ordem dos itens');
  assert.ok(texto.indexOf('6) ESTIMATIVA DO VALOR') < texto.indexOf('Valor estimado da contratação (R$):') &&
    texto.indexOf('Valor estimado da contratação (R$):') < texto.indexOf('7) JUSTIFICATIVAS'), 'valor dentro do item 6');
  assert.ok(!texto.includes('Informações complementares'), 'campos complementares ficam dentro das seções');

  // Assinaturas no SUITE (não travam a etapa; cobradas na instrução)
  assert.deepStrictEqual(env.ok('abrirTarefa', t.id).pendencias, []);
  assert.match(env.falha('alterarStatusDocumento', doc.id, 'FINAL'), /assinado no SUITE/);
  env.ok('enviarParaAssinatura', doc.id);
  det = env.ok('detalharProcesso', p.id);
  const d2 = det.documentos.find((d) => d.id === doc.id);
  assert.strictEqual(d2.status, 'EM_ASSINATURA');
  assert.ok(d2.pdfUrl, 'PDF gerado para o SUITE');
  const ass = det.assinaturas.filter((a) => a.documentoId === doc.id);
  assert.deepStrictEqual(ass.map((a) => a.signatario), ['Daniel Boyadijan', 'Thiago Barcelos dos Santos', 'Guilherme França Moraes']);
  env.ok('registrarAssinatura', ass[0].id, '2026-11-13');
  env.ok('registrarAssinatura', ass[1].id, '2026-11-13');
  assert.strictEqual(env.ok('detalharProcesso', p.id).documentos.find((d) => d.id === doc.id).status, 'EM_ASSINATURA');
  env.ok('registrarAssinatura', ass[2].id, '2026-11-13');
  assert.strictEqual(env.ok('detalharProcesso', p.id).documentos.find((d) => d.id === doc.id).status, 'FINAL');
  env.ok('concluirTarefa', t.id, '');
  assert.strictEqual(env.ok('detalharProcesso', p.id).documentos.filter((d) => d.tipoCodigo === 'ETP').length, 1, 'já assinado: não gera outro');
  assert.deepStrictEqual(ativas(env, p.id), ['COD_ITEM', 'NATUREZA', 'PESQUISA_PRECO']);
});

teste('Documentos: timbre (cabeçalho), modelo com marcadores e PDF assinado anexado', () => {
  const env = carregar();
  env.ctx.setup();
  const p = env.ok('criarProcesso', { titulo: 'Doc', objeto: 'Objeto' });
  env.novaExecucao();
  env.ctx.Variaveis.definir(p.id, 'descricaoNecessidade', 'Linha 1\nLinha 2', 'DFD');
  env.ctx.Variaveis.definir(p.id, 'valorEstimadoEtp', '1234.5', 'ETP');

  // Timbre: cabeçalho do documento de referência é mantido e o corpo é substituído
  const timbre = env.estado.criarDoc('Doc SGS', ['conteúdo antigo'], ['GOVERNO DO ESTADO DO CEARÁ']);
  env.ctx.APP.MODELO_TIMBRADO_ID = timbre.getId();
  const d1 = env.ok('gerarDocumento', p.id, 'DFD', '');
  const g1 = env.estado.docs[d1.fileId];
  assert.strictEqual(g1.cabecalho.lista[0].texto, 'GOVERNO DO ESTADO DO CEARÁ');
  assert.ok(!g1.texto.includes('conteúdo antigo'));
  assert.ok(g1.texto.startsWith('DFD - DOCUMENTO DE FORMALIZAÇÃO DA DEMANDA'));

  // Modelo com marcadores: várias linhas viram parágrafos; "R$" preservado
  const modelo = env.estado.criarDoc('Modelo', ['Necessidade:', '{{descricaoNecessidade}}', 'Valor: {{valorEstimadoEtp}} — {{numero}}']);
  env.novaExecucao();
  env.ctx.repo('cfg_DocumentosTipo').atualizar('JUSTIFICATIVA_DIRETA', { modeloId: modelo.getId() });
  env.ctx.ConfigService.limparCache();
  const d2 = env.ok('gerarDocumento', p.id, 'JUSTIFICATIVA_DIRETA', '');
  const linhas = env.estado.docs[d2.fileId].paragrafos.map((x) => x.texto);
  assert.deepStrictEqual(linhas.slice(0, 3), ['Necessidade:', 'Linha 1', 'Linha 2']);
  assert.match(linhas[3], /^Valor: R\$\s?1\.234,50 — CESOP-\d{4}-001$/);

  // PDF assinado anexado = FINAL (dispensa o controle de assinaturas)
  const d3 = env.ok('anexarDocumento', p.id, 'ETP', '', arquivo('ETP assinado.pdf'));
  assert.strictEqual(d3.status, 'FINAL');
});

teste('Migração da configuração: aplicada uma vez, sem duplicar', () => {
  const env = carregar();
  env.ctx.setup();
  assert.strictEqual(env.estado.props.CFG_VERSAO, '21');
  const ss = Object.values(env.estado.planilhas)[0];
  const linhas = (n) => ss.getSheetByName(n).getLastRow();
  const antes = ['cfg_Campos', 'cfg_Assinaturas', 'cfg_DocumentosTipo'].map(linhas);
  // Simula uma instalação antiga (versão 1) que roda o setup de novo
  delete env.estado.props.CFG_VERSAO;
  env.novaExecucao();
  env.ctx.setup();
  assert.deepStrictEqual(['cfg_Campos', 'cfg_Assinaturas', 'cfg_DocumentosTipo'].map(linhas), antes);
  env.novaExecucao();
  env.ctx.setup();
  assert.deepStrictEqual(['cfg_Campos', 'cfg_Assinaturas', 'cfg_DocumentosTipo'].map(linhas), antes);
});

teste('Administração: aplica atualizações pendentes pela tela (sem executar o setup)', () => {
  const env = carregar();
  env.ctx.setup();
  // Simula uma planilha que ficou na versão 2 (checklist antigo do DFD)
  env.estado.props.CFG_VERSAO = '2';
  env.novaExecucao();
  env.ctx.repo('cfg_ChecklistItens').inserir({ id: 'X', fluxoId: 'CONTRATACAO', etapaCodigo: 'DFD', descricao: 'Item antigo', obrigatorio: true, ordem: 99 });
  env.ctx.ConfigService.limparCache();
  let ctx = env.ok('contexto');
  assert.deepStrictEqual(ctx.configuracao.pendentes.map((m) => m.versao), [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21]);
  const log = env.ok('atualizarConfiguracao');
  assert.ok(log.some((l) => /Migração 3 aplicada/.test(l)), log.join('\n'));
  ctx = env.ok('contexto');
  assert.strictEqual(ctx.configuracao.versao, 21);
  assert.deepStrictEqual(ctx.configuracao.pendentes, []);
  const p = env.ok('criarProcesso', { titulo: 'T', objeto: 'O' });
  concluirSimples(env, p.id, 'ABRIR_SUITE', { numeroSuite: '1', dataAberturaSuite: '2026-11-10', naturezaObjeto: 'Serviço' });
  const w = env.ok('abrirTarefa', tarefaAberta(env, p.id, 'DFD').id);
  assert.deepStrictEqual(w.checklist.map((i) => i.descricao), ['Documento assinado pelo Secretário da unidade demandante']);
  assert.deepStrictEqual(w.campos.filter((c) => c.linha === 'DFD_QTD').map((c) => c.chave), ['quantidadeDFD', 'unidadeMedidaDFD']);
  // Outros papéis não podem
  env.ok('salvarUsuario', { email: 'ana@orgao.gov.br', nome: 'Ana', papel: 'ANALISTA' });
  env.comoUsuario('ana@orgao.gov.br');
  assert.match(env.falha('atualizarConfiguracao'), /permissão/);
  assert.strictEqual(env.ok('contexto').configuracao, null);
});

teste('Encaminhar à CECOC: contratação direta encerra; pregão segue para análise e parecer', () => {
  const env = carregar();
  env.ctx.setup();
  env.novaExecucao();
  const prox = (vars) => JSON.parse(JSON.stringify(env.ctx.Workflow.proximas('CONTRATACAO', 'ENVIO_CECOC', vars).map((x) => x.codigo)));
  assert.deepStrictEqual(prox({ contratadaEtice: 'SIM' }), ['FIM']);
  assert.deepStrictEqual(prox({ contratadaEtice: 'NAO' }), ['ANALISE_PROPOSTA']);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(env.ctx.Workflow.proximas('CONTRATACAO', 'INSTRUCAO', {}).map((x) => x.codigo))), ['ENVIO_CECOC']);

  // Contratação direta: processo chega ao encaminhamento e, com o retorno, é encerrado
  const p = env.ok('criarProcesso', { titulo: 'Direta', objeto: 'ETICE' });
  env.novaExecucao();
  env.ctx.Variaveis.definir(p.id, 'contratadaEtice', 'SIM', 'ETP');
  env.ctx.Workflow._ativar(env.ctx.repo('Processos').obter(p.id), 'ENVIO_CECOC', '');
  env.novaExecucao();
  const t = tarefaAberta(env, p.id, 'ENVIO_CECOC');
  // Sem documento a anexar: basta confirmar o encaminhamento pelo SUITE
  const wc = env.ok('abrirTarefa', t.id);
  assert.deepStrictEqual(wc.blocos, ['C']);
  assert.deepStrictEqual(wc.pendencias, ['Marque o item do checklist: Processo encaminhado à CECOC pelo SUITE']);
  assert.match(env.falha('concluirTarefa', t.id, ''), /encaminhado à CECOC pelo SUITE/);
  env.ok('marcarChecklist', t.id, wc.checklist[0].id, true);
  env.ok('concluirTarefa', t.id, '');
  const det = env.ok('detalharProcesso', p.id);
  assert.strictEqual(det.processo.status, 'CONCLUIDO');
  assert.ok(!det.tarefas.some((x) => x.etapaCodigo === 'ANALISE_PROPOSTA'), 'sem análise na contratação direta');
});

teste('Mapa comparativo: planilha, itens padronizados, descarte com motivo e contratação direta', () => {
  const env = carregar();
  env.ctx.setup();
  const p = env.ok('criarProcesso', { titulo: 'Mapa', objeto: 'Licenças' });
  const cot = (f, v, extra) => env.ok('salvarCotacao', p.id, Object.assign({ item: 'Licença Office', unidade: 'Licença', quantidade: 100, fornecedor: f, fonte: 'Marketplace', valorUnitario: v }, extra || {}));
  const a = cot('Empresa A', 100);
  // Mesmo item com outra grafia: agrupado; unidade e quantidade herdadas quando não informadas
  const b = env.ok('salvarCotacao', p.id, { item: '  licença   office ', fornecedor: 'Empresa B', valorUnitario: 110, quantidade: '' });
  assert.strictEqual(b.item, 'Licença Office');
  assert.strictEqual(b.unidade, 'Licença');
  assert.strictEqual(b.quantidade, 100);
  // Unidade ou quantidade diferentes para o mesmo item: recusado
  assert.match(env.falha('salvarCotacao', p.id, { item: 'Licença Office', unidade: 'Mês', quantidade: 100, valorUnitario: 1 }), /mesma unidade/);
  assert.match(env.falha('salvarCotacao', p.id, { item: 'Licença Office', unidade: 'Licença', quantidade: 50, valorUnitario: 1 }), /mesma quantidade/);
  const c = cot('Empresa C', 300);
  cot('Suporte', 50, { item: 'Suporte técnico', unidade: 'Mês', quantidade: 12 });

  let m = env.ok('calcularMapa', p.id, 'MEDIA');
  const lic = m.itens.find((i) => i.item === 'Licença Office');
  assert.strictEqual(lic.n, 3);
  assert.ok(lic.cotacoes.find((x) => x.id === c.id).destoante, '300 destoa da mediana 110');
  // Descartar exige motivo; descartado sai do cálculo
  assert.match(env.falha('considerarCotacao', c.id, false, ''), /motivo/);
  env.ok('considerarCotacao', c.id, false, 'Preço fora da realidade de mercado');
  m = env.ok('calcularMapa', p.id, 'MEDIA');
  assert.strictEqual(m.itens.find((i) => i.item === 'Licença Office').media, 105);
  assert.strictEqual(m.total, 105 * 100 + 50 * 12);
  assert.ok(env.ok('historicoProcesso', p.id).some((h) => h.acao === 'COTACAO_DESCARTADA' && /fora da realidade/.test(h.detalhe)));

  // Planilha gerada com as abas Mapa e Cotações
  const doc = env.ok('gerarMapa', p.id, 'MEDIA', '');
  assert.strictEqual(doc.mimeType, 'application/vnd.google-apps.spreadsheet');
  const ss = env.estado.planilhas[doc.fileId];
  assert.deepStrictEqual(ss.getSheets().map((x) => x.nome), ['Mapa', 'Cotações']);
  const mapaTxt = ss.getSheetByName('Mapa').dados.map((l) => (l || []).join('|')).join('\n');
  assert.ok(mapaTxt.includes('VALOR TOTAL ESTIMADO|||||||||||11100'), mapaTxt);
  assert.ok(mapaTxt.includes('Empresa C (Marketplace)'));
  const cotTxt = ss.getSheetByName('Cotações').dados.map((l) => (l || []).join('|')).join('\n');
  assert.ok(cotTxt.includes('Empresa C') && cotTxt.includes('Não|Sim|Preço fora da realidade de mercado'), cotTxt);
  assert.strictEqual(env.ok('detalharProcesso', p.id).processo.valorEstimado, 11100, 'pregão: valor do processo = mapa');
  // Assinatura: o PDF é gerado também a partir da planilha
  env.ok('enviarParaAssinatura', doc.id);
  assert.ok(env.ok('detalharProcesso', p.id).documentos.find((d) => d.id === doc.id).pdfUrl);

  // Contratação direta (ETICE): o valor do processo também é o do mapa (média)
  env.novaExecucao();
  env.ctx.Variaveis.definir(p.id, 'contratadaEtice', 'SIM', 'ETP');
  env.ctx.repo('Processos').atualizar(p.id, { valorEstimado: 9999 });
  env.novaExecucao();
  env.ok('considerarCotacao', c.id, true, '');
  env.ok('gerarMapa', p.id, 'MEDIA', '');
  const det = env.ok('detalharProcesso', p.id);
  assert.strictEqual(Number(det.variaveis.valorMapa), (100 + 110 + 300) / 3 * 100 + 600);
  assert.strictEqual(det.processo.valorEstimado, Number(det.variaveis.valorMapa));
  void a; void b;
});

teste('Ajustes do PO: etapa 1 automática, acesso ao Drive, sugestões e textos com "="', () => {
  const env = carregar();
  env.ctx.setup();
  // Item 4: NUP + data na criação => etapa 1 concluída automaticamente
  const p = env.ok('criarProcesso', { titulo: 'Auto', objeto: 'O', numeroSuite: '123/2026', dataAberturaSuite: '2026-11-20', naturezaObjeto: 'Serviço' });
  assert.deepStrictEqual(ativas(env, p.id), ['DFD']);
  assert.ok(env.ok('detalharProcesso', p.id).tarefas.find((t) => t.etapaCodigo === 'ABRIR_SUITE').observacao.includes('automaticamente'));
  const p2 = env.ok('criarProcesso', { titulo: 'Sem data', objeto: 'O', numeroSuite: '124/2026' });
  assert.deepStrictEqual(ativas(env, p2.id), ['ABRIR_SUITE'], 'só o NUP: etapa 1 continua aberta');
  // Item 5: DFD sem data pretendida
  assert.ok(!env.ok('abrirTarefa', tarefaAberta(env, p.id, 'DFD').id).campos.some((c) => c.chave === 'previsaoInicio'));

  // Item 3: acesso às pastas dos processos (não à raiz)
  const pasta = (proc) => env.estado.pastas[env.ok('detalharProcesso', proc.id).processo.pastaId];
  assert.ok(pasta(p).editores.has('admin@orgao.gov.br'), 'usuários ativos recebem acesso à pasta do novo processo');
  const u = env.ok('salvarUsuario', { email: 'nova@orgao.gov.br', nome: 'Nova', papel: 'ANALISTA' });
  assert.strictEqual(u.acessoDrive.ok, 2, 'novo usuário recebe acesso às pastas dos 2 processos');
  assert.ok(pasta(p).editores.has('nova@orgao.gov.br') && pasta(p2).editores.has('nova@orgao.gov.br'));
  const raiz = env.estado.pastas[env.estado.props.ROOT_FOLDER_ID];
  assert.ok(!raiz.editores || !raiz.editores.has('nova@orgao.gov.br'), 'a pasta raiz (com o banco de dados) não é compartilhada');
  env.ok('salvarUsuario', { email: 'nova@orgao.gov.br', nome: 'Nova', papel: 'ANALISTA', ativo: false });
  assert.ok(!pasta(p).editores.has('nova@orgao.gov.br'), 'usuário desativado perde o acesso');
  assert.strictEqual(env.ok('concederAcessoDrive').falhas.length, 0);

  // Item 1: marcador antigo "=VALOR_SOLUCAO" (virava fórmula) e célula com erro não geram "R$ NaN"
  env.novaExecucao();
  const S = env.ctx;
  const campos = [{ chave: 'v', tipo: 'moeda', valorPadrao: '#NAME?' }, { chave: 'w', tipo: 'moeda', valorPadrao: '=VALOR_SOLUCAO' },
    { chave: 'x', tipo: 'moeda', valorPadrao: 'texto' }];
  const sug = JSON.parse(JSON.stringify(S.Campos.sugestoes(S.repo('Processos').obter(p.id), campos, {})));
  assert.deepStrictEqual(sug, {}, 'sem dados: nenhuma sugestão inválida');
  const etp = S.ConfigService.campos('CONTRATACAO', 'ETP').find((c) => c.chave === 'valorEstimadoEtp');
  assert.strictEqual(etp.valorPadrao, '[AUTO][VALOR_SOLUCAO]', 'gravado sem "=" (lido de volta da planilha)');

  // Gravação de texto começando com "=" não vira fórmula
  env.ok('salvarCotacao', p.id, { item: '=SOMA(A1)', fornecedor: '=x', valorUnitario: 1 });
  env.novaExecucao();
  assert.ok(env.ok('calcularMapa', p.id).itens.some((i) => i.item === '=SOMA(A1)'));
});

teste('Ajustes do PO 12–14: assinar no SUITE em um passo, mapa automático, justificativa e modalidade', () => {
  const env = carregar();
  env.ctx.setup();
  const p = ateParalelo(env, 'PO 12-14');

  // 12) Justificativa (na etapa da natureza): texto único com modelo sugerido; "Assinar no SUITE" gera e registra
  const tj = tarefaAberta(env, p.id, 'NATUREZA');
  env.ok('salvarCampos', tj.id, { naturezaContinua: 'SIM' });
  const wj = env.ok('abrirTarefa', tj.id);
  assert.match(txt(wj.valores.impactoAusencia), /^a ausência dos serviços objeto desta contratação poderia comprometer/);
  assert.strictEqual(wj.automaticos.vantagemPlurianual, 'Valor padrão');
  env.ok('salvarCampos', tj.id, { fundamentacaoContinuidade: 'Situação atual. Jurisprudência X.', itemJustificativa: 'XXIII. Serviço de manutenção preventiva e corretiva em solução de TI' });
  const docJ = env.ok('assinarNoSuite', p.id, 'JUSTIFICATIVA', tj.id, '2026-11-25', []);
  assert.strictEqual(docJ.status, 'FINAL', 'gerado e assinado em um passo');
  assert.ok(env.estado.docs[docJ.fileId].texto.includes('Jurisprudência X.'));
  env.ok('concluirTarefa', tj.id, '');

  // Documento desatualizado: dados mudam depois de gerar => gerado novamente ao assinar
  concluirSimples(env, p.id, 'COD_ITEM', { itensCatalogo: [{ codigo: '123', referencia: 'Serviço' }] });
  env.ok('salvarCotacao', p.id, { item: 'UST', unidade: 'UST', quantidade: 10, fornecedor: 'A', valorUnitario: 100 });
  env.ok('salvarCotacao', p.id, { item: 'UST', unidade: 'UST', quantidade: 10, fornecedor: 'B', valorUnitario: 120 });
  env.ok('salvarCotacao', p.id, { item: 'UST', unidade: 'UST', quantidade: 10, fornecedor: 'C', valorUnitario: 110 });
  concluirSimples(env, p.id, 'PESQUISA_PRECO');

  // 13) Mapa: sem gerar nada antes — "Assinar no SUITE" gera a planilha; só o Thiago assina
  const tm = tarefaAberta(env, p.id, 'MAPA_PRECOS');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(env.ok('contexto').assinaturasPorTipo.MAPA_PRECOS.map((a) => a.signatario))), ['Thiago Barcelos dos Santos']);
  const m1 = env.ok('gerarMapa', p.id, 'MEDIA', tm.id); // prévia
  env.novaExecucao();
  assert.strictEqual(env.ok('abrirTarefa', tm.id).documentoDesatualizado, false);
  const cot = env.ok('calcularMapa', p.id, 'MEDIA').itens[0].cotacoes.find((c) => c.fornecedor === 'B');
  env.ok('considerarCotacao', cot.id, false, 'Acima da média');
  assert.strictEqual(env.ok('abrirTarefa', tm.id).documentoDesatualizado, true, 'cotação mudou depois da prévia');
  const m2 = env.ok('assinarNoSuite', p.id, 'MAPA_PRECOS', tm.id, '2026-11-25', []);
  assert.notStrictEqual(m2.id, m1.id, 'planilha gerada novamente');
  assert.strictEqual(m2.status, 'FINAL');
  assert.strictEqual(m2.versao, 2);
  // Com o descarte, restaram 2 cotações: a justificativa passa a ser exigida no próprio Mapa
  assert.match(env.falha('concluirTarefa', tm.id, ''), /Justificativa para menos de 3 cotações" \(itens: UST — 2\)/);
  env.ok('salvarCampos', tm.id, { justificativaMenos3Cotacoes: 'Proposta B descartada por estar acima da média.' });
  env.ok('concluirTarefa', tm.id, '');

  // 14) Modalidade: vários parâmetros
  const tmod = tarefaAberta(env, p.id, 'MODALIDADE');
  const campo = env.ok('abrirTarefa', tmod.id).campos.find((c) => c.chave === 'modalidadePesquisa');
  assert.strictEqual(campo.tipo, 'multipla');
  const ops = campo.opcoes.split(';');
  env.ok('salvarCampos', tmod.id, { modalidadePesquisa: [ops[0], ops[1], ops[3]] });
  assert.strictEqual(env.ok('detalharProcesso', p.id).variaveis.modalidadePesquisa, [ops[0], ops[1], ops[3]].join('; '));
  // Assinatura parcial: registra só um dos signatários (Daniel); documento continua em assinatura
  const parcial = env.ok('assinarNoSuite', p.id, 'MODALIDADE_PESQUISA', tmod.id, '2026-11-25', [1]);
  assert.strictEqual(parcial.status, 'FINAL', 'Modalidade só tem o Daniel como signatário');
  env.ok('concluirTarefa', tmod.id, '');
  assert.deepStrictEqual(ativas(env, p.id), ['TR']);
});

teste('Ajustes do PO (migração 10): DFD preenchido, adiantar etapas, tabelas, assinatura no anexo e geração ao concluir', () => {
  const env = carregar();
  env.ctx.setup();
  // 1) DFD recebe o setor demandante e o objeto do "Novo processo" (editáveis)
  const p = env.ok('criarProcesso', { titulo: 'PO 10', objeto: 'Licenças de escritório', setorDemandante: 'SEPLAG',
    numeroSuite: '55/2026', dataAberturaSuite: '2026-11-20', naturezaObjeto: 'Serviço' });
  let v = env.ok('detalharProcesso', p.id).variaveis;
  assert.strictEqual(v.unidadeDemandante, 'SEPLAG');
  assert.ok(!txt(v.descricaoNecessidade || ''), 'a necessidade não vem mais do objeto');
  const dfd = tarefaAberta(env, p.id, 'DFD');
  env.ok('salvarCampos', dfd.id, { unidadeDemandante: 'SEPLAG/COTIC' });
  assert.strictEqual(env.ok('detalharProcesso', p.id).variaveis.unidadeDemandante, 'SEPLAG/COTIC');

  // Processo antigo (DFD aberto antes da atualização, campos vazios): preenchido ao abrir a etapa
  env.novaExecucao();
  env.ctx.repo('Variaveis').filtrar((x) => x.processoId === p.id && /^(auto\.)?unidadeDemandante$/.test(x.chave))
    .forEach((x) => env.ctx.repo('Variaveis').remover(x.id));
  env.ctx.Db.gravar();
  assert.strictEqual(env.ok('abrirTarefa', dfd.id).valores.unidadeDemandante, 'SEPLAG');
  env.ok('salvarCampos', dfd.id, { unidadeDemandante: 'SEPLAG/COTIC' });

  // Adiantar: etapa futura aberta, dados gravados e a etapa começa pronta
  const tr = env.ok('abrirEtapa', p.id, 'TR');
  assert.ok(tr.antecipada && !tr.ativa);
  assert.ok(tr.campos.some((c) => c.chave === 'trRiscos' && c.tipo === 'tabela'));
  assert.deepStrictEqual(tr.checklist, [], 'checklist do TR removido (campos já são obrigatórios)');
  env.ok('salvarCamposEtapa', p.id, 'TR', camposTr({ trExecucao: 'Execução adiantada' }));
  const det = env.ok('detalharProcesso', p.id);
  assert.strictEqual(txt(det.variaveis.trExecucao), 'Execução adiantada');
  assert.strictEqual(JSON.parse(det.variaveis.trRiscos)[0].risco, 'Atraso na entrega');
  assert.ok(det.linhaDoTempo.find((e) => e.codigo === 'TR').adiantada);
  assert.match(env.falha('salvarCamposEtapa', p.id, 'PARALELO_1', {}), /não tem dados/);
  // Grupos da aba Dados com o nome dos campos
  const grupoDfd = det.camposPorEtapa.find((g) => g.etapa === 'DFD');
  assert.ok(grupoDfd.itens.some((i) => i.rotulo === 'Unidade demandante' && i.valor === 'SEPLAG/COTIC'));
  assert.ok(!det.camposPorEtapa.some((g) => g.itens.some((i) => /^checklist\./.test(i.chave))));

  // Tabela obrigatória: ao menos uma linha
  env.novaExecucao();
  const S = env.ctx;
  const camposPre = S.ConfigService.campos('CONTRATACAO', 'PRE_RESERVA');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(camposPre.map((c) => c.chave))), ['nupPreReserva', 'tipoPreReserva',
    'contratoAditivo', 'modalidadeLicitacao', 'incisoInexigibilidade', 'valorPreReserva', 'objetoPreReserva', 'ordenadorDespesa', 'regiaoPreReserva', 'dotacoes']);
  camposPre.splice(0, camposPre.length - 1);
  assert.match(S.Campos.pendencias(camposPre, { dotacoes: '[{"codigo":"","fonte":""}]' }).join(), /ao menos uma linha/);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(S.Campos.pendencias(camposPre, { dotacoes: '[{"codigo":"1","fonte":"Tesouro"}]' }))), []);
  assert.strictEqual(S.ConfigService.tipoDocumento('ETICE_CNH').nome, 'Documento com foto do assinante do contrato');

  // Geração ao concluir: se falhar, a etapa é concluída e o aviso volta para a tela
  env.ok('salvarCampos', dfd.id, { descricaoNecessidade: 'Licenças de escritório', grauPrioridade: 'Alta', quantidadeDFD: 10, unidadeMedidaDFD: 'Licença' });
  env.ok('marcarChecklist', dfd.id, env.ok('abrirTarefa', dfd.id).checklist[0].id, true);
  const criar = env.ctx.DocumentApp.create;
  env.ctx.DocumentApp.create = () => { throw new Error('Sem autorização para o Google Docs'); };
  const r = env.ok('concluirTarefa', dfd.id, '');
  env.ctx.DocumentApp.create = criar;
  assert.match(r.aviso, /Sem permissão ou autorização para acessar o Google Drive\/Docs\. .*\(código DRV-01 · [0-9A-F]{6}\)/);
  assert.deepStrictEqual(ativas(env, p.id), ['CONSULTA_ETICE']);

  // Instrução: o DFD sem assinaturas aparece como pendente, com os signatários
  env.novaExecucao();
  let item = env.ctx.Instrucao.verificar(env.ctx.repo('Processos').obter(p.id)).find((i) => i.codigo === 'DFD');
  assert.ok(item.exigido && !item.ok && item.assinatura);
  assert.strictEqual(item.signatarios, 'Guilherme França Moraes');

  // PDF anexado com assinatura parcial: fica em assinatura até registrar os demais
  const anexo = env.ok('anexarDocumento', p.id, 'DFD', '', arquivo('DFD assinado.pdf'), { data: '2026-11-26', ordens: [] });
  assert.strictEqual(anexo.status, 'EM_ASSINATURA');
  const pend = env.ok('detalharProcesso', p.id).assinaturas.filter((a) => a.documentoId === anexo.id);
  assert.deepStrictEqual(pend.map((a) => a.status), ['PENDENTE']);
  env.ok('registrarAssinatura', pend[0].id, '2026-11-27');
  assert.strictEqual(env.ok('detalharProcesso', p.id).documentos.find((d) => d.id === anexo.id).status, 'FINAL');
  const etp = env.ok('anexarDocumento', p.id, 'ETP', '', arquivo('ETP.pdf'), { data: '2026-11-26', ordens: [1, 2, 3] });
  assert.strictEqual(etp.status, 'FINAL', 'todos marcados: FINAL');
  env.novaExecucao();
  item = env.ctx.Instrucao.verificar(env.ctx.repo('Processos').obter(p.id)).find((i) => i.codigo === 'DFD');
  assert.ok(item.ok);

  // TR gerado com seções, anexos e a tabela de riscos
  const docTr = env.ok('gerarDocumento', p.id, 'TR', '');
  const texto = env.estado.docs[docTr.fileId].texto;
  ['6.2 a 6.4) Condições de execução', 'Execução adiantada', '8.1) Recebimento do serviço', 'ANEXO II – LEVANTAMENTO E ANÁLISE DE RISCOS',
    'Grupo | Risco | Probabilidade', 'Solução de TI | Atraso na entrega | Média | Alto'].forEach((t) =>
    assert.ok(texto.includes(t), 'TR deveria conter: ' + t + '\n' + texto));

  // Diagnóstico da geração de documentos (Administração)
  const passos = env.ok('testarGeracaoDocumento');
  assert.ok(passos.length >= 4 && passos.every((x) => x.ok), JSON.stringify(passos));
});

teste('Preenchimento automático (migração 11): TR e modalidade, BID acima de US$ 750 mil, Portaria 94 e código antigo', () => {
  const env = carregar();
  env.ctx.setup();
  const p = ateParalelo(env, 'M11');
  const nat = tarefaAberta(env, p.id, 'NATUREZA');
  env.ok('salvarCampos', nat.id, { naturezaContinua: 'SIM', fundamentacaoContinuidade: 'Necessidade permanente.', itemJustificativa: 'XXIII. Serviço de manutenção preventiva e corretiva em solução de TI' });
  env.ok('concluirTarefa', nat.id, '');

  // Modalidade (adiantada): parâmetros marcados conforme as fontes das cotações
  [['A', 100, 'Painel de Preços / Compras.gov'], ['B', 110, 'Contrato equivalente'], ['C', 120, 'Fornecedor (cotação direta)'], ['D', 115, 'Outra']]
    .forEach(([f, v, fonte]) => env.ok('salvarCotacao', p.id, { item: 'UST', unidade: 'UST', quantidade: 10, fornecedor: f, valorUnitario: v, fonte }));
  const wm = env.ok('abrirEtapa', p.id, 'MODALIDADE');
  assert.deepStrictEqual(wm.valores.modalidadePesquisa.split('; ').map((o) => o.split(' ')[0]), ['I', 'II', 'IV']);
  assert.match(wm.automaticos.modalidadePesquisa, /Fontes das 4 cotação/);
  // Só ver uma etapa futura (valores automáticos) não a marca como adiantada
  assert.ok(!env.ok('detalharProcesso', p.id).linhaDoTempo.find((e) => e.codigo === 'MODALIDADE').adiantada);

  // TR (adiantado): textos sugeridos já preenchidos; campos que herdam do ETP (campos de teste, o TR atual remete ao ETP)
  ['trNecessidade', 'trSolucao'].forEach((k, i) => env.ctx.repo('cfg_Campos').inserir({ id: 'CONTRATACAO.TR.T' + i, fluxoId: 'CONTRATACAO',
    etapaCodigo: 'TR', chave: k, rotulo: k, tipo: 'secaoLei', obrigatorio: false, ordem: 590 + i, opcoes: '', ajuda: '', linha: '', secao: '',
    condicao: '', valorPadrao: '[AUTO]{{' + (i ? 'etpSolucao' : 'etpNecessidade') + '}}' }));
  env.ctx.Db.gravar();
  env.ctx.ConfigService.limparCache();
  env.novaExecucao();
  const wt = env.ok('abrirEtapa', p.id, 'TR');
  assert.strictEqual(txt(wt.valores.trNecessidade), 'Necessidade');
  assert.strictEqual(txt(wt.valores.trSolucao), 'Solução');
  assert.match(txt(wt.valores.trRecebimento), /^8\.1\.1\. Os serviços serão recebidos PROVISORIAMENTE/);
  assert.strictEqual(wt.automaticos.trSolucao, 'Preenchido a partir de: Elaborar ETP');
  // Alterado pelo usuário: mantido; o ETP muda depois => sugestão "o dado de origem mudou"
  env.ok('salvarCamposEtapa', p.id, 'TR', { trSolucao: 'Solução detalhada no TR' });
  env.novaExecucao();
  env.ctx.Variaveis.definir(p.id, 'etpSolucao', 'Solução revisada', 'ETP');
  env.ctx.Variaveis.definir(p.id, 'etpNecessidade', 'Necessidade revisada', 'ETP');
  const wt2 = env.ok('abrirEtapa', p.id, 'TR');
  assert.strictEqual(txt(wt2.valores.trSolucao), 'Solução detalhada no TR');
  assert.strictEqual(txt(wt2.sugestoes.trSolucao.valor), 'Solução revisada');
  assert.ok(wt2.sugestoes.trSolucao.mudou);
  assert.strictEqual(txt(wt2.valores.trNecessidade), 'Necessidade revisada', 'não alterado pelo usuário: acompanha o ETP');
  assert.ok(!wt2.sugestoes.trNecessidade);
  // Documento: valores automáticos não entram como marcadores "auto.*"
  env.novaExecucao();
  const dados = env.ctx.DocumentoService.dadosSubstituicao(env.ctx.repo('Processos').obter(p.id));
  assert.ok(!Object.keys(dados).some((k) => /^auto\./.test(k)));

  // Instrução: Portaria 94/2024 (contínuo) e justificativa da contratação direta para BID acima de US$ 750 mil
  env.novaExecucao();
  const S = env.ctx;
  let proc = S.repo('Processos').obter(p.id);
  const item = (cod) => S.Instrucao.verificar(proc).find((i) => i.codigo === cod);
  assert.ok(item('PORTARIA_94').exigido, 'serviço continuado: Portaria 94/2024');
  assert.ok(!item('JUSTIFICATIVA_DIRETA').exigido);
  S.Variaveis.definir(p.id, 'bid', 'SIM', 'BID');
  S.Variaveis.definir(p.id, 'acimaLimiteBid', 'SIM', 'BID');
  env.novaExecucao();
  proc = env.ctx.repo('Processos').obter(p.id);
  assert.ok(env.ctx.Instrucao.verificar(proc).find((i) => i.codigo === 'JUSTIFICATIVA_DIRETA').exigido, 'BID acima de US$ 750 mil');
  assert.match(env.ctx.ConfigService.tipoDocumento('JUSTIFICATIVA_DIRETA').nome, /GN-2349-15/);

  // Fonte das novas linhas de dotação: Tesouro quando não é BID
  env.novaExecucao();
  const cDot = env.ctx.ConfigService.campos('CONTRATACAO', 'DOTACAO')[0];
  assert.deepStrictEqual(JSON.parse(JSON.stringify(env.ctx.Campos.padroesTabela(cDot, {}, { bid: 'NAO' }))), { fonte: 'Tesouro' });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(env.ctx.Campos.padroesTabela(cDot, {}, {}))), {}, 'sem a decisão do BID, sem padrão');

  // Processo antigo: o código do item em texto vira a primeira linha da tabela
  env.novaExecucao();
  env.ctx.Variaveis.definir(p.id, 'codigoItem', '98765', 'COD_ITEM');
  env.ctx.Db.gravar();
  env.estado.props.CFG_VERSAO = '10';
  env.novaExecucao();
  env.ctx.Migracoes.executar();
  assert.deepStrictEqual(JSON.parse(env.ok('detalharProcesso', p.id).variaveis.itensCatalogo), [{ codigo: '98765', referencia: '' }]);
});

teste('Texto com formatação: colado do Word/Docs, gravado limpo e escrito no documento com listas e negrito', () => {
  const env = carregar();
  env.ctx.setup();
  const p = ateParalelo(env, 'Rico');
  const S = env.ctx;
  // Puro → parágrafos; HTML perigoso/atributos removidos; sem texto = vazio
  assert.strictEqual(S.TextoRico.paraHtml('Linha 1\n\nLinha 3'), '<p>Linha 1</p><p><br></p><p>Linha 3</p>');
  assert.strictEqual(S.TextoRico.limpar('<p style="color:red" onclick="x()">Oi<script>alert(1)</script> <b class="a">forte</b></p>'),
    '<p>Oi <strong>forte</strong></p>');
  assert.strictEqual(S.TextoRico.limpar('<p><br></p><p> </p>'), '');
  assert.strictEqual(S.TextoRico.texto('<ol><li>Um</li><li>Dois<ul><li>Sub</li></ul></li></ol><p>Fim</p>'), '1. Um\n2. Dois\n   • Sub\nFim');

  // Salvo pela tela (HTML do editor) e escrito no documento
  const tr = env.ok('abrirEtapa', p.id, 'TR');
  void tr;
  const html = '<p>Os serviços compreendem:</p><ul><li><strong>Sustentação</strong> do sistema;</li><li>Evolução <em>corretiva</em>.</li></ul>' +
    '<ol><li>Primeira fase</li><li>Segunda fase</li></ol><table><tr><th>Perfil</th><th>Qtd</th></tr><tr><td>Analista</td><td>2</td></tr></table>' +
    '<p>Texto <u>final</u><img src=x onerror="alert(1)"></p>';
  env.ok('salvarCamposEtapa', p.id, 'TR', camposTr({ trExecucao: html }));
  const salvo = env.ok('detalharProcesso', p.id).variaveis.trExecucao;
  assert.ok(!/img|onerror/.test(salvo), 'marcas fora da lista são removidas');
  assert.ok(salvo.includes('<ul><li><strong>Sustentação</strong> do sistema;</li>'));
  const doc = env.ok('gerarDocumento', p.id, 'TR', '');
  const pars = env.estado.docs[doc.fileId].paragrafos;
  const li = pars.filter((x) => x.lista);
  assert.deepStrictEqual(li.map((x) => [x.texto, x.glifo]), [['Sustentação do sistema;', 'BULLET'], ['Evolução corretiva.', 'BULLET'],
    ['Primeira fase', 'NUMBER'], ['Segunda fase', 'NUMBER']]);
  assert.deepStrictEqual(li[0].negritos, ['Sustentação']);
  assert.deepStrictEqual(li[1].italicos, ['corretiva']);
  assert.ok(pars.some((x) => x.tabela && x.texto === 'Analista | 2'));
  assert.ok(pars.some((x) => x.texto === 'Texto final' && x.sublinhados && x.sublinhados[0] === 'final'));
  // Em marcadores de modelo e no resumo, vira texto com "•"
  env.novaExecucao();
  const dados = env.ctx.DocumentoService.dadosSubstituicao(env.ctx.repo('Processos').obter(p.id));
  assert.ok(dados.trExecucao.includes('• Sustentação do sistema;\n• Evolução corretiva.\n1. Primeira fase'), dados.trExecucao);
});

teste('Pesquisa de preço por proposta: fornecedor uma vez e o preço de cada item', () => {
  const env = carregar();
  env.ctx.setup();
  const p = env.ok('criarProcesso', { titulo: 'Proposta', objeto: 'Serviços' });
  const forn = { fornecedor: 'Empresa A', cnpj: '00.000.000/0001-00', fonte: 'Fornecedor (cotação direta)', dataCotacao: '2026-12-01', referencia: 'E-mail' };
  const r = env.ok('salvarProposta', p.id, Object.assign({}, forn, { itens: [
    { item: '12345', descricao: 'UST', unidade: 'UST', quantidade: 1000, valorUnitario: '150,00' },
    { item: '67890', descricao: 'Treinamento', unidade: 'Turma', quantidade: 2, valorUnitario: 3000 },
    { item: '99999', unidade: 'Un', quantidade: 1, valorUnitario: '' } // não cotado
  ] }));
  assert.strictEqual(r.length, 2);
  const cot = env.ok('detalharProcesso', p.id) && env.ok('calcularMapa', p.id, 'MEDIA');
  assert.deepStrictEqual(cot.itens.map((i) => [i.item, i.n, i.valorTotalEstimado]), [['12345', 1, 150000], ['67890', 1, 6000]]);
  assert.ok(cot.itens[0].cotacoes[0].cnpj === forn.cnpj && cot.itens[1].cotacoes[0].fornecedor === 'Empresa A');
  // Validações: fornecedor, ao menos um valor; item inválido => nada gravado
  assert.match(env.falha('salvarProposta', p.id, { itens: [{ item: 'X', valorUnitario: 1 }] }), /fornecedor/);
  assert.match(env.falha('salvarProposta', p.id, { fornecedor: 'B', itens: [{ item: 'X', valorUnitario: '' }] }), /ao menos um item/);
  assert.match(env.falha('salvarProposta', p.id, { fornecedor: 'B', itens: [
    { item: '67890', unidade: 'Turma', quantidade: 2, valorUnitario: 2800 }, { item: '12345', unidade: 'UST', quantidade: 500, valorUnitario: 140 }] }), /mesma quantidade/);
  assert.strictEqual(env.ok('calcularMapa', p.id, 'MEDIA').itens[1].n, 1, 'proposta recusada inteira');
});

teste('Templates (migração 13): pasta Templates, ETP/DFD/Mapa com marcadores, condições, itens, extenso e 40% da média', () => {
  const env = carregar();
  env.ctx.setup();
  const S = env.ctx;
  // Valor por extenso e data
  assert.strictEqual(S.Utils.extenso(4189310), 'quatro milhões, cento e oitenta e nove mil, trezentos e dez reais');
  assert.strictEqual(S.Utils.extenso(4000000), 'quatro milhões de reais');
  assert.strictEqual(S.Utils.extenso(1001.5), 'mil e um reais e cinquenta centavos');
  assert.strictEqual(S.Utils.extenso(100), 'cem reais');
  assert.match(S.Utils.dataExtenso(new Date(2026, 9, 19, 12)), /^19 de outubro de 2026$/);

  // Pasta Templates ao lado da planilha; só os arquivos "(sistema)" contam
  const raiz = S.DriveService.raiz();
  const pasta = raiz.createFolder('Templates');
  const colocar = (nome, linhas) => { const d = env.estado.criarDoc(nome, linhas); S.DriveApp.getFileById(d.getId()).moveTo(pasta); return d; };
  colocar('Modelo template ETP', ['ESTE NÃO DEVE SER USADO']);
  colocar('Template ETP (sistema)', [
    'ESTUDO TÉCNICO PRELIMINAR – ETP (Processo n°{{numeroSuite}})',
    '1) DESCRIÇÃO DA NECESSIDADE DA CONTRATAÇÃO',
    '{{etpNecessidade}}',
    { tabela: [['Descrição do Item', 'Unidade', 'Valor Unitário R$', 'Qte da Unidade', 'Valor Global R$'],
      ['{{item.descricao|maiusculas}}', '{{item.unidade}}', '{{item.valorUnitario|numero}}', '{{item.quantidade|milhar}}', '{{item.valorTotal|numero}}']] },
    '{{termoContratacao|capitalizar}} estima um custo total de R$ {{valorEstimadoEtp|numero}} ({{valorEstimadoEtp|extenso}}).',
    '9) DEMONSTRATIVO DA PREVISÃO DA CONTRATAÇÃO',
    '{{SE fonteRecursosEtp == BID || fonteRecursosEtp == BID e Tesouro}}A presente demanda integra o {{produtoProfisco}}, especificamente o {{subprodutoProfisco}}.',
    '{{etpPrevisaoPca}}',
    '... necessidade da {{objetoContratacao}} para a SEFAZ/CE, por meio da {{formaSolucao}}, para mitigar os problemas que essa {{termoContratacao}} pretende sanar.',
    '{{SE fonteRecursosEtp != Tesouro}}O projeto encontra-se em perfeita harmonia com a GN-2349-15-BID.',
    'Fortaleza - CE, {{dataExtenso}}.',
    'Marcador estranho: {{naoExiste}}'
  ]);
  colocar('Template Mapa Comparativo (sistema)', [
    'MAPA COMPARATIVO DE PREÇOS (Processo n°{{numeroSuite}})', '{{TABELA_MAPA}}',
    'Método de estimativa: {{metodoEstimativaNome}}. Preços com variação acima de {{limiteMapa}}% da média estão destacados em vermelho.'
  ]);
  colocar('Template Coisa Nenhuma (sistema)', ['x']);

  // Diagnóstico (Administração): modelos encontrados e marcadores desconhecidos
  const passos = env.ok('testarGeracaoDocumento');
  assert.ok(passos.find((x) => /Pasta "Templates"/.test(x.passo)).detalhe.includes('3 modelo(s)'));
  const pEtp = passos.find((x) => x.passo === 'Modelo de "ETP - Estudo Técnico Preliminar"');
  assert.ok(!pEtp.ok && pEtp.detalhe.includes('{{naoExiste}}'), 'aponta o marcador desconhecido');
  assert.ok(passos.find((x) => x.passo === 'Modelo de "Mapa comparativo de preços"').ok);
  assert.ok(!passos.find((x) => /Coisa Nenhuma/.test(x.passo)).ok, 'template sem tipo correspondente');

  // Processo: bem (aquisição), BID, duas cotações por item
  const p = env.ok('criarProcesso', { titulo: 'Micros', objeto: 'Microcomputadores', naturezaObjeto: 'Bem',
    numeroSuite: '19001.109446/2026-64', dataAberturaSuite: '2026-11-20' });
  assert.deepStrictEqual(ativas(env, p.id), ['DFD'], 'natureza informada na criação: etapa 1 concluída sozinha');
  env.novaExecucao();
  S.Variaveis.definirVarias(p.id, { etpNecessidade: '<p><strong>Parque</strong> obsoleto.</p><ul><li>Lentidão</li><li>Falhas</li></ul>',
    fonteRecursosEtp: 'BID e Tesouro', produtoProfisco: 'Produto P1.2', subprodutoProfisco: 'Subproduto 1.2.1',
    formaSolucao: 'adesão à Ata nº 5/2026', valorEstimadoEtp: '4189310', etpPrevisaoPca: '' }, 'ETP');
  [['TRUE IT', 1380], ['Natal', 1590], ['4BEARS', 2500]].forEach(([f, v]) =>
    env.ok('salvarCotacao', p.id, { item: '1519902', descricao: 'Microcomputador', unidade: 'Un', quantidade: 3230, fornecedor: f, valorUnitario: v, fonte: 'Marketplace' }));

  // 40% da média: média 1.823,33 — 2.500 está 37% acima e 1.380, 24% abaixo: nenhum destaque
  let mapa = env.ok('calcularMapa', p.id, 'MEDIA');
  assert.strictEqual(mapa.limiteDesvio, 0.4);
  assert.deepStrictEqual(mapa.itens[0].cotacoes.filter((c) => c.destoante).map((c) => c.fornecedor), []);
  env.ok('salvarCotacao', p.id, { item: '1519902', unidade: 'Un', quantidade: 3230, fornecedor: 'Caro', valorUnitario: 4000, fonte: 'Marketplace' });
  mapa = env.ok('calcularMapa', p.id, 'MEDIA'); // média 2367,50: 4000 está 69% acima; 1380 está 42% abaixo
  assert.deepStrictEqual(mapa.itens[0].cotacoes.filter((c) => c.destoante).map((c) => c.fornecedor).sort(), ['Caro', 'TRUE IT']);

  // ETP pelo template "(sistema)"
  const dEtp = env.ok('gerarDocumento', p.id, 'ETP', '');
  const etp = env.estado.docs[dEtp.fileId];
  const pars = etp.paragrafos;
  const textos = pars.filter((x) => x.tipo !== 'TABELA').map((x) => x.texto);
  assert.strictEqual(textos[0], 'ESTUDO TÉCNICO PRELIMINAR – ETP (Processo n°19001.109446/2026-64)');
  assert.ok(!etp.texto.includes('ESTE NÃO DEVE'), 'o modelo colorido de referência não é usado');
  // Campo com formatação no lugar do marcador: negrito e lista, com o estilo do parágrafo do modelo
  assert.ok(pars.some((x) => x.texto === 'Parque obsoleto.' && x.negritos && x.negritos[0] === 'Parque' && x.fonte === 'Arial'));
  assert.deepStrictEqual(pars.filter((x) => x.lista).map((x) => x.texto), ['Lentidão', 'Falhas']);
  // Linha da tabela repetida por item (da pesquisa de preços)
  const tab = pars.find((x) => x.tipo === 'TABELA');
  assert.strictEqual(tab.linhas.length, 2);
  assert.deepStrictEqual(tab.linhas[1].map((c) => c.texto.replace(/\s/g, ' ')), ['MICROCOMPUTADOR', 'Un', '2.367,50', '3.230', '7.647.025,00']);
  assert.ok(textos.includes('Aquisição estima um custo total de R$ 4.189.310,00 (quatro milhões, cento e oitenta e nove mil, trezentos e dez reais).'));
  // Condições: com BID entram o PROFISCO e a GN-2349-15; o complemento vazio do item 9 some
  assert.ok(textos.includes('A presente demanda integra o Produto P1.2, especificamente o Subproduto 1.2.1.'));
  assert.ok(textos.includes('O projeto encontra-se em perfeita harmonia com a GN-2349-15-BID.'));
  assert.ok(!textos.some((t) => /\{\{/.test(t) && !/naoExiste/.test(t)), 'todos os marcadores conhecidos foram trocados');
  assert.ok(textos.includes('... necessidade da aquisição de microcomputadores para a SEFAZ/CE, por meio da adesão à Ata nº 5/2026, ' +
    'para mitigar os problemas que essa aquisição pretende sanar.'));
  assert.ok(textos.some((t) => /^Fortaleza - CE, \d{1,2} de [a-zç]+ de \d{4}\.$/.test(t)));
  assert.ok(textos.includes('Marcador estranho: {{naoExiste}}'), 'desconhecido fica visível');

  // Tesouro: sem os parágrafos do BID
  env.novaExecucao();
  S.Variaveis.definir(p.id, 'fonteRecursosEtp', 'Tesouro', 'ETP');
  const t2 = env.estado.docs[env.ok('gerarDocumento', p.id, 'ETP', '').fileId].texto;
  assert.ok(!/PROFISCO|Produto P1\.2|GN-2349/.test(t2));

  // Mapa pelo template: Google Docs com a tabela item × fornecedor
  const dm = env.ok('gerarMapa', p.id, 'MEDIA', '');
  assert.strictEqual(dm.mimeType, 'application/vnd.google-apps.document');
  const m = env.estado.docs[dm.fileId];
  const tm = m.paragrafos.find((x) => x.tipo === 'TABELA');
  const norm = (l) => JSON.parse(JSON.stringify(l.map((c) => c.texto.replace(/\s/g, ' '))));
  assert.deepStrictEqual(norm(tm.linhas[0]), ['ITEM', 'Código Catálogo SEPLAG', 'DESCRIÇÃO', 'Und.', 'Qtde.', 'Valor Unitário (Média Aritmética)',
    'TRUE IT', 'Natal', '4BEARS', 'Caro']);
  assert.deepStrictEqual(norm(tm.linhas[1]), ['1', '1519902', 'Microcomputador', 'Un', '3.230', 'R$ 2.367,50', 'R$ 1.380,00', 'R$ 1.590,00',
    'R$ 2.500,00', 'R$ 4.000,00']);
  assert.deepStrictEqual(norm(tm.linhas[2]).slice(0, 6), ['VALOR GLOBAL', '', '', '', '', 'R$ 7.647.025,00']);
  assert.strictEqual(tm.linhas[1][6].cor, '#cc0000', 'destoante em vermelho');
  assert.strictEqual(tm.linhas[1][9].cor, '#cc0000');
  assert.strictEqual(tm.linhas[1][7].cor, undefined);
  assert.ok(m.texto.includes('Método de estimativa: Média. Preços com variação acima de 40% da média estão destacados em vermelho.'));
  assert.strictEqual(env.ok('detalharProcesso', p.id).processo.valorEstimado, 7647025, 'valor do processo = total do mapa');
});

teste('Migração 14 sem a aba cfg_Setores: telas abrem e "Aplicar atualizações" cria a aba', () => {
  const env = carregar();
  env.ctx.setup();
  const ss = env.ctx.Db.planilha();
  ss.deleteSheet(ss.getSheetByName('cfg_Setores'));
  env.estado.props.CFG_VERSAO = '13';
  env.ctx.ConfigService.limparCache();
  env.novaExecucao();
  const ctx = env.ok('contexto');
  assert.deepStrictEqual(ctx.configuracao.pendentes.map((m) => m.versao), [14, 15, 16, 17, 18, 19, 20, 21]);
  env.ok('painel');
  const log = env.ok('atualizarConfiguracao');
  assert.ok(log.some((l) => /cfg_Setores: criada/.test(l)), log.join('\n'));
  env.novaExecucao();
  assert.strictEqual(env.ok('contexto').configuracao.versao, 21);
});

teste('Ajustes do PO (migração 14): setores em lista, necessidade do DFD sem o objeto, textos do ETP', () => {
  const env = carregar();
  env.ctx.setup();
  const S = env.ctx;
  assert.ok(env.ok('contexto').tiposDocumento.find((t) => t.codigo === 'CONSULTA_ETICE').soAnexo);
  const campo = (et, k) => S.ConfigService.campos('CONTRATACAO', et).find((c) => c.chave === k);
  assert.match(campo('ETP', 'contratadaEtice').ajuda, /NÃO: licitação, adesão a ata etc\.$/);
  // Migração 18: ajudas sem referência a abas da planilha
  assert.strictEqual(campo('DFD', 'unidadeMedidaDFD').ajuda, '');
  assert.strictEqual(campo('DFD', 'unidadeDemandante').ajuda, 'Digite a sigla ou parte do nome para filtrar a lista.');
  assert.strictEqual(campo('ETP', 'registradoPCA').ajuda, '');
  assert.ok(!S.repo('cfg_Campos').todos().some((c) => /\baba\b|cfg_|planilha/i.test(c.ajuda || '')), 'nenhuma ajuda cita abas/planilha');
  assert.match(campo('ABRIR_SUITE', 'naturezaObjeto').ajuda, /referente a "contratação"/);
  assert.strictEqual(campo('DFD', 'descricaoNecessidade').valorPadrao, '');

  // ETP item 1 acompanha a necessidade do DFD (não o objeto)
  const p = env.ok('criarProcesso', { titulo: 'N', objeto: 'Objeto X', naturezaObjeto: 'Serviço', setorDemandante: 'COTIC',
    numeroSuite: '1/2026', dataAberturaSuite: '2026-11-20' });
  concluirSimples(env, p.id, 'DFD', { unidadeDemandante: 'COTIC', descricaoNecessidade: 'Necessidade real', grauPrioridade: 'Alta', quantidadeDFD: 1, unidadeMedidaDFD: 'Serviço' });
  const etp = env.ok('abrirEtapa', p.id, 'ETP');
  assert.strictEqual(txt(etp.valores.etpNecessidade), 'Necessidade real');

  // Processo antigo: necessidade ainda igual à cópia automática do objeto → limpa; alterada pelo usuário → mantém
  const p2 = env.ok('criarProcesso', { titulo: 'A', objeto: 'Obj A', naturezaObjeto: 'Bem', numeroSuite: '2/2026', dataAberturaSuite: '2026-11-20' });
  const p3 = env.ok('criarProcesso', { titulo: 'B', objeto: 'Obj B', naturezaObjeto: 'Bem', numeroSuite: '3/2026', dataAberturaSuite: '2026-11-20' });
  env.novaExecucao();
  S.Variaveis.definirVarias(p2.id, { descricaoNecessidade: 'Obj A', 'auto.descricaoNecessidade': 'Obj A', etpNecessidade: 'Obj A', 'auto.etpNecessidade': 'Obj A' }, 'DFD');
  S.Variaveis.definirVarias(p3.id, { descricaoNecessidade: 'Texto do usuário', 'auto.descricaoNecessidade': 'Obj B' }, 'DFD');
  S.Db.gravar();
  env.estado.props.CFG_VERSAO = '13';
  env.novaExecucao();
  S.Migracoes.executar();
  const v2 = env.ok('detalharProcesso', p2.id).variaveis;
  assert.ok(!v2.descricaoNecessidade && !v2.etpNecessidade && v2['auto.descricaoNecessidade'] === undefined);
  assert.strictEqual(env.ok('detalharProcesso', p3.id).variaveis.descricaoNecessidade, 'Texto do usuário');

  // Item 13 do ETP: complemento antes do texto padrão; termo separado do objeto (negrito só até "da contratação")
  const pasta = S.DriveService.raiz().createFolder('Templates');
  const d = env.estado.criarDoc('Template ETP (sistema)', ['13) POSICIONAMENTO', '{{etpPosicionamento}}',
    'favorável pela necessidade da {{objetoTermo}}{{objetoComplemento}} para a SEFAZ/CE.']);
  S.DriveApp.getFileById(d.getId()).moveTo(pasta);
  env.novaExecucao();
  S.Variaveis.definirVarias(p.id, { etpPosicionamento: 'Complemento do usuário.' }, 'ETP');
  const ger = env.estado.docs[env.ok('gerarDocumento', p.id, 'ETP', '').fileId];
  const tx = ger.paragrafos.map((x) => x.texto);
  assert.deepStrictEqual(tx.slice(0, 3), ['13) POSICIONAMENTO', 'Complemento do usuário.', 'favorável pela necessidade da contratação de objeto X para a SEFAZ/CE.']);
});

teste('Ajustes do PO (migração 15): Portaria 94 automática, ordenador de despesa e necessidade do TR sem o objeto', () => {
  const env = carregar();
  env.ctx.setup();
  const S = env.ctx;
  assert.strictEqual(S.ConfigService.tipoDocumento('PORTARIA_94').arquivoPadraoId, '1Dr55JmjBO_nHnQ6uqXsfb70VNNiwxzeN');
  // No teste, a Portaria é um arquivo do Drive simulado
  const portaria = env.estado.criarDoc('Portaria servico continuado 094_2024 Item XXIII', ['Portaria 94']);
  S.repo('cfg_DocumentosTipo').atualizar('PORTARIA_94', { arquivoPadraoId: portaria.getId() });
  S.Db.gravar();
  S.ConfigService.limparCache();
  env.novaExecucao();

  const p = ateParalelo(env, 'M15');
  const nat = tarefaAberta(env, p.id, 'NATUREZA');
  env.ok('salvarCampos', nat.id, { naturezaContinua: 'SIM', fundamentacaoContinuidade: 'Necessidade permanente.',
    itemJustificativa: 'XXIII. Serviço de manutenção preventiva e corretiva em solução de TI' });
  const r = env.ok('concluirTarefa', nat.id, '');
  assert.strictEqual(r.aviso, null);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(r.incluidos)), ['Portaria nº 94/2024 (serviço continuado)']);
  const det = env.ok('detalharProcesso', p.id);
  const docs = det.documentos.filter((d) => d.tipoCodigo === 'PORTARIA_94');
  assert.deepStrictEqual(docs.map((d) => d.status + ':' + d.nome), ['FINAL:Portaria servico continuado 094_2024 Item XXIII']);
  assert.strictEqual(docs[0].fileId, portaria.getId(), 'link para o arquivo original (sem cópia na pasta do processo)');
  assert.strictEqual(docs[0].origem, 'LINK');
  assert.ok(det.instrucao.find((i) => i.codigo === 'PORTARIA_94').ok, 'instrução: Portaria já incluída');

  // Necessidade do TR ainda igual ao objeto (cópia automática antiga) é limpa pela migração
  env.novaExecucao();
  S.Variaveis.definirVarias(p.id, { trNecessidade: '<p>' + det.processo.objeto + '</p>', 'auto.trNecessidade': '<p>' + det.processo.objeto + '</p>' }, 'TR');
  S.Db.gravar();
  env.estado.props.CFG_VERSAO = '14';
  env.novaExecucao();
  S.Migracoes.executar();
  const v = env.ok('detalharProcesso', p.id).variaveis;
  assert.ok(!v.trNecessidade && v['auto.trNecessidade'] === undefined);
  assert.strictEqual(env.ok('detalharProcesso', p.id).documentos.filter((d) => d.tipoCodigo === 'PORTARIA_94').length, 1, 'não duplica');
});

teste('Unidades demandantes (migração 16): lista da aba "Unidades Demandantes" (UNI_Sigla) no setor e na unidade do DFD', () => {
  const env = carregar();
  env.ctx.setup();
  const S = env.ctx;
  // Sem a aba: campo livre, sem validação
  assert.deepStrictEqual(JSON.parse(JSON.stringify(env.ok('contexto').unidades)), []);
  const aba = S.Db.planilha().insertSheet('Unidades Demandantes');
  [['UNI_ID', 'UNI_Sigla', 'UNI_Descricao', 'TAN_Nivel'], ['1', 'SEFAZ', 'SECRETARIA DA FAZENDA', '0'], ['2', 'COTIC', 'COORDENADORIA DE TECNOLOGIA', '2'],
    ['3', 'ASCOI', 'ASSESSORIA DE CONTROLE INTERNO E OUVIDORIA', '2'], ['4', 'COTIC', 'duplicada', '3'], ['5', '', 'sem sigla', '']].forEach((l) => aba.appendRow(l));
  S.ConfigService.limparCache();
  env.novaExecucao();
  assert.deepStrictEqual(JSON.parse(JSON.stringify(env.ok('contexto').unidades)), [
    { sigla: 'ASCOI', descricao: 'ASSESSORIA DE CONTROLE INTERNO E OUVIDORIA' }, { sigla: 'COTIC', descricao: 'COORDENADORIA DE TECNOLOGIA' },
    { sigla: 'SEFAZ', descricao: 'SECRETARIA DA FAZENDA' }]);
  assert.match(env.falha('criarProcesso', { titulo: 'U', objeto: 'O', naturezaObjeto: 'Serviço', setorDemandante: 'XYZ' }), /não está na lista/);
  const p = env.ok('criarProcesso', { titulo: 'U', objeto: 'O', naturezaObjeto: 'Serviço', setorDemandante: 'COTIC',
    numeroSuite: '9/2026', dataAberturaSuite: '2026-11-20' });
  assert.match(env.falha('atualizarProcesso', p.id, { setorDemandante: 'Outra coisa' }), /não está na lista/);
  env.ok('atualizarProcesso', p.id, { setorDemandante: 'ASCOI', titulo: 'U2' });
  // DFD: unidade demandante em lista, vinda do setor; fora da lista vira pendência
  const dfd = tarefaAberta(env, p.id, 'DFD');
  let w = env.ok('abrirTarefa', dfd.id);
  assert.strictEqual(w.campos.find((c) => c.chave === 'unidadeDemandante').tipo, 'unidade');
  assert.strictEqual(w.valores.unidadeDemandante, 'ASCOI');
  // Processo antigo: valor fora da lista continua valendo (sem pendência)
  env.ok('salvarCampos', dfd.id, { unidadeDemandante: 'SEPLAG/COTIC' });
  w = env.ok('abrirTarefa', dfd.id);
  assert.strictEqual(w.valores.unidadeDemandante, 'SEPLAG/COTIC');
  assert.ok(!w.pendencias.some((x) => /Unidade demandante/.test(x)), w.pendencias.join('\n'));
  // Setor antigo fora da lista: salvar os dados sem trocá-lo é aceito
  S.repo('Processos').atualizar(p.id, { setorDemandante: 'SETOR ANTIGO' });
  S.Db.gravar();
  env.novaExecucao();
  env.ok('atualizarProcesso', p.id, { setorDemandante: 'SETOR ANTIGO', titulo: 'U3' });
});

teste('Documentos padrão como link (migração 17): Portaria 94 e GN-2349-15 (BID acima de US$ 750 mil)', () => {
  const env = carregar();
  env.ctx.setup();
  const S = env.ctx;
  const gn = S.ConfigService.tipoDocumento('GN_2349_15');
  assert.strictEqual(gn.arquivoPadraoId, '1ET0lgvXlmpjA3C4zl6mqZQinvByS2X3j');
  assert.strictEqual(gn.condicao, 'bid == SIM && acimaLimiteBid == SIM');
  assert.ok(gn.exigidoInstrucao);
  // No teste, a GN é um arquivo do Drive simulado
  const arq = env.estado.criarDoc('GN-2349-15', ['Políticas BID']);
  S.repo('cfg_DocumentosTipo').atualizar('GN_2349_15', { arquivoPadraoId: arq.getId() });
  S.Db.gravar();
  S.ConfigService.limparCache();
  env.novaExecucao();

  const p = env.ok('criarProcesso', { titulo: 'M17', objeto: 'Serviços de TI' });
  const gnDocs = () => env.ok('detalharProcesso', p.id).documentos.filter((d) => d.tipoCodigo === 'GN_2349_15');
  env.ctx.Variaveis.definir(p.id, 'bid', 'SIM', 'BID');
  env.ctx.Variaveis.definir(p.id, 'acimaLimiteBid', 'NAO', 'BID');
  env.ctx.Db.gravar();
  env.novaExecucao();
  assert.deepStrictEqual(JSON.parse(JSON.stringify(env.ctx.DocumentoService.incluirArquivosPadrao(env.ctx.repo('Processos').obter(p.id), null))), []);
  env.ctx.Db.gravar();
  assert.strictEqual(gnDocs().length, 0, 'abaixo de US$ 750 mil: não inclui');

  env.novaExecucao();
  env.ctx.Variaveis.definir(p.id, 'acimaLimiteBid', 'SIM', 'BID');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(env.ctx.DocumentoService.incluirArquivosPadrao(env.ctx.repo('Processos').obter(p.id), null))), ['GN-2349-15 (BID)']);
  env.ctx.Db.gravar();
  const docs = gnDocs();
  assert.strictEqual(docs.length, 1);
  assert.strictEqual(docs[0].fileId, arq.getId(), 'link para o original, sem cópia');
  assert.strictEqual(docs[0].origem, 'LINK');
  assert.strictEqual(docs[0].status, 'FINAL');
  const qtdArquivos = Object.keys(env.estado.arquivos).length;
  env.novaExecucao();
  env.ctx.DocumentoService.incluirArquivosPadrao(env.ctx.repo('Processos').obter(p.id), null);
  env.ctx.Db.gravar();
  assert.strictEqual(gnDocs().length, 1, 'não duplica');
  assert.strictEqual(Object.keys(env.estado.arquivos).length, qtdArquivos, 'nenhum arquivo criado no Drive');

  // Excluir o link não manda o original para a lixeira
  env.novaExecucao();
  env.ok('excluirDocumento', docs[0].id);
  assert.ok(!env.estado.arquivos[arq.getId()].lixeira);
});

teste('Versão dos arquivos, erros com código e salvamento automático', () => {
  // Assinaturas geradas por tools/versoes.js em dia (rode "node tools/versoes.js" depois de editar src/)
  assert.deepStrictEqual(require('../tools/versoes.js').verificar(), [], 'assinaturas de versão desatualizadas: rode node tools/versoes.js');

  const env = carregar();
  env.ctx.setup();
  const S = env.ctx;
  // Todos os arquivos (.gs e .html) na versão do manifesto
  let v = env.ok('verificarArquivos');
  assert.ok(v.ok, JSON.stringify(v.arquivos.filter((a) => a.situacao !== 'OK')));
  assert.ok(v.arquivos.some((a) => a.nome === 'Js_Base.html') && v.arquivos.some((a) => a.nome === '01_Utils.gs'));
  assert.deepStrictEqual(JSON.parse(JSON.stringify(env.ok('contexto').arquivosDesatualizados)), []);
  // Arquivo antigo colado no editor: apontado na verificação, no contexto e nas mensagens de erro
  const certo = S.VERSAO_ARQUIVOS['01_Utils.gs'];
  S.VERSAO_ARQUIVOS['01_Utils.gs'] = 'antigo';
  delete S.VERSAO_ARQUIVOS['27_Modelos.gs'];
  v = env.ok('verificarArquivos');
  assert.ok(!v.ok);
  assert.deepStrictEqual(v.arquivos.filter((a) => a.situacao !== 'OK').map((a) => a.nome + ':' + a.situacao), ['01_Utils.gs:DIFERENTE', '27_Modelos.gs:FALTANDO']);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(env.ok('contexto').arquivosDesatualizados)), ['01_Utils.gs', '27_Modelos.gs']);

  // Erro inesperado com arquivos desatualizados: SIS-02 (código fixo) + ocorrência; detalhe técnico na aba LogErros
  const painel = S.ProcessoService.painel;
  const falhar = (erro) => { S.ProcessoService.painel = () => { throw erro; }; const m = env.falha('painel'); S.ProcessoService.painel = painel; return m; };
  const msg = falhar(new TypeError('Utils.dataExtenso is not a function'));
  assert.match(msg, /^O sistema está com arquivo\(s\) desatualizado\(s\) no Apps Script: 01_Utils\.gs, 27_Modelos\.gs\. Avise o administrador \(código SIS-02 · ([0-9A-F]{6})\)\.$/);
  assert.doesNotMatch(msg, /is not a function/);
  const ocorrencia = msg.match(/SIS-02 · ([0-9A-F]{6})/)[1];
  let log = env.ok('errosRecentes');
  assert.strictEqual(log.erros[0].codigo, ocorrencia);
  assert.strictEqual(log.erros[0].tipo, 'SIS-02');
  assert.strictEqual(log.erros[0].operacao, 'painel');
  assert.strictEqual(log.erros[0].mensagem, 'Utils.dataExtenso is not a function');
  // Tabela de referência: todos os códigos com significado e o que fazer
  assert.deepStrictEqual(log.codigos.map((c) => c.codigo), ['DRV-01', 'DRV-02', 'GOO-01', 'SIS-01', 'SIS-02', 'NET-01', 'NET-02', 'NET-03']);
  assert.ok(log.codigos.every((c) => c.nome && c.mensagem && c.fazer));
  // Outros tipos (o aviso de arquivos desatualizados acompanha)
  assert.match(falhar(new Error('Exception: No item with the given ID could be found.')), /^Um arquivo ou pasta .*\(código DRV-02 · [0-9A-F]{6}\)\. Atenção: arquivo\(s\) do sistema desatualizado\(s\)/);
  S.VERSAO_ARQUIVOS['01_Utils.gs'] = certo;
  S.VERSAO_ARQUIVOS['27_Modelos.gs'] = v.arquivos && JSON.parse(JSON.stringify(S.VERSAO_ESPERADA.arquivos))['27_Modelos.gs'];
  assert.match(falhar(new Error('Exceeded maximum execution time')), /^O Google demorou .*\(código GOO-01 · [0-9A-F]{6}\)\.$/);
  assert.match(falhar(new TypeError('x is not a function')), /^Ocorreu um erro inesperado no sistema\. .*\(código SIS-01 · [0-9A-F]{6}\)\.$/);
  assert.strictEqual(env.ok('errosRecentes').erros[0].tipo, 'SIS-01');
  // Erros de negócio continuam como estão (sem código)
  assert.strictEqual(env.falha('excluirProcesso', 'nao-existe', 'x').indexOf('código'), -1);

  // Salvamento automático: grava os dados sem encher o histórico
  const p = env.ok('criarProcesso', { titulo: 'Auto', objeto: 'Serviços de TI' });
  concluirSimples(env, p.id, 'ABRIR_SUITE', { numeroSuite: '1/2026', dataAberturaSuite: '2026-12-01', naturezaObjeto: 'Serviço' });
  const dfd = tarefaAberta(env, p.id, 'DFD');
  const antes = env.ok('historicoProcesso', p.id).length;
  const pendAntes = env.ok('abrirTarefa', dfd.id).pendencias.length;
  const rAuto = env.ok('salvarCampos', dfd.id, { descricaoNecessidade: 'Rascunho automático' }, true);
  // Automático devolve as pendências recalculadas (a tela atualiza a lista e o botão Concluir sem redesenhar)
  assert.strictEqual(rAuto.pendencias.length, pendAntes - 1);
  assert.ok(!rAuto.pendencias.some((x) => /Descrição da necessidade/.test(x)));
  assert.strictEqual(env.ok('historicoProcesso', p.id).length, antes, 'automático: sem registro no histórico');
  assert.match(env.ok('detalharProcesso', p.id).variaveis.descricaoNecessidade, /Rascunho automático/);
  env.ok('salvarCampos', dfd.id, { descricaoNecessidade: 'Salvo pelo botão' });
  assert.strictEqual(env.ok('historicoProcesso', p.id).length, antes + 1, 'botão "Salvar dados": registra');
});

teste('Excluir processo (criador, Daniel ou ADMIN) e excluir documento anexado errado', () => {
  const env = carregar();
  env.ctx.setup();
  const S = env.ctx;
  env.ok('salvarUsuario', { email: 'ana@orgao.gov.br', nome: 'Ana', papel: 'ANALISTA' });
  env.ok('salvarUsuario', { email: 'bia@orgao.gov.br', nome: 'Bia', papel: 'ANALISTA' });
  env.ok('salvarUsuario', { email: 'daniel.boyadjian@sefaz.ce.gov.br', nome: 'Daniel', papel: 'GESTOR' });

  // Processo criado pela Ana, com dados em várias abas
  env.comoUsuario('ana@orgao.gov.br');
  const p = ateParalelo(env, 'Para excluir');
  const outro = env.ok('criarProcesso', { titulo: 'Fica', objeto: 'Outro objeto', naturezaObjeto: 'Bem' });
  env.ok('salvarCotacao', p.id, { item: 'UST', unidade: 'UST', quantidade: 10, fornecedor: 'A', valorUnitario: 100, fonte: 'Outra' });
  const t = tarefaAberta(env, p.id, 'NATUREZA');

  // Documento anexado errado: excluído (arquivo para a lixeira) e anexado de novo
  const errado = env.ok('anexarDocumento', p.id, 'OUTRO', t.id, arquivo('errado.pdf'));
  env.ok('assinaturaAnexo', errado.id, { signatario: 'Fulano', data: '2026-12-01' });
  const r = env.ok('excluirDocumento', errado.id);
  assert.ok(r.lixeira && env.estado.arquivos[errado.fileId].lixeira, 'arquivo anexado vai para a lixeira');
  let det = env.ok('detalharProcesso', p.id);
  assert.ok(!det.documentos.some((d) => d.id === errado.id));
  assert.ok(!det.assinaturas.some((a) => a.documentoId === errado.id), 'assinaturas do documento também saem');
  assert.ok(env.ok('historicoProcesso', p.id).some((h) => h.acao === 'DOCUMENTO_EXCLUIDO'));
  env.ok('anexarDocumento', p.id, 'OUTRO', t.id, arquivo('certo.pdf'));
  // Gerado pelo sistema: não se exclui
  const gerado = env.ok('detalharProcesso', p.id).documentos.find((d) => d.origem === 'GERADO');
  assert.match(env.falha('excluirDocumento', gerado.id), /gerados pelo sistema/);

  // Permissões
  assert.ok(env.ok('listarProcessos', {}).find((x) => x.id === p.id).podeExcluir, 'quem criou pode');
  env.comoUsuario('bia@orgao.gov.br');
  assert.ok(!env.ok('listarProcessos', {}).find((x) => x.id === p.id).podeExcluir);
  assert.ok(!env.ok('detalharProcesso', p.id).podeExcluir);
  assert.match(env.falha('excluirProcesso', p.id, p.numero), /Só quem criou o processo, o Daniel ou um administrador/);
  env.comoUsuario('daniel.boyadjian@sefaz.ce.gov.br');
  assert.ok(env.ok('detalharProcesso', p.id).podeExcluir, 'Daniel pode (mesmo sem ser ADMIN)');
  env.comoUsuario('admin@orgao.gov.br');
  assert.ok(env.ok('detalharProcesso', outro.id).podeExcluir, 'ADMIN pode');

  // Confirmação pelo número
  env.comoUsuario('ana@orgao.gov.br');
  assert.match(env.falha('excluirProcesso', p.id, 'errado'), /digite o número do processo/);
  const pastaId = env.ok('detalharProcesso', p.id).processo.pastaId;
  const ex = env.ok('excluirProcesso', p.id, p.numero);
  assert.ok(ex.pastaNaLixeira && env.estado.pastas[pastaId].lixeira, 'pasta do processo na lixeira');
  env.novaExecucao();
  ['Processos', 'Tarefas', 'Variaveis', 'Documentos', 'Assinaturas', 'PesquisaPrecos', 'Historico'].forEach((tab) => {
    assert.strictEqual(S.repo(tab).filtrar((x) => (tab === 'Processos' ? x.id : x.processoId) === p.id).length, 0, tab + ' sem restos');
  });
  // O outro processo continua inteiro
  const d2 = env.ok('detalharProcesso', outro.id);
  assert.strictEqual(d2.processo.titulo, 'Fica');
  assert.ok(d2.tarefas.length > 0 && env.ok('historicoProcesso', outro.id).length > 0);
  assert.deepStrictEqual(env.ok('listarProcessos', {}).map((x) => x.id), [outro.id]);
});

teste('Pré-reserva (migração 19): modelo com marcação X, linha por dotação, inciso e assinatura do ordenador', () => {
  const env = carregar();
  env.ctx.setup();
  const S = env.ctx;
  const campo = (k) => S.ConfigService.carregar().cfg_Campos.find((c) => c.etapaCodigo === 'PRE_RESERVA' && c.chave === k);
  assert.strictEqual(campo('modalidadeLicitacao').opcoes, 'Pregão eletrônico;Concorrência;Dispensa – Art. 75, IX;Inexigibilidade;SBQC – Fonte BID');
  assert.strictEqual(campo('incisoInexigibilidade').condicao, 'modalidadeLicitacao == Inexigibilidade');
  const ass = S.ConfigService.assinaturas('PRE_RESERVA');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(ass.map((a) => a.signatario + ' / ' + a.cargo))), ['Guilherme França Moraes / Secretário Executivo de Planejamento e Gestão Interna']);

  const pasta = S.DriveService.raiz().createFolder('Templates');
  const d = env.estado.criarDoc('Template PRÉ-RESERVA (sistema)', [
    '1 - PROCESSO Nº {{nupPreReserva}}',
    '({{tipoPreReserva|marca:01}}) 01 - AQUISIÇÕES',
    '({{tipoPreReserva|marca:02}}) 02 – ADITIVO DE VALOR ( N° DO CONTRATO {{contratoAditivo|quando:tipoPreReserva=02}} )',
    '({{tipoPreReserva|marca:03}}) 03 – ADITIVO DE VALOR/PRAZO ( N° DO CONTRATO {{contratoAditivo|quando:tipoPreReserva=03}} )',
    '({{modalidadeLicitacao|marca:pregao}}) PREGÃO ({{modalidadeLicitacao|marca:concorrencia}}) CONCORRÊNCIA ({{modalidadeLicitacao|marca:dispensa}}) DISPENSA',
    '({{modalidadeLicitacao|marca:inexigibilidade}}) INEXIGIBILIDADE – INCISO {{incisoInexigibilidade|quando:modalidadeLicitacao=inexigibilidade}} ({{modalidadeLicitacao|marca:sbqc}}) SBQC',
    '5 – VALOR: R$ {{valorPreReserva|numero}} ({{valorPreReserva|extenso}})',
    'RECURSO: ({{fontesRecursos|marca:tesouro}}) TESOURO ({{fontesRecursos|marca:bid}}) OUTRAS FONTES (BID)',
    '{{ordenadorDespesa|maiusculas}}',
    'AÇÃO ORÇAMENTÁRIA:',
    '{{dotacao.codigo}} ({{dotacao.fonte|maiusculas}})',
    'Fortaleza - CE, {{dataExtenso}}.'
  ]);
  S.DriveApp.getFileById(d.getId()).moveTo(pasta);
  const p = env.ok('criarProcesso', { titulo: 'PR', objeto: 'Serviços técnicos', naturezaObjeto: 'Serviço', numeroSuite: '19001.1/2026-64' });
  env.novaExecucao();
  S.Variaveis.definirVarias(p.id, { nupPreReserva: '19001.1/2026-64', tipoPreReserva: '02 – ADITIVO DE VALOR DE CONTRATO',
    contratoAditivo: '12/2025', modalidadeLicitacao: 'Inexigibilidade', incisoInexigibilidade: 'III', valorPreReserva: '4189310',
    ordenadorDespesa: 'Guilherme França Moraes',
    dotacoes: JSON.stringify([{ codigo: '1.4.01', fonte: 'BID' }, { codigo: '1.4.02', fonte: 'Tesouro' }, { codigo: '', fonte: 'BID' }]) }, 'PRE_RESERVA');
  assert.ok(env.ok('testarGeracaoDocumento').find((x) => /PRE|Pré/i.test(x.passo) && /Modelo/.test(x.passo)).ok, 'sem marcadores desconhecidos');
  const doc = env.estado.docs[env.ok('gerarDocumento', p.id, 'PRE_RESERVA', '').fileId];
  const tx = doc.paragrafos.map((x) => x.texto);
  assert.deepStrictEqual(tx.slice(0, 11), [
    '1 - PROCESSO Nº 19001.1/2026-64',
    '( ) 01 - AQUISIÇÕES',
    '(X) 02 – ADITIVO DE VALOR ( N° DO CONTRATO 12/2025 )',
    '( ) 03 – ADITIVO DE VALOR/PRAZO ( N° DO CONTRATO ______ )',
    '( ) PREGÃO ( ) CONCORRÊNCIA ( ) DISPENSA',
    '(X) INEXIGIBILIDADE – INCISO III ( ) SBQC',
    '5 – VALOR: R$ 4.189.310,00 (quatro milhões, cento e oitenta e nove mil, trezentos e dez reais)',
    'RECURSO: (X) TESOURO (X) OUTRAS FONTES (BID)',
    'GUILHERME FRANÇA MORAES',
    'AÇÃO ORÇAMENTÁRIA:',
    '1.4.01 (BID)'
  ]);
  assert.strictEqual(tx[11], '1.4.02 (TESOURO)');
  assert.match(tx[12], /^Fortaleza - CE, \d+ de \w+ de \d{4}\.$/);

  // Dispensa (ETICE ou adesão a ata): valores antigos migram; inciso some
  S.Variaveis.definirVarias(p.id, { modalidadeLicitacao: 'Adesão a ata de registro de preços', tipoPreReserva: '01 – AQUISIÇÕES (BENS E SERVIÇOS)' }, 'PRE_RESERVA');
  S.Db.gravar();
  S.PropertiesService.getScriptProperties().setProperty('CFG_VERSAO', '18');
  env.novaExecucao();
  S.Migracoes.executar();
  env.novaExecucao();
  assert.strictEqual(S.Variaveis.mapa(p.id).modalidadeLicitacao, 'Dispensa – Art. 75, IX');
  const t2 = env.estado.docs[env.ok('gerarDocumento', p.id, 'PRE_RESERVA', '').fileId].paragrafos.map((x) => x.texto);
  assert.strictEqual(t2[1], '(X) 01 - AQUISIÇÕES');
  assert.strictEqual(t2[2], '( ) 02 – ADITIVO DE VALOR ( N° DO CONTRATO ______ )');
  assert.strictEqual(t2[4], '( ) PREGÃO ( ) CONCORRÊNCIA (X) DISPENSA');
  assert.strictEqual(t2[5], '( ) INEXIGIBILIDADE – INCISO ______ ( ) SBQC');
});

teste('TR (migração 20): modelo com blocos, textos sugeridos, riscos por grupo e nova versão com as dotações', () => {
  const env = carregar();
  env.ctx.setup();
  const S = env.ctx;
  const campos = S.ConfigService.carregar().cfg_Campos.filter((c) => c.etapaCodigo === 'TR');
  const chaves = campos.map((c) => c.chave);
  ['trObjeto', 'trNecessidade', 'trSolucao', 'trGestao', 'trAdequacaoOrcamentaria'].forEach((k) => assert.ok(chaves.indexOf(k) < 0, k));
  ['trRecebimento', 'trLiquidacao', 'trPrazoPagamento', 'trFormaPagamento', 'itemPortaria94', 'justificativaGnTr',
    'subcontratacao', 'requisitosEquipe', 'incluirLgpd', 'sistemaLgpd'].forEach((k) => assert.ok(chaves.indexOf(k) >= 0, k));
  assert.match(campos.find((c) => c.chave === 'trExecucao').valorPadrao, /^\[AUTO\]6\.2\.1\. A CONTRATADA/);

  const pasta = S.DriveService.raiz().createFolder('Templates');
  const d = env.estado.criarDoc('Template TR (sistema)', [
    'Processo n°{{numeroSuite}}',
    '{{SE naturezaContinua != SIM}}3.1. Vigência de {{vigenciaMeses}} ({{vigenciaMeses|porExtenso}}) meses.',
    '{{SE naturezaContinua == SIM}}3.1. Vigência de {{vigenciaMeses}} meses, prorrogável.',
    '{{BLOCO SE fonteRecursosEtp == BID || fonteRecursosEtp == BID e Tesouro}}',
    '4.3. GN-2349-15, visto a {{justificativaGnTr}}.{{FIM BLOCO}}',
    '{{SE subcontratacao == ou}}',
    '{{SE subcontratacao != Admitida (empresas credenciadas do HUB de TI)}}5.2. Não será admitida a subcontratação.',
    '{{CAMPO trExecucao}}',
    '6.2.1. Texto de exemplo do modelo.',
    '6.4.1. Garantia.{{FIM CAMPO}}',
    '{{SE temDotacao != SIM}}11.2. Dotações a informar.',
    '{{SE temDotacao == SIM}}11.2. Dotações:',
    '{{REPETIR dotacao}}{{dotacao.codigo}} ({{dotacao.fonte}})',
    '11.2.1. Gestão/Unidade: {{dotacao.gestao}}; Elemento: {{dotacao.elemento}}; Fonte: {{dotacao.fonteRecurso}}.{{FIM REPETIR}}',
    { tabela: [['{{REPETIR trRiscos SE grupo == Solução de TI}}Risco {{trRiscos.n|00}}: {{trRiscos.risco}}', ''],
      ['Probabilidade:', '{{trRiscos.probabilidade}}'], ['1', '{{trRiscos.preventiva}} – {{trRiscos.responsavel}}']] },
    'ANEXO III',
    '{{requisitosEquipe|senao:Não se aplica.}}',
    '{{SE contratadaEtice == SIM}}{{SE registradoPCA == SIM}}Outros: {{unidadeDemandanteNome}} {{objetoContratacao|capitalizar}} {{unidadeMedidaDFD|sigla}} ' +
      '{{itemPortaria94}} {{justificativaVigencia}} {{dataExtenso}} {{responsavelTecnico}} {{especificacaoTecnica|senao:Não se aplica.}} ' +
      '{{sla|senao:Não se aplica.}} {{sistemaLgpd|maiusculas}} {{titularesLgpd}} {{trRiscos.impacto}} {{trRiscos.contingencia}}',
    '{{BLOCO SE incluirLgpd == SIM && contratadaEtice == SIM}}LGPD {{FIM BLOCO}}',
    { tabela: [['ITEM', 'ESPECIFICAÇÃO'], ['1', '{{item.descricao}} {{item.unidade}} {{item.quantidade|milhar}} {{item.valorUnitario|numero}} {{item.valorTotal|numero}}']] }
  ]);
  S.DriveApp.getFileById(d.getId()).moveTo(pasta);
  const p = env.ok('criarProcesso', { titulo: 'TR', objeto: 'Serviços técnicos', naturezaObjeto: 'Serviço', numeroSuite: '19001.1/2026-64' });
  env.novaExecucao();
  S.Variaveis.definirVarias(p.id, { naturezaContinua: 'NAO', fonteRecursosEtp: 'BID', vigenciaMeses: '24', subcontratacao: 'Não admitida',
    justificativaGnTr: 'necessidade de continuidade', trExecucao: '<p>6.2.1. Execução própria.</p>',
    trRiscos: JSON.stringify([{ grupo: 'Processo de contratação', risco: 'Não aprovação' }, { grupo: 'Solução de TI', risco: 'Atraso', probabilidade: 'Baixa', preventiva: 'Cronograma', responsavel: 'Fiscal' },
      { grupo: 'Solução de TI', risco: 'Indisponibilidade', probabilidade: 'Média', preventiva: 'Redundância', responsavel: 'COTIC' }]) }, 'TR');
  assert.ok(env.ok('testarGeracaoDocumento').filter((x) => /Modelo/.test(x.passo)).every((x) => x.ok), 'sem marcadores desconhecidos');
  const g1 = env.ok('gerarDocumento', p.id, 'TR', '');
  const doc1 = env.estado.docs[g1.fileId];
  const tx = doc1.paragrafos.filter((x) => x.tipo !== 'TABELA').map((x) => x.texto);
  assert.deepStrictEqual(tx.slice(0, 6), [
    'Processo n°19001.1/2026-64',
    '3.1. Vigência de 24 (vinte e quatro) meses.',
    '4.3. GN-2349-15, visto a necessidade de continuidade.',
    '5.2. Não será admitida a subcontratação.',
    '6.2.1. Execução própria.',
    '11.2. Dotações a informar.'
  ]);
  assert.ok(tx.indexOf('Não se aplica.') >= 0, 'anexo opcional vazio');
  const tabelas = doc1.paragrafos.filter((x) => x.tipo === 'TABELA' && /^Risco/.test(x.linhas[0][0].texto));
  assert.strictEqual(tabelas.length, 2, 'uma tabela por risco do grupo');
  assert.strictEqual(tabelas[0].linhas[0][0].texto, 'Risco 01: Atraso');
  assert.strictEqual(tabelas[1].linhas[0][0].texto, 'Risco 02: Indisponibilidade');
  assert.strictEqual(tabelas[1].linhas[2][1].texto, 'Redundância – COTIC');

  // Concluir a dotação: o TR é gerado de novo, agora com as dotações
  S.Variaveis.definirVarias(p.id, { dotacoes: JSON.stringify([{ codigo: '19100001.04.122.412.13256.15.449140.1.754.3220059.1.4.01', fonte: 'BID' }]) }, 'DOTACAO');
  const proc = S.repo('Processos').obter(p.id);
  const r = S.DocumentoService.regerarDependentes(proc, { codigo: 'DOTACAO', nome: 'Dotação orçamentária' }, null);
  assert.strictEqual(r.length, 1);
  assert.match(r[0], /nova versão com os dados de "Dotação orçamentária"/);
  const trs = S.repo('Documentos').filtrar((x) => x.processoId === p.id && x.tipoCodigo === 'TR');
  assert.strictEqual(trs.length, 2);
  const novo = trs.find((x) => x.id !== g1.id) || trs[trs.length - 1];
  const tx2 = env.estado.docs[novo.fileId].paragrafos.filter((x) => x.tipo !== 'TABELA').map((x) => x.texto);
  const i = tx2.indexOf('11.2. Dotações:');
  assert.ok(i > 0, tx2.join('\n'));
  assert.deepStrictEqual(tx2.slice(i + 1, i + 3), ['19100001.04.122.412.13256.15.449140.1.754.3220059.1.4.01 (BID)',
    '11.2.1. Gestão/Unidade: 19100001; Elemento: 449140; Fonte: 754.3220059.']);
  // Sem TR gerado antes: nada a fazer
  const p2 = env.ok('criarProcesso', { titulo: 'TR2', objeto: 'X', naturezaObjeto: 'Serviço' });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(S.DocumentoService.regerarDependentes(S.repo('Processos').obter(p2.id), { codigo: 'DOTACAO', nome: 'D' }, null))), []);
});

teste('Justificativa da natureza continuada (migração 21): item da Portaria em lista, modelo e item no TR', () => {
  const env = carregar();
  env.ctx.setup();
  const S = env.ctx;
  const campo = (e, k) => S.ConfigService.carregar().cfg_Campos.find((c) => c.etapaCodigo === e && c.chave === k);
  const item = campo('NATUREZA', 'itemJustificativa');
  assert.strictEqual(item.tipo, 'selecao');
  const ops = item.opcoes.split(';');
  assert.strictEqual(ops.length, 34);
  assert.strictEqual(ops[6], 'VII. Fornecimento de passagens aéreas nacionais e internacionais');
  assert.strictEqual(ops[22], 'XXIII. Serviço de manutenção preventiva e corretiva em solução de TI');
  assert.strictEqual(campo('TR', 'itemPortaria94').valorPadrao, '[AUTO]{{itemJustificativa}}');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(S.ConfigService.assinaturas('JUSTIFICATIVA').map((a) => a.signatario))),
    ['{{responsavelTecnico}}', 'Thiago Barcelos dos Santos', 'Guilherme França Moraes']);

  const pasta = S.DriveService.raiz().createFolder('Templates');
  const d = env.estado.criarDoc('Template Justificativa natureza continuada (sistema)', [
    'Processo n°{{numeroSuite}}',
    'Cumprimentando-o cordialmente, reporto-me à {{procedimentoContratacao}}, com o objetivo de {{objetoContratacao}}.',
    '{{fundamentacaoContinuidade}}',
    'O serviço é enquadrado como CONTINUADO, conforme especificado no item {{itemJustificativa}}, da PORTARIA Nº 94/2024, sendo a vigência plurianual mais vantajosa considerando {{vantagemPlurianual}}.',
    'Por todo o exposto, considerando que {{impactoAusencia}}, conclui-se que os serviços a serem contratados {{procedimentoEmTela}} são de natureza continuada.',
    '{{responsavelTecnico}}'
  ]);
  S.DriveApp.getFileById(d.getId()).moveTo(pasta);
  const p = env.ok('criarProcesso', { titulo: 'NC', objeto: 'Suporte técnico ao SGS', naturezaObjeto: 'Serviço', numeroSuite: '19001.1/2026-64' });
  env.novaExecucao();
  const w = env.ok('abrirEtapa', p.id, 'NATUREZA');
  assert.match(txt(w.valores.vantagemPlurianual), /^ser crucial para garantir/);
  S.Variaveis.definirVarias(p.id, { naturezaContinua: 'SIM', contratadaEtice: 'SIM', itemJustificativa: ops[22],
    fundamentacaoContinuidade: '<p>Atualmente a SEFAZ-CE utiliza o SGS.</p>', vantagemPlurianual: '<p>a estabilidade das operações</p>',
    impactoAusencia: 'a ausência do suporte comprometeria o SGS' }, 'NATUREZA');
  assert.ok(env.ok('testarGeracaoDocumento').filter((x) => /Modelo/.test(x.passo)).every((x) => x.ok), 'sem marcadores desconhecidos');
  const tx = env.estado.docs[env.ok('gerarDocumento', p.id, 'JUSTIFICATIVA', '').fileId].paragrafos.map((x) => x.texto);
  assert.deepStrictEqual(tx.slice(0, 5), [
    'Processo n°19001.1/2026-64',
    'Cumprimentando-o cordialmente, reporto-me à Contratação Direta da Empresa de Tecnologia da Informação do Ceará – ETICE, com o objetivo de contratação de suporte técnico ao SGS.',
    'Atualmente a SEFAZ-CE utiliza o SGS.',
    'O serviço é enquadrado como CONTINUADO, conforme especificado no item XXIII. Serviço de manutenção preventiva e corretiva em solução de TI, da PORTARIA Nº 94/2024, sendo a vigência plurianual mais vantajosa considerando a estabilidade das operações.',
    'Por todo o exposto, considerando que a ausência do suporte comprometeria o SGS, conclui-se que os serviços a serem contratados na contratação direta em tela são de natureza continuada.'
  ]);
  // TR: item 3.1.2 já preenchido com o item escolhido
  env.novaExecucao();
  const wt = env.ok('abrirEtapa', p.id, 'TR');
  assert.strictEqual(wt.valores.itemPortaria94, ops[22]);
  assert.strictEqual(txt(wt.valores.justificativaVigencia), 'Sendo a vigência plurianual mais vantajosa considerando a estabilidade das operações.');
});

// ------------------------------------------------------------------ execução
let falhas = 0;
let total = 0;
[{ rotulo: 'com o serviço avançado Google Sheets API', modo: {} },
  { rotulo: 'sem o serviço avançado (SpreadsheetApp)', modo: { semSheetsApi: true } }].forEach(({ rotulo, modo }) => {
  MODO = modo;
  console.log('\n' + rotulo + ':');
  testes.forEach(({ nome, fn }) => {
    total++;
    try {
      fn();
      console.log('  ✔ ' + nome);
    } catch (e) {
      falhas++;
      console.log('  ✘ ' + nome + '\n    ' + (e.stack || e).split('\n').slice(0, 6).join('\n    '));
    }
  });
});
console.log('\n' + (total - falhas) + '/' + total + ' testes passaram.');
process.exit(falhas ? 1 : 0);
