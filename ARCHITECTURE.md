# Arquitetura

O diagrama completo está em [docs/architecture.png](docs/architecture.png) (com fonte editável em [docs/architecture.svg](docs/architecture.svg)).

## API

| Método | Rota                | Acesso  | Função                                                    |
| ------ | ------------------- | ------- | --------------------------------------------------------- |
| `GET`  | `/products`         | Público | Lista o catálogo do DynamoDB.                             |
| `POST` | `/orders`           | Cognito | Valida itens e preços, grava o pedido e publica o evento. |
| `GET`  | `/orders/{orderId}` | Cognito | Retorna o pedido somente ao usuário proprietário.         |

## Processamento do pedido

O pedido começa em `RECEIVED`. A Lambda consumidora da fila atualiza seu status para `CONFIRMED` e, em paralelo, tenta enviar os e-mails de recebimento e confirmação pelo SES. O status não depende do resultado dos e-mails. Cada envio é registrado no pedido e mensagens com falha podem ser tentadas novamente pela SQS.

O site é publicado em um bucket S3 privado e servido pelo CloudFront. O CDK provisiona os recursos; a verificação da identidade remetente no SES e a confirmação da assinatura SNS de alertas são etapas manuais após a implantação.
