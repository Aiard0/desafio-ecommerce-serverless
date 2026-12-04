# Commerce Serverless AWS

Loja demonstrativa construída com HTML, CSS e JavaScript, Cognito, API Gateway, Lambda, DynamoDB, SNS, SQS, SES, S3, CloudFront e AWS CDK.

## Como o fluxo funciona

1. CloudFront entrega os arquivos estáticos armazenados no bucket S3 privado.
2. O cliente cria uma conta ou entra pelo Cognito. O Cognito envia um código de verificação por e-mail.
3. O site consulta `GET /products` no API Gateway. Uma Lambda lê o catálogo no DynamoDB.
4. Para criar um pedido, o site envia o token do Cognito para `POST /orders`. A Lambda valida o usuário, busca os preços no catálogo, grava o pedido e publica `OrderCreated` no SNS.
5. O SNS entrega o evento para a fila SQS. A Lambda consumidora atualiza o pedido e envia os e-mails de recebimento e processamento pelo SES.
6. O cliente consulta `GET /orders/{orderId}`. A API só retorna o pedido ao usuário que o criou.

O CDK descreve e provisiona todos os recursos. A fila não tem DLQ nesta versão: mensagens com falha são tentadas novamente e podem permanecer até expirar. Erros ficam nos logs do CloudWatch.

## Pré-requisitos

- Node.js 24 ou superior e npm.
- AWS CLI configurado com credenciais autorizadas para criar os recursos do stack.
- AWS CDK bootstrap concluído uma vez na conta e região escolhidas.
- Um endereço remetente verificado no Amazon SES. No modo sandbox, cada destinatário de teste também precisa estar verificado.

## Instalação e implantação

```bash
npm install
npm run build
npx cdk bootstrap aws://ACCOUNT_ID/REGION
npm run build:frontend
npx cdk deploy --parameters CommerceStack:VerifiedSenderEmail=remetente-verificado@exemplo.com
```

O deploy cria o orçamento mensal da conta inteira, com alertas de custo real nos limites de US$ 10, US$ 15 e US$ 19,50 enviados para `abdonwmq@gmail.com`. Os alertas notificam, mas não interrompem serviços nem bloqueiam cobranças.

Também é criada uma assinatura de e-mail SNS para alertas operacionais da fila; confirme a assinatura no e-mail que a AWS enviar. Um alarme avisa se uma mensagem ficar mais de cinco minutos aguardando processamento.

Ao final, anote `StorefrontUrl`, `ApiUrl` e `ProductsTableName` exibidos pelo CDK. Cadastre os produtos de demonstração:

```bash
npm run seed:products -- NOME_DA_TABELA
```

Abra `StorefrontUrl`, crie uma conta e confirme o código recebido. O fluxo SES para pedidos envia para o endereço verificado da conta. Para enviar para clientes arbitrários, verifique um domínio remetente e solicite ao SES acesso de produção.

## Desenvolvimento

```bash
npm run build
npm run build:frontend
npx cdk synth
npx cdk diff
```

## Limpeza

Quando terminar a demonstração, exclua os recursos do stack para evitar custos residuais:

```bash
npx cdk destroy
```

O bucket, a distribuição, as tabelas, a fila, o user pool e o orçamento são removidos com o stack. A propagação da exclusão da distribuição CloudFront pode levar alguns minutos.

## Escopo da demonstração

- O checkout cria pedidos demonstrativos, sem pagamento real nem controle de estoque.
- O catálogo inicial é inserido pelo script de seed.
- O seed contém dez modelos reais de CPUs e placas-mãe, com links de imagem e páginas de referência dos fabricantes/lojas; os valores em reais são ilustrativos.
- Cognito protege criação e consulta dos pedidos; a leitura do catálogo é pública.
- Preços são armazenados em centavos e calculados no backend.
- O orçamento cobre todos os custos da conta AWS, inclusive recursos que não pertencem a este projeto.
