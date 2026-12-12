# VS&A — carteira pessoal a partir do extrato B3

Aplicativo Electron para ler arquivos XLSX/XLS de movimentação da B3, organizar posições, acompanhar proventos e metas e conversar com a Kaguya por API. Não envia ordens, não negocia ativos e não altera os extratos importados.

## Executar e validar

Requer Node.js 22 (ou compatível com as dependências do `package-lock.json`). O aplicativo distribuído funciona no Windows (instalador NSIS) e no Linux/Bazzite (AppImage).

```bash
npm ci
npm start
npm test
npm run test:electron
npm run test:a11y
npm run test:responsive
npm run build:win    # instalador Windows, sem publicar
npm run build:linux  # AppImage Linux/Bazzite, sem publicar
```

`npm start` e `npm run build` preparam as bibliotecas locais do renderer. Gráficos, formatação de mensagens e leitura de XLSX não dependem de CDNs. Cotações e respostas da IA precisam de internet e dos respectivos serviços.

`npm test` executa cenários determinísticos do extrato e dos cálculos. `test:electron` abre o aplicativo oculto com um perfil temporário, extrato sintético e serviços externos simulados. Verifica a ponte IPC, metas, proteção de credenciais disponível na plataforma (ou o modo somente sessão sem chaveiro), chat, reinício e importação. No Linux sem display, use `xvfb-run -a npm run test:electron` e `xvfb-run -a npm run test:window`. Não utiliza chaves ou dados pessoais. O perfil sintético é preservado no diretório temporário para diagnóstico; a captura fica em `test-results/smoke.png`.

`node scripts/check-market-data.cjs` é um diagnóstico **real e opcional**: utiliza o token Brapi já configurado para consultar KNSC11 e HGRE11, testa CDI/IPCA/Ibovespa e verifica a cobertura histórica do extrato local. Consome chamadas de cotação da Brapi. Não imprime chaves, não chama a IA e não altera o perfil pessoal; a cópia temporária do estado criptografado é apagada ao terminar.

## Cotações e benchmarks

- As cotações atuais continuam vindo da **Brapi**, com um ticker por chamada, fila global sequencial, intervalo entre chamadas e reaproveitamento de requisições simultâneas para o mesmo ticker. O cache dura 30 minutos; o botão de atualização força uma nova consulta.
- Limites temporários (`429`) respeitam `Retry-After`, com tentativas limitadas. Falhas preservam o preço e a data da última consulta válida; o botão informa atualização parcial e o aviso explica o motivo. Uma resposta em cache não é apresentada como consulta nova.
- O histórico de preços e o Ibovespa vêm do Yahoo Finance. O serviço anterior (Stooq) estava retornando HTML de verificação de navegador, que acabava armazenado como série vazia. Caches vazios antigos não impedem a recuperação; respostas vazias ou inválidas não substituem históricos válidos.
- CDI e IPCA vêm das séries 4390 e 433 do Banco Central. A visão executiva compara os quatro conjuntos: carteira B3, CDI, Ibovespa e IPCA. Meses ainda não publicados do IPCA permanecem sem ponto no gráfico.
- O botão de atualização também renova históricos e índices. A leitura normal usa cache diário para esses dados. `cache hit → null` era apenas o cache de uma data de provento não encontrada; essa mensagem repetitiva foi removida.

Referência dos limites da API: [Brapi — limites por plano](https://brapi.dev/faq/quais-as-limitacoes).

`npm run build` gera o pacote da plataforma atual, sem mudar a versão e **sem publicar**; prefira `build:win` ou `build:linux` para deixar o alvo explícito. Os aliases `build:minor` e `build:major` também fazem apenas build local. A publicação é uma operação separada e explícita. O caminho recomendado é criar uma tag `vX.Y.Z` igual à versão do `package.json`: o workflow de release valida tag × versão, compila Windows e Linux e só então publica instalador, AppImage e metadados do atualizador. Os comandos locais `release:patch`, `release:minor` e `release:major` estão desativados por segurança: publicação só pelo workflow de release, com aprovação manual. Veja [docs/release-segura.md](docs/release-segura.md).

## Importação e cálculos

- Configure uma pasta com os extratos de movimentação ou importe um ou vários arquivos `.xlsx`/`.xls` pela interface, escolhendo **Mesclar importação** ou **Substituir dados**. Prefira o histórico completo desde as primeiras aquisições, incluindo posições já vendidas. A leitura da pasta aceita até 50 arquivos, 25 MB por arquivo e 100 MB no total; arquivos inválidos geram aviso sem descartar os válidos.
- A aba `Movimentação` tem prioridade. São aceitas datas brasileiras, ISO e números seriais do Excel. Cabeçalhos obrigatórios são validados.
- A direção de `Transferência - Liquidação` vem de `Entrada/Saída`: crédito/entrada aumenta a posição; débito/saída diminui.
- As transações são ordenadas por data. Vendas baixam o custo médio das unidades vendidas, separando lucro realizado e custo da posição restante. Operações no mercado fracionário são consolidadas com o ticker comum.
- Extratos sobrepostos são conciliados pela identidade econômica (direção, data, movimentação, ticker, instituição, quantidade e valor arredondado a centavos), então renomear o produto ou variar frações de centavo não duplica a operação. Repetições legítimas no mesmo arquivo são preservadas. Sem identificador único da B3, duas operações idênticas em arquivos separados continuam sendo ambíguas: a conciliação usa a maior quantidade de ocorrências encontrada em um arquivo.
- A rentabilidade é uma **estimativa mensal Modified Dietz** dos ativos importados, incluindo proventos. O extrato de movimentação não contém todo o saldo em conta nem avaliações em cada aporte; portanto não é um TWR diário exato. O gráfico executivo usa os mesmos retornos reais calculados, nunca curvas de demonstração. Ativos manuais não entram nessa série de retorno.
- Meses sem preços históricos ou com histórico inválido ficam indisponíveis (`—`) e não viram retorno zero. O acumulado também fica indisponível quando atravessa uma lacuna. Posições sem cotação podem ser mostradas pelo custo, acompanhadas de aviso.
- O filtro anual considera posições até o fim do ano selecionado. A valorização de anos encerrados utiliza preços de dezembro, quando disponíveis.
- Direitos/recibos de subscrição entram no custo e no resultado: vender gera ganho/perda, exercer transfere a base do direito para as cotas subscritas e vencer gera perda realizada. Amortização é devolução de capital: reduz o custo médio, não entra como provento recorrente e o excesso acima do custo vira ganho realizado.
- Eventos não reconhecidos, como certas transferências de custódia, bonificações, desdobramentos ou conversões, exigem conferência. O app avisa e bloqueia a rentabilidade em vez de inventar valores. Vendas sem compras anteriores também geram aviso. A classificação automática pode ser corrigida nas configurações.

Referência da aproximação de retorno: [GIPS — Calculation Methodology / Modified Dietz](https://www.gipsstandards.org/standards/gips-standards-for-firms/gips-standards-handbook-for-firms/). Distribuição do leitor XLSX: [SheetJS — instalação oficial](https://docs.sheetjs.com/docs/getting-started/installation/nodejs/).

## Dados pessoais e Kaguya

A tela **Análise · Kaguya** explica panorama, resultado, proventos e metas sob demanda. O **Simulador** tem uma entrada separada e não usa IA. Abrir a tela ou o chat não gera chamadas de análise. O retrato enviado identifica o filtro, datas, custo, valorização, proventos, metas recorrentes e comparações no mesmo período; abrange somente o histórico B3 importado. A última análise fica no armazenamento local do renderer e recebe um aviso quando os dados mudam. O chat recebe esse relatório como contexto anterior, junto com os dados atuais.

A integração existente usa a API configurada no app; não conecta ainda a um servidor externo do projeto Kaguya. OpenAI, Nvidia NIM (Nemotron) e Meta Model API (Muse Spark) usam a interface Chat Completions compatível com OpenAI, cada um com sua chave e modelo configuráveis; Gemini e Anthropic usam seus SDKs. Testes usam transporte simulado para não consumir chave pessoal durante a validação. A Kaguya do app tem persona própria (Princesa da Lua, parceira de confiança) e avatar animado com estados ociosa/pensando/respondendo, respeitando movimento reduzido.

Configurações, metas, cache e conversas ficam no diretório `userData` do Electron (`%APPDATA%\investai-desktop` no Windows e `~/.config/investai-desktop` no Linux). Arquivos JSON corrompidos ou com formato inválido são preservados em quarentena com sufixo `.corrompido-<data>` e o aplicativo continua com valores seguros, em vez de sobrescrever os bytes originais. Cadastros manuais e preferências existentes continuam no armazenamento local da interface. Faça backup do perfil completo, além dos extratos originais.

As chaves da IA e da Brapi são migradas de texto simples para `safeStorage` do Electron: DPAPI no Windows e GNOME Keyring/KWallet no Linux. A interface recebe somente indicadores mascarados. Chaves protegidas não migram entre Windows e Linux nem entre usuários/computadores; ao trocar de sistema, reconfigure-as. Cada provedor de IA guarda sua própria chave cifrada; campo de chave vazio ao salvar mantém a credencial anterior daquele provedor.

No Linux/Bazzite, se o chaveiro estiver ausente, bloqueado ou cair no backend `basic_text` (que é apenas ofuscação), o aplicativo **não grava a chave em texto puro**: ela vale somente na sessão atual, a tela de configurações mostra um aviso e será preciso informá-la novamente ao reabrir. Um texto cifrado antigo que não pode ser descriptografado é preservado no arquivo, sem impedir a abertura do aplicativo.

O chat ativo é restaurado ao reiniciar. A IA recebe o histórico recente e o contexto atualizado da carteira; respostas em Markdown são sanitizadas. A futura integração completa com o projeto Kaguya pode substituir o serviço de IA mantendo a ponte de interface em `preload.js` e `src/ipc-handlers.js`.

Não há execução de ordens no serviço de IA. A conexão real com provedores depende das chaves, modelos e disponibilidade externa; os testes locais não fazem chamadas pagas. O modelo de cada provedor pode ser trocado em Configurações → Inteligência Artificial, sem atualizar o aplicativo; campo vazio usa o padrão. Veja [docs/dependencias-ia.md](docs/dependencias-ia.md).

Em Configurações → Dados há backup/restauração do perfil, com senha opcional e criptografia AES-256-GCM, e conciliação com extrato de posição da B3. O backup não inclui chaves/token, caches nem arquivos de extrato. A conciliação apenas mostra divergências de quantidade e não altera dados. Detalhes em [docs/backup-privacidade.md](docs/backup-privacidade.md). A base fiscal continua sem apurar DARF/isenções automaticamente; veja [docs/fiscal.md](docs/fiscal.md).

## Organização

- `main.js` / `preload.js`: janela, sandbox, atualização e ponte de comunicação.
- `src/ipc-handlers.js`: operações autorizadas pelo renderer e validações.
- `src/services/`: configuração protegida, IA, cotações, proventos, histórico e persistência.
- `renderer/portfolio-core.js`: importação normalizada, conciliação, custo médio e retorno, testáveis sem interface.
- `renderer/income-core.js`: proventos em janela de calendário, DY, Número Mágico, fluxos assinados e patrimônio histórico, testáveis sem interface.
- `renderer/format-utils.js`, `navigation-core.js`, `a11y-core.js`/`a11y-ui.js`: formatação, navegação e acessibilidade testáveis fora do monolito.
- `renderer/position-core.js` e `fiscal-core.js`: conciliação de posição e base fiscal pura.
- `renderer/script.js`: interação e apresentação das telas existentes.
- `renderer/vendor/`: dependências geradas localmente a partir das versões travadas; não editar.
- `tests/`: cenários automatizados, sem dados reais do investidor.

As cópias antigas `static/` e `templates/` foram removidas: a interface executada é a de `renderer/`.

Veja [VALIDACAO.md](VALIDACAO.md) para o escopo dos testes, proteção do repositório e limites do controle manual de IR. Toda correção ou função nova deve vir com teste automatizado correspondente (`.agents/rules/testing.md`). Antes de enviar alterações ao GitHub, execute `npm run check:history`. Extratos e perfil pessoal precisam de backup separado do código.


## Windows, Linux e Bazzite

- **Windows:** instalador NSIS `VSA-v<versão>-setup.exe`, barra de janela própria do aplicativo e atualização automática pelo GitHub Releases.
- **Linux/Bazzite:** AppImage `VSA-v<versão>-linux.AppImage`, moldura nativa do sistema e atualização automática somente quando executado como AppImage empacotado. Em outros formatos Linux, a atualização é manual.
- Para testar no Bazzite, torne o AppImage executável (`chmod +x VSA-*.AppImage`) e abra-o. Configure a pasta de extratos ou importe os arquivos manualmente. Se o KWallet/GNOME Keyring não estiver disponível, as chaves ficam somente na sessão e o aviso aparece nas configurações.
- O CI (`.github/workflows/ci.yml`) roda em push e pull request no Windows e no Ubuntu, incluindo testes Electron e build empacotado sem publicar. O workflow de release só publica depois que os builds Windows e Linux passam e a tag confere com a versão.
