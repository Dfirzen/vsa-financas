'use strict';

/**
 * Fetch com timeout usando o fetch nativo do Node/Electron (>= 22),
 * substituindo o node-fetch v2 (sem manutenção e com opção `timeout`
 * proprietária). A assinatura aceita a mesma opção `timeout` em ms que
 * os serviços já usavam e a converte para AbortSignal, combinando com
 * um signal externo quando houver.
 */
async function fetchWithTimeout(url, options = {}, fetchImpl = globalThis.fetch) {
    if (typeof fetchImpl !== 'function') throw new Error('Fetch não disponível neste ambiente.');
    const {timeout, signal, ...rest} = options || {};
    const signals = [];
    if (signal) signals.push(signal);
    if (Number.isFinite(timeout) && timeout > 0) signals.push(AbortSignal.timeout(timeout));
    const combined = signals.length > 1 && typeof AbortSignal.any === 'function'
        ? AbortSignal.any(signals)
        : signals[0];
    return fetchImpl(url, combined ? {...rest, signal: combined} : rest);
}

module.exports = {fetchWithTimeout};
