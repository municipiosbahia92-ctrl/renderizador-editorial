# Investigação da entrada do pacote no iPhone

Falha investigada: no aplicativo salvo na tela de início (modo
standalone), a folha de arquivos abre branca ao escolher o pacote ZIP;
no Safari, o mesmo seletor funciona. Galeria e câmera abrem nos dois
caminhos; a falha é específica da folha de documentos (Arquivos).

## Causa provável

A apresentação do seletor de documentos é do sistema: o WebKit
(WKFileUploadPanel) apresenta o UIDocumentPickerViewController a partir
do contêiner do aplicativo. No modo standalone, esse contêiner é o do
aplicativo da tela de início, com armazenamento, permissões e ciclo de
vida próprios, separados da aba do Safari. A evidência reunida aponta
para essa integração — aplicativo standalone, WebKit e seletor nativo
de documentos — e não para o pacote, para o motor de renderização ou
para a página: o mesmo código, o mesmo pacote e o mesmo aparelho
funcionam no Safari, e as folhas de galeria e câmera, apresentadas por
outro caminho do sistema, funcionam no instalado.

Fatores analisados e o que cada um explica:

- **Standalone contra Safari:** é a variável que liga e desliga a
  falha. O aplicativo da tela de início roda em contêiner próprio;
  a redução de proteções do escudo do Safari vale só para a aba e não
  passa para o instalado.
- **`accept` e tradução de tipos:** o WebKit traduz extensões e tipos
  do `accept` para UTIs antes de apresentar a folha; combinações
  podem filtrar ou esvaziar a lista. Por isso as formas atrás do botão
  variam o filtro: ZIP com seleção múltipla, sem filtro e filtro
  único ".zip".
- **Provedores de arquivos:** No Meu iPhone, iCloud Drive e provedores
  externos são extensões do sistema; há relatos de falha do seletor
  com provedores de terceiros mesmo no Safari. A matriz abaixo isola
  o provedor do modo de abertura.
- **Acionamento pelo toque:** o seletor precisa nascer da interação
  direta; acionamento adiado pode não apresentar folha alguma. Todas
  as formas são acionadas sincronamente dentro do toque.
- **Click programático, overlays e DOM:** campo escondido com
  `display:none`, camada invisível sobre o botão e campo reutilizado
  após cancelamento já produziram folha branca neste aplicativo. O
  botão único cria campo novo a cada toque nas formas dinâmicas e
  mantém um campo persistente no documento, sem `display:none`, como
  forma própria.
- **Eventos `change` e `cancel`:** no iOS, a abertura da folha nem
  sempre muda o foco da página, então retorno sem escolha não é
  sinônimo de cancelamento. A vigia de retorno trata esse caso sem
  travar a interface e avança a forma de abertura.
- **Service worker, cache e ciclo de vida:** versão guardada em cache
  pode manter código antigo no instalado. Cada versão é guardada
  inteira, com endereços versionados, e a atualização entra ao abrir,
  fora de renderização. Conferir a versão no cabeçalho isola esse
  fator antes de qualquer teste da folha.
- **Permissões e segurança:** não há permissão de arquivos para
  conceder a aplicativo web; o acesso nasce da escolha do editor na
  folha do sistema. A Proteção Avançada contra Rastreamento afeta
  leituras da página, não a apresentação da folha de documentos.

## Solução no aplicativo

Um único botão, **Escolher o pacote ZIP**, com as formas de
acionamento atrás dele. Cada toque usa uma forma; retorno sem escolha
avança automaticamente para a forma seguinte; a forma que entregar o
pacote — ou abrir a folha para escolha e cancelamento — fica
memorizada neste aparelho como primeira. Se todas as formas voltarem
sem escolha, o aplicativo abre **Outra forma de importar o pacote**:
importação pelo link direto do ZIP, baixada e conferida neste
aparelho, e a rota de abrir no Safari, onde o seletor funciona.
O processamento segue local.

## Rotas de entrada existentes

Todas as rotas entregam o arquivo à mesma conferência do seletor:

1. **Botão do seletor**, com as formas de acionamento atrás dele —
   campo novo a cada toque com as variações de filtro e seleção, e
   campo persistente no documento — acionadas sincronamente dentro
   do toque, com vigia de retorno e limpeza centralizada por
   tentativa.
2. **Link direto do ZIP** (https), com teto de 600 MB declarado na
   tela antes do download, gravação em fluxo no armazenamento do
   aparelho em arquivo temporário identificado como incompleto,
   fechamento conferido, promoção somente após o fechamento
   completo e limpeza do incompleto em cancelamento, interrupção
   e falta de espaço.
3. **Abrir no Safari**, onde a folha de arquivos funciona neste
   aparelho, a partir do aplicativo instalado.
4. **Colar** o ZIP copiado no Arquivos, pela rota de colagem da
   página.
5. **Arrastar** o arquivo para a tela, pela rota de arrastar e
   soltar da página.

Colar e arrastar são rotas adicionais existentes; a solução do
botão e a alternativa de link e Safari funcionam sem depender
delas.

## Diagnóstico instrumentado

Menu → Sondagem do aparelho → **Diagnóstico da entrada do pacote**.
Registra, neste aparelho, somente: forma acionada, `accept` e seleção
múltipla, sinal de abertura (blur ou visibilidade), `change` ou
cancelamento com quantidade e faixa de tamanho, entrega, exceções e
etapa provável da falha. Sem nomes de arquivos, sem endereços e sem
conteúdo pessoal. O editor compartilha o diagnóstico quando quiser.

## Matriz de testes no iPhone físico

Compatibilidade real só se declara com o aparelho físico. Cada linha
isola uma variável; registrar o resultado e compartilhar o
diagnóstico ao final.

| # | Modo | Provedor do ZIP | Forma do botão | Esperado registrar |
|---|------|-----------------|----------------|--------------------|
| 1 | Safari | No Meu iPhone / Downloads | toque 1 | folha abre, escolha entrega |
| 2 | Instalado | No Meu iPhone / Downloads | toques até entregar | forma que entregou, ou ciclo completo |
| 3 | Instalado | iCloud Drive | toques até entregar | idem, provedor isolado |
| 4 | Instalado | provedor externo, se houver | toques até entregar | idem |
| 5 | Instalado | Recentes | toques até entregar | idem |
| 6 | Instalado | — | cancelar na folha | forma memorizada, sem avanço |
| 7 | Instalado | — | folha branca e voltar | vigia avisa, toque seguinte muda a forma |
| 8 | Instalado | — | ciclo completo sem entrega | alternativa de importação abre sozinha |
| 9 | Instalado | link direto do ZIP | importar pelo link | pacote conferido neste aparelho |
| 10 | Instalado, offline | No Meu iPhone | toque | folha e conferência sem internet |
| 11 | Instalado, após atualizar | No Meu iPhone | conferir versão e tocar | versão nova no cabeçalho antes do teste |
| 12 | Instalado, reaberto após fechar | No Meu iPhone | toque | forma memorizada é a primeira |

## Referências

- WebKit Bug 234566 — input de arquivo, apresentação e foco no iOS:
  https://bugs.webkit.org/show_bug.cgi?id=234566
- WebKit Bug 306211 — seletor de documentos e provedores externos:
  https://bugs.webkit.org/show_bug.cgi?format=multiple&id=306211
- Web Share Target e File Handling não são suportados no Safari do
  iOS; aplicativo da tela de início não aparece na folha de
  compartilhamento como destino de arquivos.
