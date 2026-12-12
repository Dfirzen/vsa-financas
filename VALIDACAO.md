# Validação do aplicativo local — 19/09/2026

## Arquitetura e privacidade

O aplicativo inicia o Electron e carrega `renderer/index.html` por arquivo local. Não inicia servidor HTTP, Flask ou Express e não exige hospedagem. O XLSX é lido localmente. Há conexões de saída para cotações, índices, calendário de proventos, IA solicitada pelo usuário e, na versão instalada, atualização pelo GitHub. Portanto, leitura e registros são locais; os serviços externos dependem de internet.

Configurações e chaves do aplicativo ficam no perfil do Electron, fora do repositório (`%APPDATA%\investai-desktop` no Windows, `~/.config/investai-desktop` no Linux). As chaves de IA e Brapi são protegidas por `safeStorage` (DPAPI no Windows; GNOME Keyring/KWallet no Linux) e mascaradas na interface. Sem chaveiro Linux real — incluindo o backend `basic_text` — a chave não é persistida: vale só na sessão, com aviso nas configurações. Texto cifrado de outro sistema é preservado e não bloqueia a abertura. Os arquivos locais antigos `.env` e `data/` também permanecem ignorados: não foram apagados nem copiados para o instalador.

A checagem local pesquisou padrões conhecidos de tokens e chaves privadas, atribuições de credenciais, arquivos candidatos ao Git, o index e os 10 commits acessíveis. Não houve ocorrências. Isso é uma checagem por padrões, não uma garantia de detecção de qualquer segredo possível. Nada foi enviado ao GitHub nesta revisão.

Comandos disponíveis:

- `npm run check:privacy`: arquivos versionáveis e index; executado também antes do build.
- `npm run check:history`: inclui o histórico Git local.
- `npm test`: cálculos, metas, contexto da IA, persistência e serviços de mercado.
- `npm run test:electron`: importação, IPC, sandbox, credenciais protegidas, metas e análise/chat.
- `npm run test:flows`: navegação, cadastros manuais, atualização de renda fixa e controle manual de IR.
- `npm run test:responsive`: 14 telas em 8 viewports, incluindo 1024×700 e equivalentes a zoom/escala.
- `npm run test:a11y`: foco preso/Escape/retorno, chat fechado fora do Tab, labels, contraste e movimento reduzido no Electron.
- `npm run test:window`: controles/moldura da janela na plataforma atual.
- `npm run test:fii-categories` e `npm run test:etfs`: classificação e segmentos.
- No Linux sem display, prefixe os testes Electron com `xvfb-run -a`.
- `npm run build:win` / `npm run build:linux`: instalador Windows ou AppImage Linux, sem publicar.

## Correções desta revisão

- Círculo de ativos deixa de encolher em apenas um eixo; cartões, cabeçalho e tabelas se adaptam à largura disponível. Textos do menu podem quebrar linha.
- Removidas as cópias inativas de `static/` e `templates/`, a dependência sem uso `yahoo-finance2` e funções antigas de cálculo tributário.
- Nomes e campos de ativos manuais são escapados antes da inserção no HTML. Tickers e valores recebem validação adicional; cadastros duplicados de um ticker na mesma classe são recusados com orientação para editar.
- Cadastros manuais e registros de IR inválidos não são sobrescritos silenciosamente. Falhas ao salvar são informadas.
- Renda fixa manual passa a permitir edição do valor atual, separada do custo investido.
- Falhas de leitura de arquivos/pastas B3 deixam de parecer sincronização bem-sucedida; importações parciais bloqueiam a série de rentabilidade.
- O filtro anual da tela de IR acompanha o seletor global. Excluir um mês respeita as classes visíveis no filtro.

## Mudança importante no Imposto de Renda

O cálculo antigo utilizava a última alíquota encontrada para grupos com classes diferentes, aplicava o limite de isenção por lançamento e possuía tratamentos inconsistentes de prejuízo e imposto pago. Esses números não eram uma apuração confiável.

Os registros existentes foram preservados. A tela agora mostra vendas, custos, resultado bruto e imposto pago informado, separados por mês e classe. DARF, isenções e saldo fiscal compensável ficam explicitamente não calculados. Uma futura apuração fiscal precisa de um módulo específico e validação tributária; não basta o extrato de movimentações atual.

## Limites da validação

Os testes de interface usam extratos e credenciais sintéticos, sem consumir a API pessoal nem alterar o perfil real. A revisão cobre os fluxos descritos e não constitui prova de ausência de qualquer bug. Na Fase 2, `npm audit` local ficou inconclusivo neste ambiente por bloqueio do endpoint (403); o gate de auditoria roda no CI e não se afirma ausência de vulnerabilidades a partir da execução local.

A rentabilidade continua sendo uma aproximação mensal, sujeita à completude do extrato e dos preços. Eventos corporativos não reconhecidos exigem conciliação. Renda fixa manual usa o valor informado, sem precificação automática. Ativos manuais não entram na série histórica B3 nem no retrato da IA.

O backup do código no GitHub não inclui seus extratos, configurações, metas, conversas e cadastros locais. Para preservar também os dados pessoais, mantenha separadamente uma cópia do perfil do aplicativo e dos arquivos XLSX. Não adicione esse backup ao repositório.

## Empacotamento desta revisão

Registro histórico: em uma revisão anterior, o aplicativo empacotado em `dist-review/win-unpacked/` foi conferido contra as fontes e a geração do instalador NSIS falhou duas vezes ao executar o auxiliar de desinstalação (`spawn UNKNOWN`) naquele ambiente. Isso não valida nem invalida builds posteriores; cada release deve ser conferida pelos artefatos gerados no CI e, quando possível, em Windows e Bazzite reais.

## Regra de testes e cobertura (Fase 0)

Toda implementação nova ou correção deve vir acompanhada de teste
automatizado correspondente, e a suíte relevante deve passar antes de
concluir. A regra completa está em `.agents/rules/testing.md`. Testes usam
somente dados sintéticos; a fixture no formato da B3 fica em
`tests/fixtures/b3-synthetic.cjs`.

| Função/módulo | Teste automatizado |
|---|---|
| `portfolio-core` (importação, custo médio, Dietz) | `tests/portfolio.test.cjs`, `tests/b3-fixture.test.cjs` |
| `income-core` (proventos 12M, DY, Número Mágico, fluxos, patrimônio histórico) | `tests/income-core.test.cjs` |
| `asset-classifier` / `fii-segments` | `tests/asset-classifier.test.cjs`, `tests/fii-segments.test.cjs`, `test:fii-categories`, `test:etfs` |
| `goals-core` / `health-core` / `analysis-core` | `tests/goals.test.cjs`, `tests/health.test.cjs`, `tests/analysis.test.cjs` |
| `market-data-service` / `market-series` | `tests/market-data.test.cjs`, `tests/services.test.cjs` |
| `conversations-service` / `strategy-service` / `dividends-service` / `config-service` (validação) / `json-store` | `tests/services.test.cjs`, `tests/persistence.test.cjs` |
| `ai-service` (análise sem rede, não configurado) / `analysis-prompt` | `tests/analysis.test.cjs`, `tests/services.test.cjs` |
| Interface Electron (fluxos, responsivo, FIIs, ETFs) | `test:flows`, `test:responsive`, `test:fii-categories`, `test:etfs` |
| Conciliação B3, direitos de subscrição e amortização | `tests/phase1.test.cjs` |
| `json-store` quarentena, `config-service` credenciais Linux/Windows (mocks) | `tests/phase1.test.cjs`, `test:electron` |
| `external-links`, `extract-files`, `ipc-security`, `platform` | `tests/phase1.test.cjs`, `test:window` |
| `ai-validation`, `ai-service` single-flight/timeout/sessões | `tests/phase1.test.cjs` |
| `dividends-service` ticker/cache/single-flight/datas | `tests/phase1.test.cjs`, `tests/services.test.cjs` |
| Conversas/estratégia legadas e recuperação | `tests/phase1.test.cjs`, `tests/services.test.cjs` |
| Build Windows/Linux, CI e release (configuração estática) | `tests/phase1.test.cjs` |
| Importação manual e controles antes mortos | `tests/phase1.test.cjs`, `test:flows`, `test:electron` |
| `format-utils` / `navigation-core` / `a11y-core` / `a11y-ui` | `tests/a11y.test.cjs`, `test:a11y`, `test:responsive` |
| `backup-service` (senha, integridade, rollback) | `tests/phase2.test.cjs` |
| `position-core` (parser e conciliação de posição) | `tests/phase2.test.cjs` |
| `fiscal-core` (validação, agrupamento, não calculado) | `tests/phase2.test.cjs`, `test:flows` |
| `ai-models` / `http-fetch` / SDKs de IA com clientes falsos | `tests/phase2-infra.test.cjs` |
| Dependências fixas, audit no CI, SBOM/checksums/release | `tests/phase2-infra.test.cjs`, workflows |
| Layout app shell (sidebar/topbar fixos, só conteúdo rola) | `tests/layout-providers-kaguya.test.cjs`, `test:window`, `test:responsive` |
| Provedores Nvidia/Meta, chave por provedor, migração e backup sem chaves | `tests/layout-providers-kaguya.test.cjs` |
| Persona Kaguya e avatar animado (estados, movimento reduzido) | `tests/layout-providers-kaguya.test.cjs`, `test:a11y` |
| Ícones Kaguya (menu/emblema) e vídeos por estado com fallback | `tests/kaguya-icons-animation.test.cjs`, `test:a11y`, `test:flows` |

Lacunas justificadas: DPAPI, instalador NSIS, SmartScreen e o atualizador
Windows só são totalmente validados em Windows real ou no CI Windows;
KWallet/GNOME Keyring, Wayland/KDE, portal de arquivos e o atualizador
AppImage só são totalmente validados em Bazzite real. Neste ambiente Linux,
essas fronteiras são cobertas por mocks/unit tests, Xvfb e pela configuração
de CI. Cotações, proventos futuros e IA reais dependem de serviços externos
e chaves pessoais, por isso são testados com fakes/cache, sem rede paga.
