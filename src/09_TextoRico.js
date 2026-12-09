/**
 * Texto com formatação dos campos abertos (tipos "secaoLei" e "textoLongo").
 *
 * O editor da tela grava HTML simples, só com estas marcas: parágrafo (p),
 * quebra de linha (br), negrito (strong), itálico (em), sublinhado (u),
 * listas (ul/ol/li, com níveis) e tabelas (table/tr/th/td). Assim o texto
 * colado do Word ou do Google Docs mantém a formatação.
 *
 * Valores antigos (texto puro, sem HTML) continuam válidos: cada linha vira
 * um parágrafo.
 */
var TextoRico = {
  PERMITIDAS: { p: 1, br: 1, strong: 1, em: 1, u: 1, ul: 1, ol: 1, li: 1, table: 1, tr: 1, th: 1, td: 1 },
  TROCAR: { b: 'strong', i: 'em', h1: 'p', h2: 'p', h3: 'p', h4: 'p', h5: 'p', h6: 'p', div: 'p' },

  /** O campo usa texto com formatação? */
  campo: function (c) {
    return !!c && (c.tipo === 'secaoLei' || c.tipo === 'textoLongo');
  },

  ehHtml: function (v) {
    return /<(p|br|ul|ol|li|strong|b|em|i|u|table|tr|td|th|h[1-6]|div|span)\b[^>]*>/i.test(String(v === null || v === undefined ? '' : v));
  },

  esc: function (t) {
    return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  },

  decodificar: function (t) {
    return String(t).replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, function (_, n) { return String.fromCharCode(Number(n)); })
      .replace(/&#x([0-9a-f]+);/gi, function (_, n) { return String.fromCharCode(parseInt(n, 16)); })
      .replace(/&amp;/g, '&').replace(/ /g, ' ');
  },

  /** Texto puro → HTML (cada linha um parágrafo; linha em branco preservada). */
  deTexto: function (t) {
    var self = this;
    if (t === null || t === undefined || String(t) === '') return '';
    return String(t).replace(/\r\n?/g, '\n').split('\n').map(function (l) {
      return l === '' ? '<p><br></p>' : '<p>' + self.esc(l) + '</p>';
    }).join('');
  },

  /** Qualquer valor (texto antigo ou HTML) → HTML limpo. */
  paraHtml: function (v) {
    if (v === null || v === undefined || String(v) === '') return '';
    return this.ehHtml(v) ? this.limpar(v) : this.deTexto(v);
  },

  /** Mantém só as marcas permitidas, sem atributos (segurança). Sem texto = vazio. */
  limpar: function (html) {
    var self = this;
    var s = String(html === null || html === undefined ? '' : html)
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<(script|style|head|title|xml)\b[\s\S]*?<\/\1\s*>/gi, '')
      .replace(/<\/?([a-z][a-z0-9:]*)\b[^>]*>/gi, function (tag, nome) {
        nome = nome.toLowerCase();
        nome = self.TROCAR[nome] || nome;
        if (!self.PERMITIDAS[nome]) return '';
        if (nome === 'br') return '<br>';
        return tag.charAt(1) === '/' ? '</' + nome + '>' : '<' + nome + '>';
      });
    return this.vazio(s) ? '' : s;
  },

  vazio: function (v) {
    if (v === null || v === undefined) return true;
    if (!this.ehHtml(v)) return String(v).trim() === '';
    return !/<table>/i.test(v) && this.decodificar(String(v).replace(/<[^>]*>/g, '')).trim() === '';
  },

  /**
   * HTML → blocos para escrever no Google Docs:
   *  {tipo: 'p', runs: [{t, b, i, u}]}, {tipo: 'li', runs, ordenada, nivel, indice}, {tipo: 'tabela', linhas: [[texto]]}
   */
  blocos: function (v) {
    var html = this.paraHtml(v);
    var self = this;
    var blocos = [];
    var fmt = { b: 0, i: 0, u: 0 };
    var listas = [];
    var atual = null;
    var tabela = null, linha = null, celula = null;
    var fechar = function () {
      if (atual && !(atual.continuacao && !atual.runs.length)) blocos.push(atual);
      atual = null;
    };
    var novoP = function () { fechar(); atual = { tipo: 'p', runs: [] }; };
    (html.match(/<\/?[a-z]+[^>]*>|[^<]+/gi) || []).forEach(function (tok) {
      var m = tok.match(/^<(\/?)([a-z]+)/i);
      if (!m) {
        var t = self.decodificar(tok);
        if (celula !== null) { celula += t; return; }
        if (tabela || (!atual && !t.trim())) return;
        if (!atual) novoP();
        atual.runs.push({ t: t, b: fmt.b > 0, i: fmt.i > 0, u: fmt.u > 0 });
        return;
      }
      var f = m[1] === '/';
      var nome = m[2].toLowerCase();
      var mapaFmt = { strong: 'b', em: 'i', u: 'u' };
      if (mapaFmt[nome]) { fmt[mapaFmt[nome]] = Math.max(0, fmt[mapaFmt[nome]] + (f ? -1 : 1)); return; }
      switch (nome) {
        case 'p':
          if (tabela || (atual && atual.tipo === 'li')) { if (!f && celula !== null && celula) celula += '\n'; return; }
          if (f) fechar(); else novoP();
          return;
        case 'br':
          if (celula !== null) { celula += '\n'; return; }
          if (atual && atual.tipo === 'li') { atual.runs.push({ t: ' ', b: false, i: false, u: false }); return; }
          if (!atual) { atual = { tipo: 'p', runs: [] }; return; }
          if (!atual.runs.length) return; // <p><br></p> = linha em branco
          fechar();
          atual = { tipo: 'p', runs: [], continuacao: true }; // quebra de linha: novo parágrafo
          return;
        case 'ul': case 'ol':
          fechar();
          if (f) listas.pop(); else listas.push({ ordenada: nome === 'ol', n: 0 });
          return;
        case 'li':
          fechar();
          if (!f) {
            var topo = listas[listas.length - 1] || { ordenada: false, n: 0 };
            topo.n++;
            atual = { tipo: 'li', runs: [], ordenada: topo.ordenada, nivel: Math.max(0, listas.length - 1), indice: topo.n };
          }
          return;
        case 'table':
          fechar();
          if (f) { if (tabela && tabela.length) blocos.push({ tipo: 'tabela', linhas: tabela }); tabela = null; } else tabela = [];
          return;
        case 'tr':
          if (!tabela) return;
          if (f) { if (linha) tabela.push(linha); linha = null; } else linha = [];
          return;
        case 'td': case 'th':
          if (!linha) return;
          if (f) { linha.push(String(celula || '').replace(/[ \t]+/g, ' ').trim()); celula = null; } else celula = '';
          return;
      }
    });
    fechar();
    // Linhas de tabela com o mesmo número de colunas (exigência do Google Docs)
    blocos.forEach(function (b) {
      if (b.tipo !== 'tabela') return;
      var n = b.linhas.reduce(function (a, l) { return Math.max(a, l.length); }, 0);
      b.linhas.forEach(function (l) { while (l.length < n) l.push(''); });
    });
    return blocos;
  },

  /** Texto puro (para marcadores de modelos, tabelas e comparações): listas com "•" ou "1.". */
  texto: function (v) {
    if (v === null || v === undefined) return '';
    if (!this.ehHtml(v)) return String(v);
    return this.blocos(v).map(function (b) {
      if (b.tipo === 'tabela') return b.linhas.map(function (l) { return l.join(' | '); }).join('\n');
      var t = b.runs.map(function (r) { return r.t; }).join('');
      if (b.tipo === 'li') return new Array(b.nivel + 1).join('   ') + (b.ordenada ? b.indice + '. ' : '• ') + t.trim();
      return t;
    }).join('\n');
  },

  /** Comparação pelo conteúdo (ignora diferenças só de marcação e espaços). */
  igual: function (a, b) {
    var n = function (v) { return TextoRico.texto(v === null || v === undefined ? '' : String(v)).replace(/\s+/g, ' ').trim(); };
    return n(a) === n(b);
  },

  /** Escreve o texto formatado no corpo de um Google Docs. */
  escrever: function (corpo, v, alinhamento) {
    var listaDe = {};
    this.blocos(v).forEach(function (b) {
      if (b.tipo === 'tabela') {
        corpo.appendTable(b.linhas);
        listaDe = {};
        return;
      }
      var texto = b.runs.map(function (r) { return r.t; }).join('');
      var el;
      if (b.tipo === 'li') {
        texto = texto.replace(/^\s+/, '');
        el = corpo.appendListItem(texto);
        el.setNestingLevel(b.nivel);
        el.setGlyphType(b.ordenada ? DocumentApp.GlyphType.NUMBER : DocumentApp.GlyphType.BULLET);
        var chave = b.nivel + (b.ordenada ? 'o' : 'u');
        if (b.indice === 1 || !listaDe[chave]) listaDe[chave] = el;
        else if (el.setListId) el.setListId(listaDe[chave]);
        // remove o recuo inicial também das marcações de formato
        var corte = b.runs.map(function (r) { return r.t; }).join('').length - texto.length;
        b = { runs: b.runs, corte: corte };
      } else {
        listaDe = {};
        el = corpo.appendParagraph(texto);
        if (alinhamento) el.setAlignment(alinhamento);
      }
      var pos = -(b.corte || 0);
      var txt = el.editAsText();
      b.runs.forEach(function (r) {
        var ini = Math.max(0, pos), fim = pos + r.t.length - 1;
        if (fim >= ini && fim < texto.length) {
          if (r.b) txt.setBold(ini, fim, true);
          if (r.i) txt.setItalic(ini, fim, true);
          if (r.u) txt.setUnderline(ini, fim, true);
        }
        pos += r.t.length;
      });
    });
  }
};

var VERSAO_ARQUIVOS = VERSAO_ARQUIVOS || {}; VERSAO_ARQUIVOS['09_TextoRico.gs'] = 'ff1e8e73ba'; // gerado por tools/versoes.js
