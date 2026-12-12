'use strict';

/**
 * Publicação local direta foi desativada de propósito.
 *
 * Os antigos scripts `release:*` faziam bump de versão e publicavam no
 * GitHub a partir da máquina local, sem validar tag, sem aprovação
 * manual, sem SBOM/checksums e sem assinatura. A release segura é o
 * workflow .github/workflows/release.yml (ver docs/release-segura.md):
 * bump revisado em commit, tag v<versão>, builds Windows/Linux,
 * aprovação no environment "release" e publicação com checksums/SBOM.
 */

console.error([
    'Publicação local desativada.',
    'Para publicar: atualize a versão em commit revisado, crie a tag v<versão>',
    'e aprove a release no environment "release" do GitHub Actions.',
    'Detalhes em docs/release-segura.md.'
].join('\n'));
process.exit(1);
