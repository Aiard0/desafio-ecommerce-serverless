import * as path from "node:path";
import * as cdk from "aws-cdk-lib";
import { Construct } from "constructs";
import * as apigateway from "aws-cdk-lib/aws-apigateway";
import * as budgets from "aws-cdk-lib/aws-budgets";
import * as cloudfront from "aws-cdk-lib/aws-cloudfront";
import * as origins from "aws-cdk-lib/aws-cloudfront-origins";
import * as cognito from "aws-cdk-lib/aws-cognito";
import * as cloudwatch from "aws-cdk-lib/aws-cloudwatch";
import * as cloudwatchActions from "aws-cdk-lib/aws-cloudwatch-actions";
import * as dynamodb from "aws-cdk-lib/aws-dynamodb";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as nodejs from "aws-cdk-lib/aws-lambda-nodejs";
import * as eventSources from "aws-cdk-lib/aws-lambda-event-sources";
import * as sns from "aws-cdk-lib/aws-sns";
import * as subscriptions from "aws-cdk-lib/aws-sns-subscriptions";
import * as sqs from "aws-cdk-lib/aws-sqs";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as s3deploy from "aws-cdk-lib/aws-s3-deployment";

export class CommerceStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    const siteBucket = new s3.Bucket(this, "Storefront", {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });
    const distribution = new cloudfront.Distribution(this, "StorefrontDistribution", {
      defaultRootObject: "index.html",
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(siteBucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
      },
      errorResponses: [
        {
          httpStatus: 403,
          responseHttpStatus: 200,
          responsePagePath: "/index.html",
          ttl: cdk.Duration.minutes(5),
        },
        {
          httpStatus: 404,
          responseHttpStatus: 200,
          responsePagePath: "/index.html",
          ttl: cdk.Duration.minutes(5),
        },
      ],
    });
    const storefrontOrigin = `https://${distribution.domainName}`;

    const userPool = new cognito.UserPool(this, "StoreUsers", {
      selfSignUpEnabled: true,
      signInAliases: { email: true },
      autoVerify: { email: true },
      userVerification: {
        emailSubject: "Confirme seu cadastro na Commerce Store",
        emailBody: "Seu código de confirmação é {####}",
        emailStyle: cognito.VerificationEmailStyle.CODE,
      },
      passwordPolicy: {
        minLength: 10,
        requireDigits: true,
        requireLowercase: true,
        requireUppercase: true,
        requireSymbols: false,
      },
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });
    const userPoolClient = userPool.addClient("StorefrontClient", {
      authFlows: { userPassword: true, userSrp: true },
      preventUserExistenceErrors: true,
    });

    const products = new dynamodb.Table(this, "Products", {
      partitionKey: { name: "productId", type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });
    const orders = new dynamodb.Table(this, "Orders", {
      partitionKey: { name: "orderId", type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const orderQueue = new sqs.Queue(this, "OrderEventsQueue", {
      visibilityTimeout: cdk.Duration.seconds(90),
      retentionPeriod: cdk.Duration.days(4),
      encryption: sqs.QueueEncryption.SQS_MANAGED,
    });
    const orderTopic = new sns.Topic(this, "OrderEvents", {
      displayName: "Commerce order events",
    });
    orderTopic.addSubscription(
      new subscriptions.SqsSubscription(orderQueue, { rawMessageDelivery: true }),
    );
    const alertsEmail = new cdk.CfnParameter(this, "AlertEmail", {
      type: "String",
      description: "E-mail que recebe alertas operacionais e de orçamento.",
    });
    const operationalAlerts = new sns.Topic(this, "OperationalAlerts", {
      displayName: "Commerce operational alerts",
    });
    operationalAlerts.addSubscription(
      new subscriptions.EmailSubscription(alertsEmail.valueAsString),
    );
    const queueAgeAlarm = new cloudwatch.Alarm(this, "OrderQueueAgeAlarm", {
      metric: orderQueue.metricApproximateAgeOfOldestMessage({ period: cdk.Duration.minutes(1) }),
      threshold: 300,
      evaluationPeriods: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      alarmDescription: "Há mensagens de pedido sem processamento por mais de cinco minutos.",
    });
    queueAgeAlarm.addAlarmAction(new cloudwatchActions.SnsAction(operationalAlerts));

    const makeFunction = (id: string, entry: string, environment: Record<string, string>) =>
      new nodejs.NodejsFunction(this, id, {
        entry: path.join(__dirname, "..", "backend", "src", entry),
        runtime: lambda.Runtime.NODEJS_24_X,
        timeout: cdk.Duration.seconds(30),
        memorySize: 256,
        environment,
        depsLockFilePath: path.join(__dirname, "..", "package-lock.json"),
      });

    const listProducts = makeFunction("ListProducts", "list-products.ts", {
      PRODUCTS_TABLE: products.tableName,
      STORE_ORIGIN: storefrontOrigin,
    });
    products.grantReadData(listProducts);

    const createOrder = makeFunction("CreateOrder", "create-order.ts", {
      PRODUCTS_TABLE: products.tableName,
      ORDERS_TABLE: orders.tableName,
      ORDER_EVENTS_TOPIC_ARN: orderTopic.topicArn,
      STORE_ORIGIN: storefrontOrigin,
    });
    products.grantReadData(createOrder);
    orders.grantWriteData(createOrder);
    orderTopic.grantPublish(createOrder);

    const getOrder = makeFunction("GetOrder", "get-order.ts", {
      ORDERS_TABLE: orders.tableName,
      STORE_ORIGIN: storefrontOrigin,
    });
    orders.grantReadData(getOrder);

    const senderEmail = new cdk.CfnParameter(this, "VerifiedSenderEmail", {
      type: "String",
      description: "E-mail verificado no Amazon SES usado para notificações de pedidos.",
    });
    const processOrder = makeFunction("ProcessOrder", "process-order.ts", {
      ORDERS_TABLE: orders.tableName,
      SES_SENDER_EMAIL: senderEmail.valueAsString,
    });
    orders.grantReadWriteData(processOrder);
    processOrder.addToRolePolicy(
      new cdk.aws_iam.PolicyStatement({
        actions: ["ses:SendEmail"],
        resources: [
          cdk.Stack.of(this).formatArn({
            service: "ses",
            resource: "identity",
            resourceName: senderEmail.valueAsString,
          }),
        ],
      }),
    );
    processOrder.addEventSource(
      new eventSources.SqsEventSource(orderQueue, {
        batchSize: 1,
        reportBatchItemFailures: true,
      }),
    );

    const api = new apigateway.RestApi(this, "CommerceApi", {
      restApiName: "Commerce API",
      description: "API da loja headless serverless",
      defaultCorsPreflightOptions: {
        allowOrigins: [storefrontOrigin],
        allowMethods: ["GET", "POST", "OPTIONS"],
        allowHeaders: ["Content-Type", "Authorization"],
      },
    });
    const gatewayCorsHeaders = {
      "Access-Control-Allow-Origin": cdk.Fn.join("", ["'", storefrontOrigin, "'"]),
      "Access-Control-Allow-Headers": "'Content-Type,Authorization'",
      "Access-Control-Allow-Methods": "'GET,POST,OPTIONS'",
    };
    api.addGatewayResponse("Default4xxCors", {
      type: apigateway.ResponseType.DEFAULT_4XX,
      responseHeaders: gatewayCorsHeaders,
    });
    api.addGatewayResponse("Default5xxCors", {
      type: apigateway.ResponseType.DEFAULT_5XX,
      responseHeaders: gatewayCorsHeaders,
    });
    const authorizer = new apigateway.CognitoUserPoolsAuthorizer(this, "StoreAuthorizer", {
      cognitoUserPools: [userPool],
    });
    const protectedMethod: apigateway.MethodOptions = {
      authorizationType: apigateway.AuthorizationType.COGNITO,
      authorizer,
    };
    api.root
      .addResource("products")
      .addMethod("GET", new apigateway.LambdaIntegration(listProducts));
    const ordersResource = api.root.addResource("orders");
    ordersResource.addMethod(
      "POST",
      new apigateway.LambdaIntegration(createOrder),
      protectedMethod,
    );
    ordersResource
      .addResource("{orderId}")
      .addMethod("GET", new apigateway.LambdaIntegration(getOrder), protectedMethod);

    new s3deploy.BucketDeployment(this, "DeployStorefront", {
      sources: [
        s3deploy.Source.asset(path.join(__dirname, "..", "frontend")),
        s3deploy.Source.data(
          "config.js",
          `window.STORE_CONFIG = ${JSON.stringify({
            apiUrl: api.url,
            region: cdk.Stack.of(this).region,
            userPoolId: userPool.userPoolId,
            userPoolClientId: userPoolClient.userPoolClientId,
          })};`,
        ),
      ],
      destinationBucket: siteBucket,
      distribution,
      distributionPaths: ["/*"],
    });

    new budgets.CfnBudget(this, "MonthlyCostBudget", {
      budget: {
        budgetName: `${cdk.Stack.of(this).stackName}-monthly-costs`,
        budgetType: "COST",
        timeUnit: "MONTHLY",
        budgetLimit: { amount: 20, unit: "USD" },
      },
      notificationsWithSubscribers: [10, 15, 19.5].map((amount) => ({
        notification: {
          notificationType: "ACTUAL",
          comparisonOperator: "GREATER_THAN",
          threshold: amount,
          thresholdType: "ABSOLUTE_VALUE",
        },
        subscribers: [{ subscriptionType: "EMAIL", address: alertsEmail.valueAsString }],
      })),
    });

    new cdk.CfnOutput(this, "StorefrontUrl", { value: `https://${distribution.domainName}` });
    new cdk.CfnOutput(this, "ApiUrl", { value: api.url });
    new cdk.CfnOutput(this, "ProductsTableName", { value: products.tableName });
    new cdk.CfnOutput(this, "SesSenderEmailParameter", { value: senderEmail.valueAsString });
  }
}
