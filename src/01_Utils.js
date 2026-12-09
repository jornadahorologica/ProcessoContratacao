/**
 * Funções utilitárias sem dependência de regra de negócio.
 */
var Utils = {
  uuid: function () {
    return Utilities.getUuid();
  },

  /** Data/hora atual em ISO-8601 (UTC). Datas são sempre gravadas como texto ISO. */
  agora: function () {
    return new Date().toISOString();
  },

  /** Data de hoje no formato AAAA-MM-DD no fuso do script. */
  hoje: function () {
    return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
  },

  /** Soma N dias úteis (seg–sex) a uma data e devolve AAAA-MM-DD. */
  somarDiasUteis: function (dataBase, dias) {
    var d = dataBase ? new Date(dataBase) : new Date();
    var restantes = Number(dias) || 0;
    while (restantes > 0) {
      d.setDate(d.getDate() + 1);
      var dow = d.getDay();
      if (dow !== 0 && dow !== 6) restantes--;
    }
    return Utilities.formatDate(d, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  },

  /** Diferença em dias corridos entre duas datas (b - a). */
  diasEntre: function (a, b) {
    var ms = new Date(b).getTime() - new Date(a).getTime();
    return Math.floor(ms / 86400000);
  },

  vazio: function (v) {
    return v === null || v === undefined || (typeof v === 'string' && v.trim() === '');
  },

  /** Agrupa um array por uma função-chave. */
  agrupar: function (lista, fnChave) {
    var r = {};
    lista.forEach(function (x) {
      var k = fnChave(x);
      (r[k] = r[k] || []).push(x);
    });
    return r;
  },

  csv: function (texto) {
    if (Utils.vazio(texto)) return [];
    return String(texto).split(/[,;]/).map(function (s) { return s.trim(); }).filter(String);
  },

  /** Executa fn com o lock do script (evita gravações concorrentes). */
  comLock: function (fn) {
    var lock = LockService.getScriptLock();
    if (!lock.tryLock(30000)) {
      throw Utils.erro('O sistema está ocupado processando outra operação. Tente novamente em instantes.');
    }
    try {
      return fn();
    } finally {
      lock.releaseLock();
    }
  },

  /** Propriedade do script (lidas uma vez por execução). */
  prop: function (chave) {
    if (!Utils._props) Utils._props = PropertiesService.getScriptProperties().getProperties();
    return Utils._props.hasOwnProperty(chave) ? Utils._props[chave] : null;
  },

  erro: function (msg) {
    var e = new Error(msg);
    e.negocio = true;
    return e;
  },

  /**
   * Mensagem para o usuário: erros de negócio (Utils.erro) como estão; erros inesperados
   * viram um texto compreensível com um código — o detalhe técnico vai para a aba LogErros.
   */
  mensagemErro: function (e, operacao) {
    if (e && e.negocio) return e.message;
    var codigo = typeof LogErros !== 'undefined' ? LogErros.registrar(e, operacao) : '';
    var t = String((e && e.message) || e || '');
    var msg;
    if (/permiss|autoriza|authoriz|access denied|acesso negado|not have access|não tem acesso/i.test(t)) {
      msg = 'Sem permissão ou autorização para acessar o Google Drive/Docs. Confira o compartilhamento ou avise o administrador';
    } else if (/no item with the given id|not found|could not be found|não (foi )?encontrad/i.test(t)) {
      msg = 'Um arquivo ou pasta do Google Drive usado nesta operação não foi encontrado (pode ter sido excluído ou movido). Avise o administrador';
    } else if (/too many times|exceeded maximum execution|timed out|tempo limite|quota|rate limit|service unavailable|indisponível|try again later/i.test(t)) {
      msg = 'O Google demorou para responder ou atingiu um limite de uso. Aguarde alguns instantes e tente de novo';
    } else {
      msg = 'Ocorreu um erro inesperado no sistema. Tente de novo; se continuar, avise o administrador';
    }
    msg += codigo ? ' (código ' + codigo + ').' : '.';
    // Causa comum depois de uma atualização manual: algum arquivo do Apps Script ficou na versão antiga
    try {
      var velhos = typeof VerificacaoArquivos !== 'undefined' ? VerificacaoArquivos.scriptsDesatualizados() : [];
      if (velhos.length) msg += ' Atenção: arquivo(s) do sistema desatualizado(s): ' + velhos.slice(0, 5).join(', ') + (velhos.length > 5 ? '…' : '') + '.';
    } catch (x) { /* verificação indisponível */ }
    return msg;
  },

  MESES: ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'],

  /** Data por extenso: "7 de dezembro de 2026". */
  dataExtenso: function (data) {
    var s = Utilities.formatDate(data || new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd').split('-');
    return Number(s[2]) + ' de ' + this.MESES[Number(s[1]) - 1] + ' de ' + s[0];
  },

  /** Valor em reais por extenso: 4189310 → "quatro milhões, cento e oitenta e nove mil, trezentos e dez reais". */
  extenso: function (valor) {
    var n = Math.round(Number(valor || 0) * 100);
    var reais = Math.floor(n / 100);
    var centavos = n % 100;
    var U = ['', 'um', 'dois', 'três', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove', 'dez', 'onze', 'doze', 'treze',
      'quatorze', 'quinze', 'dezesseis', 'dezessete', 'dezoito', 'dezenove'];
    var D = ['', '', 'vinte', 'trinta', 'quarenta', 'cinquenta', 'sessenta', 'setenta', 'oitenta', 'noventa'];
    var C = ['', 'cento', 'duzentos', 'trezentos', 'quatrocentos', 'quinhentos', 'seiscentos', 'setecentos', 'oitocentos', 'novecentos'];
    var ate999 = function (x) {
      if (x === 100) return 'cem';
      var p = [];
      if (x >= 100) p.push(C[Math.floor(x / 100)]);
      var r = x % 100;
      if (r >= 20) { p.push(D[Math.floor(r / 10)]); if (r % 10) p.push(U[r % 10]); } else if (r) p.push(U[r]);
      return p.join(' e ');
    };
    var ESCALAS = [['', ''], ['mil', 'mil'], ['milhão', 'milhões'], ['bilhão', 'bilhões'], ['trilhão', 'trilhões']];
    var inteiro = function (x) {
      if (!x) return 'zero';
      var grupos = [];
      for (var i = 0; x > 0; i++, x = Math.floor(x / 1000)) {
        var g = x % 1000;
        if (!g) continue;
        var nome = i === 1 && g === 1 ? 'mil' : ate999(g) + (i ? ' ' + ESCALAS[i][g === 1 ? 0 : 1] : '');
        grupos.unshift({ g: g, t: nome });
      }
      // "e" antes do último grupo quando ele é menor que 100 ou centena redonda; vírgula nos demais
      return grupos.map(function (x, k) {
        if (!k) return x.t;
        var ultimo = k === grupos.length - 1;
        return (ultimo && (x.g < 100 || x.g % 100 === 0) ? ' e ' : ', ') + x.t;
      }).join('');
    };
    var partes = [];
    if (reais) {
      var t = inteiro(reais);
      var redondoMilhao = reais >= 1000000 && reais % 1000000 === 0;
      partes.push(t + (redondoMilhao ? ' de reais' : reais === 1 ? ' real' : ' reais'));
    }
    if (centavos) partes.push(ate999(centavos) + (centavos === 1 ? ' centavo' : ' centavos'));
    return partes.length ? partes.join(' e ') : 'zero real';
  }
};

var VERSAO_ARQUIVOS = VERSAO_ARQUIVOS || {}; VERSAO_ARQUIVOS['01_Utils.gs'] = '1917a275ac'; // gerado por tools/versoes.js
