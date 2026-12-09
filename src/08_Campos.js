/**
 * Regras dos campos de formulário das etapas (cfg_Campos):
 *  - tipo "secaoLei": seção de texto de um documento (ex.: inciso do ETP).
 *    Com opcoes = "NSA" o usuário pode marcar "Não se aplica"; nesse caso o
 *    texto passa a ser a justificativa (obrigatória). A marcação é gravada
 *    na variável "<chave>_nsa" = "true".
 *  - valorPadrao: de onde vem o valor do campo:
 *      "{{variavel}}"        copia um dado já informado (ex.: do DFD ou do cadastro);
 *      filtros: {{quantidadeDFD|milhar}} (1.000), {{unidadeMedidaDFD|sigla}}
 *      (texto antes do parêntese, ex.: "UST"), {{valorEstimadoEtp|moeda}}
 *      (R$ 1.000,00) e {{bid|SIM=BID,NAO=Tesouro}} (troca de valores);
 *      "[VALOR_SOLUCAO]"     média das cotações consideradas na pesquisa de preços;
 *      "[MEMORIA_VALOR]"     memória de cálculo dessa média (item a item);
 *      "[MODALIDADE_FONTES]" incisos do art. 23, §1º, conforme as fontes das cotações;
 *      "[MODALIDADE_LICITACAO]" pregão eletrônico ou contratação direta (ETP).
 *      Sem prefixo é só uma sugestão (botão "Usar"). Com o prefixo "[AUTO]"
 *      (ex.: "[AUTO]{{objeto}}") o valor é gravado automaticamente quando a etapa
 *      começa ou é aberta e continua editável: enquanto o usuário não alterar,
 *      acompanha o dado de origem; se alterou e a origem mudou, aparece a
 *      sugestão "o dado de origem mudou". O último valor automático fica na
 *      variável "auto.<chave>".
 *      Campo "tabela": valorPadrao em JSON com os valores iniciais das novas
 *      linhas, ex.: {"fonte": "{{bid|SIM=BID,NAO=Tesouro}}"}.
 *  - condicao: o campo só aparece e só é exigido quando a condição for
 *    verdadeira (mesma sintaxe das transições, ex.: "naturezaContinua == SIM").
 *  - tipo "tabela": várias linhas (ex.: riscos, dotações). As colunas ficam em
 *    "opcoes": "chave|Rótulo|tipo|op1,op2;chave2|Rótulo 2" (tipo: texto,
 *    textoLongo ou selecao). O valor é gravado como JSON (lista de linhas).
 */
var Campos = {
  SUFIXO_NSA: '_nsa',

  permiteNsa: function (campo) {
    return campo.tipo === 'secaoLei' && Utils.csv(campo.opcoes).map(function (o) { return o.toUpperCase(); }).indexOf('NSA') >= 0;
  },

  naoSeAplica: function (campo, vars) {
    return this.permiteNsa(campo) && vars[campo.chave + this.SUFIXO_NSA] === 'true';
  },

  PREFIXO_AUTO: '[AUTO]',

  /** O campo se aplica (condição verdadeira ou sem condição)? */
  aplicavel: function (campo, vars) {
    return Utils.vazio(campo.condicao) || Condicao.avaliar(campo.condicao, vars);
  },

  /** Colunas de um campo "tabela": [{chave, rotulo, tipo, opcoes[]}] */
  colunas: function (campo) {
    return String(campo.opcoes || '').split(';').map(function (x) { return x.trim(); }).filter(String).map(function (def) {
      var p = def.split('|').map(function (x) { return x.trim(); });
      return { chave: p[0], rotulo: p[1] || p[0], tipo: p[2] || 'texto',
        opcoes: p[3] ? p[3].split(',').map(function (o) { return o.trim(); }).filter(String) : [] };
    });
  },

  /** Linhas de um campo "tabela" (aceita lista ou JSON); só as colunas configuradas e sem linhas vazias. */
  linhas: function (campo, valor) {
    var lista = valor;
    if (typeof lista === 'string') {
      try { lista = lista.trim() ? JSON.parse(lista) : []; } catch (e) { lista = []; }
    }
    if (!Array.isArray(lista)) return [];
    var cols = this.colunas(campo);
    return lista.map(function (l) {
      var o = {};
      cols.forEach(function (c) { o[c.chave] = l && l[c.chave] !== undefined && l[c.chave] !== null ? String(l[c.chave]).trim() : ''; });
      return o;
    }).filter(function (o) { return cols.some(function (c) { return o[c.chave] !== ''; }); });
  },

  /** Texto do campo para documentos (trata "Não se aplica"). */
  textoDocumento: function (campo, vars) {
    var v = vars[campo.chave];
    if (v === undefined || v === null) v = '';
    if (TextoRico.campo(campo)) {
      if (this.naoSeAplica(campo, vars)) return 'Não se aplica.' + (TextoRico.vazio(v) ? '' : ' Justificativa: ' + TextoRico.texto(v));
      return TextoRico.texto(v);
    }
    if (campo.tipo === 'tabela') {
      var cols = this.colunas(campo);
      return this.linhas(campo, v).map(function (l, i) {
        return (i + 1) + ') ' + cols.filter(function (c) { return l[c.chave] !== ''; })
          .map(function (c) { return c.rotulo + ': ' + l[c.chave]; }).join(' — ');
      }).join('\n');
    }
    if (this.naoSeAplica(campo, vars)) return 'Não se aplica.' + (Utils.vazio(v) ? '' : ' Justificativa: ' + v);
    if (campo.tipo === 'moeda' && !Utils.vazio(v)) {
      return Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    }
    if (campo.tipo === 'simNao') return v === 'SIM' ? 'Sim' : v === 'NAO' ? 'Não' : v;
    if (campo.tipo === 'inteiro' && !Utils.vazio(v)) return Number(v).toLocaleString('pt-BR');
    return String(v);
  },

  /** Pendências de preenchimento dos campos de uma etapa. */
  pendencias: function (campos, vars) {
    var self = this;
    var p = [];
    campos.forEach(function (c) {
      if (!c.obrigatorio || !self.aplicavel(c, vars)) return;
      if (c.tipo === 'tabela') {
        if (!self.linhas(c, vars[c.chave]).length) p.push('Preencha o campo "' + c.rotulo + '" (ao menos uma linha)');
        return;
      }
      if (!Utils.vazio(vars[c.chave])) {
        if (c.tipo === 'unidade' && !ConfigService.siglaValida(String(vars[c.chave]).trim())) {
          p.push('Escolha "' + c.rotulo + '" na lista de unidades demandantes ("' + vars[c.chave] + '" não está na lista)');
        }
        return;
      }
      if (self.naoSeAplica(c, vars)) p.push('Justifique o "Não se aplica" em: ' + c.rotulo);
      else p.push((c.tipo === 'secaoLei' ? 'Preencha a seção "' : 'Preencha o campo "') + c.rotulo + '"' +
        (self.permiteNsa(c) ? ' (ou marque "Não se aplica" e justifique)' : ''));
    });
    return p;
  },

  /** Prefixo das variáveis que guardam o último valor preenchido automaticamente ("auto.<chave>"). */
  PREFIXO_ORIGEM: 'auto.',

  /** Fontes da pesquisa de preços → parâmetro do art. 23, §1º, da Lei 14.133/2021 (inciso). */
  INCISO_DA_FONTE: {
    'Painel de Preços / Compras.gov': 'I',
    'Contrato equivalente': 'II',
    'Cotação eletrônica': 'II',
    'Mídia especializada / sítio eletrônico': 'III',
    'Marketplace': 'III',
    'Fornecedor (cotação direta)': 'IV',
    'Nota fiscal': 'V'
  },

  /** Modelo do valorPadrao: {texto, auto} (sem o prefixo [AUTO]) ou null. */
  _modelo: function (c) {
    if (Utils.vazio(c.valorPadrao)) return null;
    var m = String(c.valorPadrao).trim();
    var auto = m.indexOf(this.PREFIXO_AUTO) === 0;
    if (auto) m = m.slice(this.PREFIXO_AUTO.length).trim();
    if (!m || /^#/.test(m)) return null; // célula com erro de planilha (ex.: #NAME?)
    return { texto: m, auto: auto };
  },

  /** Dados usados pelos marcadores, lidos uma vez por chamada. */
  _contexto: function (proc) {
    var cache = {};
    return {
      origens: function () { return cache.o || (cache.o = Variaveis.origens(proc.id)); },
      cotacoes: function () {
        return cache.c || (cache.c = PesquisaPrecoService.listar(proc.id).filter(function (c) { return c.considerado; }));
      },
      mapa: function () { return cache.m || (cache.m = PesquisaPrecoService.calcularMapa(proc.id, 'MEDIA')); }
    };
  },

  /**
   * Valor de origem de um campo (valorPadrao): {valor, origem} ou null.
   * Marcadores: {{variavel}} (filtros milhar, sigla, moeda e SIM=x,NAO=y), [VALOR_SOLUCAO],
   * [MEMORIA_VALOR], [MODALIDADE_FONTES], [MODALIDADE_LICITACAO]; com [AUTO], um texto fixo também vale.
   */
  resolver: function (campo, proc, vars, ctx) {
    var m = this._modelo(campo);
    if (!m) return null;
    ctx = ctx || this._contexto(proc);
    if (campo.tipo === 'tabela') return null;
    var t = m.texto;
    var s;
    if (/^(\[VALOR_SOLUCAO\]|=VALOR_SOLUCAO)$/.test(t)) s = this.valorSolucao(proc, vars, ctx);
    else if (t === '[MEMORIA_VALOR]') s = this.memoriaValor(proc, ctx);
    else if (t === '[MODALIDADE_FONTES]') s = this.modalidadeFontes(campo, ctx);
    else if (t === '[MODALIDADE_LICITACAO]') s = this.modalidadeLicitacao(proc, vars, ctx);
    else if (t.indexOf('{{') >= 0) s = this.interpolar(t, proc, vars, ctx, TextoRico.campo(campo));
    else s = m.auto ? { valor: t, origem: 'Valor padrão' } : null;
    if (!s || Utils.vazio(s.valor)) return null;
    if (TextoRico.campo(campo) && !TextoRico.ehHtml(s.valor)) s = { valor: TextoRico.deTexto(s.valor), origem: s.origem };
    if ((campo.tipo === 'moeda' || campo.tipo === 'numero' || campo.tipo === 'inteiro') && isNaN(Number(s.valor))) return null;
    return s;
  },

  /**
   * Valores iniciais das novas linhas de um campo "tabela" (valorPadrao em JSON,
   * ex.: {"fonte": "{{bid|SIM=BID,NAO=Tesouro}}"}).
   */
  padroesTabela: function (campo, proc, vars) {
    var m = this._modelo(campo);
    if (!m || campo.tipo !== 'tabela') return {};
    var obj;
    try { obj = JSON.parse(m.texto); } catch (e) { return {}; }
    var r = {};
    var self = this;
    Object.keys(obj || {}).forEach(function (k) {
      var s = String(obj[k]).indexOf('{{') >= 0 ? self.interpolar(String(obj[k]), proc, vars) : { valor: obj[k] };
      if (s && !Utils.vazio(s.valor)) r[k] = String(s.valor);
    });
    return r;
  },

  /**
   * Sugestões exibidas com o botão "Usar": { chave: {valor, origem, mudou} }.
   * Campos [AUTO] já vêm preenchidos; só geram sugestão quando o usuário alterou
   * o valor e, depois disso, o dado de origem mudou.
   */
  sugestoes: function (proc, campos, vars) {
    var r = {};
    var self = this;
    var ctx = this._contexto(proc);
    campos.forEach(function (c) {
      var m = self._modelo(c);
      if (!m || c.tipo === 'tabela') return;
      var s = self.resolver(c, proc, vars, ctx);
      if (!s) return;
      if (m.auto) {
        var atual = vars[c.chave];
        var ultimo = vars[self.PREFIXO_ORIGEM + c.chave];
        if (Utils.vazio(atual) || TextoRico.igual(atual, s.valor)) return;
        if (ultimo === undefined || TextoRico.igual(ultimo, s.valor)) return;
        s = { valor: s.valor, origem: 'o dado de origem mudou — ' + s.origem, mudou: true };
      }
      r[c.chave] = s;
    });
    return r;
  },

  /**
   * Campos "[AUTO]…": grava o valor de origem quando a etapa começa ou é aberta
   * (ex.: DFD recebe o setor demandante; ETP recebe a necessidade do DFD e a média
   * da pesquisa de preços). Continua editável: se o usuário alterar, o valor dele
   * é mantido; se não alterou, acompanha o dado de origem.
   * Devolve { chave: origem } dos campos que estão com o valor automático.
   */
  preencherAutomaticos: function (proc, etapaCodigo) {
    var vars = Variaveis.mapa(proc.id);
    var ctx = this._contexto(proc);
    var alt = {};
    var automaticos = {};
    var self = this;
    ConfigService.campos(proc.fluxoId, etapaCodigo).forEach(function (c) {
      var m = self._modelo(c);
      if (!m || !m.auto || c.tipo === 'tabela') return;
      var atual = vars[c.chave];
      var ultimo = vars[self.PREFIXO_ORIGEM + c.chave];
      var vazio = Utils.vazio(atual);
      if (!vazio && (ultimo === undefined || !TextoRico.igual(ultimo, atual))) return; // valor do usuário
      var s = self.resolver(c, proc, vars, ctx);
      if (!s) return;
      automaticos[c.chave] = s.origem;
      if (!vazio && TextoRico.igual(atual, s.valor)) return;
      alt[c.chave] = s.valor;
      alt[self.PREFIXO_ORIGEM + c.chave] = s.valor;
      vars[c.chave] = String(s.valor);
    });
    if (Object.keys(alt).length) {
      Variaveis.definirVarias(proc.id, alt, etapaCodigo);
      if (alt.valorEstimadoEtp !== undefined) {
        repo('Processos').atualizar(proc.id, { valorEstimado: Number(alt.valorEstimadoEtp), atualizadoEm: Utils.agora() });
        proc.valorEstimado = Number(alt.valorEstimadoEtp);
      }
    }
    return automaticos;
  },

  /**
   * Ao salvar: se o valor gravado é igual ao dado de origem, o campo volta a
   * acompanhar a origem ("auto.<chave>" atualizado).
   */
  marcarOrigem: function (proc, campos, aceitos) {
    var vars = Variaveis.mapa(proc.id);
    var ctx = this._contexto(proc);
    var self = this;
    var r = {};
    campos.forEach(function (c) {
      var m = self._modelo(c);
      if (!m || !m.auto || aceitos[c.chave] === undefined || c.tipo === 'tabela') return;
      var s = self.resolver(c, proc, vars, ctx);
      if (s && TextoRico.igual(s.valor, aceitos[c.chave])) r[self.PREFIXO_ORIGEM + c.chave] = aceitos[c.chave];
    });
    return r;
  },

  /** "Preenchido a partir de: <etapas>" (dados do cadastro = "Novo processo"). */
  _rotuloOrigem: function (chaves, proc, vars, ctx) {
    var origens = ctx ? ctx.origens() : Variaveis.origens(proc.id);
    var nomes = [];
    chaves.forEach(function (k) {
      var nome;
      if (vars[k] === undefined || Utils.vazio(vars[k])) nome = 'Novo processo';
      else {
        var cod = origens[k];
        try { nome = cod ? ConfigService.etapa(proc.fluxoId, cod).nome : 'Novo processo'; } catch (e) { nome = cod; }
      }
      if (nome && nomes.indexOf(nome) < 0) nomes.push(nome);
    });
    return nomes.join(', ');
  },

  /**
   * Troca os {{marcadores}} do modelo. Com rico = true (campo com formatação)
   * devolve HTML: o texto fixo vira parágrafos e um marcador sozinho no
   * parágrafo recebe o texto de origem com a formatação (listas, negrito...).
   */
  interpolar: function (modelo, proc, vars, ctx, rico) {
    var faltou = false;
    var chaves = [];
    var valores = [];
    var valor = String(modelo).replace(/\{\{([\w.]+)(?:\|([^}]+))?\}\}/g, function (_, k, filtro) {
      var v = vars[k] !== undefined && !Utils.vazio(vars[k]) ? vars[k] : proc[k];
      if (Utils.vazio(v)) { faltou = true; return ''; }
      chaves.push(k);
      v = String(v);
      filtro = String(filtro || '').trim();
      if (filtro === 'milhar' && !isNaN(Number(v))) v = Number(v).toLocaleString('pt-BR');
      else if (filtro === 'sigla') v = v.split(' (')[0].trim();
      else if (filtro === 'moeda' && !isNaN(Number(v))) v = Campos.brl(v);
      else if (filtro.indexOf('=') > 0) { // mapeamento: {{bid|SIM=BID,NAO=Tesouro}}
        var mapa = {};
        filtro.split(',').forEach(function (par) {
          var x = par.split('=');
          if (x.length === 2) mapa[x[0].trim().toUpperCase()] = x[1].trim();
        });
        if (mapa[v.trim().toUpperCase()] === undefined) { faltou = true; return ''; }
        v = mapa[v.trim().toUpperCase()];
      }
      if (rico) { valores.push(v); return '\u0001' + (valores.length - 1) + '\u0001'; }
      return TextoRico.ehHtml(v) ? TextoRico.texto(v) : v;
    });
    if (faltou || !chaves.length) return null; // sem dados de etapas anteriores, não há valor
    if (rico) {
      valor = TextoRico.deTexto(valor)
        .replace(/<p>\u0001(\d+)\u0001<\/p>/g, function (_, i) { return TextoRico.paraHtml(valores[i]); })
        .replace(/\u0001(\d+)\u0001/g, function (_, i) {
          return TextoRico.esc(TextoRico.texto(valores[i])).replace(/\n/g, '<br>');
        });
    }
    var textoFixo = String(modelo).replace(/\{\{[^}]+\}\}/g, '').trim();
    var de = this._rotuloOrigem(chaves, proc, vars, ctx);
    return { valor: valor, origem: (textoFixo.length > 40 ? 'Modelo com dados de: ' : 'Preenchido a partir de: ') + de };
  },

  brl: function (v) {
    return Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  },

  /** Valor estimado da contratação = média das cotações consideradas na pesquisa de preços (inclusive ETICE). */
  valorSolucao: function (proc, vars, ctx) {
    ctx = ctx || this._contexto(proc);
    var cot = ctx.cotacoes();
    if (!cot.length) return null;
    return { valor: Math.round(ctx.mapa().total * 100) / 100,
      origem: 'Média da pesquisa de preços (' + cot.length + ' cotação(ões) considerada(s))' };
  },

  /** Memória de cálculo do valor estimado (item 6 do ETP). */
  memoriaValor: function (proc, ctx) {
    ctx = ctx || this._contexto(proc);
    var cot = ctx.cotacoes();
    if (!cot.length) return null;
    var mapa = ctx.mapa();
    var self = this;
    var linhas = ['O valor estimado da contratação foi obtido pela média aritmética dos preços das cotações consideradas ' +
      'na pesquisa de preços (Mapa Comparativo de Preços), nos termos do art. 23 da Lei nº 14.133/2021:', ''];
    mapa.itens.filter(function (i) { return i.n; }).forEach(function (i) {
      linhas.push('• ' + i.item + (i.descricao ? ' – ' + i.descricao : '') + ': ' + i.n + ' cotação(ões); valor unitário médio de ' +
        self.brl(i.valorUnitarioEstimado) + ' × ' + Number(i.quantidade).toLocaleString('pt-BR') + (i.unidade ? ' ' + i.unidade : '') +
        ' = ' + self.brl(i.valorTotalEstimado) + ';');
    });
    linhas.push('', 'Valor total estimado da contratação: ' + this.brl(mapa.total) + '.');
    return { valor: linhas.join('\n'), origem: 'Memória de cálculo da pesquisa de preços (' + cot.length + ' cotação(ões))' };
  },

  /** Parâmetros do art. 23, §1º, marcados conforme as fontes das cotações consideradas. */
  modalidadeFontes: function (campo, ctx) {
    var cot = ctx.cotacoes();
    if (!cot.length) return null;
    var self = this;
    var incisos = {};
    cot.forEach(function (c) { var x = self.INCISO_DA_FONTE[c.fonte]; if (x) incisos[x] = true; });
    var marcadas = String(campo.opcoes || '').split(';').map(function (o) { return o.trim(); }).filter(function (o) {
      var m = o.match(/^([IVX]+)\s*[–\-—)]/);
      return m && incisos[m[1]];
    });
    if (!marcadas.length) return null;
    return { valor: marcadas.join('; '), origem: 'Fontes das ' + cot.length + ' cotação(ões) da pesquisa de preços' };
  },

  /** Modalidade de licitação conforme a solução escolhida no ETP. */
  modalidadeLicitacao: function (proc, vars, ctx) {
    var v = vars.contratadaEtice === 'SIM' ? 'Contratação direta (dispensa/inexigibilidade)'
      : vars.contratadaEtice === 'NAO' ? 'Pregão eletrônico' : '';
    if (!v) return null;
    return { valor: v, origem: 'Preenchido a partir de: ' + this._rotuloOrigem(['contratadaEtice'], proc, vars, ctx) };
  }
};
