/**
 * Documentos do processo: geração a partir de modelos Google Docs, anexos
 * e controle de status (RASCUNHO / FINAL).
 *
 * Modelos: Google Docs "Template <tipo> (sistema)" na pasta Templates (ou o
 * ID na coluna "modeloId" de cfg_DocumentosTipo), com os marcadores descritos
 * em 27_Modelos.js. Sem modelo, é gerado um documento-base com os dados do processo.
 */
var DocumentoService = {
  STATUS: { RASCUNHO: 'RASCUNHO', EM_ASSINATURA: 'EM_ASSINATURA', FINAL: 'FINAL' },

  listar: function (processoId) {
    var lista = repo('Documentos').onde({ processoId: processoId });
    lista.sort(function (a, b) { return a.criadoEm < b.criadoEm ? 1 : -1; });
    return lista;
  },

  _proximaVersao: function (processoId, tipoCodigo) {
    var v = 0;
    repo('Documentos').onde({ processoId: processoId, tipoCodigo: tipoCodigo }).forEach(function (d) {
      v = Math.max(v, d.versao || 0);
    });
    return v + 1;
  },

  _tipoValido: function (tipoCodigo) {
    var tipo = ConfigService.tipoDocumento(tipoCodigo);
    if (!tipo) throw Utils.erro('Tipo de documento inválido: ' + tipoCodigo);
    return tipo;
  },

  dadosSubstituicao: function (proc) {
    var dados = {};
    ['numero', 'titulo', 'objeto', 'numeroSuite', 'setorDemandante', 'responsavelEmail', 'responsavelTecnico'].forEach(function (k) {
      dados[k] = proc[k] || '';
    });
    dados.valorEstimado = proc.valorEstimado !== null && proc.valorEstimado !== undefined
      ? Number(proc.valorEstimado).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : '';
    dados.dataAtual = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'dd/MM/yyyy');
    var vars = Variaveis.mapa(proc.id);
    Object.keys(vars).forEach(function (k) { if (!/^(checklist|auto)\./.test(k)) dados[k] = vars[k]; });
    // Campos formatados para documento ("Não se aplica", moeda, Sim/Não)
    (ConfigService.carregar().cfg_Campos || []).forEach(function (c) {
      if (c.fluxoId === proc.fluxoId && vars.hasOwnProperty(c.chave)) dados[c.chave] = Campos.textoDocumento(c, vars);
    });
    return dados;
  },

  /**
   * Gera o documento do tipo informado:
   *  - com modelo (cfg_DocumentosTipo.modeloId): copia o modelo e troca os marcadores {{campo}};
   *  - sem modelo: monta a estrutura a partir dos campos das etapas que produzem esse tipo
   *    (ex.: os 13 incisos do ETP), sobre o timbre de APP.MODELO_TIMBRADO_ID (se houver),
   *    e acrescenta o bloco de assinaturas configurado em cfg_Assinaturas.
   */
  gerar: function (processoId, tipoCodigo, tarefaId) {
    var proc = repo('Processos').obterOuFalhar(processoId);
    var tipo = this._tipoValido(tipoCodigo);
    if (tipo.soAnexo) throw Utils.erro('"' + tipo.nome + '" não é gerado pelo sistema: anexe o arquivo recebido.');
    var pasta = DriveService.pastaDoTipo(proc, tipoCodigo);
    var versao = this._proximaVersao(proc.id, tipoCodigo);
    var nome = tipo.nome + ' - ' + proc.numero + (versao > 1 ? ' (v' + versao + ')' : '');
    var doc;

    var modelo = Modelos.localizar(tipo);
    if (modelo) {
      doc = DocumentApp.openById(DriveApp.getFileById(modelo.id).makeCopy(nome, pasta).getId());
      Modelos.aplicar(doc, proc);
    } else {
      if (APP.MODELO_TIMBRADO_ID) {
        doc = DocumentApp.openById(DriveApp.getFileById(APP.MODELO_TIMBRADO_ID).makeCopy(nome, pasta).getId());
        doc.getBody().clear(); // mantém cabeçalho e rodapé (timbre)
      } else {
        doc = DocumentApp.create(nome);
        DriveService.mover(doc.getId(), pasta);
      }
      this._escreverEstrutura(doc.getBody(), proc, tipo);
    }
    var fileId = doc.getId();
    doc.saveAndClose();
    var arquivo = DriveApp.getFileById(fileId);
    var tarefa = tarefaId ? repo('Tarefas').obter(tarefaId) : null;
    var reg = repo('Documentos').inserir({
      processoId: proc.id,
      tarefaId: tarefaId || '',
      etapaCodigo: tarefa ? tarefa.etapaCodigo : '',
      tipoCodigo: tipoCodigo,
      nome: nome,
      fileId: fileId,
      url: arquivo.getUrl(),
      mimeType: 'application/vnd.google-apps.document',
      origem: 'GERADO',
      status: this.STATUS.RASCUNHO,
      versao: versao,
      criadoEm: Utils.agora(),
      criadoPor: Auth.email()
    });
    Historico.registrar(proc.id, tarefaId, 'DOCUMENTO_GERADO', nome);
    return reg;
  },

  /** Estrutura padrão: título, identificação, seções (campos secaoLei), dados complementares e assinaturas. */
  _escreverEstrutura: function (corpo, proc, tipo) {
    var H = DocumentApp.ParagraphHeading;
    var vars = Variaveis.mapa(proc.id);
    var primeiro = corpo.getNumChildren && corpo.getNumChildren() === 1 && corpo.getChild(0).asParagraph
      ? corpo.getChild(0).asParagraph() : null;
    var titulo = primeiro && primeiro.getText() === '' ? primeiro.setText(tipo.nome.toUpperCase()) : corpo.appendParagraph(tipo.nome.toUpperCase());
    titulo.setHeading(H.HEADING1).setAlignment(DocumentApp.HorizontalAlignment.CENTER);

    corpo.appendParagraph('Processo: ' + proc.numero + (proc.numeroSuite ? ' — SUITE nº ' + proc.numeroSuite : ''));
    corpo.appendParagraph('Objeto: ' + (proc.objeto || ''));

    var campos = this.camposDoDocumento(proc, tipo.codigo, vars);
    var secoes = campos.filter(function (c) { return c.tipo === 'secaoLei'; });
    var chavesSecoes = secoes.map(function (c) { return c.chave; });
    var outros = campos.filter(function (c) { return c.tipo !== 'secaoLei' && c.tipo !== 'tabela' && chavesSecoes.indexOf(c.secao) < 0; });
    var self = this;

    // Seções e tabelas na ordem configurada; os demais campos vão para "Informações complementares"
    campos.filter(function (c) { return c.tipo === 'secaoLei' || (c.tipo === 'tabela' && chavesSecoes.indexOf(c.secao) < 0); }).forEach(function (c) {
      corpo.appendParagraph(c.rotulo).setHeading(H.HEADING2);
      if (c.tipo === 'tabela') { self._escreverTabela(corpo, c, vars); return; }
      // Texto com a formatação do editor (negrito, listas, tabelas...)
      if (Campos.naoSeAplica(c, vars)) {
        Campos.textoDocumento(c, vars).split(/\r?\n/).forEach(function (linha) {
          corpo.appendParagraph(linha).setAlignment(DocumentApp.HorizontalAlignment.JUSTIFY);
        });
      } else {
        TextoRico.escrever(corpo, vars[c.chave], DocumentApp.HorizontalAlignment.JUSTIFY);
      }
      // Campos complementares desta seção (ex.: valor estimado, registro no PCA)
      campos.filter(function (x) { return x.secao === c.chave && !Utils.vazio(vars[x.chave]); }).forEach(function (x) {
        if (x.tipo === 'tabela') { self._escreverTabela(corpo, x, vars); return; }
        var p = corpo.appendParagraph(x.rotulo.replace(/\s*\*$/, '') + ': ' + Campos.textoDocumento(x, vars));
        p.editAsText().setBold(0, x.rotulo.length, true);
      });
    });

    var linhas = outros.filter(function (c) { return !Utils.vazio(vars[c.chave]); })
      .map(function (c) { return [c.rotulo, Campos.textoDocumento(c, vars)]; });
    if (linhas.length) {
      corpo.appendParagraph(secoes.length ? 'Informações complementares' : 'Dados').setHeading(H.HEADING2);
      corpo.appendTable(linhas);
    } else if (!secoes.length) {
      corpo.appendParagraph('(Modelo deste documento ainda não configurado. Fale com o administrador.)');
    }

    var assinaturas = AssinaturaService.signatarios(proc, tipo.codigo);
    if (assinaturas.length) {
      corpo.appendParagraph('');
      corpo.appendParagraph('Fortaleza, data da assinatura eletrônica.').setAlignment(DocumentApp.HorizontalAlignment.RIGHT);
      assinaturas.forEach(function (a) {
        corpo.appendParagraph('');
        corpo.appendParagraph(a.signatario).setAlignment(DocumentApp.HorizontalAlignment.CENTER).editAsText().setBold(true);
        if (a.cargo) corpo.appendParagraph(a.cargo).setAlignment(DocumentApp.HorizontalAlignment.CENTER).editAsText().setBold(false);
      });
    }
  },

  /**
   * Campos que compõem o documento: os das etapas que o produzem, na ordem,
   * sem repetir a mesma chave e só os aplicáveis (condição verdadeira).
   */
  camposDoDocumento: function (proc, tipoCodigo, vars) {
    var vistos = {};
    var campos = [];
    ConfigService.etapasDoDocumento(proc.fluxoId, tipoCodigo).forEach(function (e) {
      ConfigService.campos(proc.fluxoId, e.codigo).forEach(function (c) {
        if (vistos[c.chave] || !Campos.aplicavel(c, vars)) return;
        vistos[c.chave] = true;
        campos.push(c);
      });
    });
    return campos;
  },

  /** Campo "tabela" (ex.: riscos, dotações) como tabela do Google Docs. */
  _escreverTabela: function (corpo, campo, vars) {
    var cols = Campos.colunas(campo);
    var linhas = Campos.linhas(campo, vars[campo.chave]);
    if (!linhas.length) { corpo.appendParagraph('—'); return; }
    var dados = [cols.map(function (c) { return c.rotulo; })].concat(linhas.map(function (l) {
      return cols.map(function (c) { return l[c.chave] || ''; });
    }));
    var t = corpo.appendTable(dados);
    if (t.getRow) t.getRow(0).editAsText().setBold(true);
  },

  /**
   * Documentos fixos (cfg_DocumentosTipo.arquivoPadraoId, ex.: Portaria nº 94/2024 para serviço
   * continuado, GN-2349-15 para BID acima de US$ 750 mil): quando a condição do tipo passa a valer e
   * o processo ainda não tem documento desse tipo, o arquivo original é registrado no processo como
   * LINK (já FINAL), sem cópia na pasta do processo. Devolve os nomes dos tipos incluídos.
   */
  incluirArquivosPadrao: function (proc, tarefa) {
    var vars = Variaveis.mapa(proc.id);
    var docs = repo('Documentos').onde({ processoId: proc.id });
    var self = this;
    var incluidos = [];
    ConfigService.tiposDocumento().forEach(function (t) {
      if (!t.arquivoPadraoId || !Condicao.avaliar(t.condicao, vars)) return;
      if (docs.some(function (d) { return d.tipoCodigo === t.codigo; })) return;
      var arq = DriveApp.getFileById(t.arquivoPadraoId);
      repo('Documentos').inserir({
        processoId: proc.id, tarefaId: tarefa ? tarefa.id : '', etapaCodigo: tarefa ? tarefa.etapaCodigo : '',
        tipoCodigo: t.codigo, nome: arq.getName(), fileId: arq.getId(), url: arq.getUrl(),
        mimeType: arq.getMimeType(), origem: 'LINK', status: self.STATUS.FINAL,
        versao: self._proximaVersao(proc.id, t.codigo), criadoEm: Utils.agora(), criadoPor: Auth.email()
      });
      Historico.registrar(proc.id, tarefa ? tarefa.id : '', 'DOCUMENTO_VINCULADO', t.nome + ': link incluído automaticamente (' + arq.getName() + ')');
      incluidos.push(t.nome);
    });
    return incluidos;
  },

  /**
   * Ao concluir a etapa: gera o documento que será assinado no SUITE, se ainda
   * não houver um atualizado (ou anexado/assinado). Retorna o documento gerado ou null.
   */
  /** Documentos gerados de novo quando uma etapa posterior traz dados que eles usam (ex.: dotações no TR). */
  REGERAR_APOS: { DOTACAO: ['TR'] },

  /**
   * Ao concluir a etapa: gera nova versão dos documentos que dependem dela, se já houver um gerado
   * pelo modelo do sistema. Devolve os nomes, para avisar o usuário.
   */
  regerarDependentes: function (proc, etapa, tarefa) {
    var self = this;
    var r = [];
    (this.REGERAR_APOS[etapa.codigo] || []).forEach(function (tc) {
      var tipo = ConfigService.tipoDocumento(tc);
      if (!tipo) return;
      var docs = repo('Documentos').filtrar(function (d) { return d.processoId === proc.id && d.tipoCodigo === tc && d.origem === 'GERADO'; });
      if (!docs.length || !Modelos.localizar(tipo)) return;
      var assinado = docs.some(function (d) { return d.status !== self.STATUS.RASCUNHO; });
      var reg = self.gerar(proc.id, tc, tarefa ? tarefa.id : '');
      Historico.registrar(proc.id, tarefa ? tarefa.id : '', 'DOCUMENTO_GERADO', reg.nome + ' — gerado de novo com os dados da etapa ' + etapa.nome);
      r.push(reg.nome + ' (nova versão com os dados de "' + etapa.nome + '"' + (assinado ? '; envie esta versão para assinatura' : '') + ')');
    });
    return r;
  },

  gerarAoConcluir: function (proc, etapa, tarefa) {
    var tipoCodigo = etapa.documentoTipo;
    if (!tipoCodigo || ConfigService.blocos(etapa).indexOf('B') < 0 || !AssinaturaService.exige(tipoCodigo)) return null;
    var tipo = ConfigService.tipoDocumento(tipoCodigo);
    if (!tipo) return null;
    var vars = Variaveis.mapa(proc.id);
    if (!Condicao.avaliar(tipo.condicao, vars)) return null;
    var docs = repo('Documentos').filtrar(function (d) { return d.processoId === proc.id && d.tipoCodigo === tipoCodigo; });
    if (docs.some(function (d) { return d.origem !== 'GERADO' || d.status !== this.STATUS.RASCUNHO; }, this)) return null;
    var rascunho = docs.sort(function (a, b) { return a.criadoEm < b.criadoEm ? 1 : -1; })[0];
    if (rascunho && !AssinaturaService.desatualizado(rascunho, AssinaturaService.etapasDoTipo(proc, tipoCodigo))) return null;
    return tipoCodigo === 'MAPA_PRECOS'
      ? PesquisaPrecoService.gerarMapa(proc.id, vars.metodoEstimativa, tarefa.id)
      : this.gerar(proc.id, tipoCodigo, tarefa.id);
  },

  /**
   * Diagnóstico (Administração): tenta criar um Google Docs e o PDF na pasta
   * raiz, abrir os modelos configurados e o timbre. Devolve cada passo com o erro exato.
   */
  testarGeracao: function () {
    var passos = [];
    var passo = function (nome, fn) {
      try { passos.push({ passo: nome, ok: true, detalhe: fn() || '' }); }
      catch (e) { passos.push({ passo: nome, ok: false, detalhe: e.message || String(e) }); }
    };
    var docId = null;
    passo('Pasta raiz do sistema no Drive', function () { return DriveService.raiz().getName(); });
    passo('Criar um Google Docs (DocumentApp)', function () {
      var d = DocumentApp.create('Teste de geração - pode excluir');
      d.getBody().appendParagraph('Teste de geração de documento.');
      docId = d.getId();
      d.saveAndClose();
      return 'ok';
    });
    if (docId) {
      passo('Mover para a pasta raiz', function () { DriveService.mover(docId, DriveService.raiz()); return 'ok'; });
      passo('Converter em PDF', function () { return DriveApp.getFileById(docId).getAs('application/pdf').getBytes().length + ' bytes'; });
      passo('Excluir o arquivo de teste', function () { DriveApp.getFileById(docId).setTrashed(true); return 'ok'; });
    }
    if (APP.MODELO_TIMBRADO_ID) {
      passo('Abrir o timbre (APP.MODELO_TIMBRADO_ID)', function () { return DriveApp.getFileById(APP.MODELO_TIMBRADO_ID).getName(); });
    } else {
      passos.push({ passo: 'Timbre (APP.MODELO_TIMBRADO_ID)', ok: true, detalhe: 'Não configurado: os documentos saem sem cabeçalho/rodapé.' });
    }
    // Templates: pasta "Templates" ao lado da planilha, arquivos "(sistema)"
    var arquivos = [];
    passo('Pasta "Templates"', function () {
      var p = Modelos.pasta();
      if (!p) return 'Não encontrada na pasta raiz: os documentos são montados a partir dos campos das etapas.';
      arquivos = Modelos.arquivos();
      return p.getName() + ' — ' + arquivos.length + ' modelo(s) "(sistema)"';
    });
    var usados = {};
    ConfigService.tiposDocumento().forEach(function (t) {
      var m = null;
      try { m = Modelos.localizar(t, arquivos); } catch (e) { m = null; }
      if (!m) return;
      usados[m.id] = true;
      passo('Modelo de "' + t.nome + '"', function () {
        var nome = DriveApp.getFileById(m.id).getName();
        var faltam = Modelos.desconhecidos(m.id, (ConfigService.fluxos()[0] || {}).id);
        if (faltam.length) throw new Error(nome + ' — marcadores não reconhecidos: ' + faltam.join(', '));
        return nome;
      });
    });
    arquivos.forEach(function (a) {
      if (!usados[a.id]) {
        passos.push({ passo: 'Template "' + a.nome + '"', ok: false,
          detalhe: 'Não corresponde a nenhum tipo de documento: use o código ou o nome do tipo (ex.: "Template ETP (sistema)").' });
      }
    });
    return passos;
  },

  /** Substituição literal (replaceText interpretaria "$" no valor, ex.: "R$ 1.000,00"). */
  _trocarLiteral: function (parte, padrao, valor) {
    var r = parte.findText(padrao);
    var limite = 500;
    while (r && limite--) {
      var t = r.getElement().asText();
      var ini = r.getStartOffset();
      t.deleteText(ini, r.getEndOffsetInclusive());
      if (valor) t.insertText(ini, valor);
      r = parte.findText(padrao);
    }
  },

  /**
   * arquivo = {nome, mimeType, base64}
   * assinaturas (opcional) = {data, ordens}: para tipos assinados no SUITE, quem já
   * assinou o PDF anexado. Com todos marcados o documento fica FINAL; senão, em assinatura.
   */
  anexar: function (processoId, tipoCodigo, tarefaId, arquivo, assinaturas) {
    if (!arquivo || !arquivo.base64) throw Utils.erro('Arquivo não informado.');
    var proc = repo('Processos').obterOuFalhar(processoId);
    this._tipoValido(tipoCodigo);
    var pasta = DriveService.pastaDoTipo(proc, tipoCodigo);
    var file = DriveService.salvarArquivo(pasta, arquivo.nome, arquivo.mimeType, arquivo.base64);
    var tarefa = tarefaId ? repo('Tarefas').obter(tarefaId) : null;
    var reg = repo('Documentos').inserir({
      processoId: proc.id,
      tarefaId: tarefaId || '',
      etapaCodigo: tarefa ? tarefa.etapaCodigo : '',
      tipoCodigo: tipoCodigo,
      nome: arquivo.nome,
      fileId: file.getId(),
      url: file.getUrl(),
      mimeType: arquivo.mimeType || '',
      origem: 'ANEXADO',
      status: this.STATUS.FINAL, // anexos normalmente são versões finais/assinadas
      versao: this._proximaVersao(proc.id, tipoCodigo),
      criadoEm: Utils.agora(),
      criadoPor: Auth.email()
    });
    Historico.registrar(proc.id, tarefaId, 'DOCUMENTO_ANEXADO', ConfigService.tipoDocumento(tipoCodigo).nome + ': ' + arquivo.nome);
    return this._registrarAssinaturasDoAnexo(reg, proc, assinaturas);
  },

  /** Registra um arquivo que já existe no Drive (link ou ID), movendo-o para a pasta do tipo. */
  vincular: function (processoId, tipoCodigo, tarefaId, linkOuId, mover, assinaturas) {
    var m = String(linkOuId || '').match(/[-\w]{25,}/);
    if (!m) throw Utils.erro('Link ou ID do arquivo inválido.');
    var proc = repo('Processos').obterOuFalhar(processoId);
    this._tipoValido(tipoCodigo);
    var file = DriveApp.getFileById(m[0]);
    if (mover) file.moveTo(DriveService.pastaDoTipo(proc, tipoCodigo));
    var tarefa = tarefaId ? repo('Tarefas').obter(tarefaId) : null;
    var reg = repo('Documentos').inserir({
      processoId: proc.id, tarefaId: tarefaId || '', etapaCodigo: tarefa ? tarefa.etapaCodigo : '',
      tipoCodigo: tipoCodigo, nome: file.getName(), fileId: file.getId(), url: file.getUrl(),
      mimeType: file.getMimeType(), origem: 'VINCULADO', status: this.STATUS.FINAL,
      versao: this._proximaVersao(proc.id, tipoCodigo), criadoEm: Utils.agora(), criadoPor: Auth.email()
    });
    Historico.registrar(proc.id, tarefaId, 'DOCUMENTO_VINCULADO', file.getName());
    return this._registrarAssinaturasDoAnexo(reg, proc, assinaturas);
  },

  /**
   * Exclui um documento anexado ou vinculado (ex.: arquivo errado). Anexado: o arquivo vai para a
   * lixeira do Drive. Vinculado: só sai do processo (o arquivo continua no Drive, onde estiver).
   */
  excluir: function (documentoId) {
    var d = repo('Documentos').obterOuFalhar(documentoId);
    if (d.origem === 'GERADO') throw Utils.erro('Documentos gerados pelo sistema não são excluídos: gere de novo para atualizar.');
    var proc = repo('Processos').obterOuFalhar(d.processoId);
    if (proc.status === STATUS_PROCESSO.CONCLUIDO || proc.status === STATUS_PROCESSO.CANCELADO) {
      throw Utils.erro('O processo está ' + proc.status.toLowerCase() + ': documentos não podem ser excluídos.');
    }
    repo('Assinaturas').removerVarios(function (a) { return a.documentoId === d.id; });
    repo('Documentos').remover(d.id);
    var lixeira = false;
    if (d.origem === 'ANEXADO') {
      try { DriveApp.getFileById(d.fileId).setTrashed(true); lixeira = true; }
      catch (e) { console.error('Arquivo ' + d.nome + ' não foi para a lixeira: ' + e); }
    }
    Historico.registrar(proc.id, d.tarefaId, 'DOCUMENTO_EXCLUIDO', ConfigService.tipoDocumento(d.tipoCodigo)
      ? ConfigService.tipoDocumento(d.tipoCodigo).nome + ': ' + d.nome : d.nome);
    return { nome: d.nome, lixeira: lixeira };
  },

  _registrarAssinaturasDoAnexo: function (reg, proc, assinaturas) {
    if (!assinaturas || !AssinaturaService.exige(reg.tipoCodigo)) return reg;
    if (Utils.vazio(assinaturas.data)) throw Utils.erro('Informe a data da assinatura.');
    var marcar = (assinaturas.ordens || []).map(Number);
    AssinaturaService.signatarios(proc, reg.tipoCodigo).forEach(function (s) {
      var assinou = marcar.indexOf(Number(s.ordem)) >= 0;
      repo('Assinaturas').inserir({
        processoId: proc.id, documentoId: reg.id, tipoDocumento: reg.tipoCodigo, ordem: s.ordem,
        signatario: s.signatario, cargo: s.cargo, status: assinou ? 'ASSINADO' : 'PENDENTE',
        assinadoEm: assinou ? assinaturas.data : '', registradoPor: assinou ? Auth.email() : '', registradoEm: assinou ? Utils.agora() : ''
      });
    });
    var faltam = AssinaturaService.doDocumento(reg.id).filter(function (a) { return a.status !== 'ASSINADO'; });
    if (!faltam.length) return reg;
    Historico.registrar(proc.id, reg.tarefaId, 'DOCUMENTO_STATUS', reg.nome + ' → em assinatura (faltam: ' +
      faltam.map(function (a) { return a.signatario; }).join(', ') + ')');
    return repo('Documentos').atualizar(reg.id, { status: this.STATUS.EM_ASSINATURA, pdfFileId: reg.fileId, pdfUrl: reg.url });
  },

  alterarStatus: function (documentoId, status) {
    if (status !== 'RASCUNHO' && status !== 'FINAL') throw Utils.erro('Status inválido.');
    var atual = repo('Documentos').obterOuFalhar(documentoId);
    if (status === 'FINAL' && atual.origem === 'GERADO' && AssinaturaService.exige(atual.tipoCodigo) &&
        !AssinaturaService.todasRegistradas(atual.id)) {
      throw Utils.erro('Este documento precisa ser assinado no SUITE: use "Enviar para assinatura" e registre as assinaturas, ' +
        'ou anexe o PDF já assinado.');
    }
    var d = repo('Documentos').atualizar(documentoId, { status: status });
    Historico.registrar(d.processoId, d.tarefaId, 'DOCUMENTO_STATUS', d.nome + ' → ' + status);
    return d;
  }
};

var VERSAO_ARQUIVOS = VERSAO_ARQUIVOS || {}; VERSAO_ARQUIVOS['21_DocumentoService.gs'] = '054c9fa273'; // gerado por tools/versoes.js
