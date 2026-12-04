const assert = require("node:assert/strict");
const { describe, it } = require("node:test");
const {
  BatchGetCommand,
  GetCommand,
  PutCommand,
  ScanCommand,
  UpdateCommand,
} = require("@aws-sdk/lib-dynamodb");
const { PublishCommand } = require("@aws-sdk/client-sns");
const { SendEmailCommand } = require("@aws-sdk/client-ses");
const { response } = require("../../backend/src/http");

const { createHandler: createListProductsHandler } = require("../../backend/src/list-products");
const { createHandler: createOrderHandler } = require("../../backend/src/create-order");
const { createHandler: createGetOrderHandler } = require("../../backend/src/get-order");
const { createHandler: createProcessOrderHandler } = require("../../backend/src/process-order");

const tableNames = {
  products: "products-test",
  orders: "orders-test",
  topicArn: "arn:aws:sns:us-east-1:123456789012:orders-test",
};

function apiEvent({ body, sub = "customer-1", email = "buyer@example.test", orderId } = {}) {
  return {
    body: body === undefined ? null : JSON.stringify(body),
    pathParameters: orderId ? { orderId } : null,
    requestContext: {
      authorizer: sub ? { claims: { sub, email } } : null,
    },
  };
}

function parseBody(result) {
  return JSON.parse(result.body);
}

describe("HTTP CORS responses", () => {
  it("returns the configured storefront origin and browser request headers", () => {
    const previousOrigin = process.env.STORE_ORIGIN;
    process.env.STORE_ORIGIN = "https://store.example.test";
    try {
      const result = response(200, { ok: true });
      assert.equal(result.headers["Access-Control-Allow-Origin"], "https://store.example.test");
      assert.equal(result.headers["Access-Control-Allow-Headers"], "Content-Type,Authorization");
      assert.equal(result.headers["Access-Control-Allow-Methods"], "GET,POST,OPTIONS");
      assert.equal(result.headers.Vary, "Origin");
    } finally {
      if (previousOrigin === undefined) delete process.env.STORE_ORIGIN;
      else process.env.STORE_ORIGIN = previousOrigin;
    }
  });
});

function createOrderFixture({ products = [], dbBehavior, snsBehavior } = {}) {
  const commands = [];
  const published = [];
  const db = {
    async send(command) {
      commands.push(command);
      if (dbBehavior) return dbBehavior(command);
      if (command instanceof BatchGetCommand) {
        return { Responses: { [tableNames.products]: products } };
      }
      return {};
    },
  };
  const sns = {
    async send(command) {
      published.push(command);
      if (snsBehavior) return snsBehavior(command);
      return {};
    },
  };
  const handler = createOrderHandler({
    db: db,
    sns: sns,
    productsTable: tableNames.products,
    ordersTable: tableNames.orders,
    topicArn: tableNames.topicArn,
    createOrderId: () => "order-fixed-1",
    now: () => "2026-01-01T12:00:00.000Z",
  });
  return { handler, commands, published };
}

describe("GET /products", () => {
  it("scans the catalog and sorts products by name", async () => {
    const db = {
      async send(command) {
        assert.ok(command instanceof ScanCommand);
        assert.equal(command.input.TableName, tableNames.products);
        return { Items: [{ name: "Ryzen" }, { name: "Core" }] };
      },
    };
    const handler = createListProductsHandler({ db, tableName: tableNames.products });

    const result = await handler({});

    assert.equal(result.statusCode, 200);
    assert.deepEqual(
      parseBody(result).products.map(({ name }) => name),
      ["Core", "Ryzen"],
    );
  });

  it("returns an empty list when the table has no items", async () => {
    const handler = createListProductsHandler({
      db: { send: async () => ({}) },
      tableName: tableNames.products,
    });

    assert.deepEqual(parseBody(await handler({})), { products: [] });
  });
});

describe("POST /orders", () => {
  it("uses catalog prices, aggregates duplicate items, saves the order, and publishes an event", async () => {
    const { handler, commands, published } = createOrderFixture({
      products: [{ productId: "cpu-1", name: "Ryzen 7", priceCents: 25000 }],
    });

    const result = await handler(
      apiEvent({
        body: {
          items: [
            { productId: "cpu-1", quantity: 1, priceCents: 1 },
            { productId: "cpu-1", quantity: 2, priceCents: 1 },
          ],
        },
      }),
    );

    assert.equal(result.statusCode, 201);
    assert.deepEqual(parseBody(result), {
      orderId: "order-fixed-1",
      status: "RECEIVED",
      totalCents: 75000,
    });
    const saved = commands.find((command) => command instanceof PutCommand);
    assert.equal(saved.input.TableName, tableNames.orders);
    assert.deepEqual(saved.input.Item.items, [
      {
        productId: "cpu-1",
        name: "Ryzen 7",
        unitPriceCents: 25000,
        quantity: 3,
      },
    ]);
    assert.equal(saved.input.Item.customerSub, "customer-1");
    assert.equal(saved.input.Item.recipientEmail, "buyer@example.test");
    assert.equal(saved.input.Item.createdAt, "2026-01-01T12:00:00.000Z");
    assert.equal(published.length, 1);
    assert.ok(published[0] instanceof PublishCommand);
    assert.equal(published[0].input.TopicArn, tableNames.topicArn);
    assert.deepEqual(JSON.parse(published[0].input.Message), {
      orderId: "order-fixed-1",
      customerSub: "customer-1",
      recipientEmail: "buyer@example.test",
    });
  });

  it("rejects unauthenticated callers before reading AWS resources", async () => {
    const fixture = createOrderFixture();
    const result = await fixture.handler(
      apiEvent({
        sub: null,
        body: { items: [{ productId: "cpu-1", quantity: 1 }] },
      }),
    );

    assert.equal(result.statusCode, 401);
    assert.equal(fixture.commands.length, 0);
    assert.equal(fixture.published.length, 0);
  });

  it("rejects invalid JSON", async () => {
    const fixture = createOrderFixture();
    const result = await fixture.handler({
      ...apiEvent(),
      body: "{invalid",
    });

    assert.equal(result.statusCode, 400);
    assert.match(parseBody(result).message, /JSON válido/);
    assert.equal(fixture.commands.length, 0);
  });

  it("rejects missing, empty, or oversized item lists", async () => {
    const invalidBodies = [
      {},
      { items: [] },
      {
        items: Array.from({ length: 21 }, (_, index) => ({ productId: `p-${index}`, quantity: 1 })),
      },
    ];

    for (const body of invalidBodies) {
      const fixture = createOrderFixture();
      const result = await fixture.handler(apiEvent({ body }));
      assert.equal(result.statusCode, 400);
      assert.equal(fixture.commands.length, 0);
    }
  });

  it("rejects invalid quantities and a repeated product total above the limit", async () => {
    const invalidBodies = [
      { items: [{ productId: "cpu-1", quantity: 0 }] },
      { items: [{ productId: "cpu-1", quantity: 1.5 }] },
      { items: [{ productId: "cpu-1", quantity: 21 }] },
      {
        items: [
          { productId: "cpu-1", quantity: 11 },
          { productId: "cpu-1", quantity: 10 },
        ],
      },
    ];

    for (const body of invalidBodies) {
      const fixture = createOrderFixture();
      const result = await fixture.handler(apiEvent({ body }));
      assert.equal(result.statusCode, 400);
      assert.equal(fixture.commands.length, 0);
    }
  });

  it("rejects products missing from the catalog", async () => {
    const fixture = createOrderFixture({ products: [] });
    const result = await fixture.handler(
      apiEvent({
        body: { items: [{ productId: "removed-product", quantity: 1 }] },
      }),
    );

    assert.equal(result.statusCode, 400);
    assert.match(parseBody(result).message, /não existem mais/);
    assert.equal(
      fixture.commands.some((command) => command instanceof PutCommand),
      false,
    );
    assert.equal(fixture.published.length, 0);
  });

  it("rejects invalid catalog prices without saving or publishing", async () => {
    const fixture = createOrderFixture({
      products: [{ productId: "cpu-1", name: "Ryzen 7", priceCents: -1 }],
    });
    const result = await fixture.handler(
      apiEvent({
        body: { items: [{ productId: "cpu-1", quantity: 1 }] },
      }),
    );

    assert.equal(result.statusCode, 500);
    assert.equal(
      fixture.commands.some((command) => command instanceof PutCommand),
      false,
    );
    assert.equal(fixture.published.length, 0);
  });

  it("does not publish an event if saving the order fails", async () => {
    const fixture = createOrderFixture({
      products: [{ productId: "cpu-1", name: "Ryzen 7", priceCents: 25000 }],
      dbBehavior: (command) => {
        if (command instanceof BatchGetCommand) {
          return {
            Responses: {
              [tableNames.products]: [{ productId: "cpu-1", name: "Ryzen 7", priceCents: 25000 }],
            },
          };
        }
        if (command instanceof PutCommand) throw new Error("DynamoDB unavailable");
        return {};
      },
    });

    await assert.rejects(
      fixture.handler(
        apiEvent({
          body: { items: [{ productId: "cpu-1", quantity: 1 }] },
        }),
      ),
      /DynamoDB unavailable/,
    );
    assert.equal(fixture.published.length, 0);
  });
});

describe("GET /orders/{orderId}", () => {
  it("rejects unauthenticated and missing-id requests", async () => {
    const handler = createGetOrderHandler({
      db: { send: async () => ({}) },
      tableName: tableNames.orders,
    });

    assert.equal((await handler(apiEvent({ sub: null, orderId: "order-1" }))).statusCode, 401);
    assert.equal((await handler(apiEvent({ orderId: null }))).statusCode, 400);
  });

  it("returns an order only to its owner", async () => {
    const order = { orderId: "order-1", customerSub: "customer-1", status: "CONFIRMED" };
    const db = {
      async send(command) {
        assert.ok(command instanceof GetCommand);
        assert.equal(command.input.TableName, tableNames.orders);
        assert.deepEqual(command.input.Key, { orderId: "order-1" });
        return { Item: order };
      },
    };
    const handler = createGetOrderHandler({ db, tableName: tableNames.orders });

    const ownOrder = await handler(apiEvent({ orderId: "order-1" }));
    const otherOrder = await handler(apiEvent({ sub: "customer-2", orderId: "order-1" }));

    assert.equal(ownOrder.statusCode, 200);
    assert.deepEqual(parseBody(ownOrder), { order });
    assert.equal(otherOrder.statusCode, 404);
  });

  it("returns 404 when the order does not exist", async () => {
    const handler = createGetOrderHandler({
      db: { send: async () => ({}) },
      tableName: tableNames.orders,
    });

    assert.equal((await handler(apiEvent({ orderId: "missing" }))).statusCode, 404);
  });
});

describe("SQS order processor", () => {
  function processorFixture({ order, sesFailure } = {}) {
    const updates = [];
    const emails = [];
    const emailAttempts = [];
    const db = {
      async send(command) {
        if (command instanceof GetCommand) {
          return { Item: order };
        }
        if (command instanceof UpdateCommand) {
          updates.push(command.input);
          return {};
        }
        throw new Error(`Unexpected DynamoDB command: ${command.constructor.name}`);
      },
    };
    const ses = {
      async send(command) {
        assert.ok(command instanceof SendEmailCommand);
        emailAttempts.push(command.input);
        const shouldFail =
          typeof sesFailure === "function" ? sesFailure(command.input) : sesFailure;
        if (shouldFail) throw new Error("SES unavailable");
        emails.push(command.input);
        return {};
      },
    };
    const handler = createProcessOrderHandler({
      db,
      ses,
      tableName: tableNames.orders,
      sender: "verified@example.test",
      now: () => "2026-01-01T12:00:00.000Z",
    });
    return { handler, updates, emails, emailAttempts };
  }

  function sqsEvent(...records) {
    return {
      Records: records.map(({ messageId, orderId }) => ({
        messageId,
        body: JSON.stringify({ orderId }),
      })),
    };
  }

  it("updates status and sends receipt and confirmation emails", async () => {
    const fixture = processorFixture({
      order: {
        orderId: "order-1",
        recipientEmail: "buyer@example.test",
        totalCents: 12499,
      },
    });

    const result = await fixture.handler(sqsEvent({ messageId: "message-1", orderId: "order-1" }));

    assert.deepEqual(result, { batchItemFailures: [] });
    assert.deepEqual(
      fixture.updates
        .filter((update) => update.UpdateExpression.includes(":status"))
        .map((update) => update.ExpressionAttributeValues[":status"]),
      ["CONFIRMED"],
    );
    assert.equal(fixture.updates.length, 3);
    assert.equal(fixture.emails.length, 2);
    assert.deepEqual(
      fixture.emails.map((email) => email.Destination.ToAddresses),
      [["buyer@example.test"], ["buyer@example.test"]],
    );
    assert.deepEqual(fixture.emails.map((email) => email.Message.Subject.Data).sort(), [
      "Pedido order-1 processado",
      "Recebemos seu pedido order-1",
    ]);
    assert.ok(fixture.emails.every((email) => email.Source === "verified@example.test"));
  });

  it("does not resend emails when the order is already processed", async () => {
    const fixture = processorFixture({
      order: {
        orderId: "order-1",
        status: "CONFIRMED",
        recipientEmail: "buyer@example.test",
        totalCents: 1000,
        receiptSentAt: "2026-01-01T10:00:00.000Z",
        confirmationSentAt: "2026-01-01T10:01:00.000Z",
      },
    });

    const result = await fixture.handler(sqsEvent({ messageId: "message-1", orderId: "order-1" }));

    assert.deepEqual(result, { batchItemFailures: [] });
    assert.equal(fixture.emails.length, 0);
    assert.equal(fixture.updates.length, 0);
  });

  it("returns only failed SQS message identifiers for retry", async () => {
    const updates = [];
    const emails = [];
    const db = {
      async send(command) {
        if (command instanceof GetCommand) {
          if (command.input.Key.orderId === "missing") return {};
          return {
            Item: {
              orderId: "good-order",
              recipientEmail: "buyer@example.test",
              totalCents: 1000,
            },
          };
        }
        if (command instanceof UpdateCommand) {
          updates.push(command.input);
          return {};
        }
        throw new Error("Unexpected DynamoDB command");
      },
    };
    const ses = { send: async (command) => emails.push(command.input) };
    const handler = createProcessOrderHandler({
      db,
      ses,
      tableName: tableNames.orders,
      sender: "verified@example.test",
    });

    const result = await handler(
      sqsEvent(
        { messageId: "bad-message", orderId: "missing" },
        { messageId: "good-message", orderId: "good-order" },
      ),
    );

    assert.deepEqual(result, { batchItemFailures: [{ itemIdentifier: "bad-message" }] });
    assert.equal(emails.length, 2);
    assert.equal(updates.length, 3);
  });

  it("returns a failed item when SES fails", async () => {
    const fixture = processorFixture({
      order: {
        orderId: "order-1",
        recipientEmail: "buyer@example.test",
        totalCents: 1000,
      },
      sesFailure: true,
    });
    const originalError = console.error;
    console.error = () => {};
    try {
      const result = await fixture.handler(
        sqsEvent({ messageId: "message-1", orderId: "order-1" }),
      );
      assert.deepEqual(result, { batchItemFailures: [{ itemIdentifier: "message-1" }] });
      assert.deepEqual(
        fixture.updates
          .filter((update) => update.UpdateExpression.includes(":status"))
          .map((update) => update.ExpressionAttributeValues[":status"]),
        ["CONFIRMED"],
      );
      assert.equal(fixture.emailAttempts.length, 2);
      assert.equal(fixture.emails.length, 0);
    } finally {
      console.error = originalError;
    }
  });

  it("sends the other notification and confirms the order if one email fails", async () => {
    const fixture = processorFixture({
      order: {
        orderId: "order-1",
        recipientEmail: "buyer@example.test",
        totalCents: 1000,
      },
      sesFailure: (email) => email.Message.Subject.Data.startsWith("Recebemos"),
    });
    const originalError = console.error;
    console.error = () => {};
    try {
      const result = await fixture.handler(
        sqsEvent({ messageId: "message-1", orderId: "order-1" }),
      );

      assert.deepEqual(result, { batchItemFailures: [{ itemIdentifier: "message-1" }] });
      assert.equal(fixture.emailAttempts.length, 2);
      assert.equal(fixture.emails.length, 1);
      assert.match(fixture.emails[0].Message.Subject.Data, /processado/);
      assert.ok(
        fixture.updates.some(
          (update) => update.ExpressionAttributeValues[":status"] === "CONFIRMED",
        ),
      );
      assert.ok(
        fixture.updates.some((update) => update.UpdateExpression.includes("confirmationSentAt")),
      );
      assert.ok(
        fixture.updates.every((update) => !update.UpdateExpression.includes("receiptSentAt")),
      );
    } finally {
      console.error = originalError;
    }
  });

  it("returns a failed item for malformed queue messages", async () => {
    const handler = createProcessOrderHandler({
      db: { send: async () => ({}) },
      ses: { send: async () => ({}) },
      tableName: tableNames.orders,
      sender: "verified@example.test",
    });
    const originalError = console.error;
    console.error = () => {};
    try {
      const result = await handler({ Records: [{ messageId: "bad-json", body: "{" }] });
      assert.deepEqual(result, { batchItemFailures: [{ itemIdentifier: "bad-json" }] });
    } finally {
      console.error = originalError;
    }
  });
});
