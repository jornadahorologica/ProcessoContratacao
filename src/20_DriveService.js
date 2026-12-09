/**
 * Integração com o Google Drive: estrutura de pastas por processo e gravação
 * de arquivos. Recomenda-se que a pasta raiz (ROOT_FOLDER_ID) esteja em um
 * Drive Compartilhado, para que os arquivos pertençam à unidade.
 */
var DriveService = {
  raiz: function () {
    var id = PropertiesService.getScriptProperties().getProperty(APP.PROP.ROOT_FOLDER_ID);
    if (!id) throw new Error('Pasta raiz não configurada. Execute setup().');
    return DriveApp.getFolderById(id);
  },

  /** Cria "<numero> - <titulo>" com as subpastas de cfg_Pastas. */
  criarPastasProcesso: function (proc) {
    var nome = (proc.numero + ' - ' + proc.titulo).replace(/[\\/:*?"<>|]/g, '-').substring(0, 200);
    var pasta = this.raiz().createFolder(nome);
    var mapa = {};
    ConfigService.pastas(proc.fluxoId).forEach(function (p) {
      mapa[p.nome] = pasta.createFolder(p.nome).getId();
    });
    return { pastaId: pasta.getId(), pastaUrl: pasta.getUrl(), pastas: mapa };
  },

  /** Pasta de destino de um tipo de documento (subpasta configurada ou raiz do processo). */
  pastaDoTipo: function (proc, tipoCodigo) {
    var tipo = ConfigService.tipoDocumento(tipoCodigo);
    var sub = tipo && tipo.pasta;
    var mapa = proc.pastas || {};
    if (sub) {
      if (mapa[sub]) return DriveApp.getFolderById(mapa[sub]);
      // Subpasta incluída na configuração depois da criação do processo
      var raizProc = DriveApp.getFolderById(proc.pastaId);
      var nova = raizProc.createFolder(sub);
      mapa[sub] = nova.getId();
      repo('Processos').atualizar(proc.id, { pastas: mapa });
      proc.pastas = mapa;
      return nova;
    }
    return DriveApp.getFolderById(proc.pastaId);
  },

  salvarArquivo: function (pasta, nome, mimeType, base64) {
    var blob = Utilities.newBlob(Utilities.base64Decode(base64), mimeType || 'application/octet-stream', nome);
    return pasta.createFile(blob);
  },

  /** Serviço avançado "Drive API" ativado no editor (Serviços > Drive API)? Permite compartilhar sem e-mail. */
  temDriveApi: function () {
    try { return typeof Drive !== 'undefined' && !!(Drive && Drive.Permissions && Drive.Permissions.create); } catch (e) { return false; }
  },

  /**
   * Dá acesso de edição às pastas dos processos (os documentos herdam). A pasta
   * raiz NÃO é compartilhada, porque nela fica a planilha do banco de dados.
   * avisar = e-mails que recebem o aviso do Google Drive; os demais recebem o acesso
   * em silêncio (precisa do serviço avançado Drive API; sem ele, o Drive avisa todos).
   * Retorna {ok, falhas[], semDriveApi} — falhas (ex.: e-mail de fora do domínio) não interrompem.
   */
  compartilhar: function (pastaIds, emails, avisar) {
    var falhas = [];
    var ok = 0;
    var api = this.temDriveApi();
    avisar = (avisar || []).map(function (e) { return String(e).trim().toLowerCase(); });
    pastaIds.filter(Boolean).forEach(function (id) {
      var pasta = null;
      if (!api) {
        try { pasta = DriveApp.getFolderById(id); } catch (e) { falhas.push(id + ': pasta não encontrada'); return; }
      }
      emails.filter(Boolean).forEach(function (email) {
        try {
          if (api) {
            Drive.Permissions.create({ role: 'writer', type: 'user', emailAddress: email }, id,
              { sendNotificationEmail: avisar.indexOf(String(email).toLowerCase()) >= 0, supportsAllDrives: true });
          } else {
            pasta.addEditor(email);
          }
          ok++;
        } catch (e) { falhas.push(email + ': ' + e.message); }
      });
    });
    return { ok: ok, falhas: falhas, semDriveApi: !api };
  },

  /** Quem recebe o e-mail quando a pasta de um processo novo é criada: marcados em cfg_Usuarios + analista responsável. */
  emailsAvisoPasta: function (proc) {
    var l = ConfigService.usuarios().filter(function (u) { return u.ativo && u.avisoPasta; })
      .map(function (u) { return String(u.email).trim().toLowerCase(); });
    var resp = String(proc && proc.responsavelEmail || '').trim().toLowerCase();
    if (resp && l.indexOf(resp) < 0) l.push(resp);
    return l;
  },

  /** Remove o acesso (usuário desativado). */
  descompartilhar: function (pastaIds, email) {
    pastaIds.filter(Boolean).forEach(function (id) {
      try { DriveApp.getFolderById(id).removeEditor(email); } catch (e) { /* já sem acesso */ }
    });
  },

  emailsAtivos: function () {
    return ConfigService.usuarios().filter(function (u) { return u.ativo; })
      .map(function (u) { return String(u.email).trim().toLowerCase(); });
  },

  pastasDosProcessos: function () {
    return repo('Processos').todos().map(function (p) { return p.pastaId; }).filter(Boolean);
  },

  mover: function (fileId, pasta) {
    DriveApp.getFileById(fileId).moveTo(pasta);
  },

  /** Imagem do Drive como data URI (com cache), para exibir sem exigir compartilhamento. */
  imagemDataUri: function (fileId) {
    if (!fileId) return '';
    var cache = CacheService.getScriptCache();
    var chave = 'img_' + fileId;
    var salvo = cache.get(chave);
    if (salvo) return salvo;
    try {
      var blob = DriveApp.getFileById(fileId).getBlob();
      var uri = 'data:' + blob.getContentType() + ';base64,' + Utilities.base64Encode(blob.getBytes());
      try { cache.put(chave, uri, 21600); } catch (e) { /* imagem maior que o limite do cache */ }
      return uri;
    } catch (e) {
      console.warn('Imagem não acessível (' + fileId + '): ' + e);
      return '';
    }
  }
};
