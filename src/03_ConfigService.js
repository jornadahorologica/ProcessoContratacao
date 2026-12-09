/**
 * Leitura da configuração do fluxo (abas cfg_*) com cache.
 *
 * A configuração é lida uma vez, guardada no CacheService (10 min) e
 * memorizada durante a execução. Após editar as abas cfg_* use
 * "Recarregar configuração" na tela de Administração (ou ConfigService.limparCache()).
 */
var ConfigService = {
  _memo: null,
  CHAVE_CACHE: 'cfg_v3',

  carregar: function () {
    if (this._memo) return this._memo;
    var cache = CacheService.getScriptCache();
    try {
      var n = Number(cache.get(this.CHAVE_CACHE + '_n'));
      if (n > 0) {
        var chaves = [];
        for (var i = 0; i < n; i++) chaves.push(this.CHAVE_CACHE + '_' + i);
        var partes = cache.getAll(chaves);
        if (chaves.every(function (k) { return partes[k]; })) {
          this._memo = JSON.parse(chaves.map(function (k) { return partes[k]; }).join(''));
          return this._memo;
        }
      }
    } catch (e) { /* cache indisponível: lê da planilha */ }

    // Aba nova ainda não criada (antes de "Aplicar atualizações"): lida como vazia, para a tela abrir
    var abas = TABELAS_CONFIG;
    try {
      Db.precarregar(abas); // uma única leitura para todas as abas cfg_* (com o serviço avançado)
    } catch (e) {
      abas = TABELAS_CONFIG.filter(function (t) { return Db.planilha().getSheetByName(t); });
      Db.precarregar(abas);
    }
    var cfg = {};
    try { cfg.unidades = this._lerUnidades(); } catch (e) { cfg.unidades = []; }
    var faltando = false;
    TABELAS_CONFIG.forEach(function (t) {
      if (abas.indexOf(t) < 0 || !Db.planilha().getSheetByName(t)) { cfg[t] = []; faltando = true; return; }
      cfg[t] = repo(t).todos();
    });
    if (faltando) { this._memo = cfg; return cfg; } // sem cache: depois da atualização lê de novo
    try {
      // O CacheService aceita até 100 KB por chave: divide em partes de 90 mil caracteres
      var json = JSON.stringify(cfg);
      var mapa = {};
      var qtd = Math.ceil(json.length / 90000);
      for (var j = 0; j < qtd; j++) mapa[this.CHAVE_CACHE + '_' + j] = json.substr(j * 90000, 90000);
      mapa[this.CHAVE_CACHE + '_n'] = String(qtd);
      cache.putAll(mapa, APP.CACHE_TTL_SEG);
    } catch (e) { /* segue sem cache */ }
    this._memo = cfg;
    return cfg;
  },

  limparCache: function () {
    try { CacheService.getScriptCache().remove(this.CHAVE_CACHE + '_n'); } catch (e) { /* ignora */ }
    this._memo = null;
  },

  ordenar_: function (lista) {
    return lista.slice().sort(function (a, b) { return (a.ordem || 0) - (b.ordem || 0); });
  },

  fluxos: function () {
    return this.carregar().cfg_Fluxos.filter(function (f) { return f.ativo; });
  },

  fluxo: function (fluxoId) {
    var f = this.carregar().cfg_Fluxos.filter(function (x) { return x.id === fluxoId; })[0];
    if (!f) throw Utils.erro('Fluxo não encontrado: ' + fluxoId);
    return f;
  },

  etapas: function (fluxoId) {
    return this.ordenar_(this.carregar().cfg_Etapas.filter(function (e) { return e.fluxoId === fluxoId; }));
  },

  etapa: function (fluxoId, codigo) {
    var e = this.carregar().cfg_Etapas.filter(function (x) {
      return x.fluxoId === fluxoId && x.codigo === codigo;
    })[0];
    if (!e) throw Utils.erro('Etapa "' + codigo + '" não encontrada no fluxo ' + fluxoId);
    return e;
  },

  blocos: function (etapa) {
    return Utils.csv(etapa.blocos).map(function (b) { return b.toUpperCase(); });
  },

  transicoesDe: function (fluxoId, codigo) {
    return this.ordenar_(this.carregar().cfg_Transicoes.filter(function (t) {
      return t.fluxoId === fluxoId && t.origem === codigo;
    }));
  },

  campos: function (fluxoId, etapaCodigo) {
    return this.ordenar_(this.carregar().cfg_Campos.filter(function (c) {
      return c.fluxoId === fluxoId && c.etapaCodigo === etapaCodigo;
    }));
  },

  checklist: function (fluxoId, etapaCodigo) {
    return this.ordenar_(this.carregar().cfg_ChecklistItens.filter(function (c) {
      return c.fluxoId === fluxoId && c.etapaCodigo === etapaCodigo;
    }));
  },

  tiposDocumento: function () {
    return this.ordenar_(this.carregar().cfg_DocumentosTipo);
  },

  tipoDocumento: function (codigo) {
    return this.carregar().cfg_DocumentosTipo.filter(function (t) { return t.codigo === codigo; })[0] || null;
  },

  pastas: function (fluxoId) {
    return this.ordenar_(this.carregar().cfg_Pastas.filter(function (p) { return p.fluxoId === fluxoId; }));
  },

  fases: function () {
    return this.ordenar_(this.carregar().cfg_Fases);
  },

  /** Unidades demandantes [{sigla, descricao}] da aba "Unidades Demandantes" (ordem alfabética da sigla). */
  unidades: function () {
    return this.carregar().unidades || [];
  },

  /** Lê a aba "Unidades Demandantes" pelos títulos das colunas (UNI_Sigla, UNI_Descricao). */
  _lerUnidades: function () {
    var sh = Db.planilha().getSheetByName(ABA_UNIDADES.nome);
    if (!sh || sh.getLastRow() < 2) return [];
    var v = sh.getDataRange().getValues();
    var cab = v[0].map(function (x) { return String(x).trim(); });
    var iS = cab.indexOf(ABA_UNIDADES.sigla), iD = cab.indexOf(ABA_UNIDADES.descricao);
    if (iS < 0) return [];
    var vistos = {};
    var lista = [];
    v.slice(1).forEach(function (l) {
      var s = String(l[iS] || '').trim();
      if (!s || vistos[s]) return;
      vistos[s] = true;
      lista.push({ sigla: s, descricao: iD >= 0 ? String(l[iD] || '').trim() : '' });
    });
    lista.sort(function (a, b) { return a.sigla.localeCompare(b.sigla); });
    return lista;
  },

  siglaValida: function (sigla) {
    var l = this.unidades();
    return !l.length || l.some(function (u) { return u.sigla === sigla; });
  },

  usuarios: function () {
    return this.carregar().cfg_Usuarios;
  },

  /** Signatários configurados para um tipo de documento (ordem de assinatura). */
  assinaturas: function (tipoDocumento) {
    return this.ordenar_((this.carregar().cfg_Assinaturas || []).filter(function (a) {
      return a.tipoDocumento === tipoDocumento;
    }));
  },

  /** Etapas cujo documento é do tipo informado (usado para montar o documento a partir dos campos). */
  etapasDoDocumento: function (fluxoId, tipoDocumento) {
    return this.etapas(fluxoId).filter(function (e) { return e.documentoTipo === tipoDocumento; });
  }
};

var VERSAO_ARQUIVOS = VERSAO_ARQUIVOS || {}; VERSAO_ARQUIVOS['03_ConfigService.gs'] = 'e21453d782'; // gerado por tools/versoes.js
