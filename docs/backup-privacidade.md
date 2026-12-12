# Backup, restauração e privacidade local

## O que o backup do perfil contém

Exportado em **Configurações → Dados → Exportar backup…**, em um único
arquivo JSON versionado (`vsa-profile-backup`, versão 1):

| Origem | Conteúdo |
|---|---|
| `userData/data/config.json` | Nome, pasta de extratos, provedor de IA, classificação manual de ativos — **sem credenciais** |
| `userData/data/metas.json` | Metas |
| `userData/data/conversations.json` | Conversas com a Kaguya |
| `userData/data/strategy.json` | Estratégia salva (contexto somente leitura) |
| `localStorage` do renderer | Tema, visão de ativos, última sincronização, alerta de direitos dispensado, última análise (`vsa-analysis-v1`), regras de saúde (`vsa-health-rules-v1`), registros manuais de IR (`vsa_ir_operacoes`) e cadastros manuais (`vsa_multi_assets`) |

## O que nunca entra

- **Credenciais** (`ai_api_key`, `brapi_token` e os campos
  `*_encrypted` do `safeStorage`): não são exportadas nem em texto puro
  nem cifradas pela senha do backup. Ao restaurar **no mesmo
  computador/usuário**, o texto cifrado já existente é preservado, para
  a restauração não apagar as chaves configuradas. Em outro
  computador, sistema ou usuário, as chaves precisam ser
  reconfiguradas — elas são protegidas pelo DPAPI (Windows) ou pelo
  chaveiro (Linux) daquela instalação e não migram.
- **Extratos XLSX/XLS da B3**: só o caminho da pasta vai no
  `config.json`. Mantenha backup separado dos extratos originais.
- **Caches regeneráveis** (`quotes_cache.json`,
  `next_dividends_cache.json`), arquivos em quarentena
  (`.corrompido-*`), `metas.json.before-redesign.json` e o
  armazenamento bruto do Electron (sessão/LevelDB). O `localStorage` é
  exportado logicamente, chave a chave, a partir de uma allowlist; o
  processo principal recusa chaves fora dela.

## Criptografia opcional por senha

- Com senha (mínimo de 8 caracteres; 12 ou mais é melhor), o payload é
  cifrado com **AES-256-GCM**; a chave é derivada com **scrypt**
  (N=65536, r=8, p=1, salt aleatório de 16 bytes por backup, IV
  aleatório de 12 bytes). Os parâmetros ficam no envelope para
  evolução futura e são validados com limites na importação, para um
  arquivo adulterado não forçar custo absurdo de derivação.
- A senha **nunca é armazenada nem registrada**; ela só transita do
  campo da interface para o processo principal na exportação/restauração
  e os campos são limpos ao final. Sem a senha, um backup criptografado
  não pode ser aberto — não há recuperação.
- Sem senha, o arquivo vai legível, com **SHA-256** do payload para
  detectar alteração/corrupção. Trate-o como dado financeiro sensível:
  guarde em local seguro e prefira a versão com senha para nuvem ou
  mídia removível.
- Senha errada, arquivo alterado, versão futura desconhecida ou
  conteúdo fora do formato esperado são recusados **antes** de qualquer
  gravação, com mensagem específica.

## Restauração atômica e rollback

1. O arquivo é lido com teto de tamanho (64 MiB), validado
   (formato/versão/integridade ou descriptografia) e cada arquivo/chave
   é conferido quanto ao formato esperado.
2. A interface mostra data e arquivo e pede confirmação; cancelar não
   altera nada.
3. O `localStorage` é aplicado com snapshot próprio; se a gravação dos
   arquivos falhar, o snapshot é restaurado.
4. Os arquivos de `userData/data` são gravados um a um com
   temporário+rename (permissão `0600`), mantendo cópias do perfil
   anterior em um diretório de rollback até concluir. Qualquer falha
   desfaz todos os arquivos para o estado anterior, inclusive removendo
   arquivos que não existiam e recriando os que o backup não tinha.
5. Se o processo cair no meio, o diretório de rollback sem marcador de
   conclusão é detectado na próxima abertura e o perfil anterior é
   restaurado antes de a interface abrir.
6. Ao concluir, a configuração em memória é relida, a IA é
   reconfigurada (sessões antigas são limpas) e a interface recarrega,
   para nenhum estado antigo sobreviver à restauração.

Arquivos do perfil que não estão no backup são removidos na
restauração: o backup representa o perfil inteiro, não uma mesclagem.

## Criptografia em repouso dos dados locais: decisão e plano

Hoje, fora as credenciais (protegidas pelo `safeStorage` do sistema),
os JSON financeiros e conversas ficam em texto puro no perfil do
usuário, com permissão `0600` nas gravações atômicas. **Não** foi
implementada criptografia em repouso opt-in nesta fase, porque as
opções simples criam risco maior que o benefício:

- Cifrar com chave guardada no próprio perfil (ou derivada de algo
  automático) é só ofuscação — o mesmo problema do backend `basic_text`
  já recusado para credenciais.
- Cifrar com senha do usuário a cada abertura exige fluxo de desbloqueio,
  recuperação e migração de todos os stores (inclusive o `localStorage`
  do Chromium, que não é cifrável pela aplicação sem trocar a camada de
  persistência inteira). Senha esquecida viraria perda total do perfil,
  e uma migração interrompida poderia corromper os dados.
- Quem tem acesso à conta do sistema operacional já lê os extratos B3
  originais, que contêm o histórico completo; cifrar só o perfil do app
  protege pouco nesse modelo de ameaça. A proteção efetiva é a do
  sistema: conta com senha, disco criptografado (BitLocker/LUKS) e
  backup criptografado fora da máquina.

Plano técnico, se um dia for desejado, como projeto separado:

1. Mover cadastros manuais, IR, análise e regras de saúde do
   `localStorage` para stores JSON em `userData/data` (pré-requisito:
   sem isso, parte dos dados continua em texto puro no LevelDB).
2. Chave de dados aleatória por perfil, cifrada por uma chave derivada
   de senha (scrypt/Argon2id) **e**, opcionalmente, pelo `safeStorage`
   do sistema para desbloqueio sem senha no mesmo computador; troca de
   senha recifra só a chave de dados.
3. AES-256-GCM por arquivo, com migração transacional (cifrar para
   temporário, verificar, renomear; manter original até concluir) e
   rollback igual ao da restauração de backup.
4. Tela de desbloqueio, bloqueio ao fechar, aviso explícito de que
   senha esquecida sem a cópia do `safeStorage` significa perda, e
   testes de migração interrompida em cada etapa.
5. Backup continua sendo o caminho de portabilidade entre sistemas,
   já criptografado por senha quando o usuário opta por isso.

Até lá, a recomendação prática é: disco criptografado no sistema,
backup do perfil com senha fora da máquina e backup separado dos
extratos B3.
