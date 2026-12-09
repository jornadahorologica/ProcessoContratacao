/**
 * API exposta ao front-end. O cliente chama apenas apiCall(metodo, args)
 * via google.script.run; aqui ficam a lista de métodos permitidos, o nível
 * de permissão de cada um, o lock de escrita e o tratamento de erros.
 *
 * Nível: L = leitura, E = edição, G = gestão, A = administração.
 */
var API = {
  contexto: ['L', function () {
    var u = Auth.usuario();
    return {
      app: APP.NOME, versao: APP.VERSAO, usuario: u,
      fluxos: ConfigService.fluxos().map(function (f) { return { id: f.id, nome: f.nome }; }),
      fases: ConfigService.fases(),
      tiposDocumento: ConfigService.tiposDocumento().map(function (t) { return { codigo: t.codigo, nome: t.nome, soAnexo: !!t.soAnexo }; }),
      unidades: ConfigService.unidades(),
      usuarios: ConfigService.usuarios().filter(function (x) { return x.ativo; })
        .map(function (x) { return { email: x.email, nome: x.nome, setor: x.setor }; }),
      metodosMapa: PesquisaPrecoService.METODOS,
      responsavelTecnicoPadrao: APP.RESPONSAVEL_TECNICO_PADRAO,
      configuracao: u.papel === PAPEIS.ADMIN ? Migracoes.situacao() : null,
      arquivosDesatualizados: u.papel === PAPEIS.ADMIN ? VerificacaoArquivos.scriptsDesatualizados() : [],
      assinaturasPorTipo: (ConfigService.carregar().cfg_Assinaturas || []).reduce(function (m, a) {
        (m[a.tipoDocumento] = m[a.tipoDocumento] || []).push({ ordem: a.ordem, signatario: a.signatario, cargo: a.cargo });
        return m;
      }, {}),
      dbUrl: u.papel === PAPEIS.ADMIN ? Db.url() : '',
      pastaRaizUrl: u.papel === PAPEIS.ADMIN ? 'https://drive.google.com/drive/folders/' + Utils.prop(APP.PROP.ROOT_FOLDER_ID) : '',
      leituraEmLote: Db.temApi(),
      sistemasExternos: Object.keys(APP.SISTEMAS_EXTERNOS).map(function (k) {
        var s = APP.SISTEMAS_EXTERNOS[k];
        return { nome: s.nome, url: s.url, etapas: s.etapas, logo: DriveService.imagemDataUri(s.logoFileId) };
      })
    };
  }],

  painel: ['L', function () { return ProcessoService.painel(); }],
  listarProcessos: ['L', function (filtro) { return ProcessoService.listar(filtro); }],
  detalharProcesso: ['L', function (id) { return ProcessoService.detalhar(id); }],
  telaProcesso: ['L', function (id, op) { return ProcessoService.tela(id, op); }],
  historicoProcesso: ['L', function (id) { return ProcessoService.historico(id); }, []],
  criarProcesso: ['E', function (dados) { return ProcessoService.criar(dados); }],
  excluirProcesso: ['E', function (id, confirmacao) { return ProcessoService.excluir(id, confirmacao); }],
  atualizarProcesso: ['E', function (id, dados) { return ProcessoService.atualizar(id, dados); }],
  alterarStatusProcesso: ['G', function (id, status, motivo) { return ProcessoService.alterarStatus(id, status, motivo); }],

  abrirTarefa: ['L', function (id) { return ProcessoService.abrirTarefa(id); }],
  abrirEtapa: ['L', function (processoId, etapa) { return ProcessoService.abrirEtapaFutura(processoId, etapa); }],
  salvarCamposEtapa: ['E', function (processoId, etapa, valores, auto) { return ProcessoService.salvarCamposEtapa(processoId, etapa, valores, auto); }],
  marcarChecklistEtapa: ['E', function (processoId, etapa, itemId, marcado) { return ProcessoService.marcarChecklistEtapa(processoId, etapa, itemId, marcado); }],
  salvarCampos: ['E', function (id, valores, auto) { return ProcessoService.salvarCampos(id, valores, auto); }],
  marcarChecklist: ['E', function (id, itemId, marcado) { return ProcessoService.marcarChecklist(id, itemId, marcado); }],
  registrarEnvio: ['E', function (id, ref, data) { Workflow.registrarEnvio(id, ref, data); return true; }],
  registrarRetorno: ['E', function (id, ref, data) { Workflow.registrarRetorno(id, ref, data); return true; }],
  concluirTarefa: ['E', function (id, obs) { return Workflow.concluir(id, obs); }],
  devolverTarefa: ['E', function (id, destino, motivo) { Workflow.devolver(id, destino, motivo); return true; }],
  atribuirTarefa: ['E', function (id, email) { Workflow.atribuir(id, email); return true; }],

  gerarDocumento: ['E', function (processoId, tipo, tarefaId) { return DocumentoService.gerar(processoId, tipo, tarefaId); }],
  anexarDocumento: ['E', function (processoId, tipo, tarefaId, arquivo, assinaturas) {
    return DocumentoService.anexar(processoId, tipo, tarefaId, arquivo, assinaturas);
  }],
  vincularDocumento: ['E', function (processoId, tipo, tarefaId, link, mover, assinaturas) {
    return DocumentoService.vincular(processoId, tipo, tarefaId, link, mover, assinaturas);
  }],
  alterarStatusDocumento: ['E', function (id, status) { return DocumentoService.alterarStatus(id, status); }],
  enviarParaAssinatura: ['E', function (documentoId) { return AssinaturaService.enviar(documentoId); }],
  registrarAssinatura: ['E', function (assinaturaId, data) { return AssinaturaService.registrar(assinaturaId, data); }],
  excluirDocumento: ['E', function (documentoId) { return DocumentoService.excluir(documentoId); }],
  assinaturaAnexo: ['E', function (documentoId, dados) { return AssinaturaService.registrarNoAnexo(documentoId, dados); }],
  assinarNoSuite: ['E', function (processoId, tipo, tarefaId, data, ordens) { return AssinaturaService.assinarNoSuite(processoId, tipo, tarefaId, data, ordens); }],

  salvarCotacao: ['E', function (processoId, c) { return PesquisaPrecoService.salvar(processoId, c); }],
  salvarProposta: ['E', function (processoId, p) { return PesquisaPrecoService.salvarProposta(processoId, p); }],
  removerCotacao: ['E', function (id) { PesquisaPrecoService.remover(id); return true; }],
  considerarCotacao: ['E', function (id, considerado, motivo) { return PesquisaPrecoService.considerar(id, considerado, motivo); }],
  calcularMapa: ['L', function (processoId, metodo) { return PesquisaPrecoService.calcularMapa(processoId, metodo); }],
  gerarMapa: ['E', function (processoId, metodo, tarefaId) { return PesquisaPrecoService.gerarMapa(processoId, metodo, tarefaId); }],

  registrarDiligencia: ['E', function (processoId, d) { return DiligenciaService.registrar(processoId, d); }],
  responderDiligencia: ['E', function (id, resposta, documentoId) { return DiligenciaService.responder(id, resposta, documentoId); }],

  listarUsuarios: ['A', function () { return repo('cfg_Usuarios').todos(); }],
  salvarUsuario: ['A', function (u) {
    var email = String(u.email || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+$/.test(email)) throw Utils.erro('E-mail inválido.');
    if (!PAPEIS[u.papel]) throw Utils.erro('Papel inválido.');
    var dados = { nome: u.nome || '', setor: u.setor || '', papel: u.papel, ativo: u.ativo !== false };
    var r = repo('cfg_Usuarios');
    var antes = r.obter(email);
    var reg = antes ? r.atualizar(email, dados) : r.inserir(Object.assign({ email: email }, dados));
    ConfigService.limparCache();
    // Acesso às pastas dos processos no Drive
    var pastas = DriveService.pastasDosProcessos();
    if (dados.ativo && (!antes || !antes.ativo)) reg.acessoDrive = DriveService.compartilhar(pastas, [email]);
    if (!dados.ativo && antes && antes.ativo) DriveService.descompartilhar(pastas, email);
    return reg;
  }],
  concederAcessoDrive: ['A', function () {
    return DriveService.compartilhar(DriveService.pastasDosProcessos(), DriveService.emailsAtivos());
  }],
  testarGeracaoDocumento: ['A', function () { return DocumentoService.testarGeracao(); }],
  recarregarConfig: ['A', function () { ConfigService.limparCache(); return true; }],
  situacaoConfiguracao: ['A', function () { return Migracoes.situacao(); }],
  atualizarConfiguracao: ['A', function () { return atualizarConfiguracao_(); }],
  verificarArquivos: ['A', function () { return VerificacaoArquivos.verificar(); }],
  errosRecentes: ['A', function () { return { erros: LogErros.recentes(30), codigos: Utils.ERROS }; }]
};

var NIVEIS_ESCRITA = { E: true, G: true, A: true };

/** Abas lidas numa única chamada no início de cada operação (com o serviço avançado). */
var TABELAS_OPERACAO = ['Processos', 'Tarefas', 'Variaveis', 'Documentos', 'Assinaturas', 'PesquisaPrecos', 'Diligencias'];
var SEM_PRECARGA = { contexto: true, recarregarConfig: true, situacaoConfiguracao: true, atualizarConfiguracao: true,
  listarUsuarios: true, salvarUsuario: true, historicoProcesso: true, concederAcessoDrive: true, testarGeracaoDocumento: true,
  verificarArquivos: true, errosRecentes: true };

/**
 * Ponto de entrada único do front-end. Retorna JSON (string) no formato
 * {ok: true, data} ou {ok: false, erro}.
 *
 * tela (opcional) = {processoId, tarefaId, aba}: depois da operação, devolve
 * também a tela do processo atualizada ({resultado, tela}) — o navegador não
 * precisa fazer outra chamada para recarregar.
 */
function apiCall(metodo, args, tela) {
  try {
    var def = API[metodo];
    if (!def) throw Utils.erro('Operação inválida: ' + metodo);
    var nivel = def[0];
    if (nivel === 'L') Auth.exigirLeitura();
    else if (nivel === 'E') Auth.exigirEdicao();
    else if (nivel === 'G') Auth.exigirGestao();
    else if (nivel === 'A') Auth.exigirAdmin();
    var exec = function () {
      if (!SEM_PRECARGA[metodo]) Db.precarregar(TABELAS_OPERACAO);
      var r = def[1].apply(null, args || []);
      Db.gravar(); // grava tudo de uma vez (nada é gravado se houver erro antes daqui)
      if (tela && tela.processoId) {
        return { resultado: r === undefined ? null : r, tela: ProcessoService.tela(tela.processoId, tela) };
      }
      return r;
    };
    var dados = NIVEIS_ESCRITA[nivel] ? Utils.comLock(exec) : exec();
    return JSON.stringify({ ok: true, data: dados === undefined ? null : dados });
  } catch (e) {
    return JSON.stringify({ ok: false, erro: Utils.mensagemErro(e, metodo) });
  }
}

var VERSAO_ARQUIVOS = VERSAO_ARQUIVOS || {}; VERSAO_ARQUIVOS['90_Api.gs'] = '5f8d399611'; // gerado por tools/versoes.js
