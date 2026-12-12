# Regra de testes do VS&A

Toda implementação nova ou correção deve vir acompanhada de teste
automatizado correspondente, e a suíte relevante deve passar antes de
concluir a tarefa.

- Correções financeiras exigem teste de regressão sintético que reproduza o
  caso corrigido (quantidades e valores inventados, nunca o extrato real).
- Lógica financeira ou de domínio nova deve ficar, sempre que possível, em
  módulo puro testável fora do monolito da interface (`renderer/*-core.js`
  ou `src/services/`), com testes em `tests/*.test.cjs`.
- Fixtures no formato da B3 ficam em `tests/fixtures/` e devem variar
  quantidades/casos para validar extratos atualizados no mesmo formato.
- Antes de concluir: `npm test` e, quando a mudança tocar interface,
  os scripts Electron relevantes (`test:flows`, `test:responsive`,
  `test:fii-categories`, `test:etfs`) e `npm run check:privacy`.
- Se um teste não puder rodar no ambiente (por exemplo, dependência real de
  Windows/`safeStorage` ou de serviço externo), registre a limitação em vez
  de afirmar sucesso.
