/**
 * Modelos (templates) de documentos em Google Docs.
 *
 * Onde ficam: na pasta "Templates" dentro da pasta raiz do sistema (a mesma
 * da planilha). O sistema usa só os arquivos com "(sistema)" no nome — os
 * modelos coloridos de referência ficam intocados. O tipo de documento é
 * reconhecido pelo nome: "Template ETP (sistema)", "Template DFD (sistema)",
 * "Template Mapa Comparativo (sistema)"... (código ou nome do tipo em
 * cfg_DocumentosTipo). Um modeloId informado em cfg_DocumentosTipo tem prioridade.
 *
 * Marcadores no modelo:
 *   {{chave}}                 valor do campo/variável (texto puro), ex.: {{numeroSuite}}
 *   {{chave|filtro}}          filtros: milhar (3.230), numero (1.297,00), moeda (R$ 1.297,00),
 *                             extenso (valor em reais por extenso), sigla, maiusculas,
 *                             minusculas, capitalizar, porExtenso (24 → vinte e quatro), 00 (zeros
 *                             à esquerda: 1 → 01) e troca de valores (SIM=x,NAO=y)
 *   {{chave|senao:texto}}     o texto quando o campo estiver vazio (ex.: senao:Não se aplica.)
 *   {{chave|marca:opção}}     "X" se o valor começa com a opção (sem acentos/maiúsculas), senão
 *                             espaço — para formulários "( X ) Pregão  (   ) Concorrência".
 *                             Valor com várias opções separadas por ";" marca qualquer uma.
 *   {{chave|quando:campo=opção}} o valor só quando o campo começa com a opção; senão "______"
 *                             (ex.: nº do contrato só na linha do aditivo escolhido)
 *   {{chave}} sozinho num parágrafo, sendo campo com formatação (seções do ETP...):
 *                             o texto entra com negrito, listas e tabelas; vazio, o parágrafo some
 *                             (ou fica o texto de {{chave|senao:...}})
 * Blocos de vários parágrafos (o marcador de início no começo do primeiro parágrafo e o de fim
 * no final do último; parágrafo que só tem o marcador some):
 *   {{BLOCO SE condição}} ... {{FIM BLOCO}}   o trecho só fica se a condição for verdadeira
 *   {{CAMPO chave}} ... {{FIM CAMPO}}         o trecho é trocado pelo texto do campo (o texto do
 *                             modelo entre os marcadores serve só de referência para quem edita)
 *   {{REPETIR lista}} ... {{FIM REPETIR}}     o trecho se repete para cada linha da lista:
 *                             dotacao, item ou um campo "tabela" (ex.: trRiscos), com os marcadores
 *                             {{lista.coluna}} e {{lista.n}}; filtro opcional:
 *                             {{REPETIR trRiscos SE grupo == Solução de TI}}
 *   tabela com {{REPETIR lista ...}} numa célula: a tabela inteira se repete para cada linha
 *   {{SE condição}} no início do parágrafo: o parágrafo só fica se a condição for verdadeira
 *                             (mesma sintaxe das transições, ex.: {{SE bid == SIM}})
 *   linha de tabela com {{item.campo}}: repetida para cada item da pesquisa de preços
 *                             (item.n, item.codigo, item.descricao, item.unidade, item.quantidade,
 *                             item.valorUnitario, item.valorTotal); célula só com número vira o nº do item
 *   parágrafo com {{dotacao.campo}}: repetido para cada dotação orçamentária
 *                             (dotacao.n, dotacao.codigo, dotacao.fonte e, tiradas do código,
 *                             dotacao.gestao, dotacao.programa, dotacao.elemento, dotacao.fonteRecurso)
 *   {{TABELA_MAPA}} sozinho num parágrafo: tabela do mapa comparativo (item × fornecedor)
 * Dados extras: dataExtenso, termoContratacao (contratação/aquisição), objetoContratacao
 *   (= objetoTermo + objetoComplemento, ex.: "aquisição" + " de microcomputadores"),
 * limiteMapa (40), metodoEstimativaNome, fontesRecursos (fontes das dotações, ex.: "Tesouro; BID"),
 * unidadeDemandanteNome ("Coordenação de ... – COTIC/SEFAZ-CE"), procedimentoContratacao e procedimentoEmTela
 * (pregão ou contratação direta da ETICE) e, para condições, temDotacao (SIM/NAO).
 */
var Modelos = {
  SUFIXO: '(sistema)',
  PASTA: /^templates?$/i,
  MIME_DOC: 'application/vnd.google-apps.document',
  EXTRAS: ['dataExtenso', 'termoContratacao', 'objetoContratacao', 'objetoTermo', 'objetoComplemento', 'limiteMapa', 'metodoEstimativaNome', 'fontesRecursos', 'unidadeDemandanteNome', 'procedimentoContratacao', 'procedimentoEmTela', 'TABELA_MAPA'],
  CAMPOS_ITEM: ['n', 'codigo', 'descricao', 'unidade', 'quantidade', 'valorUnitario', 'valorTotal'],
  CAMPOS_DOTACAO: ['n', 'codigo', 'fonte', 'gestao', 'programa', 'elemento', 'fonteRecurso'],

  // ------------------------------------------------------------ localizar

  /** Pasta "Templates" dentro da pasta raiz (ou null). */
  pasta: function () {
    var it = DriveService.raiz().getFolders();
    while (it.hasNext()) {
      var p = it.next();
      if (this.PASTA.test(String(p.getName()).trim())) return p;
    }
    return null;
  },

  /** Modelos "(sistema)" da pasta Templates: [{id, nome}]. */
  arquivos: function () {
    var pasta = this.pasta();
    if (!pasta) return [];
    var r = [];
    var it = pasta.getFiles();
    while (it.hasNext()) {
      var f = it.next();
      if (f.getMimeType() === this.MIME_DOC && String(f.getName()).toLowerCase().indexOf(this.SUFIXO) >= 0) {
        r.push({ id: f.getId(), nome: f.getName() });
      }
    }
    return r;
  },

  _norm: function (s) {
    return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/\(sistema\)/g, ' ').replace(/\b(modelo|template)\b/g, ' ').replace(/[_\-–—]/g, ' ')
      .replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  },

  /** Nomes pelos quais um tipo é reconhecido: código, nome e sigla (antes do " - "). */
  _chaves: function (tipo) {
    var self = this;
    return [tipo.codigo, tipo.nome, String(tipo.nome || '').split(' - ')[0]]
      .map(function (x) { return self._norm(x); }).filter(String);
  },

  /**
   * Modelo do tipo de documento: {id, nome} ou null. Nome igual ao código/nome
   * do tipo; ou o início do nome do tipo (ex.: "Mapa Comparativo" →
   * "Mapa comparativo de preços"), desde que só um tipo combine.
   */
  localizar: function (tipo, arquivos) {
    if (tipo.modeloId) return { id: tipo.modeloId, nome: '(modeloId em cfg_DocumentosTipo)' };
    arquivos = arquivos || this.arquivos();
    var self = this;
    var tipos = ConfigService.tiposDocumento();
    var achado = null;
    arquivos.forEach(function (a) {
      if (achado) return;
      var n = self._norm(a.nome);
      if (!n) return;
      if (self._chaves(tipo).indexOf(n) >= 0) { achado = a; return; }
      var combina = function (t) { return self._chaves(t).some(function (k) { return n.length >= 3 && k.indexOf(n + ' ') === 0; }); };
      var exatos = tipos.filter(function (t) { return self._chaves(t).indexOf(n) >= 0; });
      if (!exatos.length && combina(tipo) && tipos.filter(combina).length === 1) achado = a;
    });
    return achado;
  },

  // ------------------------------------------------------------ dados

  /** Contexto de preenchimento de um processo. */
  contexto: function (proc) {
    var vars = Variaveis.mapa(proc.id);
    var dados = DocumentoService.dadosSubstituicao(proc);
    var campos = {};
    (ConfigService.carregar().cfg_Campos || []).forEach(function (c) { if (c.fluxoId === proc.fluxoId) campos[c.chave] = c; });
    var termo = String(vars.naturezaObjeto || '').trim().toUpperCase() === 'BEM' ? 'aquisição' : 'contratação';
    var objeto = String(proc.objeto || '').trim();
    var minuscula = function (t) { return t.length > 1 && t[1] === t[1].toLowerCase() ? t[0].toLowerCase() + t.slice(1) : t; };
    dados.dataExtenso = Utils.dataExtenso();
    dados.termoContratacao = termo;
    dados.objetoContratacao = !objeto ? termo
      : /^(contrata[çc][ãa]o|aquisi[çc][ãa]o)\b/i.test(objeto) ? minuscula(objeto) : termo + ' de ' + minuscula(objeto);
    // Para destacar só o termo (ex.: negrito em "...necessidade da contratação" e o objeto sem negrito)
    var m = dados.objetoContratacao.match(/^(\S+)([\s\S]*)$/);
    dados.objetoTermo = m[1];
    dados.objetoComplemento = m[2];
    dados.limiteMapa = String(Math.round(PesquisaPrecoService.limiteDesvio() * 100));
    var metodo = PesquisaPrecoService.METODOS[vars.metodoEstimativa] ? vars.metodoEstimativa : 'MEDIA';
    dados.metodoEstimativaNome = PesquisaPrecoService.METODOS[metodo];
    var dotacoes = this._dotacoes(vars);
    var fontes = [];
    dotacoes.forEach(function (d) { if (d.fonte && fontes.indexOf(d.fonte) < 0) fontes.push(d.fonte); });
    dados.fontesRecursos = fontes.join('; ');
    vars.temDotacao = dotacoes.length ? 'SIM' : 'NAO';
    var sigla = String(vars.unidadeDemandante || proc.setorDemandante || '').trim();
    var un = (ConfigService.unidades() || []).filter(function (u) { return u.sigla === sigla; })[0];
    var etice = String(vars.contratadaEtice || '').trim().toUpperCase() === 'SIM';
    dados.procedimentoContratacao = etice ? 'Contratação Direta da Empresa de Tecnologia da Informação do Ceará – ETICE'
      : 'Contratação por Pregão Eletrônico';
    dados.procedimentoEmTela = etice ? 'na contratação direta em tela' : 'no pregão em tela';
    dados.unidadeDemandanteNome = !sigla ? '' : (un && un.descricao ? un.descricao + ' – ' : '') + sigla + '/SEFAZ-CE';
    var cache = {};
    return {
      proc: proc, vars: vars, dados: dados, campos: campos,
      mapa: function () { return cache.m || (cache.m = PesquisaPrecoService.calcularMapa(proc.id, metodo)); },
      itens: function () { return cache.i || (cache.i = Modelos._itens(this, proc, vars)); },
      dotacoes: function () { return dotacoes; }
    };
  },

  /** Dotações orçamentárias (tabela "dotacoes"): [{_prefixo:'dotacao', n, codigo, fonte}]. */
  _dotacoes: function (vars) {
    var l = vars.dotacoes;
    try { l = typeof l === 'string' ? JSON.parse(l || '[]') : l; } catch (e) { l = []; }
    return (Array.isArray(l) ? l : []).filter(function (x) { return x && String(x.codigo || '').trim(); })
      .map(function (x, k) {
        var codigo = String(x.codigo).trim();
        var g = codigo.split('.');
        var ok = g.length >= 10;
        return { _prefixo: 'dotacao', n: k + 1, codigo: codigo, fonte: String(x.fonte || '').trim(),
          gestao: ok ? g[0] : '', programa: ok ? g[3] : '', elemento: ok ? g[6] : '', fonteRecurso: ok ? g[8] + '.' + g[9] : '' };
      });
  },

  /** Linhas de uma lista dos blocos {{REPETIR}}: dotacao, item ou campo "tabela" (com filtro opcional). */
  _lista: function (ctx, nome, condicao) {
    var linhas;
    if (nome === 'dotacao') linhas = ctx.dotacoes();
    else if (nome === 'item') linhas = ctx.itens().map(function (i) { return Object.assign({ _prefixo: 'item' }, i); });
    else {
      var campo = ctx.campos[nome];
      if (!campo || campo.tipo !== 'tabela') throw Utils.erro('Modelo: "{{REPETIR ' + nome + '}}" não é dotacao, item nem campo do tipo tabela.');
      var cols = String(campo.opcoes || '').split(';').map(function (c) { return c.split('|')[0].trim(); }).filter(String);
      var l = ctx.vars[nome];
      try { l = typeof l === 'string' ? JSON.parse(l || '[]') : l; } catch (e) { l = []; }
      linhas = (Array.isArray(l) ? l : []).filter(function (x) {
        return x && cols.some(function (c) { return !Utils.vazio(x[c]); });
      }).map(function (x) {
        var r = { _prefixo: nome, _campos: cols.concat(['n']) };
        cols.forEach(function (c) { r[c] = x[c] === undefined || x[c] === null ? '' : String(x[c]); });
        return r;
      });
    }
    if (condicao) linhas = linhas.filter(function (x) { return Condicao.avaliar(condicao, x); });
    return linhas.map(function (x, k) { var c = Object.assign({}, x); c.n = k + 1; return c; });
  },

  /** Campo de item/dotação de "{{item.x}}"/"{{dotacao.x}}" (ou null se a chave não é desse tipo). */
  _sub: function (chave, item) {
    var m = String(chave).match(/^(\w+)\.(\w+)$/);
    if (!m || !item || (item._prefixo || 'item') !== m[1]) return null;
    var lista = m[1] === 'item' ? this.CAMPOS_ITEM : m[1] === 'dotacao' ? this.CAMPOS_DOTACAO : (item._campos || []);
    return lista.indexOf(m[2]) >= 0 ? m[2] : null;
  },

  /** Texto comparável de uma opção: sem acentos, minúsculo, só letras/números. */
  _opcao: function (s) {
    return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, ' ').trim();
  },

  /** O valor (ou uma das opções separadas por ";") começa com a opção? */
  _escolheu: function (valor, opcao) {
    var o = this._opcao(opcao);
    var self = this;
    return !!o && String(valor || '').split(';').some(function (v) { v = self._opcao(v); return v === o || v.indexOf(o + ' ') === 0; });
  },

  /** Itens da contratação: os da pesquisa de preços; sem cotações, o item do DFD. */
  _itens: function (ctx, proc, vars) {
    var refs = {};
    var cat = vars.itensCatalogo;
    try { cat = typeof cat === 'string' ? JSON.parse(cat) : cat; } catch (e) { cat = []; }
    (cat || []).forEach(function (l) { if (l && l.codigo) refs[String(l.codigo).trim().toUpperCase()] = l.referencia || ''; });
    var itens = ctx.mapa().itens.filter(function (i) { return i.n; }).map(function (i, k) {
      return { n: k + 1, codigo: i.item, descricao: i.descricao || refs[String(i.item).trim().toUpperCase()] || i.item,
        unidade: i.unidade || '', quantidade: i.quantidade, valorUnitario: i.valorUnitarioEstimado, valorTotal: i.valorTotalEstimado };
    });
    if (itens.length) return itens;
    var q = Number(vars.quantidadeDFD) || 0;
    var total = Number(vars.valorEstimadoEtp);
    return [{ n: 1, codigo: '', descricao: proc.objeto || '', unidade: String(vars.unidadeMedidaDFD || '').split(' (')[0],
      quantidade: q || '', valorUnitario: q && !isNaN(total) ? total / q : '', valorTotal: isNaN(total) ? '' : total }];
  },

  /** Marcador conhecido? (campos do fluxo, dados do processo e extras) */
  _conhecido: function (chave, ctx, item) {
    if (this._sub(chave, item)) return true;
    if (/^(item|dotacao)\./.test(chave) || (item && item._prefixo && chave.indexOf(item._prefixo + '.') === 0)) return false;
    return ctx.dados.hasOwnProperty(chave) || ctx.campos.hasOwnProperty(chave) || this.EXTRAS.indexOf(chave) >= 0 ||
      ctx.vars.hasOwnProperty(chave) || ctx.proc.hasOwnProperty(chave);
  },

  /** Valor de "{{chave|filtro}}" (null se o marcador não é reconhecido). */
  valor: function (expr, ctx, item) {
    var p = String(expr).split('|');
    var chave = p[0].trim();
    var filtro = p.slice(1).join('|').trim();
    if (!this._conhecido(chave, ctx, item)) return null;
    var sub = this._sub(chave, item);
    var bruto = sub ? item[sub]
      : (ctx.vars[chave] !== undefined && !Utils.vazio(ctx.vars[chave]) ? ctx.vars[chave] : ctx.proc[chave]);
    var texto = sub ? bruto : (ctx.dados.hasOwnProperty(chave) ? ctx.dados[chave] : bruto);
    var marca = filtro.match(/^marca\s*:(.*)$/i);
    if (marca) return this._escolheu(Utils.vazio(texto) ? bruto : texto, marca[1]) ? 'X' : ' ';
    var quando = filtro.match(/^quando\s*:\s*([\w.]+)\s*=(.*)$/i);
    if (quando) {
      var outro = ctx.vars[quando[1]] !== undefined ? ctx.vars[quando[1]] : ctx.dados[quando[1]];
      var vale = this._escolheu(outro, quando[2]) && !Utils.vazio(texto);
      return vale ? String(TextoRico.ehHtml(texto) ? TextoRico.texto(texto) : texto) : '______';
    }
    var senao = filtro.match(/^senao\s*:([\s\S]*)$/i);
    if (senao && Utils.vazio(bruto) && Utils.vazio(texto)) return senao[1].trim();
    if (Utils.vazio(bruto) && Utils.vazio(texto)) return '';
    var num = Number(bruto);
    var v = TextoRico.ehHtml(texto) ? TextoRico.texto(texto) : String(texto === undefined || texto === null ? '' : texto);
    if (senao) filtro = '';
    if (/^0+$/.test(filtro)) return isNaN(num) ? v : ('0000000000' + Math.round(num)).slice(-Math.max(filtro.length, String(Math.round(num)).length));
    if (!filtro) {
      if (/^item\.(valor)/.test(chave) && !isNaN(num)) return Campos.brl(num);
      if (/^item\.quantidade$/.test(chave) && !isNaN(num)) return num.toLocaleString('pt-BR');
      return v;
    }
    switch (filtro) {
      case 'milhar': return isNaN(num) ? v : num.toLocaleString('pt-BR', { maximumFractionDigits: 2 });
      case 'numero': return isNaN(num) ? v : num.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      case 'moeda': return isNaN(num) ? v : Campos.brl(num);
      case 'extenso': return isNaN(num) ? v : Utils.extenso(num);
      case 'porExtenso': return isNaN(num) ? v : Utils.extenso(Math.round(num)).replace(/\s+(de\s+)?(reais|real)$/, '');
      case 'sigla': return v.split(' (')[0].trim();
      case 'maiusculas': return v.toUpperCase();
      case 'minusculas': return v.toLowerCase();
      case 'capitalizar': return v ? v[0].toUpperCase() + v.slice(1) : v;
    }
    if (filtro.indexOf('=') > 0) {
      var troca = {};
      filtro.split(',').forEach(function (par) {
        var x = par.split('=');
        if (x.length === 2) troca[x[0].trim().toUpperCase()] = x[1].trim();
      });
      var k = String(bruto).trim().toUpperCase();
      return troca.hasOwnProperty(k) ? troca[k] : v;
    }
    return v;
  },

  // ------------------------------------------------------------ aplicar

  /** Preenche o documento (cópia do modelo) com os dados do processo. */
  aplicar: function (doc, proc) {
    var ctx = this.contexto(proc);
    var corpo = doc.getBody();
    this._estruturas(corpo, ctx);
    this._blocos(corpo, ctx);
    var partes = [corpo];
    if (doc.getHeader()) partes.push(doc.getHeader());
    if (doc.getFooter()) partes.push(doc.getFooter());
    var self = this;
    partes.forEach(function (p) { self._inline(p, ctx, null); });
    return ctx;
  },

  /** Condições, campos com formatação, tabela do mapa e linhas repetidas por item. */
  _blocos: function (corpo, ctx) {
    var T = DocumentApp.ElementType;
    for (var i = corpo.getNumChildren() - 1; i >= 0; i--) {
      var el = corpo.getChild(i);
      var tipo = el.getType();
      if (tipo === T.TABLE) {
        var rt = el.getText().match(this.RE_REPETIR);
        if (rt) { this._repetirTabela(corpo, i, el.asTable(), rt, ctx); continue; }
        this._repetirLinhas(el.asTable(), ctx);
        continue;
      }
      if (tipo !== T.PARAGRAPH && tipo !== T.LIST_ITEM) continue;
      var texto = el.getText();
      var se = texto.match(/^\s*\{\{\s*SE\s+([^{}]*)\}\}\s*/i);
      if (se) {
        if (!Condicao.avaliar(se[1], ctx.vars) || se[0].length === texto.length) { this._remover(el); continue; }
        el.editAsText().deleteText(0, se[0].length - 1);
        texto = el.getText();
      }
      if (/\{\{\s*dotacao\./.test(texto)) { this._repetirParagrafo(corpo, i, el, ctx, ctx.dotacoes()); continue; }
      var so = texto.trim().match(/^\{\{\s*([\w.]+)\s*(?:\|\s*senao\s*:([^{}]*))?\}\}$/i);
      if (!so) continue;
      if (so[1] === 'TABELA_MAPA') { this._tabelaMapa(corpo, i, el, ctx); continue; }
      var campo = ctx.campos[so[1]];
      if (campo && TextoRico.campo(campo)) this._rico(corpo, i, el, campo, ctx, so[2]);
    }
  },

  /** Parágrafo com {{dotacao.*}}: uma cópia por dotação (sem dotações, o parágrafo some). */
  _repetirParagrafo: function (corpo, i, el, ctx, lista) {
    var lis = el.getType() === DocumentApp.ElementType.LIST_ITEM;
    for (var k = lista.length - 1; k >= 0; k--) {
      var novo = lis ? corpo.insertListItem(i + 1, el.copy()) : corpo.insertParagraph(i + 1, el.copy());
      this._inline(novo, ctx, lista[k]);
    }
    this._remover(el);
  },

  RE_REPETIR: /\{\{\s*REPETIR\s+(\w+)\s*(?:SE\s+([^{}]*))?\}\}/i,
  RE_INICIO: /^\s*\{\{\s*(REPETIR|BLOCO\s+SE|CAMPO)\s+([^{}]*)\}\}/i,
  RE_FIM: { REPETIR: /\{\{\s*FIM\s+REPETIR\s*\}\}\s*$/i, BLOCO: /\{\{\s*FIM\s+BLOCO\s*\}\}\s*$/i, CAMPO: /\{\{\s*FIM\s+CAMPO\s*\}\}\s*$/i },

  /**
   * Blocos de vários parágrafos: {{BLOCO SE}}, {{CAMPO}} e {{REPETIR}} ... {{FIM ...}}.
   * Trata do último início para o primeiro, assim blocos dentro de blocos funcionam.
   */
  _estruturas: function (corpo, ctx) {
    var T = DocumentApp.ElementType;
    var texto = function (el) { var t = el.getType(); return t === T.PARAGRAPH || t === T.LIST_ITEM ? el.getText() : null; };
    for (var volta = 0; volta < 500; volta++) {
      var n = corpo.getNumChildren();
      var ini = -1, m = null;
      for (var i = n - 1; i >= 0; i--) {
        var tx = texto(corpo.getChild(i));
        if (tx !== null && (m = tx.match(this.RE_INICIO))) { ini = i; break; }
      }
      if (ini < 0) return;
      var tipo = m[1].toUpperCase().split(/\s+/)[0];
      var fim = -1;
      for (var j = ini; j < n; j++) {
        var t2 = texto(corpo.getChild(j));
        if (t2 !== null && this.RE_FIM[tipo].test(j === ini ? t2.slice(m[0].length) : t2)) { fim = j; break; }
      }
      if (fim < 0) throw Utils.erro('Modelo: "' + m[0].trim() + '" sem o {{FIM ' + tipo + '}} correspondente.');
      var els = [];
      for (var k = ini; k <= fim; k++) els.push(corpo.getChild(k));
      var estilo = this._estilo(els[0]);
      // tira os marcadores; parágrafo que só tinha o marcador some
      var vazios = [];
      var ultimo = els[els.length - 1];
      var tf = ultimo.getText();
      var mf = tf.match(this.RE_FIM[tipo]);
      ultimo.editAsText().deleteText(mf.index, tf.length - 1);
      if (!ultimo.getText().trim()) vazios.push(ultimo);
      var tini = els[0].getText().match(this.RE_INICIO);
      if (tini) {
        els[0].editAsText().deleteText(0, tini[0].length - 1);
        if (!els[0].getText().trim() && vazios.indexOf(els[0]) < 0) vazios.push(els[0]);
      }
      var arg = m[2].trim();
      if (tipo === 'BLOCO') {
        if (!Condicao.avaliar(arg, ctx.vars)) this._removerTodos(els);
        else this._removerTodos(vazios);
      } else if (tipo === 'CAMPO') {
        this._blocoCampo(corpo, ini, els, arg, ctx, estilo);
      } else {
        var r = arg.match(/^(\w+)\s*(?:SE\s+([\s\S]*))?$/i);
        if (!r) throw Utils.erro('Modelo: "' + m[0].trim() + '" inválido.');
        var linhas = this._lista(ctx, r[1], r[2]);
        var modelo = els.filter(function (e) { return vazios.indexOf(e) < 0; });
        var pos = fim + 1;
        var self = this;
        linhas.forEach(function (linha) {
          modelo.forEach(function (e) {
            var novo = self._inserirCopia(corpo, pos++, e);
            self._inline(novo, ctx, linha);
          });
        });
        this._removerTodos(els);
      }
    }
    throw Utils.erro('Modelo: blocos demais ou marcadores sem fim.');
  },

  _inserirCopia: function (corpo, pos, el) {
    var T = DocumentApp.ElementType;
    var t = el.getType();
    if (t === T.TABLE) return corpo.insertTable(pos, el.copy());
    if (t === T.LIST_ITEM) return corpo.insertListItem(pos, el.copy());
    return corpo.insertParagraph(pos, el.copy());
  },

  _removerTodos: function (els) {
    for (var k = els.length - 1; k >= 0; k--) this._remover(els[k]);
  },

  /** {{CAMPO chave}} ... {{FIM CAMPO}}: o trecho vira o texto do campo (vazio: o trecho some). */
  _blocoCampo: function (corpo, ini, els, chave, ctx, estilo) {
    var campo = ctx.campos[chave];
    if (!campo) throw Utils.erro('Modelo: "{{CAMPO ' + chave + '}}" não é um campo do fluxo.');
    var primeiro = els[0];
    this._removerTodos(els.slice(1));
    if (TextoRico.campo(campo)) {
      this._rico(corpo, ini, primeiro, campo, ctx, undefined, estilo);
      return;
    }
    var v = this.valor(chave, ctx, null);
    if (Utils.vazio(v)) this._remover(primeiro); else primeiro.setText(v);
  },

  /** Tabela com {{REPETIR lista}}: uma cópia por linha (com um parágrafo vazio entre elas). */
  _repetirTabela: function (corpo, i, tabela, m, ctx) {
    var linhas = this._lista(ctx, m[1], m[2]);
    var marcador = m[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    var pos = i + 1;
    var self = this;
    linhas.forEach(function (linha, k) {
      if (k) corpo.insertParagraph(pos++, '');
      var nova = corpo.insertTable(pos++, tabela.copy());
      DocumentoService._trocarLiteral(nova, marcador, '');
      self._inline(nova, ctx, linha);
    });
    this._remover(tabela);
  },

  /** Remove o elemento (o último parágrafo do documento não pode sair: fica vazio). */
  _remover: function (el) {
    try { el.removeFromParent(); } catch (e) { if (el.setText) el.setText(''); }
  },

  /** Estilo do parágrafo do marcador, aplicado ao texto que entra no lugar dele. */
  _estilo: function (el) {
    var t = el.editAsText();
    return {
      alinhamento: el.getAlignment ? el.getAlignment() : null,
      fonte: t.getFontFamily ? t.getFontFamily(0) : null,
      tamanho: t.getFontSize ? t.getFontSize(0) : null,
      antes: el.getSpacingBefore ? el.getSpacingBefore() : null,
      depois: el.getSpacingAfter ? el.getSpacingAfter() : null,
      linhas: el.getLineSpacing ? el.getLineSpacing() : null
    };
  },

  _aplicarEstilo: function (el, e, tabela) {
    var t = el.editAsText();
    if (e.fonte) t.setFontFamily(e.fonte);
    if (e.tamanho) t.setFontSize(tabela ? Math.min(e.tamanho, 10) : e.tamanho);
    if (tabela) return;
    if (e.antes !== null && e.antes !== undefined && el.setSpacingBefore) el.setSpacingBefore(e.antes);
    if (e.depois !== null && e.depois !== undefined && el.setSpacingAfter) el.setSpacingAfter(e.depois);
    if (e.linhas && el.setLineSpacing) el.setLineSpacing(e.linhas);
  },

  /** Campo com formatação no lugar do parágrafo "{{chave}}". */
  _rico: function (corpo, i, el, campo, ctx, senao, estiloBase) {
    var valor = Campos.naoSeAplica(campo, ctx.vars) ? TextoRico.deTexto(Campos.textoDocumento(campo, ctx.vars)) : ctx.vars[campo.chave];
    if (TextoRico.vazio(valor)) {
      if (senao !== undefined && String(senao).trim()) el.setText(String(senao).trim());
      else this._remover(el);
      return;
    }
    var estilo = estiloBase || this._estilo(el);
    var pos = i;
    var destino = {
      appendParagraph: function (t) { return corpo.insertParagraph(pos++, t); },
      appendListItem: function (t) { return corpo.insertListItem(pos++, t); },
      appendTable: function (l) { return corpo.insertTable(pos++, l); }
    };
    TextoRico.escrever(destino, valor, estilo.alinhamento);
    for (var k = i; k < pos; k++) {
      var novo = corpo.getChild(k);
      this._aplicarEstilo(novo, estilo, novo.getType() === DocumentApp.ElementType.TABLE);
    }
    this._remover(el);
  },

  /** Linhas de tabela com {{item.*}}: uma por item. */
  _repetirLinhas: function (tabela, ctx) {
    for (var r = tabela.getNumRows() - 1; r >= 0; r--) {
      var linha = tabela.getRow(r);
      if (!/\{\{\s*item\./.test(linha.getText())) continue;
      var itens = ctx.itens();
      for (var k = itens.length - 1; k >= 0; k--) {
        var nova = tabela.insertTableRow(r + 1, linha.copy());
        for (var c = 0; c < nova.getNumCells(); c++) {
          var cel = nova.getCell(c);
          if (/^\s*\d+\s*$/.test(cel.getText())) cel.setText(String(itens[k].n));
        }
        this._inline(nova, ctx, itens[k]);
      }
      tabela.removeRow(r);
    }
  },

  /** Troca os marcadores {{...}} reconhecidos; os desconhecidos ficam visíveis. */
  _inline: function (parte, ctx, item) {
    var achados = {};
    String(parte.getText()).replace(/\{\{([^{}]+)\}\}/g, function (m, expr) { achados[m] = expr; return m; });
    var self = this;
    Object.keys(achados).forEach(function (m) {
      if (/^\s*SE\s/i.test(achados[m])) return;
      var v = self.valor(achados[m], ctx, item);
      if (v === null) return;
      DocumentoService._trocarLiteral(parte, m.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), v.replace(/\r?\n/g, ' '));
    });
  },

  /** Tabela do mapa comparativo: item × fornecedor, média e valor global. */
  _tabelaMapa: function (corpo, i, el, ctx) {
    var mapa = ctx.mapa();
    var itens = mapa.itens.filter(function (x) { return x.cotacoes.length; });
    if (!itens.length) { el.setText('Nenhuma cotação registrada.'); return; }
    var refs = {};
    ctx.itens().forEach(function (x) { refs[x.codigo] = x.descricao; });
    var fornecedores = [];
    itens.forEach(function (x) {
      x.cotacoes.forEach(function (c) { var f = c.fornecedor || 'Sem fornecedor'; if (fornecedores.indexOf(f) < 0) fornecedores.push(f); });
    });
    var brl = function (v) { return Campos.brl(v); };
    var globais = fornecedores.map(function () { return 0; });
    var cab = ['ITEM', 'Código Catálogo SEPLAG', 'DESCRIÇÃO', 'Und.', 'Qtde.', 'Valor Unitário (Média Aritmética)'].concat(fornecedores);
    var marcas = []; // {r, c, tipo}
    var linhas = itens.map(function (x, k) {
      var precos = fornecedores.map(function () { return '—'; });
      x.cotacoes.forEach(function (c) {
        var j = fornecedores.indexOf(c.fornecedor || 'Sem fornecedor');
        precos[j] = brl(c.valorUnitario);
        globais[j] += c.valorUnitario * (x.quantidade || 1);
        if (!c.considerado) marcas.push({ r: k + 1, c: 6 + j, tipo: 'descartado' });
        else if (c.destoante) marcas.push({ r: k + 1, c: 6 + j, tipo: 'destoante' });
      });
      return [String(k + 1), x.item, x.descricao || refs[x.item] || '', x.unidade || '',
        Number(x.quantidade).toLocaleString('pt-BR'), brl(x.valorUnitarioEstimado)].concat(precos);
    });
    var global = ['VALOR GLOBAL', '', '', '', '', brl(mapa.total)].concat(globais.map(brl));
    var tabela = corpo.insertTable(i, [cab].concat(linhas, [global]));
    var estilo = this._estilo(el);
    this._aplicarEstilo(tabela, estilo, true);
    tabela.getRow(0).editAsText().setBold(true);
    tabela.getRow(linhas.length + 1).editAsText().setBold(true);
    for (var c = 0; c < cab.length; c++) tabela.getCell(0, c).setBackgroundColor('#efefef');
    marcas.forEach(function (m) {
      var t = tabela.getCell(m.r, m.c).editAsText();
      if (m.tipo === 'destoante') t.setForegroundColor('#cc0000').setBold(true);
      else t.setForegroundColor('#808080').setStrikethrough(true);
    });
    var descartes = [];
    itens.forEach(function (x) {
      x.cotacoes.forEach(function (c) {
        if (!c.considerado) descartes.push((c.fornecedor || 'Sem fornecedor') + ' – item ' + x.item + ': ' + (c.motivoDescarte || 'sem motivo'));
      });
    });
    if (descartes.length) {
      var p = corpo.insertParagraph(i + 1, 'Preços riscados foram descartados e não entram no cálculo: ' + descartes.join('; ') + '.');
      this._aplicarEstilo(p, estilo, false);
    }
    this._remover(el);
  },

  // ------------------------------------------------------------ verificação

  /** Marcadores de um modelo que o sistema não reconhece. */
  desconhecidos: function (docId, fluxoId) {
    var texto = [];
    var doc = DocumentApp.openById(docId);
    [doc.getBody(), doc.getHeader(), doc.getFooter()].forEach(function (p) { if (p) texto.push(p.getText()); });
    var campos = {};
    var colunas = {};
    (ConfigService.carregar().cfg_Campos || []).forEach(function (c) {
      if (c.fluxoId !== fluxoId) return;
      campos[c.chave] = true;
      if (c.tipo === 'tabela') {
        colunas[c.chave] = String(c.opcoes || '').split(';').map(function (x) { return x.split('|')[0].trim(); }).concat(['n']);
      }
    });
    var proc = ['numero', 'titulo', 'objeto', 'numeroSuite', 'setorDemandante', 'responsavelEmail', 'responsavelTecnico',
      'valorEstimado', 'dataAtual'];
    var self = this;
    var r = [];
    texto.join('\n').replace(/\{\{([^{}]+)\}\}/g, function (m, expr) {
      var bloco = expr.match(/^\s*(FIM\s+(BLOCO|CAMPO|REPETIR)\s*|BLOCO\s+SE\s+(.*)|CAMPO\s+(\w+)\s*|REPETIR\s+(\w+)\s*(?:SE\s+(.*))?)$/i);
      if (bloco) {
        var okb = true;
        try { if (bloco[3]) Condicao.avaliar(bloco[3], {}); if (bloco[6]) Condicao.avaliar(bloco[6], {}); } catch (e) { okb = false; }
        if (bloco[4] && !campos[bloco[4]]) okb = false;
        if (bloco[5] && ['dotacao', 'item'].indexOf(bloco[5]) < 0 && !colunas[bloco[5]]) okb = false;
        if (!okb && r.indexOf(m) < 0) r.push(m);
        return m;
      }
      var se = expr.match(/^\s*SE\s+(.*)$/i);
      if (se) {
        try { Condicao.avaliar(se[1], {}); } catch (e) { if (r.indexOf(m) < 0) r.push(m); }
        return m;
      }
      var k = expr.split('|')[0].trim();
      var ok = campos[k] || proc.indexOf(k) >= 0 || self.EXTRAS.indexOf(k) >= 0 ||
        (/^item\./.test(k) && self.CAMPOS_ITEM.indexOf(k.slice(5)) >= 0) ||
        (/^dotacao\./.test(k) && self.CAMPOS_DOTACAO.indexOf(k.slice(8)) >= 0) ||
        (/^\w+\.\w+$/.test(k) && colunas[k.split('.')[0]] && colunas[k.split('.')[0]].indexOf(k.split('.')[1]) >= 0);
      if (!ok && r.indexOf(m) < 0) r.push(m);
      return m;
    });
    return r;
  }
};

var VERSAO_ARQUIVOS = VERSAO_ARQUIVOS || {}; VERSAO_ARQUIVOS['27_Modelos.gs'] = 'ba2dba95bb'; // gerado por tools/versoes.js
