# Renderizador Editorial

Aplicativo web de renderização das peças do Sistema de Produção Editorial no celular do editor.

A versão 0.4.0 traz a interface completa em quatro passos, ajuda em linguagem simples, configurações mínimas, limpeza de temporários, acessibilidade e atualização fora de renderização, e renderiza a peça completa no aparelho: leitura do pacote ZIP em fluxo para o armazenamento privado do navegador, validação completa do manifesto, da linha do tempo, dos tamanhos e dos SHA-256, conferência dos segmentos H.264, das imagens e do áudio master, decodificação dos segmentos quadro a quadro com WebCodecs, desenho da composição em Canvas 1080 × 1920 na geometria oficial, codificação H.264 a cerca de 12 Mbps e AAC dual-mono a 48 kHz e 128 kbps pelo WebCodecs, montagem do MP4 em fluxo no armazenamento privado com contrafluxo, progresso por quadro, cancelamento com remoção do arquivo parcial e conferência do arquivo gerado lido de volta, com relatório e salvamento em Fotos pela folha de compartilhamento. A sondagem do aparelho da versão inicial segue disponível na mesma página. O processamento é local; nenhum pacote, vídeo ou dado editorial passa por esta hospedagem.

Publicação: site estático em HTTPS pelo GitHub Pages, a partir da raiz deste repositório. Depois do primeiro carregamento com internet, o aplicativo abre offline pelo trabalhador de serviço.
