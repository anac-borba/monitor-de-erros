# Monitor de erros

[![Testes](https://github.com/anac-borba/monitor-de-erros/actions/workflows/testes.yml/badge.svg)](https://github.com/anac-borba/monitor-de-erros/actions/workflows/testes.yml)
![Cobertura 98%](https://img.shields.io/badge/cobertura-98%25-2ea44f)
![Node 22](https://img.shields.io/badge/node-22.13+-339933)
![TypeScript](https://img.shields.io/badge/TypeScript-estrito-3178C6)
![Licença MIT](https://img.shields.io/badge/licen%C3%A7a-MIT-555)

*Read in English: [README.en.md](README.en.md)*

Um monitor de erros para sites e apps web, na linha do Sentry. Uma biblioteca pequena no site captura os erros que acontecem com quem usa. O servidor junta ocorrências da mesma causa, mostra o que a pessoa fez antes do erro e avisa quando algo novo quebra ou quando um erro resolvido volta.

**[Abrir a demonstração](https://anac-borba.github.io/monitor-de-erros/)**: o código do servidor roda no navegador, com o SQLite em WebAssembly, e uma loja de teste manda erros de verdade para o painel.

<img src="docs/demo.gif" alt="Cada botão da loja de teste causa um erro; o painel agrupa os erros e mostra o stack trace e o que a pessoa fez antes" width="100%">

## O problema

Quando um site quebra no navegador de alguém, quem fez o site normalmente nunca fica sabendo. O erro aparece no console da pessoa e some. Os meus próprios projetos tinham esse problema: eu só descobria um erro quando acontecia comigo.


## No ar, vigiando os meus projetos

Os meus sites enviam os erros para a [versão da AWS](aws/README.md), que guarda o histórico e avisa no Discord. São treze, listados em [`aws/src/projetos.ts`](aws/src/projetos.ts), do portfólio às demonstrações da Cora, da Render farm e do KV Raft. Cada site leva uma cópia do SDK, gerada por `node scripts/instalar-sdk.mjs <arquivo> <chave>`.

Quase todas as páginas usam o modo privado do SDK (`private: true`): vai só o tipo do erro, a mensagem sem os trechos entre aspas e o ponto do código. Cliques, identificação do visitante e o resto do endereço ficam no navegador.

Até 28/12/2026, dez deles usavam a versão do servidor no plano gratuito do [Render](https://render.com), que dorme depois de 15 minutos parada e apaga o disco quando reinicia. Ela continua pronta para quem quiser hospedar em um serviço só, com o [`Dockerfile`](Dockerfile) e o [`render.yaml`](render.yaml).

## O que ele faz

- **Captura** erros não tratados, promessas rejeitadas e erros enviados à mão, com o caminho no código (stack trace).
- **Agrupa** ocorrências da mesma causa num problema só, mesmo em versões diferentes do site.
- **Mostra o contexto:** cliques, navegação, falhas de rede e mensagens de erro do console antes do problema, além de navegador, sistema e versão.
- **Traduz código minificado:** com o *source map* da versão enviado, o painel mostra o arquivo, a função, a linha e o trecho do código original.
- **Conta pessoas afetadas**, sem guardar quem são.
- **Avisa** num webhook (Discord, Slack) quando aparece um erro novo, quando um erro resolvido volta numa versão nova ou quando um erro dispara.
- **Protege dados pessoais:** e-mail, CPF, cartão e tokens são apagados antes de gravar.

## Como funciona

```mermaid
flowchart LR
  site["Site com o SDK"] -- "erro + contexto" --> api["Servidor<br/>Node + TypeScript"]
  api --> lgpd["Remove dados pessoais"] --> grupo["Impressão digital<br/>e agrupamento"] --> db[("SQLite")]
  grupo -- "novo, voltou ou pico" --> hook["Webhook<br/>Discord / Slack"]
  painel["Painel"] --> api
```

**Agrupamento.** Cada erro ganha uma impressão digital feita do tipo do erro e das três primeiras funções do próprio app no stack trace, com o nome do arquivo sem o hash do build e sem número de linha. Assim, o mesmo erro continua no mesmo grupo depois de um novo deploy, e erros diferentes na mesma linha não se misturam. Sem stack trace, o agrupamento usa a mensagem com números, ids e textos entre aspas trocados por marcadores.

**Regressão.** Ao resolver um erro, o monitor guarda a versão em que ele foi visto por último. Se o erro voltar nessa mesma versão, provavelmente é alguém com a página antiga em cache, e ele continua resolvido. Se voltar numa versão diferente, o problema é reaberto como "voltou" e gera um aviso.

## Decisões

| Decisão | Motivo | Custo |
|---|---|---|
| O SDK envia como `text/plain` com `sendBeacon` | Não dispara a pré-verificação de CORS e o envio sobrevive à página fechando | O servidor precisa aceitar JSON em `text/plain` |
| Stack trace lido no servidor, não no navegador | Não depende de confiar no que o cliente manda e funciona igual para Chrome, Firefox e Safari | Mais trabalho por evento no servidor |
| Dados pessoais apagados antes de gravar | Um erro pode carregar o e-mail ou o CPF de alguém na mensagem ou na URL (LGPD) | Pode apagar algo útil para investigar, como um número que parece CPF |
| Usuário guardado como hash com sal | Dá para contar pessoas afetadas sem saber quem são | Não dá para procurar os erros de uma pessoa específica |
| Só os últimos 100 eventos por problema | O banco não cresce sem limite quando um erro dispara | Eventos antigos se perdem, mas os contadores continuam certos |
| SQLite embutido do Node, sem framework | Zero dependências em produção, sobe com um comando | Um servidor só; para escalar, eu usaria Postgres e uma fila para a ingestão |

## Source maps

Depois do build, envie os mapas da versão e não publique os arquivos `.map` no site:

```bash
MONITOR_TOKEN=... node scripts/enviar-mapas.mjs dist --servidor https://SEU-MONITOR --projeto 1 --versao 1.4.0
```

A leitura dos mapas é feita aqui mesmo, sem biblioteca (`src/sourcemap.ts`). O teste minifica 40 funções com o esbuild e confere que cada posição volta para a palavra certa do original. O servidor guarda as 10 versões mais novas de cada projeto.

## Testes

```bash
npm install
npm test           # 48 testes
npm run typecheck  # TypeScript estrito
```

Cobrem a leitura de stack trace do Chrome, do Firefox e do Safari, o agrupamento entre builds, a remoção de dados pessoais, regressões, picos, limite de envios, eventos grandes demais e a autenticação do painel.

## Rodar

```bash
npm install
npm run demo
```

Depois, abra http://localhost:4000 para ver o painel com dados de exemplo, e http://localhost:4000/demo para uma loja de teste em que cada botão causa um erro de verdade.

Para uso real:

```bash
ADMIN_TOKEN=um-segredo ALERT_WEBHOOK=https://discord.com/api/webhooks/... npm start
```

E no site que vai ser monitorado:

```html
<script src="https://SEU-MONITOR/sdk.js"></script>
<script>
  Monitor.init({ endpoint: "https://SEU-MONITOR/api/CHAVE-DO-PROJETO/events", release: "1.0.0" });
</script>
```

O SDK também está pronto para o npm em [`sdk-npm/`](sdk-npm), como **monitor-de-erros-sdk**, com tipos para TypeScript: `import { init } from "monitor-de-erros-sdk"`.

| Variável | Para que serve |
|---|---|
| `ADMIN_TOKEN` | Senha do painel. Sem ela, o painel fica aberto |
| `PER_MINUTE` | Quantos erros por minuto cada projeto pode enviar (padrão: 120) |
| `TRUST_PROXY` | Use `1` só atrás de um proxy seu (nginx, Cloudflare). Aí o limite por IP lê o `X-Forwarded-For`; sem isso, o cabeçalho é ignorado para ninguém furar o limite |
| `PROJETOS` | Projetos criados ao iniciar, com chave fixa: `Nome\|https://origem\|chave`, separados por `;` |
| `ALERT_WEBHOOK` | Endereço do webhook para os avisos |
| `ALERT_SECRET` | Opcional. Assina cada aviso, para quem recebe conferir que ele veio mesmo deste monitor |
| `PUBLIC_URL` | Endereço público, usado nos links dos avisos |
| `DB_PATH` | Arquivo do banco (padrão: `monitor.db`) |
| `SALT` | Sal do hash dos usuários. Defina um fixo para a contagem de pessoas sobreviver a reinícios |

## Segurança

O [modelo de ameaças](docs/ameacas.md) lista o que pode ser atacado, o que responde e o que continua em aberto.

- **Acessos ao painel:** o botão "Acessos" mostra quem entrou e quem errou o token, com navegador, hora e só o começo do IP. Dez tokens errados bloqueiam o endereço por 15 minutos e mandam um aviso ao webhook.
- **Avisos assinados:** com `ALERT_SECRET`, cada aviso leva `X-Monitor-Timestamp` e `X-Monitor-Signature`, o HMAC-SHA256 de `hora.corpo`. Quem recebe usa `conferir`, de [`src/assinatura.ts`](src/assinatura.ts), sobre o corpo cru. Avisos com mais de 5 minutos são recusados. O Discord ignora esses cabeçalhos; eles servem para um servidor seu.

## Ataque a uma cópia

Uma vez por semana, um [fluxo](.github/workflows/ataque.yml) liga uma cópia com dados inventados e a ataca com pedidos aleatórios (Schemathesis) e com o OWASP ZAP. O que está no ar nunca é o alvo. Para repetir: `./seguranca/atacar.sh`.

## Versão para a AWS

A pasta [`aws/`](aws/README.md) tem uma versão sem servidor fixo, que não esquece os erros quando reinicia. Os eventos passam por uma fila e ficam no DynamoDB. O agrupamento, a limpeza de dados pessoais, o painel e o SDK são os mesmos. Ela foi publicada na minha conta em 25/12/2026 e recebe os erros de todos os meus sites ([telas](aws/README.md#no-ar)).

## Quanto aguenta

`npm run carga` liga o servidor, manda erros por várias conexões ao mesmo tempo e confere se o painel contou todos. Roda a cada mudança e falha se um se perder. Numa máquina de 2 núcleos, com 50 conexões:

| Medida | Valor |
|---|---|
| Erros por segundo | 2.671 |
| Metade respondeu em até | 18 ms |
| 99% em até | 36 ms |
| Perdidos, de 26.751 | 0 |

A primeira medição deu 1.346 por segundo. O servidor preparava as mesmas consultas a cada erro; guardar as consultas prontas e deixar o banco juntar as gravações no disco dobrou o número. O custo: se a energia cair, os últimos instantes podem se perder, sem corromper o banco.

## Contas no painel

Com `ADMIN_TOKEN`, o painel começa com um segredo só. Para cada pessoa ter a própria conta, com senha e código do celular:

```bash
MONITOR=https://seu-monitor TOKEN=token-do-painel node scripts/pessoa.mjs criar "Ana" admin    # ou leitura
MONITOR=https://seu-monitor TOKEN=token-do-painel node scripts/pessoa.mjs tirar "Ana"          # vale na hora
```

Depois da primeira conta, o token sozinho não lê mais nada: só cria e tira pessoas. Quem tem *leitura* vê tudo e não muda nada. A sessão dura 12 horas e o mesmo código não serve duas vezes.

## Limites

- O bloqueio por tentativas vive na memória e recomeça quando o servidor reinicia. Atrás de um proxy que não limpa o `X-Forwarded-For`, dá para trocar de endereço e escapar dele, então a proteção principal é um `ADMIN_TOKEN` longo e sorteado.

- O *source map* precisa chegar antes do erro: eventos já gravados não são traduzidos de novo.
- O SQLite do Node ainda é experimental (Node 22.13 ou mais novo).

## Estrutura

```
sdk/monitor.js   biblioteca que vai no site (sem dependências)
src/stack.ts     leitura de stack trace dos navegadores
src/fingerprint.ts  impressão digital e agrupamento
src/scrub.ts     remoção de dados pessoais
src/store.ts     banco, regressões e picos
src/acessos.ts   registro de acessos e bloqueio por tentativas
src/assinatura.ts  assinatura dos avisos
src/server.ts    API, ingestão e painel
public/          painel e loja de demonstração
aws/             versão com Lambda, SQS e DynamoDB
tests/           testes
```

## Análise dos dados

Os erros entram no meu [armazém de dados](https://github.com/anac-borba/armazem-de-dados), que guarda o histórico que o Monitor apaga e mostra se cada versão melhorou ou piorou.

Por enquanto ele usa um cenário simulado, que roda o código deste projeto.

## Licença

MIT. Veja [LICENSE](LICENSE).

Quer contribuir? Veja o [CONTRIBUTING.md](CONTRIBUTING.md).
