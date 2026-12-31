# Modelo de ameaças do Monitor de Erros

O que pode dar errado, quem faria isso e o que responde. Vale para a versão da AWS, que recebe os erros dos meus sites. As letras seguem o STRIDE: **S** se passar por outro, **T** alterar, **R** negar o que fez, **I** vazar, **D** derrubar, **E** ganhar permissão.

## O que está em jogo

| O quê | Onde fica | Se der errado |
|---|---|---|
| Erros guardados | DynamoDB | Uma mensagem pode ter algo particular que escapou da limpeza |
| Token do painel | Parameter Store, como segredo | Ler tudo e marcar erros como resolvidos |
| Endereço do Discord | Parameter Store, como segredo | Mandar avisos falsos |
| Chave de cada site | Pública, no código da página | Só permite enviar erros. Não é segredo |

## Por onde se entra

```mermaid
flowchart LR
  site["Site no navegador"] -->|"aberto a qualquer um"| receber
  painel["Painel"] -->|"token"| api["painel"]
  gh["GitHub do Armazém"] -->|"credencial temporária"| exportar
  receber --> fila["Fila"] --> gravar --> db[("DynamoDB")]
  api --> db
  exportar --> db
  gravar --> discord["Discord"]
```

## Ameaças

| | Ameaça | O que responde | Onde é testado |
|---|---|---|---|
| S | Mandar erros falsos com a chave de um site | Não dá para impedir, porque a chave é pública. O limite por endereço e por projeto segura o volume, e erros iguais viram um só | `fluxo.test.mjs` |
| S | Adivinhar o token do painel | Bloqueio de 15 minutos depois de várias tentativas, aviso no Discord e comparação em tempo constante | `fluxo.test.mjs` |
| T | Um erro com HTML virar código no painel | Política de conteúdo que só aceita os scripts da própria página | `robustez.test.ts` |
| T | Repetir a mesma mensagem da fila | Cada evento tem um código, e o repetido não conta de novo | `fluxo.test.mjs` |
| R | Entrar no painel e não deixar rastro | Registro de cada entrada, recusa e bloqueio | `acessos.test.ts` |
| I | Dado pessoal dentro da mensagem | No modo privado, o navegador já corta o que está entre aspas. O servidor limpa e-mail, CPF, cartão e tokens | `core.test.ts`, `sdk.test.ts` |
| I | A exportação para o Armazém levar texto | Ela só devolve contagens e datas, e um tipo de erro fora do padrão vira "Outro" | `fluxo.test.mjs` |
| E | Fazer o servidor abrir um endereço interno pelo caminho de um erro | O código original só é baixado do endereço cadastrado no projeto, sem usuário no endereço e sem redirecionamento | `fluxo.test.mjs` |
| I | A página aberta mostrar mais do que devia | Ela só leva nome, endereço, disponibilidade e velocidade somada, com 20 visitas ou mais | `fluxo.test.mjs` |
| D | Enviar milhões de erros para gerar custo | Limite de 20 pedidos por segundo na entrada, corpo de no máximo 64 KB e no máximo 100 eventos por erro | `fluxo.test.mjs` |
| D | Apagar o banco por engano | Proteção contra apagar e volta a qualquer segundo dos últimos 35 dias | `testar-backup.sh` |
| E | Um fluxo do GitHub fazer mais do que devia | Um papel só troca o código das funções, e o outro só chama a exportação. Os dois valem para um repositório e um ramo | `github.yaml` |

## O que continua em aberto

- **Erros falsos.** Alguém pode encher um projeto de lixo dentro do limite. O estrago é uma lista poluída.
- **Velocidade falsa.** A chave é pública, então alguém pode enviar números inventados e estragar a média de um site.
- **Token do painel.** Sem nenhuma conta criada, um segredo só abre tudo. Depois da primeira, ele cria e tira pessoas, mas não lê.
- **Limpeza por padrões.** Um nome próprio fora de aspas, num site sem o modo privado, passa.
- **O limite vale por cópia da função.** Com várias cópias ligadas, passa mais do que o número configurado, até o teto da entrada.

Revisado em dezembro de 2026.
