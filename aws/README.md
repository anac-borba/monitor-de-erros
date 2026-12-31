# Monitor de erros na AWS

A mesma API, o mesmo painel e o mesmo SDK, sem servidor fixo.

```mermaid
flowchart LR
  site["Site com o SDK"] --> api["API Gateway"]
  api --> receber["Lambda receber<br/>limpa os dados pessoais"]
  receber --> fila["SQS<br/>em ordem por problema"]
  fila --> processar["Lambda processar<br/>agrupa e avisa"]
  fila -- "falhou 5 vezes" --> falhas["Fila de falhas"]
  processar --> db[("DynamoDB")]
  processar --> discord["Discord"]
  api --> painel["Lambda painel"] --> db
  falhas --> alarme["Alarme por e-mail"]
```

## No ar

Publicada em 25/12/2026, na região de Ohio, com 22 recursos criados pelo `template.yaml`. Recebe os erros dos treze sites de [`projetos.ts`](src/projetos.ts). Um erro de teste passou pelo caminho inteiro e chegou ao painel com o e-mail já apagado:

![Painel com um erro de teste; o endereço de e-mail aparece como [e-mail]](../docs/aws/painel.png)

<details>
<summary>Telas do console da AWS</summary>

O número da conta e os endereços estão cobertos.

![As três funções no Lambda](../docs/aws/lambda.png)
![A tabela ativa no DynamoDB](../docs/aws/dynamodb.png)
![Alarmes, tópico de avisos e API](../docs/aws/recursos-1.png)
![Filas, função do painel e função que processa](../docs/aws/recursos-2.png)
![Permissões, registros e tabela](../docs/aws/recursos-3.png)

</details>

## Decisões

| Decisão | Motivo | Custo |
|---|---|---|
| Fila entre receber e gravar | Um pico não derruba o banco, e uma falha é tentada de novo | O erro leva alguns instantes para aparecer no painel |
| Dados pessoais apagados antes da fila | Nada sensível fica guardado, nem de passagem | A função que recebe faz mais trabalho |
| Fila FIFO, com um grupo por problema | Eventos do mesmo erro são processados em ordem, então a contagem e a regressão não se atropelam | Muitos eventos do mesmo erro são processados um lote por vez |
| Gravação em transação, com o id da mensagem | O SQS pode entregar a mesma mensagem duas vezes; ela conta uma vez só | Cada evento custa mais escritas |
| Uma tabela só no DynamoDB | Cada tela do painel lê com poucas consultas | O desenho das chaves precisa ser pensado antes |
| 100 vagas de evento por problema, reaproveitadas | O banco não cresce sem limite, e nada precisa ser apagado à parte | Só os 100 últimos eventos têm detalhes |
| Segredos no Parameter Store | Não ficam no código nem no modelo da AWS | Uma leitura a mais quando a função acorda |

### Chaves da tabela

| Item | `pk` | `sk` |
|---|---|---|
| Problema | `I#problema` | `META` |
| Evento | `I#problema` | `E#vaga` |
| Pessoa afetada | `I#problema` | `U#hash` |
| Ocorrências por hora | `H#projeto` | `hora#problema` |
| Mensagem já processada | `M#mensagem` | `M` |
| Projeto criado no painel | `PROJETOS` | chave |
| O que o vigia viu na última vez, e os últimos 90 dias | `VIGIA` | `ESTADO` |
| Velocidade de um dia, em faixas | `V#projeto` | dia |

O índice `por-situacao` lista os problemas de um projeto por situação, do mais recente ao mais antigo.

## Código original

O erro chega apontando para o código comprimido, como `app.js:1:48211`. Antes de gravar, `processar` baixa o mapa que o próprio site publica (`app.js.map`) e troca o ponto pelo arquivo, a linha e o trecho originais. Se não houver mapa, mostra o trecho do arquivo como ele está no ar.

- Só baixa do endereço do próprio projeto, sem seguir redirecionamento, até 6 MB e 4 segundos. Se falhar, o erro é gravado como veio.
- Os erros continuam agrupados pelo código comprimido. O mesmo erro pode abrir de novo depois de uma publicação.
- Quem está com uma versão antiga guardada no navegador pode ver o trecho errado, porque o mapa no ar é sempre o da última publicação.

## Situação e velocidade

A página [`/situacao`](https://81a0hhino9.execute-api.us-east-2.amazonaws.com/situacao) é aberta. Mostra se cada site está no ar, os últimos 90 dias e a velocidade de quem visitou.

O SDK mede LCP, CLS, INP e TTFB quando recebe `speed: true`, e envia só os números, uma vez por visita. Cada número soma um numa faixa do dia. Assim dá para calcular o percentil sem guardar visita nenhuma, com erro de até 9%. O Corpora e o Dozy não medem velocidade: eles só enviam o erro técnico.

Se a AWS inteira cair, a página cai junto.

## Vigia

O SDK só avisa de erros em páginas que abriram. Uma quarta função, `vigia`, roda de hora em hora e cobre o resto:

- **Sites:** abre cada endereço de [`vigiados.ts`](src/vigiados.ts). Só conta como fora do ar depois de três falhas seguidas.
- **GitHub:** lê o selo público de cada fluxo no ramo principal, sem chave de acesso.

Ela avisa no Discord quando algo quebra e quando volta, uma vez cada. Se o GitHub não responder, nada muda. O que quebra e volta dentro da mesma hora não gera aviso, de propósito.

Toda segunda, às 9h de Brasília, ela manda um resumo da semana: quantos erros, quais são novos, o tempo que cada site ficou no ar e quais páginas ficaram mais lentas. Para ver um agora, use `{"resumo":true}` no comando abaixo.

Para ver a mensagem chegar sem esperar um problema:

```bash
aws lambda invoke --function-name monitor-de-erros-vigia --cli-read-timeout 160 \
  --cli-binary-format raw-in-base64-out --payload '{"teste":true}' /tmp/vigia.json && cat /tmp/vigia.json
```

## Backup

A tabela tem recuperação para qualquer segundo dos últimos 35 dias e proteção contra ser apagada. A cobrança é pelo tamanho da tabela, na faixa de US$ 0,20 por GB ao mês, e hoje ela tem poucos MB.

Backup que nunca foi restaurado é só uma esperança. [`testar-backup.sh`](testar-backup.sh) restaura numa tabela separada, compara a quantidade de erros, mostra quanto tempo levou e apaga a cópia:

```bash
./aws/testar-backup.sh
```

## Dados para o Armazém

A função `exportar` devolve contagens e datas dos erros de cada site para o [Armazém de Dados](https://github.com/anac-borba/armazem-de-dados). A mensagem, o endereço e o código do erro não saem, e um tipo de erro fora do padrão vira "Outro". Ela não tem endereço na internet: só o fluxo do Armazém, no ramo principal, assume o papel `monitor-de-erros-ler`, que só pode chamar essa função. Nenhuma chave fica guardada no GitHub.

## Publicar

No CloudShell da AWS, na região do seu projeto:

```bash
git clone --depth 1 https://github.com/anac-borba/monitor-de-erros.git
cd monitor-de-erros
npm ci
npm run aws:montar

aws ssm put-parameter --type SecureString --name /monitor-de-erros/sal --value "$(openssl rand -hex 16)"
aws ssm put-parameter --type SecureString --name /monitor-de-erros/token --value "$(openssl rand -hex 24)"

cd aws
sam deploy --stack-name monitor-de-erros --resolve-s3 --capabilities CAPABILITY_IAM \
  --parameter-overrides Email=SEU@EMAIL 'Projetos=Teste|https://anac-borba.github.io|teste-na-aws'
```

Opcionais, também no Parameter Store: `/monitor-de-erros/webhook` (Discord ou Slack) e `/monitor-de-erros/segredo-avisos` (assinatura dos avisos).

### Com Terraform

[`terraform/`](terraform/main.tf) cria os mesmos recursos, para quem prefere:

```bash
npm ci && npm run aws:montar
cd aws/terraform && terraform init && terraform apply -var email=SEU@EMAIL
```

O CI faz o plano numa AWS simulada e falha se ele tiver função, prazo, permissão, alarme ou limite diferente do SAM ([`igual.py`](terraform/igual.py)). Escolha um dos dois: usar ambos na mesma conta dá conflito de nomes.

### Atualizar pelo GitHub, sem guardar chave da AWS

`github.yaml` cria um papel que só o ambiente `aws` deste repositório pode assumir, e que só troca o código das funções:

```bash
aws cloudformation deploy --stack-name monitor-de-erros-github --template-file github.yaml --capabilities CAPABILITY_NAMED_IAM
```

Copie a saída `Papel` para a variável `AWS_PAPEL` do repositório, coloque a região em `AWS_REGIAO` e rode o workflow **Publicar na AWS**. No fim, [`conferir.mjs`](conferir.mjs) testa se a API no ar aceita cada site da lista. Mudanças no `template.yaml` ou no `github.yaml` são publicadas no CloudShell com `./aws/publicar.sh`, que mantém os parâmetros anteriores.

## Testes

```bash
pip install 'moto[server,dynamodb,sqs,ssm]'
npm run aws:testar
```

Dezoito testes percorrem o caminho inteiro contra uma AWS simulada: envio, fila, agrupamento, código original, mensagem repetida, regressão, pico, limites, velocidade, painel, vigia, situação, exportação, contas, resumo e avisos que falharam.

## Limites

- O código original só aparece quando o site publica o *source map* ao lado do arquivo.
- O limite de envios por projeto vale por cópia da função. Quem segura um pico grande é o limite do API Gateway, de 20 pedidos por segundo.
- O pico é contado em janelas fixas de 5 minutos.
- Um aviso que não chegou ao Discord é reenviado de hora em hora por dois dias. Se a função cair logo depois de enviar, ele pode chegar duas vezes.
- Ao apagar a stack, a tabela fica, para não perder dados por engano.
