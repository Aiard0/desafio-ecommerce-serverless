import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand } from "@aws-sdk/lib-dynamodb";
import type { APIGatewayProxyHandler } from "aws-lambda";
import { errorResponse, response } from "./http";

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));

type Dependencies = {
  db: DynamoDBDocumentClient;
  tableName: string;
};

export function createHandler({ db, tableName }: Dependencies): APIGatewayProxyHandler {
  return async (event) => {
    const customerSub = event.requestContext.authorizer?.claims?.sub;
    const orderId = event.pathParameters?.orderId;
    if (!customerSub) return errorResponse(401, "Faça login para consultar pedidos.");
    if (!orderId) return errorResponse(400, "Informe o identificador do pedido.");

    const result = await db.send(new GetCommand({ TableName: tableName, Key: { orderId } }));
    if (!result.Item || result.Item.customerSub !== customerSub) {
      return errorResponse(404, "Pedido não encontrado.");
    }
    return response(200, { order: result.Item });
  };
}

export const handler = createHandler({
  db,
  tableName: process.env.ORDERS_TABLE!,
});
