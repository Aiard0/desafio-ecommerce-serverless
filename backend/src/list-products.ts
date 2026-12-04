import { DynamoDBDocumentClient, ScanCommand } from "@aws-sdk/lib-dynamodb";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import type { APIGatewayProxyHandler } from "aws-lambda";
import { response } from "./http";

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));

type Dependencies = {
  db: DynamoDBDocumentClient;
  tableName: string;
};

export function createHandler({ db, tableName }: Dependencies): APIGatewayProxyHandler {
  return async () => {
    const result = await db.send(new ScanCommand({ TableName: tableName }));
    const items = (result.Items ?? []).sort((a, b) => String(a.name).localeCompare(String(b.name)));
    return response(200, { products: items });
  };
}

export const handler = createHandler({
  db,
  tableName: process.env.PRODUCTS_TABLE!,
});
