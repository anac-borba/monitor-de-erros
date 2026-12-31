# Mudanças

Todas as versões do projeto, da mais nova para a mais antiga.

## Próxima versão

- **Segurança:** contas no painel com senha e código do celular, para administrar ou só ver. Depois da primeira, o token sozinho não lê mais nada.
- Resumo semanal no Discord, toda segunda às 9h: erros novos, sites fora do ar e páginas que ficaram mais lentas.
- **Correção na AWS:** um aviso não se perde mais se o Discord estiver fora do ar ou a função cair. Ele é gravado junto com o erro e reenviado.
- O servidor aguenta o dobro de erros por segundo, com um teste de carga que confere se algum se perdeu.
- A infraestrutura da AWS também em Terraform, comparada com o SAM a cada mudança.
- **Privacidade:** o SDK não envia mais o que vem depois do `#` no endereço da página, onde alguns sites guardam o que a pessoa escreveu.
- **Correção:** um item nulo no rastro de cliques fazia o servidor responder 500 e perder o erro inteiro.
- **Correção:** quem identificava as pessoas por um objeto (`user: { id: 1 }`) via todas contadas como a mesma.
- Versão para a AWS, com API Gateway, SQS, Lambda e DynamoDB, em [`aws/`](aws/README.md). Usa o mesmo agrupamento e a mesma limpeza de dados pessoais.
- **Segurança:** registro de acessos ao painel, bloqueio de 15 minutos depois de 10 tokens errados, com aviso no webhook, e avisos assinados com HMAC (`ALERT_SECRET`).
- **Privacidade:** o rastro de cliques não leva mais o que a pessoa digitou num campo.
- Vigia na AWS: de hora em hora, confere se os sites abrem e se algum fluxo do GitHub falhou, e avisa quando quebra e quando volta.
- Todos os sites passam a enviar para a AWS, e a lista deles fica em `aws/src/projetos.ts`.
- Backup contínuo do banco na AWS, com um teste de restauração, e proteção contra apagar a tabela.
- Exportação de contagens para o Armazém de Dados, sem o texto dos erros e sem chave guardada.
- Modo privado no SDK (`private: true`), para sites que prometem não mandar nada do que a pessoa faz: sem cliques, sem identificação e sem os trechos entre aspas da mensagem.
- Dez projetos novos ligados ao monitor, além do portfólio.
- **Segurança:** um endereço malformado (`GET //`) derrubava o servidor inteiro. Agora recebe 404, e um teste manda oito variações.
- **Segurança:** uma mensagem de erro com `@everyone` não marca mais ninguém no Discord, e o painel só executa os próprios scripts (Content-Security-Policy por hash).
- *Source maps*: o erro em código minificado mostra arquivo, função, linha e trecho originais. `scripts/enviar-mapas.mjs` envia a pasta do build.
- Botão "Novo projeto" no painel, com o código pronto para colar no site.
- O alerta de pico e a contagem de pessoas continuam certos depois de reiniciar o servidor.
- Problemas sem ocorrência há 90 dias são apagados (`RETENTION_DAYS` muda o prazo, 0 desliga).
- A busca trata `%` e `_` como texto, e a API de projetos explica o que está errado em vez de responder 500.
- Acessibilidade: a página passa no axe (WCAG 2.1 AA) no celular e no computador, no claro e no escuro, e o CI barra qualquer problema novo.
- Laranja mais escuro no painel e na loja de teste, para o texto ficar legível.

## 1.0.0 — 22/12/2026

Primeira versão estável.

- SDK que captura erros e o que a pessoa fez antes no navegador.
- Leitura de stack trace do Chrome, do Firefox e do Safari, e agrupamento por causa entre builds.
- Remoção de dados pessoais (e-mail, CPF) antes de gravar.
- Alertas de erros novos, regressões e picos; painel com autenticação.
- Cobertura de 96%.
