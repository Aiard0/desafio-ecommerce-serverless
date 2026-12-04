const { expect, test } = require("@playwright/test");

const baseURL = "http://127.0.0.1:4173";
const products = [
  {
    productId: "cpu-9800x3d",
    name: "AMD Ryzen 7 9800X3D",
    brand: "AMD",
    category: "CPU",
    socket: "AM5",
    description: "Processador para jogos e criação.",
    imageUrl: "https://products.example.test/ryzen.jpg",
    sourceUrl: "https://manufacturer.example.test/ryzen",
    priceCents: 349990,
  },
  {
    productId: "cpu-9700x",
    name: "AMD Ryzen 7 9700X",
    brand: "AMD",
    category: "CPU",
    socket: "AM5",
    description: "Processador de oito núcleos.",
    imageUrl: "https://products.example.test/9700x.jpg",
    sourceUrl: "https://manufacturer.example.test/9700x",
    priceCents: 219990,
  },
  {
    productId: "board-x870",
    name: "ASUS ROG Crosshair X870E Hero",
    brand: "ASUS",
    category: "Placa-mãe",
    socket: "AM5",
    description: "Placa-mãe para plataforma AM5.",
    imageUrl: "https://products.example.test/x870.jpg",
    sourceUrl: "https://manufacturer.example.test/x870",
    priceCents: 479990,
  },
];

function jwt(payload) {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "none", typ: "JWT" })}.${encode(payload)}.test-signature`;
}

function authenticationResult(username) {
  const now = Math.floor(Date.now() / 1000);
  const issuer = "https://cognito-idp.us-east-1.amazonaws.com/us-east-1_TestPool";
  const commonClaims = {
    sub: "test-customer-sub",
    email: username,
    "cognito:username": username,
    iss: issuer,
    iat: now,
    exp: now + 3600,
  };
  return {
    AuthenticationResult: {
      IdToken: jwt({ ...commonClaims, aud: "test-client", token_use: "id" }),
      AccessToken: jwt({ ...commonClaims, client_id: "test-client", token_use: "access" }),
      RefreshToken: "test-refresh-token",
      ExpiresIn: 3600,
      TokenType: "Bearer",
    },
  };
}

async function setupMocks(
  page,
  { productsStatus = 200, orderStatus = 201, orderStatuses = ["CONFIRMED"] } = {},
) {
  const calls = { cognito: [], orders: [] };
  let orderStatusIndex = 0;

  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === baseURL) return route.continue();
    if (url.hostname === "cognito-idp.us-east-1.amazonaws.com") return route.fallback();
    return route.abort();
  });

  await page.route(`${baseURL}/products`, async (route) => {
    if (productsStatus !== 200) {
      await route.fulfill({
        status: productsStatus,
        contentType: "application/json",
        body: JSON.stringify({ message: "Catálogo indisponível." }),
      });
      return;
    }
    await route.fulfill({ status: 200, json: { products } });
  });

  await page.route(`${baseURL}/orders**`, async (route) => {
    const request = route.request();
    if (request.method() === "POST") {
      const body = request.postDataJSON();
      calls.orders.push({ method: "POST", body, authorization: request.headers().authorization });
      if (orderStatus !== 201) {
        await route.fulfill({
          status: orderStatus,
          json: { message: "Falha simulada ao criar pedido." },
        });
        return;
      }
      await route.fulfill({
        status: 201,
        json: { orderId: "order-test-1", status: "RECEIVED", totalCents: 349990 },
      });
      return;
    }

    calls.orders.push({ method: "GET", authorization: request.headers().authorization });
    await route.fulfill({
      status: 200,
      json: {
        order: {
          orderId: "order-test-1",
          customerSub: "test-customer-sub",
          status: orderStatuses[Math.min(orderStatusIndex++, orderStatuses.length - 1)],
          totalCents: 349990,
        },
      },
    });
  });

  await page.route("https://cognito-idp.us-east-1.amazonaws.com/", async (route) => {
    const request = route.request();
    const headers = request.headers();
    if (request.method() === "OPTIONS") {
      await route.fulfill({
        status: 200,
        headers: {
          "access-control-allow-origin": "*",
          "access-control-allow-methods": "POST, OPTIONS",
          "access-control-allow-headers":
            "content-type,x-amz-target,x-amz-user-agent,cache-control",
        },
      });
      return;
    }

    const operation = headers["x-amz-target"]?.split(".").at(-1);
    const body = request.postDataJSON();
    calls.cognito.push({ operation, body });

    let result = {};
    if (operation === "SignUp") {
      result = {
        UserConfirmed: false,
        UserSub: "test-customer-sub",
        CodeDeliveryDetails: { AttributeName: "email", DeliveryMedium: "EMAIL" },
      };
    } else if (operation === "ConfirmSignUp") {
      result = {};
    } else if (operation === "InitiateAuth") {
      result = {
        ChallengeName: "PASSWORD_VERIFIER",
        ChallengeParameters: {
          USER_ID_FOR_SRP: body.AuthParameters.USERNAME,
          SRP_B: "2",
          SALT: "1",
          SECRET_BLOCK: Buffer.from("test-secret-block").toString("base64"),
        },
      };
    } else if (operation === "RespondToAuthChallenge") {
      result = authenticationResult(body.ChallengeResponses.USERNAME);
    } else {
      await route.fulfill({
        status: 400,
        contentType: "application/x-amz-json-1.1",
        body: JSON.stringify({ __type: "UnknownOperationException", message: operation }),
      });
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: "application/x-amz-json-1.1",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify(result),
    });
  });

  return calls;
}

async function seedAuthenticatedSession(page, email = "buyer@example.test") {
  const now = Math.floor(Date.now() / 1000);
  const claims = {
    sub: "test-customer-sub",
    email,
    "cognito:username": email,
    iss: "https://cognito-idp.us-east-1.amazonaws.com/us-east-1_TestPool",
    iat: now,
    exp: now + 3600,
  };
  const idToken = jwt({ ...claims, aud: "test-client", token_use: "id" });
  const accessToken = jwt({ ...claims, client_id: "test-client", token_use: "access" });
  await page.addInitScript(
    ({ userEmail, id, access }) => {
      const prefix = `CognitoIdentityServiceProvider.test-client.${userEmail}`;
      localStorage.setItem("CognitoIdentityServiceProvider.test-client.LastAuthUser", userEmail);
      localStorage.setItem(`${prefix}.idToken`, id);
      localStorage.setItem(`${prefix}.accessToken`, access);
      localStorage.setItem(`${prefix}.refreshToken`, "test-refresh-token");
      localStorage.setItem(`${prefix}.clockDrift`, "0");
    },
    { userEmail: email, id: idToken, access: accessToken },
  );
}

async function addProduct(page, name = "AMD Ryzen 7 9800X3D") {
  await page.getByRole("button", { name: `Adicionar ${name} ao carrinho` }).click();
}

async function createAndConfirmAccount(page, email = "buyer@example.test") {
  if (await page.locator("#auth-popover").isHidden()) {
    await page.getByRole("button", { name: "Abrir menu de conta" }).click();
  }
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Senha").fill("TestPassword123");
  await page.getByRole("button", { name: "Criar conta" }).click();
  await expect(page.getByLabel("Código de verificação")).toBeVisible();
  await page.getByLabel("Código de verificação").fill("123456");
  await page.getByRole("button", { name: "Confirmar cadastro" }).click();
  await expect(page.getByRole("status")).toContainText("Conta confirmada");
}

test("keeps the categories centered and visible on desktop and mobile", async ({ page }) => {
  await setupMocks(page);
  await page.goto("/");

  const desktopNav = await page.locator(".main-nav").boundingBox();
  expect(Math.abs(desktopNav.x + desktopNav.width / 2 - 720)).toBeLessThan(1);
  await expect(page.getByRole("link", { name: "Componentes", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Processadores" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Placas-mãe" })).toBeVisible();
  await expect(page.getByText("Minha conta")).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 844 });
  const mobileNav = await page.locator(".main-nav").boundingBox();
  expect(Math.abs(mobileNav.x + mobileNav.width / 2 - 195)).toBeLessThan(1);
  await expect(page.getByRole("link", { name: "Componentes", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Processadores" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Placas-mãe" })).toBeVisible();
});

test("loads, searches, filters, and reports an unavailable catalog", async ({ page }) => {
  await setupMocks(page);
  await page.goto("/");

  await expect(page.locator(".product-card")).toHaveCount(3);
  await page.locator('.filter-button[data-category="CPU"]').click();
  await expect(page.locator(".product-card")).toHaveCount(2);
  await page.getByRole("searchbox", { name: "Buscar produto" }).fill("9800X3D");
  await expect(page.locator(".product-card")).toHaveCount(1);
  await expect(page.getByRole("heading", { name: "AMD Ryzen 7 9800X3D" })).toBeVisible();

  const unavailable = await page.context().newPage();
  await setupMocks(unavailable, { productsStatus: 503 });
  await unavailable.goto("/");
  await expect(unavailable.locator("#catalog-message")).toContainText(
    "Não foi possível carregar os produtos.",
  );
  await unavailable.close();
});

test("keeps product cards and controls spaced across viewport sizes", async ({ page }) => {
  await setupMocks(page);
  await page.goto("/");

  for (const width of [1440, 1024, 900, 768, 640, 430, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 });
    const layout = await page.evaluate(() => {
      const grid = document.querySelector(".products-grid");
      const cards = [...document.querySelectorAll(".product-card")];
      const rect = (element) => {
        const { x, y, right, bottom, width, height } = element.getBoundingClientRect();
        return { x, y, right, bottom, width, height };
      };

      return {
        documentWidth: document.documentElement.scrollWidth,
        gridGap: Number.parseFloat(getComputedStyle(grid).columnGap),
        cards: cards.map((card) => ({
          card: rect(card),
          direction: getComputedStyle(card.querySelector(".product-bottom")).flexDirection,
          price: rect(card.querySelector(".product-price")),
          button: rect(card.querySelector(".add-button")),
        })),
      };
    });

    expect(layout.documentWidth, `horizontal overflow at ${width}px`).toBeLessThanOrEqual(width);
    expect(layout.cards).toHaveLength(3);
    expect(layout.gridGap).toBe(width <= 640 ? 14 : width <= 900 ? 18 : 22);

    for (const { card, direction, price, button } of layout.cards) {
      expect(button.x, `button escapes card at ${width}px`).toBeGreaterThanOrEqual(card.x);
      expect(button.right, `button escapes card at ${width}px`).toBeLessThanOrEqual(card.right);
      const overlapsHorizontally = price.x < button.right && button.x < price.right;
      const overlapsVertically = price.y < button.bottom && button.y < price.bottom;
      expect(
        overlapsHorizontally && overlapsVertically,
        `price overlaps button at ${width}px`,
      ).toBe(false);
      expect(button.height, `button is too short at ${width}px`).toBeGreaterThanOrEqual(44);
      if (width <= 430) expect(direction).toBe("column");
    }

    if (width <= 390) {
      expect(Math.abs(layout.cards[0].card.y - layout.cards[1].card.y)).toBeLessThan(1);
      expect(layout.cards[2].card.y).toBeGreaterThan(layout.cards[0].card.y);
    }
  }
});

test("uses wide desktop space and aligns the page and full-screen cart", async ({ page }) => {
  await setupMocks(page);
  await page.goto("/");

  let desktopLayout;
  for (const width of [1440, 1920]) {
    await page.setViewportSize({ width, height: 1080 });
    desktopLayout = await page.evaluate(() => {
      const rect = (selector) => {
        const { x, width } = document.querySelector(selector).getBoundingClientRect();
        return { x, width };
      };
      const grid = document.querySelector(".products-grid");
      return {
        hero: rect(".hero"),
        heroImage: rect(".hero-product img"),
        brand: rect(".topbar > .brand"),
        footerBrand: rect(".footer-brand"),
        gridWidth: grid.getBoundingClientRect().width,
        columnCount: getComputedStyle(grid).gridTemplateColumns.trim().split(/\s+/).length,
        headerPadding: Number.parseFloat(
          getComputedStyle(document.querySelector(".topbar")).paddingLeft,
        ),
      };
    });

    expect(desktopLayout.hero.width).toBeGreaterThanOrEqual(width === 1920 ? 1599 : 1355);
    expect(desktopLayout.hero.width).toBeLessThanOrEqual(1600);
    expect(Math.abs(desktopLayout.hero.x - desktopLayout.brand.x)).toBeLessThan(1);
    expect(Math.abs(desktopLayout.hero.x - desktopLayout.footerBrand.x)).toBeLessThan(1);
    expect(Math.abs(desktopLayout.hero.x - desktopLayout.headerPadding)).toBeLessThan(1);
    expect(desktopLayout.columnCount).toBeLessThanOrEqual(5);
  }

  expect(desktopLayout.heroImage.width).toBeGreaterThan(550);
  expect(desktopLayout.gridWidth).toBeGreaterThan(1550);

  await page.getByRole("button", { name: /Abrir carrinho/ }).click();
  const cart = page.getByRole("dialog", { name: "Seu carrinho." });
  await expect(cart).toBeVisible();
  const cartHeader = await page.locator(".cart-dialog-header").boundingBox();
  const cartBody = await page.locator(".cart-dialog-body").boundingBox();
  expect(cartHeader.width).toBeGreaterThanOrEqual(1599);
  expect(cartHeader.width).toBeLessThanOrEqual(1600);
  expect(Math.abs(cartHeader.x - cartBody.x)).toBeLessThan(1);
});

test("updates cart quantities and subtotal, removes an item, and closes the overlay", async ({
  page,
}) => {
  await setupMocks(page);
  await page.goto("/");
  await addProduct(page);

  await expect(page.locator("#cart-count")).toHaveText("1");
  await page.getByRole("button", { name: /Abrir carrinho/ }).click();
  const cartDialog = page.getByRole("dialog", { name: "Seu carrinho." });
  await expect(cartDialog).toBeVisible();
  await expect(cartDialog).toContainText("R$ 3.499,90");
  await page.getByRole("button", { name: "Aumentar quantidade de AMD Ryzen 7 9800X3D" }).click();
  await expect(cartDialog).toContainText("R$ 6.999,80");
  await page.getByRole("button", { name: "Diminuir quantidade de AMD Ryzen 7 9800X3D" }).click();
  await page.getByRole("button", { name: "Remover" }).click();
  await expect(cartDialog.getByText("Seu setup começa com uma escolha.")).toBeVisible();
  await page.getByRole("button", { name: /Explorar componentes/ }).click();
  await expect(cartDialog).toBeHidden();
});

test("preserves an unauthenticated cart and completes sign-up and email confirmation", async ({
  page,
}) => {
  const calls = await setupMocks(page);
  await page.goto("/");
  await addProduct(page);
  await page.getByRole("button", { name: /Abrir carrinho/ }).click();
  await page.getByRole("button", { name: /Finalizar pedido/ }).click();

  await expect(page.locator("#auth-popover")).toBeVisible();
  await expect(page.locator("#cart-count")).toHaveText("1");
  await expect(page.locator("#auth-message")).toContainText("antes de finalizar");

  await createAndConfirmAccount(page);
  expect(calls.cognito.map(({ operation }) => operation)).toEqual(["SignUp", "ConfirmSignUp"]);
});

test("checks out and reads order status for an authenticated customer", async ({ page }) => {
  const calls = await setupMocks(page);
  await seedAuthenticatedSession(page);
  await page.goto("/");
  await addProduct(page);
  await page.getByRole("button", { name: /Abrir carrinho/ }).click();
  await page.getByRole("button", { name: /Finalizar pedido/ }).click();
  await expect(page.locator("#order-panel")).toBeVisible();
  await expect(page.locator("#order-status")).toContainText("Confirmado");
  expect(calls.orders[0].body.items).toEqual([{ productId: "cpu-9800x3d", quantity: 1 }]);
  expect(calls.orders[0].authorization).toMatch(/^Bearer\s|^ey/);
});

test("polls the order until background processing confirms it", async ({ page }) => {
  const calls = await setupMocks(page, { orderStatuses: ["RECEIVED", "PROCESSING", "CONFIRMED"] });
  await seedAuthenticatedSession(page);
  await page.goto("/");
  await addProduct(page);
  await page.getByRole("button", { name: /Abrir carrinho/ }).click();
  await page.getByRole("button", { name: /Finalizar pedido/ }).click();

  await expect(page.locator("#order-status")).toContainText("Confirmado", { timeout: 6000 });
  expect(calls.orders.filter(({ method }) => method === "GET")).toHaveLength(3);
});

test("keeps the cart open and reports an order error", async ({ page }) => {
  await setupMocks(page, { orderStatus: 503 });
  await seedAuthenticatedSession(page);
  await page.goto("/");
  await addProduct(page);
  await page.getByRole("button", { name: /Abrir carrinho/ }).click();
  await page.getByRole("button", { name: /Finalizar pedido/ }).click();

  await expect(page.getByRole("dialog", { name: "Seu carrinho." })).toBeVisible();
  await expect(page.locator("#checkout-message")).toContainText("Falha simulada");
  await expect(page.locator("#cart-count")).toHaveText("1");
});
