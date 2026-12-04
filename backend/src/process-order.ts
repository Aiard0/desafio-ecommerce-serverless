import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { SESClient, SendEmailCommand } from "@aws-sdk/client-ses";
import type { SQSHandler } from "aws-lambda";

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const ses = new SESClient({});

type Dependencies = {
  db: DynamoDBDocumentClient;
  ses: SESClient;
  tableName: string;
  sender: string;
  now?: () => string;
};

export function createHandler({
  db,
  ses,
  tableName,
  sender,
  now = () => new Date().toISOString(),
}: Dependencies): SQSHandler {
  return async (event) => {
    const failures: { itemIdentifier: string }[] = [];
    for (const record of event.Records) {
      try {
        const message = JSON.parse(record.body) as { orderId: string };
        const result = await db.send(
          new GetCommand({ TableName: tableName, Key: { orderId: message.orderId } }),
        );
        if (!result.Item) throw new Error(`Pedido ${message.orderId} não encontrado.`);
        const order = result.Item;
        const tasks: Promise<unknown>[] = [];

        if (order.status !== "CONFIRMED") {
          tasks.push(
            db.send(
              new UpdateCommand({
                TableName: tableName,
                Key: { orderId: order.orderId },
                UpdateExpression: "SET #status = :status",
                ExpressionAttributeNames: { "#status": "status" },
                ExpressionAttributeValues: { ":status": "CONFIRMED" },
              }),
            ),
          );
        }

        if (!order.receiptSentAt) {
          tasks.push(
            (async () => {
              await ses.send(
                new SendEmailCommand({
                  Source: sender,
                  Destination: { ToAddresses: [order.recipientEmail] },
                  Message: {
                    Subject: { Data: `Recebemos seu pedido ${order.orderId}` },
                    Body: {
                      Text: {
                        Data: `Seu pedido foi recebido. Total: R$ ${(order.totalCents / 100).toFixed(2)}.`,
                      },
                    },
                  },
                }),
              );
              await db.send(
                new UpdateCommand({
                  TableName: tableName,
                  Key: { orderId: order.orderId },
                  UpdateExpression: "SET receiptSentAt = :sentAt",
                  ExpressionAttributeValues: { ":sentAt": now() },
                }),
              );
            })(),
          );
        }

        if (!order.confirmationSentAt) {
          tasks.push(
            (async () => {
              await ses.send(
                new SendEmailCommand({
                  Source: sender,
                  Destination: { ToAddresses: [order.recipientEmail] },
                  Message: {
                    Subject: { Data: `Pedido ${order.orderId} processado` },
                    Body: {
                      Text: {
                        Data: "Seu pedido foi processado com sucesso. Obrigado pela compra!",
                      },
                    },
                  },
                }),
              );
              await db.send(
                new UpdateCommand({
                  TableName: tableName,
                  Key: { orderId: order.orderId },
                  UpdateExpression: "SET confirmationSentAt = :sentAt",
                  ExpressionAttributeValues: { ":sentAt": now() },
                }),
              );
            })(),
          );
        }

        const outcomes = await Promise.allSettled(tasks);
        const errors = outcomes
          .filter((outcome) => outcome.status === "rejected")
          .map((outcome) => outcome.reason);
        if (errors.length > 0) {
          throw new AggregateError(errors, "Falha ao atualizar o pedido ou enviar notificações.");
        }
      } catch (error) {
        console.error("Falha ao processar mensagem de pedido", {
          messageId: record.messageId,
          error,
        });
        failures.push({ itemIdentifier: record.messageId });
      }
    }

    return { batchItemFailures: failures };
  };
}

export const handler = createHandler({
  db,
  ses,
  tableName: process.env.ORDERS_TABLE!,
  sender: process.env.SES_SENDER_EMAIL!,
});
