/**
 * Diagnóstico do sistema (tela de Administração):
 *  - VerificacaoArquivos: confere se cada arquivo do Apps Script está na versão do
 *    manifesto (99_Versao.gs, gerado por tools/versoes.js) — aponta arquivos
 *    desatualizados ou faltando depois de uma atualização manual.
 *  - LogErros: registra erros inesperados com o código fixo (Utils.ERROS) e um número de
 *    ocorrência, mostrados ao usuário no lugar da mensagem técnica (o detalhe fica na aba LogErros).
 */
var VerificacaoArquivos = {
  /** Só os .gs (rápido: não lê arquivos). Lista de nomes com problema. */
  scriptsDesatualizados: function () {
    var esp = this._esperado();
    if (!esp) return ['99_Versao.gs'];
    var carregado = typeof VERSAO_ARQUIVOS === 'undefined' ? {} : VERSAO_ARQUIVOS;
    return Object.keys(esp.arquivos).filter(function (n) {
      return /\.gs$/.test(n) && carregado[n] !== esp.arquivos[n];
    });
  },

  /** Verificação completa (.gs e .html) para a tela de Administração. */
  verificar: function () {
    var esp = this._esperado();
    if (!esp) {
      return { ok: false, pacote: '', arquivos: [{ nome: '99_Versao.gs', situacao: 'FALTANDO' }],
        resumo: 'O arquivo 99_Versao.gs não está no projeto: crie-o com o conteúdo do pacote mais recente.' };
    }
    var carregado = typeof VERSAO_ARQUIVOS === 'undefined' ? {} : VERSAO_ARQUIVOS;
    var lista = Object.keys(esp.arquivos).map(function (nome) {
      var atual = /\.gs$/.test(nome) ? carregado[nome] : VerificacaoArquivos._versaoHtml(nome);
      var situacao = atual === esp.arquivos[nome] ? 'OK' : atual === null || atual === undefined ? 'FALTANDO' : 'DIFERENTE';
      return { nome: nome, situacao: situacao };
    });
    // Scripts que não estão no manifesto (ex.: arquivo antigo que deveria ter sido apagado)
    Object.keys(carregado).forEach(function (nome) {
      if (!esp.arquivos.hasOwnProperty(nome)) lista.push({ nome: nome, situacao: 'SOBRANDO' });
    });
    var problemas = lista.filter(function (a) { return a.situacao !== 'OK'; });
    return {
      ok: !problemas.length,
      pacote: esp.pacote,
      arquivos: lista,
      resumo: problemas.length
        ? problemas.length + ' arquivo(s) fora da versão esperada. Substitua-os pelos do pacote mais recente (sempre junto com o 99_Versao.gs).'
        : 'Todos os ' + lista.length + ' arquivos estão na versão esperada.'
    };
  },

  _esperado: function () {
    return typeof VERSAO_ESPERADA === 'undefined' ? null : VERSAO_ESPERADA;
  },

  /** Assinatura de um .html (null se o arquivo não existir; '' se não tiver assinatura). */
  _versaoHtml: function (nomeArquivo) {
    var nome = nomeArquivo.replace(/\.html$/, '');
    var txt;
    try { txt = HtmlService.createTemplateFromFile(nome).getRawContent(); } catch (e) { return null; }
    var m = String(txt).match(/<!-- versao-arquivo: \S+ (\w+) -->/);
    return m ? m[1] : '';
  }
};

var LogErros = {
  ABA: 'LogErros',
  MAX_LINHAS: 2000,

  /** Registra o erro e devolve o número da ocorrência mostrado ao usuário. Nunca falha. */
  registrar: function (e, operacao, tipo) {
    var codigo = Utilities.getUuid().replace(/-/g, '').slice(0, 6).toUpperCase();
    var msg = e && e.message ? e.message : String(e);
    console.error('[' + codigo + '] ' + (operacao || '') + ': ' + ((e && e.stack) || msg));
    try {
      var sh = Db.planilha().getSheetByName(this.ABA);
      if (sh) {
        var email = '';
        try { email = Session.getActiveUser().getEmail(); } catch (x) { /* sem e-mail */ }
        sh.appendRow([codigo, Utils.agora(), email, operacao || '', msg, String((e && e.stack) || '').slice(0, 4000), tipo || '']);
        if (sh.getLastRow() > this.MAX_LINHAS + 1) sh.deleteRows(2, sh.getLastRow() - 1 - this.MAX_LINHAS);
      }
    } catch (x) { console.error('LogErros: não foi possível registrar: ' + x); }
    return codigo;
  },

  /** Últimos erros (mais recentes primeiro). */
  recentes: function (n) {
    var sh = Db.planilha().getSheetByName(this.ABA);
    if (!sh || sh.getLastRow() < 2) return [];
    var qtd = Math.min(n || 30, sh.getLastRow() - 1);
    var linhas = sh.getRange(sh.getLastRow() - qtd + 1, 1, qtd, 7).getDisplayValues();
    return linhas.reverse().map(function (l) {
      return { codigo: l[0], dataHora: l[1], usuario: l[2], operacao: l[3], mensagem: l[4], tipo: l[6] };
    });
  }
};

var VERSAO_ARQUIVOS = VERSAO_ARQUIVOS || {}; VERSAO_ARQUIVOS['83_Diagnostico.gs'] = 'f7b1bdf2a5'; // gerado por tools/versoes.js
