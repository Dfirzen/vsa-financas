# Fiscal: base atual e requisitos de um módulo de apuração

## O que existe hoje

A tela **Imposto de Renda** é um **controle manual**: o usuário registra,
por mês e classe, total de vendas, custo total e imposto já pago
informado (por exemplo, a partir de informes e DARFs já apurados fora do
app). O VS&A soma esses registros, mostra o resultado bruto
(vendas − custo informado) e preserva o histórico local
(`vsa_ir_operacoes`, incluído no backup do perfil).

A lógica pura fica em `renderer/fiscal-core.js`: validação/normalização
de registros, agrupamento por mês/classe e a apuração devolvida
explicitamente como **não calculada** (`darf`, `exemption`,
`taxableBase` e `lossBalance` são `null`, nunca `0`). A interface exibe
“Não calculado” para DARF, isenção, base de cálculo e saldo de prejuízo.
Registro inválido preserva o conteúdo salvo e bloqueia novas gravações
até a restauração de um backup, em vez de sobrescrever.

## Por que não apurar a partir dos dados atuais

- Os registros são **mensais e agregados**: não há operação individual
  com data de aquisição e de venda, ativo, taxas/emolumentos nem IRRF
  por operação. Sem isso não dá para separar day trade de swing trade
  com segurança, aplicar isenções por classe/modalidade nem compensar
  prejuízos na ordem e nos baldes corretos.
- O extrato de **movimentação** da B3 não é um documento fiscal
  completo: faltam notas de corretagem (taxas), informes de rendimentos,
  IRRF detalhado, eventos corporativos com efeito em custo (bonificação,
  desdobramento, incorporação, amortização) tratados fiscalmente e o
  saldo inicial de prejuízos compensáveis de anos anteriores.
- Alíquotas, limites de isenção, prazos de DARF e regras de compensação
  **mudam com a legislação** e variam por classe/modalidade (ações swing
  e day trade, FIIs, ETFs, renda fixa/Tesouro com tabela regressiva,
  cripto). Embutir percentuais sem versionamento e validação tributária
  repetiria o erro do cálculo antigo, removido por misturar classes e
  exibir valores incorretos.
- Custo médio contábil da carteira não é, sozinho, custo fiscal
  comprovável: transferências de custódia, subscrições, direitos e
  amortizações precisam de tratamento fiscal próprio e conferência com
  documentos da corretora.

## Requisitos de um módulo fiscal separado

Um módulo de apuração deve ser um projeto próprio, com validação
tributária (contador/legislação vigente por ano-calendário), contendo
no mínimo:

1. **Modelo de dados por operação**: ativo, classe/modalidade
   (swing/day), datas de aquisição e venda, quantidade, preço, taxas,
   IRRF, corretora e origem do dado (nota, informe, digitação), com
   trilha de auditoria e conciliação contra a posição (extrato de
   posição) e contra as movimentações.
2. **Custo fiscal por ativo**: custo médio com eventos corporativos,
   direitos/subscrição, amortização, transferências entre corretoras e
   saldo inicial importável por ativo/classe.
3. **Motor de regras versionado por ano-calendário**: isenções,
   alíquotas, baldes de compensação de prejuízo (por classe/modalidade),
   prazos e códigos de DARF, juros/multa por atraso e arredondamentos —
   cada regra com fonte legal citada e vigência.
4. **Saldo de prejuízos**: abertura por balde, compensação mês a mês,
   carregamento entre anos e conferência com a declaração anterior.
5. **Saídas conferíveis**: memória de cálculo por mês/classe (vendas,
   custo, resultado, isenção aplicada, base, alíquota, IRRF, imposto
   devido, DARF sugerido com vencimento), exportação para conferência
   externa e avisos quando faltar documento — nunca número inventado.
6. **Testes com cenários sintéticos** validados contra exemplos
   oficiais/contábeis: isenção por limite mensal, day trade, FII, ETF,
   renda fixa regressiva, prejuízo compensado entre meses/anos, venda
   parcial, evento corporativo e mudança de regra entre anos.
7. **Interface de conferência**: importar notas/informes, revisar
   divergências antes de apurar e deixar claro que o resultado é uma
   apuração assistida, não uma declaração.

Enquanto isso não existe, a tela continua honesta: registra o que o
usuário informou, soma sem inventar imposto e aponta para os informes
e para a apuração fiscal externa.
