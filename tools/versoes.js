#!/usr/bin/env node
/**
 * Versão de cada arquivo do projeto (verificação "arquivos desatualizados" da Administração).
 *
 * Cada arquivo de src/ recebe uma assinatura com o resumo (SHA-1) do próprio conteúdo:
 *   .js   → última linha: var VERSAO_ARQUIVOS = …; VERSAO_ARQUIVOS['01_Utils.gs'] = 'abc…';
 *   .html → primeira linha (após o <!DOCTYPE>, se houver): <!-- versao-arquivo: Js_Base.html abc… -->
 * e src/99_Versao.js guarda a versão esperada de todos (manifesto). No Apps Script, o
 * sistema compara o que está carregado com o manifesto.
 *
 * Uso: node tools/versoes.js            (atualiza assinaturas e manifesto)
 *      node tools/versoes.js --verificar (só confere; sai com erro se algo estiver desatualizado)
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SRC = path.join(__dirname, '..', 'src');
const MANIFESTO = '99_Versao.js';
const RE_JS = /\n*var VERSAO_ARQUIVOS = VERSAO_ARQUIVOS \|\| \{\};[^\n]*\n*$/;
const RE_HTML = /^<!-- versao-arquivo: [^\n]* -->\n/m;

function nomeGas(f) { return f.endsWith('.js') ? f.replace(/\.js$/, '.gs') : f; }

/** Conteúdo sem a assinatura, normalizado (quebras de linha e espaços finais). */
function semAssinatura(f, txt) {
  txt = txt.replace(/\r\n/g, '\n');
  txt = f.endsWith('.js') ? txt.replace(RE_JS, '\n') : txt.replace(RE_HTML, '');
  return txt.replace(/[ \t]+$/gm, '').replace(/\s+$/, '') + '\n';
}

function resumo(txt) { return crypto.createHash('sha1').update(txt, 'utf8').digest('hex').slice(0, 10); }

function assinado(f, base, h) {
  const nome = nomeGas(f);
  return f.endsWith('.js')
    ? base + '\nvar VERSAO_ARQUIVOS = VERSAO_ARQUIVOS || {}; VERSAO_ARQUIVOS[\'' + nome + '\'] = \'' + h + '\'; // gerado por tools/versoes.js\n'
    : (/^<!DOCTYPE[^\n]*\n/i.test(base)
      ? base.replace(/^(<!DOCTYPE[^\n]*\n)/i, '$1<!-- versao-arquivo: ' + nome + ' ' + h + ' -->\n')
      : '<!-- versao-arquivo: ' + nome + ' ' + h + ' -->\n' + base);
}

function calcular() {
  const arquivos = fs.readdirSync(SRC).filter((f) => (f.endsWith('.js') || f.endsWith('.html')) && f !== MANIFESTO).sort();
  const esperado = {};
  const conteudo = {};
  arquivos.forEach((f) => {
    const base = semAssinatura(f, fs.readFileSync(path.join(SRC, f), 'utf8'));
    const h = resumo(base);
    esperado[nomeGas(f)] = h;
    conteudo[f] = assinado(f, base, h);
  });
  const pacote = resumo(JSON.stringify(esperado));
  const linhas = Object.keys(esperado).map((n) => '    \'' + n + '\': \'' + esperado[n] + '\'').join(',\n');
  const manifesto = '/**\n * Gerado por tools/versoes.js — não editar à mão.\n' +
    ' * Versão esperada de cada arquivo do projeto: a tela de Administração compara com o que\n' +
    ' * está carregado no Apps Script e aponta arquivos desatualizados ou faltando.\n */\n' +
    'var VERSAO_ESPERADA = {\n  pacote: \'' + pacote + '\',\n  arquivos: {\n' + linhas + '\n  }\n};\n';
  return { conteudo, manifesto };
}

function verificar() {
  const { conteudo, manifesto } = calcular();
  const erros = Object.keys(conteudo).filter((f) => fs.readFileSync(path.join(SRC, f), 'utf8') !== conteudo[f]);
  const mPath = path.join(SRC, MANIFESTO);
  if (!fs.existsSync(mPath) || fs.readFileSync(mPath, 'utf8') !== manifesto) erros.push(MANIFESTO);
  return erros;
}

function gravar() {
  const { conteudo, manifesto } = calcular();
  let n = 0;
  Object.keys(conteudo).forEach((f) => {
    const p = path.join(SRC, f);
    if (fs.readFileSync(p, 'utf8') !== conteudo[f]) { fs.writeFileSync(p, conteudo[f]); n++; }
  });
  const mPath = path.join(SRC, MANIFESTO);
  if (!fs.existsSync(mPath) || fs.readFileSync(mPath, 'utf8') !== manifesto) { fs.writeFileSync(mPath, manifesto); n++; }
  return n;
}

module.exports = { verificar, gravar };

if (require.main === module) {
  if (process.argv.includes('--verificar')) {
    const e = verificar();
    if (e.length) { console.error('Assinaturas desatualizadas: ' + e.join(', ') + '\nRode: node tools/versoes.js'); process.exit(1); }
    console.log('Assinaturas de versão em dia.');
  } else {
    console.log(gravar() + ' arquivo(s) atualizado(s).');
  }
}
