# Códigos de erro

O usuário vê a mensagem com o **código** e, para erros registrados no servidor, o **nº da ocorrência** — ex.: `(código DRV-01 · 5A7377)`. A ocorrência localiza o registro completo (data, usuário, operação e mensagem técnica) na aba **LogErros** da planilha e em **Administração > Arquivos do sistema > Erros recentes**.

Fonte: `Utils.ERROS` em `src/01_Utils.js` (a mesma tabela aparece na Administração).

| Código | Significado | Mensagem para o usuário | O que fazer |
|---|---|---|---|
| **DRV-01** | Sem permissão no Google Drive/Docs | Sem permissão ou autorização para acessar o Google Drive/Docs. Confira o compartilhamento ou avise o administrador. | Conferir se o usuário tem acesso à pasta/arquivo (Administração > Liberar acesso de todos às pastas) e se o script foi autorizado no editor. |
| **DRV-02** | Arquivo ou pasta não encontrado | Um arquivo ou pasta do Google Drive usado nesta operação não foi encontrado (pode ter sido excluído ou movido). Avise o administrador. | Ver na aba LogErros qual arquivo falhou; restaurar da lixeira do Drive ou corrigir o ID na configuração (ex.: arquivoPadraoId, modelo na pasta Templates). |
| **GOO-01** | Limite de uso ou tempo do Google | O Google demorou para responder ou atingiu um limite de uso. Aguarde alguns instantes e tente de novo. | Aguardar alguns minutos e repetir. Se for frequente, verificar as cotas do Apps Script da conta. |
| **SIS-01** | Erro interno do sistema | Ocorreu um erro inesperado no sistema. Tente de novo; se continuar, avise o administrador. | Ver a mensagem técnica na aba LogErros (pela ocorrência) e encaminhar para correção. |
| **SIS-02** | Arquivos do sistema desatualizados | O sistema está com arquivo(s) desatualizado(s) no Apps Script: *(lista de arquivos)*. Avise o administrador. | Administração > Arquivos do sistema: substituir os arquivos apontados pelos do pacote mais recente (sempre junto com o 99_Versao.gs) e criar nova versão da implantação. |
| **NET-01** | Sem conexão | Sem conexão com o servidor. Verifique a internet e tente de novo. | Verificar a internet/VPN do usuário. |
| **NET-02** | Sessão expirada | Sua sessão do Google expirou. Recarregue a página (F5) e entre de novo. | Recarregar a página e entrar de novo com a conta institucional. |
| **NET-03** | Servidor não respondeu | Não foi possível falar com o servidor (tempo esgotado ou falha temporária do Google). Tente de novo; se continuar, recarregue a página. | Repetir; se persistir, recarregar a página. Operações muito longas podem passar do tempo máximo do Apps Script (6 min). |

Códigos **NET-*** são detectados no navegador (a chamada nem chega ao servidor) e não têm nº de ocorrência.

Mensagens de regra do sistema (ex.: "Preencha o campo X", "A tarefa não está ativa") não têm código: são orientações para o próprio usuário.
