import { randomUUID } from "node:crypto";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, BatchGetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import { SNSClient, PublishCommand } from "@aws-sdk/client-sns";
import type { APIGatewayProxyHandler } from "aws-lambda";
import { errorResponse, response } from "./http";

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const sns = new SNSClient({});

type CartItem = { productId: string; quantity: number };
type Dependencies = {
  db: DynamoDBDocumentClient;
  sns: SNSClient;
  productsTable: string;
  ordersTable: string;
  topicArn: string;
  createOrderId?: () => string;
  now?: () => string;
};

export function createHandler({
  db,
  sns,
  productsTable,
  ordersTable,
  topicArn,
  createOrderId = randomUUID,
  now = () => new Date().toISOString(),
}: Dependencies): APIGatewayProxyHandler {
  return async (event) => {
    const customerSub = event.requestContext.authorizer?.claims?.sub;
    const customerEmail = event.requestContext.authorizer?.claims?.email;
    if (!customerSub || !customerEmail) {
      return errorResponse(401, "Faça login para criar um pedido.");
    }

    let body: { items?: CartItem[] };
    try {
      body = JSON.parse(event.body ?? "{}");
    } catch {
      return errorResponse(400, "O corpo da solicitação precisa ser JSON válido.");
    }
    if (!Array.isArray(body.items) || body.items.length === 0 || body.items.length > 20) {
      return errorResponse(400, "Informe entre 1 e 20 produtos.");
    }
    if (
      body.items.some(
        (item) =>
          !item.productId ||
          !Number.isInteger(item.quantity) ||
          item.quantity < 1 ||
          item.quantity > 20,
      )
    ) {
      return errorResponse(
        400,
        "Cada produto precisa ter um identificador e quantidade entre 1 e 20.",
      );
    }

    const quantities = new Map<string, number>();
    for (const item of body.items) {
      quantities.set(item.productId, (quantities.get(item.productId) ?? 0) + item.quantity);
    }
    if ([...quantities.values()].some((quantity) => quantity > 20)) {
      return errorResponse(400, "A quantidade máxima por produto é 20.");
    }
    const productIds = [...quantities.keys()];
    const productsResult = await db.send(
      new BatchGetCommand({
        RequestItems: { [productsTable]: { Keys: productIds.map((productId) => ({ productId })) } },
      }),
    );
    const catalog = productsResult.Responses?.[productsTable] ?? [];
    if (catalog.length !== productIds.length) {
      return errorResponse(400, "Um ou mais produtos não existem mais.");
    }

    const byId = new Map(catalog.map((product) => [String(product.productId), product]));
    const items = productIds.map((productId) => {
      const product = byId.get(productId)!;
      const quantity = quantities.get(productId)!;
      return {
        productId,
        name: String(product.name),
        unitPriceCents: Number(product.priceCents),
        quantity,
      };
    });
    if (
      items.some((item) => !Number.isSafeInteger(item.unitPriceCents) || item.unitPriceCents < 0)
    ) {
      return errorResponse(500, "O catálogo contém um produto com preço inválido.");
    }
    const totalCents = items.reduce((sum, item) => sum + item.unitPriceCents * item.quantity, 0);
    const orderId = createOrderId();
    const createdAt = now();
    const order = {
      orderId,
      customerSub,
      recipientEmail: customerEmail,
      items,
      totalCents,
      status: "RECEIVED",
      createdAt,
    };

    await db.send(new PutCommand({ TableName: ordersTable, Item: order }));
    await sns.send(
      new PublishCommand({
        TopicArn: topicArn,
        Message: JSON.stringify({ orderId, customerSub, recipientEmail: customerEmail }),
        MessageAttributes: { eventType: { DataType: "String", StringValue: "OrderCreated" } },
      }),
    );
    return response(201, { orderId, status: order.status, totalCents });
  };
}

export const handler = createHandler({
  db,
  sns,
  productsTable: process.env.PRODUCTS_TABLE!,
  ordersTable: process.env.ORDERS_TABLE!,
  topicArn: process.env.ORDER_EVENTS_TOPIC_ARN!,
});
