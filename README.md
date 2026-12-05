# Commerce Serverless AWS

> **Acesse a loja:** [https://d2vk3xtqxhv3zr.cloudfront.net/](https://d2vk3xtqxhv3zr.cloudfront.net/)

## Sobre o projeto

Este projeto foi desenvolvido como solução para o **Desafio 1 do programa de estágio da Compass UOL**. É uma loja demonstrativa criada para praticar uma arquitetura serverless na AWS, do catálogo ao processamento assíncrono de pedidos.

O checkout é apenas demonstrativo: não processa pagamentos nem controla estoque, e os preços são ilustrativos.

## Arquitetura

![Diagrama da arquitetura Commerce Serverless AWS](docs/architecture.png)

### Serviços utilizados

- **Amazon S3 e Amazon CloudFront** — armazenam e entregam o site estático por HTTPS.
- **Amazon Cognito** — cadastro, login e tokens de autenticação.
- **Amazon API Gateway** — expõe a API do catálogo e dos pedidos.
- **AWS Lambda** — lista produtos, cria e consulta pedidos e processa eventos.
- **Amazon DynamoDB** — persiste catálogo, pedidos e registros das notificações.
- **Amazon SNS e Amazon SQS** — publicam e enfileiram eventos de pedidos para processamento assíncrono.
- **Amazon SES** — envia os e-mails de recebimento e confirmação do pedido.
- **Amazon CloudWatch** — monitora a idade da fila e aciona alertas operacionais via SNS.
- **AWS Budgets** — monitora o custo total da conta (orçamento mensal de **US$ 20**) e alerta em **US$ 10, US$ 15 e US$ 19,50**. O orçamento não limita nem interrompe gastos.
- **AWS CDK** — descreve e provisiona a infraestrutura.

O pedido é confirmado independentemente do envio dos e-mails. As duas notificações são tentadas em paralelo; uma falha de e-mail não desfaz nem bloqueia a confirmação.

## Configuração e deploy

### Requisitos

- Node.js 24 ou superior e npm.
- Credenciais temporárias da AWS com permissão para provisionar os recursos do projeto.
- E-mail remetente verificado no SES na mesma região do stack. Enquanto a conta estiver no sandbox do SES, os destinatários também precisam estar verificados.
- Endereço de e-mail para alertas de custo e operação (a assinatura SNS precisa ser confirmada).

Não é necessário instalar a AWS CLI: o script usa o AWS CDK incluído nas dependências do projeto.

### Instalar e publicar

```bash
npm install
npx playwright install chromium # uma vez, para executar os testes de interface
./deploy.sh
```

Se `.env` ainda não existir, `deploy.sh` cria o arquivo a partir de `.env.example` e solicita os valores não configurados; as credenciais temporárias são solicitadas sem exibição. Configure a região, o remetente SES verificado e o e-mail de alertas. O arquivo `.env` é ignorado pelo Git: nunca o adicione ao repositório.

O script executa os testes, compila o frontend, prepara a região para o CDK, publica o stack e insere os dez produtos de demonstração. As credenciais temporárias precisam estar válidas durante a execução.

## Comandos úteis

```bash
npm test                       # lint, formatação, build e todas as suítes de teste
npm run test:unit              # testes das funções e regras de negócio
npm run test:infra             # testes da infraestrutura CDK
npm run test:e2e               # testes da loja no Chromium
npm run build                  # verifica os tipos TypeScript
npm run build:frontend         # gera frontend/app.js
npx cdk synth                  # sintetiza o template CloudFormation
npx cdk diff                   # mostra diferenças para a AWS
npm run seed:products -- NOME_DA_TABELA
npx cdk destroy                # remove o stack e os dados dos recursos
```

Os testes usam serviços simulados: não implantam recursos nem enviam e-mails reais. Confirme também no e-mail recebido da AWS a assinatura SNS de alertas operacionais. Ao destruir o stack, seus recursos e dados são removidos.
