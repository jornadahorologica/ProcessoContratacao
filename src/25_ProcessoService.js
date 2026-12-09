/**
 * Processos de contratação: abertura, consulta, painel e dados da área de
 * trabalho das etapas.
 */
var ProcessoService = {
  criar: function (d) {
    if (Utils.vazio(d.titulo)) throw Utils.erro('Informe o título do processo.');
    if (Utils.vazio(d.objeto)) throw Utils.erro('Informe o objeto da contratação.');
    if (!Utils.vazio(d.naturezaObjeto) && ['Serviço', 'Bem'].indexOf(d.naturezaObjeto) < 0) throw Utils.erro('Natureza do objeto inválida.');
    this._validarSetor(d.setorDemandante);
    var fluxoId = d.fluxoId || (ConfigService.fluxos()[0] || {}).id;
    ConfigService.fluxo(fluxoId);
    var u = Auth.usuario();

    var proc = (function () {
      var ano = new Date().getFullYear();
      var prefixo = APP.PREFIXO_NUMERO + '-' + ano + '-';
      var seq = 0;
      repo('Processos').todos().forEach(function (p) {
        if (String(p.numero).indexOf(prefixo) === 0) seq = Math.max(seq, Number(p.numero.substring(prefixo.length)) || 0);
      });
      return repo('Processos').inserir({
        numero: prefixo + ('00' + (seq + 1)).slice(-3),
        titulo: String(d.titulo).trim(),
        objeto: String(d.objeto).trim(),
        fluxoId: fluxoId,
        numeroSuite: d.numeroSuite || '',
        status: STATUS_PROCESSO.EM_ANDAMENTO,
        fase: '',
        setorDemandante: d.setorDemandante || '',
        responsavelEmail: String(d.responsavelEmail || u.email).toLowerCase(),
        responsavelTecnico: Utils.vazio(d.responsavelTecnico) ? APP.RESPONSAVEL_TECNICO_PADRAO : String(d.responsavelTecnico).trim(),
        valorEstimado: null,
        criadoEm: Utils.agora(),
        criadoPor: u.email,
        atualizadoEm: Utils.agora()
      });
    })();

    var pastas = DriveService.criarPastasProcesso(proc);
    proc = repo('Processos').atualizar(proc.id, pastas);
    DriveService.compartilhar([proc.pastaId], DriveService.emailsAtivos());
    Historico.registrar(proc.id, '', 'PROCESSO_CRIADO', proc.numero + ' — ' + proc.titulo);
    if (d.numeroSuite) Variaveis.definir(proc.id, 'numeroSuite', d.numeroSuite, 'ABRIR_SUITE');
    if (d.dataAberturaSuite) Variaveis.definir(proc.id, 'dataAberturaSuite', d.dataAberturaSuite, 'ABRIR_SUITE');
    if (d.naturezaObjeto) Variaveis.definir(proc.id, 'naturezaObjeto', d.naturezaObjeto, 'ABRIR_SUITE');
    Workflow.iniciar(proc);
    // NUP e data já informados: a etapa "Abrir processo SUITE" é concluída automaticamente
    if (d.numeroSuite && d.dataAberturaSuite) {
      var t = repo('Tarefas').filtrar(function (x) {
        return x.processoId === proc.id && x.etapaCodigo === 'ABRIR_SUITE' && x.status === STATUS_TAREFA.ABERTA;
      })[0];
      var etapa = t && ConfigService.etapa(proc.fluxoId, 'ABRIR_SUITE');
      if (t && !Workflow.pendencias(t, etapa, repo('Processos').obter(proc.id)).length) {
        Workflow.concluir(t.id, 'Concluída automaticamente: NUP e data de abertura informados na criação do processo.');
      }
    }
    return repo('Processos').obter(proc.id);
  },

  /** Pode excluir o processo: quem o criou, administradores e os e-mails de APP.EXCLUIR_PROCESSOS_EMAILS. */
  podeExcluir: function (p, u) {
    u = u || Auth.usuario();
    var email = String(u.email || '').toLowerCase();
    return u.papel === PAPEIS.ADMIN || (!!email && String(p.criadoPor || '').toLowerCase() === email) ||
      (APP.EXCLUIR_PROCESSOS_EMAILS || []).map(function (e) { return e.toLowerCase(); }).indexOf(email) >= 0;
  },

  /**
   * Exclui o processo e tudo o que é dele (etapas, dados, documentos, assinaturas,
   * cotações, diligências e histórico). A pasta no Drive vai para a lixeira (recuperável
   * por 30 dias). confirmacao = número do processo, digitado pelo usuário.
   */
  excluir: function (id, confirmacao) {
    var p = repo('Processos').obterOuFalhar(id);
    if (!this.podeExcluir(p)) throw Utils.erro('Só quem criou o processo, o Daniel ou um administrador podem excluí-lo.');
    if (String(confirmacao || '').trim() !== p.numero) throw Utils.erro('Para confirmar, digite o número do processo: ' + p.numero);
    ['Assinaturas', 'Documentos', 'PesquisaPrecos', 'Diligencias', 'Variaveis', 'Tarefas', 'Historico'].forEach(function (t) {
      repo(t).removerVarios(function (x) { return x.processoId === id; });
    });
    repo('Processos').remover(id);
    var pasta = false;
    if (p.pastaId) {
      try { DriveApp.getFolderById(p.pastaId).setTrashed(true); pasta = true; }
      catch (e) { console.error('Pasta do processo ' + p.numero + ' não foi para a lixeira: ' + e); }
    }
    console.log('Processo ' + p.numero + ' (' + p.titulo + ') excluído por ' + Auth.email());
    return { numero: p.numero, pastaNaLixeira: pasta };
  },

  /** Setor demandante: sigla da aba "Unidades Demandantes" (se a aba existir). */
  _validarSetor: function (sigla) {
    if (!Utils.vazio(sigla) && !ConfigService.siglaValida(String(sigla).trim())) {
      throw Utils.erro('Setor demandante "' + sigla + '" não está na lista de unidades demandantes.');
    }
  },

  atualizar: function (id, d) {
    var atual = repo('Processos').obterOuFalhar(id);
    if (d.setorDemandante !== undefined && d.setorDemandante !== atual.setorDemandante) this._validarSetor(d.setorDemandante);
    var permitidos = ['titulo', 'objeto', 'numeroSuite', 'setorDemandante', 'responsavelEmail', 'responsavelTecnico'];
    var alt = { atualizadoEm: Utils.agora() };
    permitidos.forEach(function (k) { if (d[k] !== undefined) alt[k] = d[k]; });
    var p = repo('Processos').atualizar(id, alt);
    if (d.numeroSuite !== undefined) Variaveis.definir(id, 'numeroSuite', d.numeroSuite, '');
    Historico.registrar(id, '', 'PROCESSO_ATUALIZADO', Object.keys(alt).join(', '));
    return p;
  },

  alterarStatus: function (id, status, motivo) {
    var p = repo('Processos').obterOuFalhar(id);
    var permitidas = {
      EM_ANDAMENTO: ['SUSPENSO', 'CANCELADO'],
      SUSPENSO: ['EM_ANDAMENTO', 'CANCELADO'],
      CONCLUIDO: [],
      CANCELADO: []
    };
    var alvo = status;
    if ((permitidas[p.status] || []).indexOf(alvo) < 0) throw Utils.erro('Mudança de status não permitida.');
    if (Utils.vazio(motivo)) throw Utils.erro('Informe o motivo.');
    repo('Processos').atualizar(id, { status: alvo, atualizadoEm: Utils.agora() });
    if (alvo === 'CANCELADO') {
      repo('Tarefas').filtrar(function (t) { return t.processoId === id && STATUS_TAREFA_ATIVOS.indexOf(t.status) >= 0; })
        .forEach(function (t) { repo('Tarefas').atualizar(t.id, { status: STATUS_TAREFA.CANCELADA, observacao: 'Processo cancelado' }); });
    }
    Historico.registrar(id, '', 'PROCESSO_' + alvo, motivo);
    return repo('Processos').obter(id);
  },

  /** Lista resumida para tabelas e kanban. */
  listar: function (filtro) {
    filtro = filtro || {};
    var self = this;
    var u = Auth.usuario();
    var tarefasAtivas = Utils.agrupar(repo('Tarefas').filtrar(function (t) {
      return t.status === STATUS_TAREFA.ABERTA || t.status === STATUS_TAREFA.AGUARDANDO_RETORNO;
    }), function (t) { return t.processoId; });
    var hoje = Utils.hoje();
    var texto = String(filtro.texto || '').toLowerCase();
    return repo('Processos').todos().filter(function (p) {
      if (filtro.status && p.status !== filtro.status) return false;
      if (texto && (p.numero + ' ' + p.titulo + ' ' + p.objeto + ' ' + p.numeroSuite).toLowerCase().indexOf(texto) < 0) return false;
      return true;
    }).map(function (p) {
      var ativas = tarefasAtivas[p.id] || [];
      return {
        id: p.id, numero: p.numero, titulo: p.titulo, status: p.status, fase: p.fase,
        numeroSuite: p.numeroSuite, responsavelEmail: p.responsavelEmail, responsavelTecnico: p.responsavelTecnico, valorEstimado: p.valorEstimado,
        atualizadoEm: p.atualizadoEm, pastaUrl: p.pastaUrl, podeExcluir: self.podeExcluir(p, u),
        etapasAtuais: ativas.map(function (t) { return { id: t.id, nome: t.nome, status: t.status, prazo: t.prazo }; }),
        atrasado: ativas.some(function (t) { return t.prazo && t.prazo < hoje; }),
        aguardandoRetorno: ativas.some(function (t) { return t.status === STATUS_TAREFA.AGUARDANDO_RETORNO; })
      };
    }).sort(function (a, b) { return a.numero < b.numero ? 1 : -1; });
  },

  painel: function () {
    var u = Auth.usuario();
    var hoje = Utils.hoje();
    var procs = {};
    repo('Processos').todos().forEach(function (p) { procs[p.id] = p; });
    var ativas = repo('Tarefas').filtrar(function (t) {
      var p = procs[t.processoId];
      return p && p.status === STATUS_PROCESSO.EM_ANDAMENTO &&
        (t.status === STATUS_TAREFA.ABERTA || t.status === STATUS_TAREFA.AGUARDANDO_RETORNO);
    });
    var resumo = function (t) {
      var p = procs[t.processoId];
      return {
        id: t.id, nome: t.nome, status: t.status, prazo: t.prazo, processoId: p.id, numero: p.numero,
        titulo: p.titulo, responsavelEmail: t.responsavelEmail, enviadoEm: t.enviadoEm,
        diasAguardando: t.enviadoEm ? Utils.diasEntre(t.enviadoEm, hoje) : null,
        atrasada: !!(t.prazo && t.prazo < hoje)
      };
    };
    var diligencias = repo('Diligencias').filtrar(function (d) {
      return d.status === 'ABERTA' && procs[d.processoId];
    }).map(function (d) {
      return { id: d.id, numeroDespacho: d.numeroDespacho, prazo: d.prazo, processoId: d.processoId,
        numero: procs[d.processoId].numero, atrasada: !!(d.prazo && d.prazo < hoje) };
    });
    var lista = this.listar({ status: STATUS_PROCESSO.EM_ANDAMENTO });
    return {
      indicadores: {
        emAndamento: lista.length,
        minhasTarefas: ativas.filter(function (t) { return t.responsavelEmail === u.email; }).length,
        aguardandoRetorno: ativas.filter(function (t) { return t.status === STATUS_TAREFA.AGUARDANDO_RETORNO; }).length,
        atrasadas: ativas.filter(function (t) { return t.prazo && t.prazo < hoje; }).length,
        diligenciasAbertas: diligencias.length
      },
      minhasTarefas: ativas.filter(function (t) { return t.responsavelEmail === u.email; }).map(resumo)
        .sort(function (a, b) { return (a.prazo || '9') < (b.prazo || '9') ? -1 : 1; }),
      aguardandoRetorno: ativas.filter(function (t) { return t.status === STATUS_TAREFA.AGUARDANDO_RETORNO; }).map(resumo)
        .sort(function (a, b) { return (b.diasAguardando || 0) - (a.diasAguardando || 0); }),
      diligencias: diligencias,
      processos: lista
    };
  },

  /** Tudo o que a tela de detalhe precisa, em uma única chamada. */
  /** Aceita o id interno ou o número do processo (ex.: CESOP-2026-001, usado nas URLs). */
  resolver: function (idOuNumero) {
    var r = repo('Processos');
    var p = r.obter(idOuNumero) || r.filtrar(function (x) {
      return String(x.numero).toUpperCase() === String(idOuNumero || '').toUpperCase();
    })[0];
    if (!p) throw Utils.erro('Processo não encontrado: ' + idOuNumero);
    return p;
  },

  detalhar: function (idOuNumero) {
    var p = this.resolver(idOuNumero);
    var id = p.id;
    var tarefas = repo('Tarefas').onde({ processoId: id });
    tarefas.sort(function (a, b) { return a.criadaEm < b.criadaEm ? -1 : 1; });
    var porEtapa = Utils.agrupar(tarefas, function (t) { return t.etapaCodigo; });
    var variaveis = Variaveis.mapa(id);
    // Etapas com dados adiantados (preenchidos antes de a etapa começar)
    var comDados = {};
    // (valores preenchidos automaticamente e não alterados não contam)
    repo('Variaveis').onde({ processoId: id }).forEach(function (v) {
      if (!v.etapaCodigo || v.chave.indexOf(Campos.PREFIXO_ORIGEM) === 0) return;
      if (variaveis[Campos.PREFIXO_ORIGEM + v.chave] !== undefined && variaveis[Campos.PREFIXO_ORIGEM + v.chave] === v.valor) return;
      comDados[v.etapaCodigo] = true;
    });
    // Etapas fora do fluxo atual (ex.: substituídas numa atualização) só aparecem se já foram usadas
    var inicial = ConfigService.fluxo(p.fluxoId).etapaInicial;
    var alcancaveis = Workflow._alcancaveis(p.fluxoId, inicial);
    var linhaDoTempo = ConfigService.etapas(p.fluxoId).filter(function (e) {
      return (e.tipo === TIPO_ETAPA.TAREFA || e.tipo === TIPO_ETAPA.DECISAO) &&
        (e.codigo === inicial || alcancaveis[e.codigo] || porEtapa[e.codigo]);
    }).map(function (e) {
      var inst = porEtapa[e.codigo] || [];
      var ultima = inst[inst.length - 1] || null;
      return {
        adiantada: !ultima && !!comDados[e.codigo],
        codigo: e.codigo, nome: e.nome, fase: e.fase, setor: e.setor, ordem: e.ordem,
        status: ultima ? ultima.status : 'NAO_INICIADA',
        tarefaId: ultima ? ultima.id : '',
        prazo: ultima ? ultima.prazo : '',
        concluidaEm: ultima ? ultima.concluidaEm : '',
        instancias: inst.length
      };
    });
    return {
      processo: p,
      podeExcluir: this.podeExcluir(p),
      linhaDoTempo: linhaDoTempo,
      tarefas: tarefas,
      variaveis: variaveis,
      camposPorEtapa: this.camposPorEtapa(p, variaveis),
      documentos: DocumentoService.listar(id),
      assinaturas: AssinaturaService.listar(id),
      diligencias: DiligenciaService.listar(id),
      instrucao: Instrucao.verificar(p)
    };
  },

  /**
   * Aba Dados: valores preenchidos com o nome do campo (como nas telas),
   * agrupados por etapa. Controles internos (checklist, "não se aplica") ficam de fora.
   */
  camposPorEtapa: function (p, vars) {
    var usados = {};
    var grupos = ConfigService.etapas(p.fluxoId).map(function (e) {
      var itens = [];
      if (e.variavelDecisao && !Utils.vazio(vars[e.variavelDecisao]) && !usados[e.variavelDecisao]) {
        usados[e.variavelDecisao] = true;
        itens.push({ chave: e.variavelDecisao, rotulo: e.descricao || e.nome, tipo: 'simNao', valor: vars[e.variavelDecisao] });
      }
      ConfigService.campos(p.fluxoId, e.codigo).forEach(function (c) {
        if (usados[c.chave] || Utils.vazio(vars[c.chave])) return;
        usados[c.chave] = true;
        itens.push({ chave: c.chave, rotulo: c.rotulo, tipo: c.tipo, opcoes: c.tipo === 'tabela' ? c.opcoes : '', valor: vars[c.chave] });
      });
      return { etapa: e.codigo, nome: e.nome, itens: itens };
    }).filter(function (g) { return g.itens.length; });
    var nomes = { valorMapa: ['Valor total do mapa comparativo', 'moeda'], metodoEstimativa: ['Método de estimativa do mapa', 'texto'] };
    var outros = Object.keys(vars).filter(function (k) {
      return !usados[k] && nomes[k] && !Utils.vazio(vars[k]);
    }).map(function (k) { return { chave: k, rotulo: nomes[k][0], tipo: nomes[k][1], valor: vars[k] }; });
    if (outros.length) grupos.push({ etapa: '', nome: 'Outras informações', itens: outros });
    return grupos;
  },

  /**
   * Tudo o que a tela do processo precisa numa única chamada: detalhe + área
   * de trabalho da etapa selecionada (op.tarefaId, op.etapa = código da etapa
   * vindo da URL, ou automaticamente a etapa atual).
   */
  tela: function (idOuNumero, op) {
    op = op || {};
    var det = this.detalhar(idOuNumero);
    var humanas = det.tarefas.filter(function (t) { return t.tipo === TIPO_ETAPA.TAREFA || t.tipo === TIPO_ETAPA.DECISAO; });
    var sel = null, auto = false, etapaNaoIniciada = '', etapaFutura = '';
    if (op.tarefaId) sel = humanas.filter(function (t) { return t.id === op.tarefaId; })[0] || null;
    if (!sel && op.etapa) {
      sel = humanas.filter(function (t) { return t.etapaCodigo === op.etapa; }).slice(-1)[0] || null;
      // Etapa ainda não iniciada: abre para adiantar o preenchimento
      if (!sel && det.linhaDoTempo.some(function (e) { return e.codigo === op.etapa; })) etapaFutura = op.etapa;
      else if (!sel) etapaNaoIniciada = op.etapa;
    }
    if (etapaFutura) {
      return {
        detalhe: det, tarefaId: null, auto: false, etapaNaoIniciada: '', etapaFutura: etapaFutura,
        tarefa: (op.aba || 'fluxo') === 'fluxo' ? this.abrirEtapaFutura(det.processo.id, etapaFutura) : null
      };
    }
    if (!sel) {
      auto = true;
      sel = humanas.filter(function (t) { return t.status === STATUS_TAREFA.ABERTA || t.status === STATUS_TAREFA.AGUARDANDO_RETORNO; })[0] ||
        humanas.slice(-1)[0] || null;
    }
    return {
      detalhe: det,
      tarefaId: sel ? sel.id : null,
      tarefa: sel && (op.aba || 'fluxo') === 'fluxo' ? this.abrirTarefa(sel.id) : null,
      auto: auto,
      etapaNaoIniciada: etapaNaoIniciada
    };
  },

  historico: function (idOuNumero) {
    return Historico.listar(this.resolver(idOuNumero).id, 300);
  },

  /** Dados da área de trabalho de uma tarefa (blocos configurados). */
  abrirTarefa: function (tarefaId) {
    var t = repo('Tarefas').obterOuFalhar(tarefaId);
    var p = repo('Processos').obterOuFalhar(t.processoId);
    return this._areaDeTrabalho(p, ConfigService.etapa(p.fluxoId, t.etapaCodigo), t);
  },

  /**
   * Etapa que ainda não começou, aberta para ADIANTAR o preenchimento: campos,
   * decisão, checklist, documentos e cotações ficam gravados e a etapa já
   * começa pronta quando chegar a vez dela. Concluir só quando ela estiver ativa.
   */
  abrirEtapaFutura: function (idOuNumero, etapaCodigo) {
    var p = this.resolver(idOuNumero);
    var etapa = this._etapaAdiantavel(p, etapaCodigo);
    return this._areaDeTrabalho(p, etapa, {
      id: '', processoId: p.id, etapaCodigo: etapa.codigo, nome: etapa.nome, tipo: etapa.tipo,
      status: 'NAO_INICIADA', setor: etapa.setor || '', responsavelEmail: '', prazo: ''
    });
  },

  _etapaAdiantavel: function (p, etapaCodigo) {
    var etapa = ConfigService.etapa(p.fluxoId, etapaCodigo);
    if (etapa.tipo !== TIPO_ETAPA.TAREFA && etapa.tipo !== TIPO_ETAPA.DECISAO) throw Utils.erro('Esta etapa não tem dados a preencher.');
    return etapa;
  },

  _areaDeTrabalho: function (p, etapa, t) {
    var blocos = ConfigService.blocos(etapa);
    var futura = t.status === 'NAO_INICIADA';
    // Campos "[AUTO]" ainda vazios (ex.: DFD de processo criado antes da atualização): preenche ao abrir
    var automaticos = {};
    if (p.status === STATUS_PROCESSO.EM_ANDAMENTO && (futura || STATUS_TAREFA_ATIVOS.indexOf(t.status) >= 0)) {
      automaticos = Campos.preencherAutomaticos(p, etapa.codigo);
    }
    var vars = Variaveis.mapa(p.id);
    var campos = ConfigService.campos(p.fluxoId, etapa.codigo).map(function (c) {
      return c.tipo === 'tabela' ? Object.assign({}, c, { padroes: Campos.padroesTabela(c, p, vars) }) : c;
    });
    var r = {
      antecipada: futura && p.status === STATUS_PROCESSO.EM_ANDAMENTO,
      tarefa: t,
      etapa: etapa,
      blocos: blocos,
      processo: { id: p.id, numero: p.numero, titulo: p.titulo, status: p.status },
      campos: campos,
      automaticos: automaticos,
      checklist: ConfigService.checklist(p.fluxoId, etapa.codigo).map(function (i) {
        return { id: i.id, descricao: i.descricao, obrigatorio: i.obrigatorio, marcado: vars['checklist.' + i.id] === 'true' };
      }),
      valores: vars,
      documentos: repo('Documentos').filtrar(function (d) {
        return d.processoId === p.id && ((t.id && d.tarefaId === t.id) || (etapa.documentoTipo && d.tipoCodigo === etapa.documentoTipo) ||
          (futura && !d.tarefaId && d.etapaCodigo === etapa.codigo));
      }),
      decisao: etapa.variavelDecisao ? { variavel: etapa.variavelDecisao, opcoes: Utils.csv(etapa.opcoesDecisao) } : null,
      ativa: !futura && STATUS_TAREFA_ATIVOS.indexOf(t.status) >= 0 && p.status === STATUS_PROCESSO.EM_ANDAMENTO,
      pendencias: [],
      destinosDevolucao: []
    };
    r.assinaturas = AssinaturaService.listar(p.id);
    if (etapa.documentoTipo) {
      var rascunho = r.documentos.filter(function (d) { return d.tipoCodigo === etapa.documentoTipo && d.origem === 'GERADO' && d.status === 'RASCUNHO'; })
        .sort(function (a, b) { return a.criadoEm < b.criadoEm ? 1 : -1; })[0];
      r.documentoDesatualizado = AssinaturaService.desatualizado(rascunho, AssinaturaService.etapasDoTipo(p, etapa.documentoTipo));
      var tipoDoc = ConfigService.tipoDocumento(etapa.documentoTipo);
      r.documentoAplicavel = !tipoDoc || Condicao.avaliar(tipoDoc.condicao, vars);
    }
    r.sugestoes = r.ativa || r.antecipada ? Campos.sugestoes(p, r.campos, vars) : {};
    if (r.ativa) {
      r.proximas = Workflow.proximas(p.fluxoId, etapa.codigo, vars);
      r.pendencias = Workflow.pendencias(t, etapa, p);
      r.destinosDevolucao = Workflow.destinosDevolucao(t, p);
    }
    if (blocos.indexOf('E') >= 0) {
      r.cotacoes = PesquisaPrecoService.listar(p.id);
      r.fontes = PesquisaPrecoService.FONTES;
      r.itensCotados = PesquisaPrecoService.itens(p.id);
    }
    if (blocos.indexOf('M') >= 0) {
      r.mapa = PesquisaPrecoService.calcularMapa(p.id, vars.metodoEstimativa);
      r.valorEtp = Utils.vazio(vars.valorEstimadoEtp) ? null : Number(vars.valorEstimadoEtp);
    }
    if (blocos.indexOf('I') >= 0) r.instrucao = Instrucao.verificar(p);
    return r;
  },

  /** auto = salvamento automático da tela (não registra no histórico a cada gravação). */
  salvarCampos: function (tarefaId, valores, auto) {
    var t = repo('Tarefas').obterOuFalhar(tarefaId);
    if (STATUS_TAREFA_ATIVOS.indexOf(t.status) < 0) throw Utils.erro('A tarefa não está ativa.');
    var p = repo('Processos').obterOuFalhar(t.processoId);
    var etapa = ConfigService.etapa(p.fluxoId, t.etapaCodigo);
    this._salvarCampos(p, etapa, t.id, valores, auto);
    // Automático: a tela não é redesenhada, então devolve as pendências para atualizar a lista e o botão Concluir
    return auto ? { pendencias: Workflow.pendencias(t, etapa, p) } : true;
  },

  /** Adiantar: grava os dados de uma etapa que ainda não começou. */
  salvarCamposEtapa: function (processoId, etapaCodigo, valores, auto) {
    var p = this._exigirAdiantavel(processoId);
    return this._salvarCampos(p, this._etapaAdiantavel(p, etapaCodigo), '', valores, auto);
  },

  marcarChecklistEtapa: function (processoId, etapaCodigo, itemId, marcado) {
    var p = this._exigirAdiantavel(processoId);
    this._etapaAdiantavel(p, etapaCodigo);
    Variaveis.definir(p.id, 'checklist.' + itemId, marcado ? 'true' : 'false', etapaCodigo);
    return true;
  },

  _exigirAdiantavel: function (processoId) {
    var p = repo('Processos').obterOuFalhar(processoId);
    if (p.status !== STATUS_PROCESSO.EM_ANDAMENTO) throw Utils.erro('O processo não está em andamento.');
    return p;
  },

  _salvarCampos: function (p, etapa, tarefaId, valores, auto) {
    var permitidas = {};
    ConfigService.campos(p.fluxoId, etapa.codigo).forEach(function (c) {
      permitidas[c.chave] = c;
      if (Campos.permiteNsa(c)) permitidas[c.chave + Campos.SUFIXO_NSA] = { chave: c.chave + Campos.SUFIXO_NSA, tipo: 'nsa' };
    });
    if (etapa.variavelDecisao) permitidas[etapa.variavelDecisao] = { chave: etapa.variavelDecisao };
    var aceitos = {};
    Object.keys(valores || {}).forEach(function (k) {
      if (!permitidas[k]) return;
      var v = valores[k];
      if (permitidas[k].tipo === 'nsa') v = v === true || v === 'true' ? 'true' : 'false';
      if (permitidas[k].tipo === 'tabela') v = JSON.stringify(Campos.linhas(permitidas[k], v));
      else if (TextoRico.campo(permitidas[k]) && TextoRico.ehHtml(v)) v = TextoRico.limpar(v); // só marcas de formatação permitidas
      else if (Array.isArray(v)) v = v.filter(String).join('; '); // múltipla escolha
      if (permitidas[k].tipo === 'inteiro') {
        var bruto = String(v === null || v === undefined ? '' : v).replace(/[.\s]/g, '');
        if (bruto !== '' && !/^\d+$/.test(bruto)) throw Utils.erro('O campo "' + permitidas[k].rotulo + '" aceita somente números inteiros.');
        v = bruto === '' ? '' : Number(bruto);
      }
      if (permitidas[k].tipo === 'moeda' || permitidas[k].tipo === 'numero') {
        var n = daCelula_(v, 'n');
        v = n === null ? '' : n;
      }
      aceitos[k] = v;
    });
    // Valor igual ao dado de origem: o campo automático volta a acompanhar a origem
    Object.assign(aceitos, Campos.marcarOrigem(p, ConfigService.campos(p.fluxoId, etapa.codigo), aceitos));
    Variaveis.definirVarias(p.id, aceitos, etapa.codigo);
    if (aceitos.numeroSuite !== undefined) repo('Processos').atualizar(p.id, { numeroSuite: aceitos.numeroSuite });
    // Valor estimado da solução (ETP) passa a ser o valor estimado do processo
    if (aceitos.valorEstimadoEtp !== undefined && aceitos.valorEstimadoEtp !== '') {
      repo('Processos').atualizar(p.id, { valorEstimado: aceitos.valorEstimadoEtp, atualizadoEm: Utils.agora() });
    }
    if (!auto) {
      Historico.registrar(p.id, tarefaId, tarefaId ? 'DADOS_SALVOS' : 'DADOS_ADIANTADOS', etapa.nome + ': ' +
        Object.keys(aceitos).filter(function (k) { return k.indexOf(Campos.PREFIXO_ORIGEM) !== 0; }).join(', '));
    }
    return true;
  },

  marcarChecklist: function (tarefaId, itemId, marcado) {
    var t = repo('Tarefas').obterOuFalhar(tarefaId);
    if (STATUS_TAREFA_ATIVOS.indexOf(t.status) < 0) throw Utils.erro('A tarefa não está ativa.');
    Variaveis.definir(t.processoId, 'checklist.' + itemId, marcado ? 'true' : 'false', t.etapaCodigo);
    return true;
  }
};

var VERSAO_ARQUIVOS = VERSAO_ARQUIVOS || {}; VERSAO_ARQUIVOS['25_ProcessoService.gs'] = 'b5d86a714a'; // gerado por tools/versoes.js
