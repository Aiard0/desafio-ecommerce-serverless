import type { APIGatewayProxyResult } from "aws-lambda";

export const response = (statusCode: number, body: unknown): APIGatewayProxyResult => ({
  statusCode,
  headers: {
    "content-type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": process.env.STORE_ORIGIN ?? "*",
    "Access-Control-Allow-Headers": "Content-Type,Authorization",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    Vary: "Origin",
  },
  body: JSON.stringify(body),
});

export const errorResponse = (statusCode: number, message: string): APIGatewayProxyResult =>
  response(statusCode, { message });
