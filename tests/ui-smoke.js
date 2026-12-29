/**
 * Teste de fumaça da interface: abre a SPA no Chromium (Playwright) com
 * google.script.run ligado ao back-end simulado e percorre as telas
 * principais, falhando se houver erro de JavaScript.
 * Uso: node tests/ui-smoke.js [pasta-para-screenshots]
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { chromium } = require('playwright');
const { criarAmbiente } = require('./gas-mock');

const SRC = path.join(__dirname, '..', 'src');
const saida = process.argv[2];

function backend() {
  const { ctx, estado } = criarAmbiente({ semSheetsApi: !!process.env.SEM_SHEETS_API });
  // Logo simulado do SUITE (no Apps Script ele é lido do Drive)
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="40"><rect width="120" height="40" rx="6" fill="#0b6e4f"/>' +
    '<text x="60" y="27" font-family="Arial" font-size="20" font-weight="bold" fill="#fff" text-anchor="middle">SUITE</text></svg>';
  estado.arquivos['1tCyDEoBOZ4DfYy654leem4ev7YgVKM_L'] = {
    getBlob: () => ({ getContentType: () => 'image/svg+xml', getBytes: () => Array.from(Buffer.from(svg)) })
  };
  vm.createContext(ctx);
  fs.readdirSync(SRC).filter((f) => f.endsWith('.js')).sort()
    .forEach((f) => vm.runInContext(fs.readFileSync(path.join(SRC, f), 'utf8'), ctx, { filename: f }));
  ctx.setup();
  // Aba "Unidades Demandantes" (mantida pela equipe na planilha)
  const aba = ctx.Db.planilha().insertSheet('Unidades Demandantes');
  [['UNI_ID', 'UNI_Sigla', 'UNI_Descricao'], ['1', 'SEFAZ', 'SECRETARIA DA FAZENDA'], ['2', 'COTIC', 'COORDENADORIA DE TECNOLOGIA DA INFORMAÇÃO'],
    ['3', 'CESOP', 'CÉLULA DE SOLUÇÕES E PROJETOS'], ['4', 'ASCOI', 'ASSESSORIA DE CONTROLE INTERNO E OUVIDORIA'], ['5', 'NUPAT', 'NÚCLEO DE GESTÃO DE PROCESSOS ADM TRIBUTÁRIOS']].forEach((l) => aba.appendRow(l));
  vm.runInContext('Db.gravar(); ConfigService.limparCache();', ctx);
  const fn = (metodo, args, tela) => {
    vm.runInContext('Db.gravar(); _repos = {}; ConfigService._memo = null; Auth._usuario = null; Db._ss = null; Db._sheets = {}; Db._id = null; Utils._props = null; Workflow._cacheAlc = null;', ctx);
    return ctx.apiCall(metodo, args, tela);
  };
  fn.estado = estado;
  return fn;
}

function montarHtml() {
  const ler = (n) => fs.readFileSync(path.join(SRC, n + '.html'), 'utf8');
  const ponte = `<script>
    // Simula google.script.run / history / url do Apps Script
    window.google = { script: {
      run: (function mk(ok, fail) {
        return { withSuccessHandler: (f) => mk(f, fail), withFailureHandler: (f) => mk(ok, f),
          apiCall: (m, a, t) => window.__api(m, a, t || null).then(ok, fail) };
      })(),
      history: {
        push: (st, par, h) => history.pushState(null, '', '#' + h),
        replace: (st, par, h) => history.replaceState(null, '', '#' + h),
        setChangeHandler: (fn) => window.addEventListener('popstate', () => fn({ location: { hash: location.hash.slice(1) } }))
      },
      url: { getLocation: (cb) => setTimeout(() => cb({ hash: location.hash.slice(1), parameter: {} })) }
    } };
  </script>`;
  return ler('Index')
    .replace("<?!= incluir('Estilos') ?>", () => ler('Estilos')) // função: evita a interpretação de $$ e $'
    .replace(/<\?!= incluir\('(Js_\w+)'\) \?>/g, (m, nome) => (nome === 'Js_Base' ? ponte : '') + ler(nome));
}

(async () => {
  const api = backend();
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: saida ? 2 : 1 });
  const erros = [];
  page.on('pageerror', (e) => erros.push(e.message));
  page.on('console', (m) => process.env.DEBUG && console.log('[browser]', m.text()));
  // O sistema não deve usar os pop-ups nativos do navegador (alert/confirm/prompt)
  page.on('dialog', (d) => { erros.push('Pop-up nativo do navegador usado: ' + d.message()); d.dismiss(); });
  // Confirma o pop-up do sistema (botão principal = último)
  const confirmarPopup = async (nomeFoto) => {
    await page.waitForSelector('#dialogo .dlg');
    if (nomeFoto) await foto(nomeFoto);
    await page.click('#dialogo .pe .btn:last-child');
    await page.waitForSelector('#dialogo.oculto', { state: 'attached' });
  };
  await page.exposeFunction('__api', (m, a, t) => api(m, a, t));
  const html = montarHtml();
  await page.route('http://app.local/**', (r) => r.fulfill({ contentType: 'text/html', body: html }));
  await page.goto('http://app.local/exec');
  const hash = () => page.evaluate(() => decodeURIComponent(location.hash));
  const esperarHash = (h) => page.waitForFunction((esp) => decodeURIComponent(location.hash) === esp, h);
  const foto = async (n) => saida && page.screenshot({ path: path.join(saida, n + '.png') });
  const esperarCarregar = () => page.waitForFunction(() => !document.querySelector('.carregando') && document.querySelector('#ocupado').classList.contains('oculto'));

  await page.waitForSelector('.kpis');
  await esperarHash('#/painel');
  await page.click('#menu a[data-view=novo]');
  await esperarHash('#/novo-processo');
  if (!(await page.$('#form-novo [name=dataAberturaSuite]'))) throw new Error('Novo processo deveria ter a data de abertura no SUITE');
  await page.fill('[name=titulo]', 'Novo contrato SGS');
  await page.fill('[name=objeto]', 'Sustentação e evolução do SGS');
  await page.selectOption('[name=naturezaObjeto]', 'Serviço');
  // Setor demandante: lista com pesquisa (filtra pela sigla ou pelo nome ao digitar)
  const setor = '#form-novo [name=setorDemandante]';
  await page.click(setor);
  await page.waitForSelector('#form-novo .combo-lista .combo-item');
  if ((await page.$$('#form-novo .combo-item')).length !== 5) throw new Error('Ao entrar no campo, a lista deveria mostrar todas as unidades');
  // "ces": siglas que começam com CES; "PROCESSOS" (texto no meio da palavra) não entra
  await page.fill(setor, 'ces');
  await page.waitForFunction(() => document.querySelectorAll('#form-novo .combo-item').length === 1);
  if (!(await page.$('#form-novo .combo-item:has-text("CESOP")'))) throw new Error('"ces" deveria trazer só a CESOP');
  // Palavras do nome pelo começo, em qualquer ordem
  await page.fill(setor, 'gestao proc');
  await page.waitForFunction(() => document.querySelectorAll('#form-novo .combo-item').length === 1);
  if (!(await page.$('#form-novo .combo-item:has-text("NUPAT")'))) throw new Error('"gestao proc" deveria trazer a NUPAT');
  await page.fill(setor, 'informa');
  await page.waitForFunction(() => document.querySelectorAll('#form-novo .combo-item').length === 1);
  await foto('22-setor-pesquisa');
  await page.click('#form-novo .combo-item:has-text("COTIC")');
  if (await page.inputValue(setor) !== 'COTIC') throw new Error('Unidade escolhida deveria gravar a sigla');
  // Digitado e não escolhido: sem opção na lista, o campo é limpo ao sair
  await page.fill(setor, 'xyz');
  await page.click('[name=titulo]');
  if (await page.inputValue(setor) !== '') throw new Error('Unidade fora da lista deveria ser limpa');
  await page.fill(setor, 'cotic');
  await page.keyboard.press('Enter');
  if (await page.inputValue(setor) !== 'COTIC') throw new Error('Enter deveria escolher a unidade destacada');
  await page.waitForSelector('a.logo-externo[href="https://suite.ce.gov.br/"] img');
  if (await page.inputValue('[name=responsavelTecnico]') !== 'Daniel Boyadijan') throw new Error('Responsável técnico padrão ausente');
  await foto('0-novo-processo');
  await page.click('text=Criar processo');
  await page.waitForSelector('.timeline');
  await esperarCarregar();

  // URL do processo: número + etapa atual
  await esperarHash('#/processo/CESOP-' + new Date().getFullYear() + '-001/etapa/ABRIR_SUITE');
  const NUM = 'CESOP-' + new Date().getFullYear() + '-001';
  // Etapa 1: Abrir processo SUITE (logo do SUITE no canto superior direito)
  await page.waitForSelector('#area-trabalho a.logo-externo[target=_blank] img');
  await foto('1-abrir-suite');
  await page.fill('[name=numeroSuite]', '12345/2026');
  await page.fill('[name=dataAberturaSuite]', '2026-11-10');
  await page.click('text=Salvar dados');
  await page.waitForSelector('.ok-box', { timeout: 8000 }).catch(async (e) => {
    console.error('toast:', await page.textContent('#toasts'), 'erros:', erros);
    throw e;
  });
  // Um só botão "Concluir etapa" (rodapé); a barra de salvar só leva até ele
  if ((await page.$$('[data-acao=concluir]')).length !== 1) throw new Error('Deveria haver um único botão Concluir etapa');
  await foto('8a-barra-tudo-pronto');
  await page.click('#resumo-pend [data-acao=irConcluir]');
  await page.waitForTimeout(500);
  await foto('8b-rodape-concluir');
  await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'obs-concluir', null, { timeout: 4000 });
  await page.click('[data-acao=concluir]');
  await confirmarPopup('8-popup-concluir');
  await page.waitForFunction(() => /Elaborar DFD/.test(document.querySelector('#area-trabalho h2')?.textContent || ''));
  await esperarCarregar();
  await foto('2-etapa-dfd');

  await esperarHash('#/processo/' + NUM + '/etapa/DFD');
  await page.waitForSelector('#bloco-form .linha [name=quantidadeDFD]');
  const mesmaLinha = await page.evaluate(() => {
    const a = document.querySelector('[name=quantidadeDFD]').getBoundingClientRect();
    const b = document.querySelector('[name=unidadeMedidaDFD]').getBoundingClientRect();
    return Math.abs(a.top - b.top) < 5 && b.left > a.right;
  });
  if (!mesmaLinha) throw new Error('Quantidade e Unidade deveriam ficar na mesma linha');

  // Salvamento automático: o indicador mostra "Salvo automaticamente" e o valor sobrevive à troca de aba
  const trocarAbaEVoltar = async () => {
    await page.click('[data-aba=documentos]');
    await esperarCarregar();
    await page.click('[data-aba=fluxo]');
    await esperarCarregar();
    await page.waitForSelector('[name=quantidadeDFD]');
  };
  await page.fill('[name=quantidadeDFD]', '7');
  await page.waitForFunction(() => /Salvo automaticamente/.test(document.querySelector('.status-salvar')?.textContent || ''), null, { timeout: 8000 });
  await trocarAbaEVoltar();
  if (await page.inputValue('[name=quantidadeDFD]') !== '7') throw new Error('Salvamento automático: valor perdido ao trocar de aba');
  // Digitar e sair logo em seguida (antes do salvamento automático): salva antes de trocar de aba
  await page.fill('[name=quantidadeDFD]', '9');
  await trocarAbaEVoltar();
  if (await page.inputValue('[name=quantidadeDFD]') !== '9') throw new Error('Salvamento automático: valor perdido ao sair antes do salvamento');

  // Pendências: lista, marcas "pendente" nos campos e resumo na barra de salvar acompanham o salvamento automático
  const pendencias = () => page.evaluate(() => ({
    lista: document.querySelectorAll('#pend-etapa .pend li').length,
    marcas: [...document.querySelectorAll('#bloco-form .tag-pend')].length,
    resumo: document.querySelector('#resumo-pend')?.textContent || '',
    concluir: !document.querySelector('.rodape-etapa [data-acao=concluir]')?.disabled
  }));
  let pd = await pendencias();
  if (pd.lista < 1 || pd.marcas !== pd.lista || !new RegExp('Faltam ' + pd.lista + ' pend').test(pd.resumo) || pd.concluir) {
    throw new Error('Pendências da etapa: ' + JSON.stringify(pd));
  }
  const n0 = pd.lista;
  await page.selectOption('[name=unidadeMedidaDFD]', { index: 1 });
  await page.waitForFunction((n) => document.querySelectorAll('#pend-etapa .pend li').length === n - 1, n0, { timeout: 8000 });
  pd = await pendencias();
  if (pd.marcas !== n0 - 1 || !new RegExp('Faltam ' + (n0 - 1) + ' pend').test(pd.resumo)) throw new Error('Pendências após salvar: ' + JSON.stringify(pd));
  await foto('25-pendencias-ao-vivo');

  // Abas atualizam a URL
  for (const aba of ['documentos', 'diligencias', 'dados', 'historico']) {
    await page.click(`[data-aba=${aba}]`);
    await esperarCarregar();
    await esperarHash('#/processo/' + NUM + '/' + aba);
  }
  // Voltar do navegador retorna à aba anterior
  await page.goBack();
  await esperarHash('#/processo/' + NUM + '/dados');
  await page.waitForSelector('#form-dados');
  // Clique numa etapa concluída da linha do tempo
  await page.click('[data-aba=fluxo]');
  await esperarCarregar();
  await page.click('.timeline .item:has-text("Abrir processo SUITE")');
  await esperarHash('#/processo/' + NUM + '/etapa/ABRIR_SUITE');
  // Link direto (copiado/compartilhado) abre a etapa indicada
  await page.goto('http://app.local/exec#/processo/' + NUM + '/etapa/DFD');
  await page.reload();
  await page.waitForFunction(() => /Elaborar DFD/.test(document.querySelector('#area-trabalho h2')?.textContent || ''));
  await page.goto('http://app.local/exec#/processo/' + NUM + '/documentos');
  await page.reload();
  await page.waitForSelector('[data-aba=documentos].ativo');
  // ---------------- ETP (13 incisos) em um segundo processo, preparado via API
  const ok = (m, ...a) => { const r = JSON.parse(api(m, a)); if (!r.ok) throw new Error(m + ': ' + r.erro); return r.data; };
  const pdf = (n) => ({ nome: n, mimeType: 'application/pdf', base64: Buffer.from(n).toString('base64') });
  const p2 = ok('criarProcesso', { titulo: 'Sustentação SGS 2027', objeto: 'Sustentação e evolução do SGS' });
  const aberta = (cod) => ok('detalharProcesso', p2.id).tarefas.find((t) => t.etapaCodigo === cod && t.status === 'ABERTA');
  let t2 = aberta('ABRIR_SUITE');
  ok('salvarCampos', t2.id, { numeroSuite: '55555/2026', dataAberturaSuite: '2026-11-10', naturezaObjeto: 'Serviço' });
  ok('concluirTarefa', t2.id, '');
  t2 = aberta('DFD');
  ok('salvarCampos', t2.id, { unidadeDemandante: 'CESOP', grauPrioridade: 'Alta', quantidadeDFD: 12000, unidadeMedidaDFD: 'UST (Unidade de Serviço Técnico)',
    descricaoNecessidade: 'Garantir a continuidade da sustentação e evolução do SGS, sistema crítico para a gestão estadual.' });
  ok('abrirTarefa', t2.id).checklist.filter((i) => i.obrigatorio).forEach((i) => ok('marcarChecklist', t2.id, i.id, true));
  ok('anexarDocumento', p2.id, 'DFD', t2.id, pdf('DFD assinado.pdf'));
  ok('concluirTarefa', t2.id, '');
  t2 = aberta('CONSULTA_ETICE');
  ok('salvarCampos', t2.id, { resultadoConsultaEtice: 'Favorável' });
  ok('registrarEnvio', t2.id, 'Ofício 10/2026', '2026-11-01');
  ok('registrarRetorno', t2.id, 'Resposta ETICE', '2026-11-05');
  ok('anexarDocumento', p2.id, 'CONSULTA_ETICE', t2.id, pdf('Consulta ETICE.pdf'));
  ok('concluirTarefa', t2.id, '');
  ok('salvarCotacao', p2.id, { item: 'UST', quantidade: 12000, fornecedor: 'Empresa A', valorUnitario: 180 });
  ok('salvarCotacao', p2.id, { item: 'UST', quantidade: 12000, fornecedor: 'Empresa B', valorUnitario: 220 });

  await page.goto('http://app.local/exec#/processo/' + p2.numero + '/etapa/ETP');
  await page.reload();
  await page.waitForSelector('#bloco-form details.secao');
  if ((await page.$$('#bloco-form details.secao')).length !== 13) throw new Error('ETP deveria ter 13 seções');
  // Inciso I já preenchido com a necessidade do DFD (etiqueta "automático", editável)
  if (!(await page.textContent('[name=etpNecessidade]')).startsWith('Garantir a continuidade')) throw new Error('Necessidade do DFD não preenchida');
  await page.waitForSelector('details[data-secao=etpNecessidade] summary .tag-auto');
  await foto('18-etp-automatico');
  // Sem "Não se aplica": todos os itens são texto obrigatório
  if (await page.$('[name=etpImpactosAmbientais_nsa]')) throw new Error('O ETP não deveria ter "Não se aplica"');
  await page.fill('[name=etpImpactosAmbientais]', 'Serviço de TI sem impacto ambiental relevante.');
  await page.selectOption('[name=contratadaEtice]', 'NAO');
  await page.click('text=Salvar dados');
  await esperarCarregar();
  // Item 9: com o texto preenchido e o PCA ainda vazio, a seção continua aberta (campos de PCA visíveis)
  await page.fill('[name=etpPrevisaoPca]', 'Item 12 do PCA 2026.');
  await page.click('text=Salvar dados');
  await esperarCarregar();
  if (!(await page.isVisible('details[data-secao=etpPrevisaoPca] [name=itemPCA]'))) throw new Error('Item / referência no PCA deveria aparecer sem clicar em editar');
  if (await page.inputValue('[name=valorEstimadoEtp]') !== '2400000') throw new Error('Valor estimado (média da pesquisa adiantada) incorreto');
  if (!(await page.$('div:has(> [name=valorEstimadoEtp]) .tag-auto'))) throw new Error('Valor estimado deveria ter a etiqueta "automático"');
  const textos = { etpPrevisaoPca: 'Item 12 do PCA 2026.', etpRequisitos: 'Equipe com experiência em Java.', etpQuantidades: '12.000 UST/ano.',
    etpLevantamentoMercado: 'Foram avaliadas fábrica de software e alocação.', etpEstimativaValor: 'Média das propostas recebidas.',
    etpSolucao: 'Fábrica de software por UST.', etpParcelamento: 'Solução única, não parcelada.', etpResultados: 'Continuidade do SGS.',
    etpProvidencias: 'Designação de fiscais.', etpCorrelatas: 'Hospedagem do SGS.', etpPosicionamento: 'A contratação é adequada.', formaSolucao: 'pregão eletrônico' };
  await page.click('[data-acao=expandirSecoes]');
  for (const [k, v] of Object.entries(textos)) await page.fill('[name=' + k + ']', v);
  await page.selectOption('[name=fonteRecursosEtp]', 'Tesouro');
  if (await page.isVisible('[name=produtoProfisco]')) throw new Error('Produto PROFISCO só aparece com BID');
  await page.selectOption('[name=fonteRecursosEtp]', 'BID');
  await page.waitForSelector('[name=produtoProfisco]', { state: 'visible' });
  await page.selectOption('[name=fonteRecursosEtp]', 'Tesouro');
  // Colar do Word/Google Docs: formatação mantida (negrito, lista, tabela) e lixo do Word removido
  const colado = '<html><head><style>p{color:red}</style></head><body><b style="font-weight:normal" id="docs-internal-guid-1">' +
    '<p><span style="font-weight:700">Requisitos</span> da contratação:</p><ul><li><p>Equipe com <i>experiência</i> em Java;</p></li>' +
    '<li><p>Plantão 24x7.</p></li></ul></b>' +
    '<p class="MsoListParagraph" style="mso-list:l0 level1 lfo1"><span style="mso-list:Ignore">1.<span> </span></span>Primeiro passo</p>' +
    '<p class="MsoListParagraph" style="mso-list:l0 level1 lfo1"><span style="mso-list:Ignore">2.<span> </span></span>Segundo passo</p>' +
    '<table><tr><td>Perfil</td><td>Qtd</td></tr><tr><td>Analista</td><td>2</td></tr></table><script>window.x=1</script></body></html>';
  await page.click('[name=etpRequisitos]');
  await page.evaluate((html) => document.execCommand('selectAll'), null);
  await page.evaluate((html) => {
    const dt = new DataTransfer();
    dt.setData('text/html', html);
    dt.setData('text/plain', 'Requisitos da contratação');
    document.querySelector('[name=etpRequisitos]').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, colado);
  const htmlEditor = await page.$eval('[name=etpRequisitos]', (e) => RICO.limpar(e.innerHTML));
  const esperado = '<p><strong>Requisitos</strong> da contratação:</p><ul><li>Equipe com <em>experiência</em> em Java;</li><li>Plantão 24x7.</li></ul>' +
    '<ol><li>Primeiro passo</li><li>Segundo passo</li></ol><table><tr><td>Perfil</td><td>Qtd</td></tr><tr><td>Analista</td><td>2</td></tr></table>';
  if (htmlEditor !== esperado) throw new Error('Texto colado com formatação incorreta:\n' + htmlEditor);
  await page.selectOption('[name=registradoPCA]', 'SIM');
  await page.click('text=Salvar dados');
  await esperarCarregar();
  if (ok('detalharProcesso', p2.id).variaveis.etpRequisitos !== esperado) throw new Error('Formatação não gravada');
  await page.$eval('details[data-secao=etpRequisitos]', (d) => { d.open = true; d.scrollIntoView(); });
  await foto('19-texto-colado-formatado');
  // Sem alteração, o valor gravado é devolvido igual (não marca o campo como alterado)
  if (!(await page.$eval('[name=etpRequisitos]', (e) => RICO.valor(e) === S.tar.valores.etpRequisitos))) throw new Error('Editor sem alteração deveria devolver o valor gravado');
  await page.click('label:has-text("ETP revisado") input');
  await esperarCarregar();
  await page.waitForFunction(() => /13 de 13/.test(document.querySelector('#bloco-form h3').textContent));
  await foto('4-etp-incisos');
  // Gera o ETP e controla as assinaturas no SUITE
  await page.click('details[data-secao=etpEstimativaValor] summary');
  await page.$eval('details[data-secao=etpEstimativaValor]', (d) => { d.open = true; d.scrollIntoView(); });
  if (!(await page.$('details[data-secao=etpEstimativaValor] [name=valorEstimadoEtp]'))) throw new Error('Valor estimado deveria estar dentro do item 6');
  await foto('14-etp-item6-valor');
  await page.click('[data-acao=gerarDoc]');
  await esperarCarregar();
  // Sem abrir aba automaticamente (seria bloqueado): aviso com botão "Abrir documento"
  await page.waitForSelector('.toast a:has-text("Abrir documento")');
  // Assinatura em um passo: pop-up com os signatários e a data
  await page.click('[data-acao=assinarSuite]');
  await page.waitForSelector('#dialogo .dlg-assinante');
  if ((await page.$$('#dialogo .dlg-assinante')).length !== 3) throw new Error('ETP deveria listar 3 signatários');
  await confirmarPopup('9-popup-assinatura');
  await esperarCarregar();
  await page.waitForSelector('.assinaturas .assinante.ok');
  if (await page.$('[data-acao=assinarSuite]')) throw new Error('Depois de assinado, o botão Assinar no SUITE deveria sumir');
  await page.waitForSelector('.ok-box');
  await foto('5-etp-assinado');
  await page.click('[data-acao=concluir]');
  await confirmarPopup();
  await esperarCarregar();
  await page.waitForFunction(() => document.querySelectorAll('.timeline .item .bola').length > 0 &&
    /Natureza contínua|Pesquisar Código|Pesquisa de Preço/.test(document.querySelector('#area-trabalho h2')?.textContent || ''));

  // Mudou de etapa: a tela volta para o topo
  if (await page.evaluate(() => window.scrollY) > 0) throw new Error('Ao mudar de etapa a tela deveria ir para o topo');

  // ---------------- Natureza contínua: a justificativa aparece na mesma tela quando a resposta é SIM
  await page.goto('http://app.local/exec#/processo/' + p2.numero + '/etapa/NATUREZA');
  await page.reload();
  await page.waitForSelector('#bloco-decisao [name=naturezaContinua]');
  if (await page.isVisible('details[data-secao=fundamentacaoContinuidade]')) throw new Error('Justificativa só deveria aparecer com SIM');
  await page.check('#bloco-decisao [value=SIM]');
  await page.waitForSelector('details[data-secao=fundamentacaoContinuidade]', { state: 'visible' });
  await foto('15-natureza-justificativa');

  // ---------------- Adiantar uma etapa futura (TR) com a tabela de riscos
  await page.click('.timeline .item.futura:has-text("Elaborar TR")');
  await page.waitForSelector('.info-linha.adiantar');
  if (await page.$('[data-acao=concluir]')) throw new Error('Etapa adiantada não pode ser concluída');
  await esperarHash('#/processo/' + p2.numero + '/etapa/TR');
  // Texto sugerido já preenchido (seção fechada, com a etiqueta "automático")
  await page.waitForSelector('details[data-secao=trRecebimento]:not([open]) summary .tag-auto');
  const risco = '.campo-tabela[data-tabela=trRiscos]';
  await page.fill(risco + ' tr.linha-tab >> nth=0 >> [data-col=risco]', 'Atraso na entrega');
  await page.click(risco + ' [data-acao=adicionarLinhaTab]');
  await page.fill(risco + ' tr.linha-tab >> nth=1 >> [data-col=risco]', 'Rotatividade da equipe');
  await page.selectOption(risco + ' tr.linha-tab >> nth=1 >> [data-col=probabilidade]', 'Alta');
  await page.click('#bloco-form [data-acao=salvarCampos]');
  await esperarCarregar();
  if ((await page.$$(risco + ' tr.linha-tab')).length !== 2) throw new Error('Os 2 riscos deveriam ter sido salvos');
  await page.waitForSelector('.timeline .item.adiantada:has-text("Elaborar TR")');
  await foto('16-tr-adiantado-riscos');

  // ---------------- Pesquisa de preço: descarte com motivo e item padronizado
  // Códigos do Catálogo SEPLAG: aparecem como itens da proposta na pesquisa de preço
  const tCod = ok('detalharProcesso', p2.id).tarefas.find((t) => t.etapaCodigo === 'COD_ITEM' && t.status === 'ABERTA');
  if (tCod) ok('salvarCampos', tCod.id, { itensCatalogo: [{ codigo: 'UST', referencia: 'Serviço técnico (UST)' }, { codigo: '45678', referencia: 'Treinamento' }] });
  else ok('salvarCamposEtapa', p2.id, 'COD_ITEM', { itensCatalogo: [{ codigo: 'UST', referencia: 'Serviço técnico (UST)' }, { codigo: '45678', referencia: 'Treinamento' }] });
  await page.goto('http://app.local/exec#/processo/' + p2.numero + '/etapa/PESQUISA_PRECO');
  await page.reload();
  await page.waitForSelector('#bloco-cot [data-acao=considerarCotacao]');
  // Cabeçalho: os sistemas de consulta ficam numa faixa própria, sem espremer o título
  if ((await page.$$('.externos .logo-externo')).length !== 4) throw new Error('Pesquisa de preço deveria ter 4 sistemas de consulta');
  const larguraTitulo = await page.$eval('#area-trabalho .topo-etapa h2', (h) => h.getBoundingClientRect().width);
  if (larguraTitulo < 300) throw new Error('Título da etapa espremido (' + larguraTitulo + 'px)');
  await foto('17-pesquisa-cabecalho');
  await page.click('#bloco-cot [data-acao=considerarCotacao] >> nth=1');
  await page.waitForSelector('#dialogo #dlg-campo');
  await page.click('#dialogo .pe .btn:last-child'); // sem motivo: não fecha
  if (!(await page.$('#dialogo .dlg'))) throw new Error('Descarte sem motivo não deveria ser aceito');
  await page.fill('#dlg-campo', 'Preço fora da média do mercado');
  await foto('10-descarte-cotacao');
  await page.click('#dialogo .pe .btn:last-child');
  await esperarCarregar();
  await page.waitForSelector('#bloco-cot .ajuda:has-text("Descartada: Preço fora da média do mercado")');
  // Proposta de um fornecedor: dados uma vez e o preço de cada código de item
  await page.$eval('details.proposta', (d) => d.scrollIntoView({ block: 'center' }));
  await foto('21-proposta-fechada');
  await page.click('#bloco-cot summary:has-text("Registrar proposta")');
  const linhasProp = '#form-prop tr.linha-prop';
  if ((await page.$$(linhasProp)).length !== 2) throw new Error('A proposta deveria listar os 2 códigos de item');
  if (!(await page.$eval(linhasProp + ' >> nth=0 >> [data-col=quantidade]', (e) => e.readOnly && e.value === '12000'))) {
    throw new Error('Item já cotado: quantidade travada igual às demais cotações');
  }
  if (await page.inputValue(linhasProp + ' >> nth=1 >> [data-col=unidade]') !== 'UST') throw new Error('Unidade do novo item deveria vir do DFD');
  await page.fill('#form-prop [name=fornecedor]', 'Empresa C');
  await page.fill('#form-prop [name=cnpj]', '11.111.111/0001-11');
  await page.fill(linhasProp + ' >> nth=0 >> [data-col=valorUnitario]', '205');
  await page.fill(linhasProp + ' >> nth=1 >> [data-col=valorUnitario]', '1500');
  await page.fill(linhasProp + ' >> nth=1 >> [data-col=quantidade]', '2');
  await foto('20-proposta-fornecedor');
  const antes = ok('calcularMapa', p2.id, 'MEDIA').itens.reduce((a, i) => a + i.cotacoes.length, 0);
  await page.click('[data-acao=salvarProposta]');
  await esperarCarregar();
  const mapaDepois = ok('calcularMapa', p2.id, 'MEDIA');
  if (mapaDepois.itens.reduce((a, i) => a + i.cotacoes.length, 0) !== antes + 2) throw new Error('A proposta deveria gerar 2 cotações');
  if (!mapaDepois.itens.find((i) => i.item === '45678').cotacoes.every((c) => c.fornecedor === 'Empresa C' && c.cnpj === '11.111.111/0001-11')) {
    throw new Error('Fornecedor e CNPJ informados uma vez para todos os itens');
  }
  // Arquivo escolhido sem clicar em "Anexar": botão destacado e aviso ao concluir
  await page.setInputFiles('#wt-arq', { name: 'orcamento.pdf', mimeType: 'application/pdf', buffer: Buffer.from('pdf') });
  await page.waitForSelector('#wt-btn-anexar.chamar');
  await foto('21-anexar-destacado');
  await page.evaluate(() => { ACOES.concluir(); }); // sem esperar o pop-up fechar (o botão só fica ativo sem pendências)
  await page.waitForSelector('#dialogo :text("Faltou clicar em “Anexar”")');
  await foto('22-aviso-anexar');
  await page.click('#dialogo .pe .btn:last-child');
  await page.waitForSelector('#dialogo .dlg', { state: 'detached' });
  if (!(await page.$('#wt-btn-anexar.chamar'))) throw new Error('Voltar: arquivo continua escolhido para anexar');

  // Endereço inválido cai no painel
  await page.goto('http://app.local/exec#/rota/que/nao/existe');
  await page.reload();
  await page.waitForSelector('.kpis');
  await page.click('#menu a[data-view=painel]');
  await page.waitForSelector('.kanban .cartao');
  await foto('3-painel');
  await page.click('#menu a[data-view=processos]');
  await page.waitForSelector('tr.clicavel');
  await esperarHash('#/processos');
  await page.click('#menu a[data-view=admin]');
  await page.waitForSelector('#form-usu');
  await esperarHash('#/admin');
  // Arquivos do sistema: todos na versão esperada; erros recentes listados
  await page.waitForFunction(() => /Todos os \d+ arquivos estão na versão esperada/.test(document.querySelector('#diag-arquivos')?.textContent || ''));
  await page.waitForFunction(() => !document.querySelector('#diag-erros .carregando'));
  await page.evaluate(() => document.querySelector('#card-diagnostico').scrollIntoView());
  await foto('24-arquivos-do-sistema');
  void hash;

  // ---------------- Tema claro/escuro
  await page.click('.tema [data-tema=escuro]');
  if (await page.evaluate(() => document.documentElement.dataset.tema) !== 'escuro') throw new Error('Tema escuro não aplicado');
  await page.goto('http://app.local/exec#/painel');
  await page.reload();
  await page.waitForSelector('.kpis');
  if (await page.evaluate(() => document.documentElement.dataset.tema) !== 'escuro') throw new Error('Tema escuro deveria ser lembrado');
  if (!(await page.$('.tema [data-tema=escuro].on'))) throw new Error('Botão do tema escuro deveria estar marcado');
  await page.waitForTimeout(300);
  await foto('11-escuro-painel');
  await page.goto('http://app.local/exec#/processo/' + p2.numero + '/etapa/PESQUISA_PRECO');
  await page.reload();
  await page.waitForSelector('#bloco-cot');
  await page.waitForTimeout(300);
  await foto('12-escuro-etapa');
  await page.goto('http://app.local/exec#/processo/' + p2.numero + '/etapa/ETP');
  await page.reload();
  await page.waitForSelector('#bloco-form details.secao');
  await page.waitForTimeout(300);
  await foto('13-escuro-etp');
  await page.click('.tema [data-tema=claro]');
  if (await page.evaluate(() => document.documentElement.dataset.tema) !== 'claro') throw new Error('Tema claro não aplicado');

  // Excluir processo pela lista: confirmação digitando o número
  const pex = ok('criarProcesso', { titulo: 'Processo para excluir', objeto: 'Teste', naturezaObjeto: 'Bem' });
  await page.goto('http://app.local/exec#/processos');
  await page.reload();
  const btnEx = '[data-acao=excluirProcesso][data-proc="' + pex.id + '"]';
  await page.waitForSelector(btnEx);
  await page.click(btnEx);
  await page.waitForSelector('#dialogo #dlg-campo');
  await page.fill('#dlg-campo', 'numero errado');
  await page.click('#dialogo .pe .btn:last-child');
  await page.waitForSelector('#dialogo.oculto', { state: 'attached' });
  if (!(await page.$(btnEx))) throw new Error('Número errado não deveria excluir');
  await page.click(btnEx);
  await page.waitForSelector('#dialogo #dlg-campo');
  await page.fill('#dlg-campo', pex.numero);
  await foto('23-excluir-processo');
  await page.click('#dialogo .pe .btn:last-child');
  await page.waitForSelector('.toast:has-text("excluído")');
  await esperarHash('#/processos');
  await page.waitForFunction((id) => !document.querySelector('[data-acao=excluirProcesso][data-proc="' + id + '"]'), pex.id);

  // Atualização pendente da configuração: aviso + botão para o administrador
  api.estado.props.CFG_VERSAO = '2';
  await page.goto('http://app.local/exec#/admin');
  await page.reload();
  await page.waitForSelector('#aviso-config [data-acao=atualizarConfiguracao]');
  await foto('6-aviso-atualizacao');
  await page.click('#aviso-config [data-acao=atualizarConfiguracao]');
  await confirmarPopup();
  await page.waitForSelector('#log-config:not(.oculto)');
  if (await page.$('#aviso-config [data-acao=atualizarConfiguracao]')) throw new Error('Aviso deveria sumir após aplicar');
  await foto('7-atualizacao-aplicada');

  await browser.close();
  if (erros.length) {
    console.error('Erros de JavaScript na interface:\n' + erros.join('\n'));
    process.exit(1);
  }
  console.log('UI ok: telas percorridas sem erros de JavaScript.');
})().catch((e) => { console.error(e); process.exit(1); });
