const assert = require("node:assert/strict");
const { describe, it } = require("node:test");
const { App } = require("aws-cdk-lib");
const { Match, Template } = require("aws-cdk-lib/assertions");
const { CommerceStack } = require("../../lib/commerce-stack");

function synthesize() {
  const app = new App();
  const stack = new CommerceStack(app, "CommerceStackTest", {
    env: { account: "123456789012", region: "us-east-1" },
  });
  return Template.fromStack(stack);
}

const template = synthesize();

describe("CommerceStack template", () => {
  it("creates private encrypted object storage and an HTTPS CloudFront distribution", () => {
    template.resourceCountIs("AWS::S3::Bucket", 1);
    template.hasResourceProperties("AWS::S3::Bucket", {
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      },
      BucketEncryption: Match.anyValue(),
    });
    template.hasResourceProperties("AWS::CloudFront::Distribution", {
      DistributionConfig: Match.objectLike({
        DefaultRootObject: "index.html",
        DefaultCacheBehavior: Match.objectLike({ ViewerProtocolPolicy: "redirect-to-https" }),
      }),
    });
    template.resourceCountIs("AWS::CloudFront::OriginAccessControl", 1);
  });

  it("configures email sign-in, verification, and the expected password policy", () => {
    template.hasResourceProperties("AWS::Cognito::UserPool", {
      AutoVerifiedAttributes: ["email"],
      UsernameAttributes: ["email"],
      Policies: {
        PasswordPolicy: Match.objectLike({
          MinimumLength: 10,
          RequireUppercase: true,
          RequireLowercase: true,
          RequireNumbers: true,
        }),
      },
    });
  });

  it("creates on-demand product and order tables", () => {
    template.resourceCountIs("AWS::DynamoDB::Table", 2);
    template.hasResourceProperties("AWS::DynamoDB::Table", {
      BillingMode: "PAY_PER_REQUEST",
      KeySchema: [{ AttributeName: "productId", KeyType: "HASH" }],
    });
    template.hasResourceProperties("AWS::DynamoDB::Table", {
      BillingMode: "PAY_PER_REQUEST",
      KeySchema: [{ AttributeName: "orderId", KeyType: "HASH" }],
    });
  });

  it("connects SNS, SQS, and the worker with partial batch failure reporting", () => {
    template.hasResourceProperties("AWS::SQS::Queue", {
      VisibilityTimeout: 90,
      MessageRetentionPeriod: 345600,
    });
    template.resourceCountIs("AWS::SNS::Subscription", 2);
    template.hasResourceProperties("AWS::Lambda::EventSourceMapping", {
      BatchSize: 1,
      FunctionResponseTypes: ["ReportBatchItemFailures"],
    });
  });

  it("keeps catalog access public and protects both order routes with Cognito", () => {
    const methods = Object.values(template.findResources("AWS::ApiGateway::Method"));
    const publicCatalogRead = methods.some(
      (resource) =>
        resource.Properties.HttpMethod === "GET" &&
        resource.Properties.AuthorizationType === "NONE",
    );
    const protectedOrderMethods = methods.filter(
      (resource) =>
        ["POST", "GET"].includes(resource.Properties.HttpMethod) &&
        resource.Properties.AuthorizationType === "COGNITO_USER_POOLS",
    );

    assert.equal(publicCatalogRead, true);
    assert.equal(protectedOrderMethods.length, 2);
  });

  it("returns CORS headers from Lambda and API Gateway error responses", () => {
    const lambdas = Object.entries(template.findResources("AWS::Lambda::Function"));
    const httpLambdas = lambdas.filter(([logicalId]) =>
      ["ListProducts", "CreateOrder", "GetOrder"].some((name) => logicalId.includes(name)),
    );

    assert.equal(httpLambdas.length, 3);
    for (const [, lambda] of httpLambdas) {
      assert.ok(lambda.Properties.Environment.Variables.STORE_ORIGIN);
    }

    const gatewayResponses = Object.values(
      template.findResources("AWS::ApiGateway::GatewayResponse"),
    );
    assert.deepEqual(gatewayResponses.map(({ Properties }) => Properties.ResponseType).sort(), [
      "DEFAULT_4XX",
      "DEFAULT_5XX",
    ]);
    for (const response of gatewayResponses) {
      assert.ok(
        response.Properties.ResponseParameters[
          "gatewayresponse.header.Access-Control-Allow-Origin"
        ],
      );
    }
  });

  it("sets the three requested monthly budget thresholds", () => {
    const resources = template.findResources("AWS::Budgets::Budget");
    const properties = Object.values(resources)[0].Properties;
    const thresholds = properties.NotificationsWithSubscribers.map(
      ({ Notification }) => Notification.Threshold,
    ).sort((left, right) => left - right);

    assert.deepEqual(thresholds, [10, 15, 19.5]);
    assert.deepEqual(properties.NotificationsWithSubscribers[0].Subscribers[0].Address, {
      Ref: "AlertEmail",
    });
  });

  it("takes the alert recipient as a deployment parameter", () => {
    const parameters = template.findParameters("AlertEmail");
    assert.equal(Object.keys(parameters).length, 1);
    const subscriptions = Object.values(template.findResources("AWS::SNS::Subscription"));
    const emailSubscription = subscriptions.find(
      ({ Properties }) => Properties.Protocol === "email",
    );
    assert.deepEqual(emailSubscription.Properties.Endpoint, {
      Ref: "AlertEmail",
    });
  });
});
