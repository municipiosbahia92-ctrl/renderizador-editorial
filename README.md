# Renderizador Editorial

Aplicativo web de renderização das peças do Sistema de Produção Editorial no celular do editor.

Esta versão, 0.1.0, é a página de sondagem do aparelho: ela confere codificação H.264 em 1080×1920 a 30 fps e cerca de 12 Mbps, codificação AAC dual-mono a 48 kHz e 128 kbps, decodificação quadro a quadro, escrita em fluxo no armazenamento privado do navegador, compartilhamento para salvar em Fotos, instalação na tela de início e abertura offline. O processamento é local; nenhum pacote, vídeo ou dado editorial passa por esta hospedagem.

Publicação: site estático em HTTPS pelo GitHub Pages, a partir da raiz deste repositório. Depois do primeiro carregamento com internet, a página abre offline pelo trabalhador de serviço.
