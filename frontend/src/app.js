import {
  AuthenticationDetails,
  CognitoUser,
  CognitoUserAttribute,
  CognitoUserPool,
} from "amazon-cognito-identity-js";

// Shared application state and helpers.
const config = window.STORE_CONFIG;
const pool = new CognitoUserPool({
  UserPoolId: config.userPoolId,
  ClientId: config.userPoolClientId,
});
const $ = (id) => document.getElementById(id);
const formatPrice = (cents) =>
  new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(cents / 100);
const cart = new Map(JSON.parse(localStorage.getItem("commerce-cart") || "[]"));
let currentOrderId = localStorage.getItem("commerce-last-order");
let catalog = [];
let activeCategory = "Todos";

function currentUser() {
  return pool.getCurrentUser();
}

function session() {
  return new Promise((resolve, reject) => {
    const user = currentUser();
    if (!user) return resolve(null);
    user.getSession((error, value) => {
      if (error) return reject(error);
      resolve(value?.isValid() ? value : null);
    });
  });
}

// Inline status messages.
function showAuthMessage(message, type = "") {
  $("auth-message").textContent = message;
  $("auth-message").className = `message ${type}`;
}
function showCheckoutMessage(message, type = "") {
  $("checkout-message").textContent = message;
  $("checkout-message").className = `message ${type}`;
}

function setCartOverlay(open, restoreFocus = true) {
  const overlay = $("cart-overlay");
  if (open) setAuthPopover(false);
  overlay.classList.toggle("hidden", !open);
  overlay.setAttribute("aria-hidden", String(!open));
  $("cart-trigger").setAttribute("aria-expanded", String(open));
  document.querySelector(".topbar").inert = open;
  document.querySelector("main").inert = open;
  $("order-panel").inert = open;
  document.querySelector("footer").inert = open;
  document.body.style.overflow = open ? "hidden" : "";
  if (open) {
    window.setTimeout(() => $("close-cart").focus(), 0);
  } else if (restoreFocus) {
    $("cart-trigger").focus();
  }
}

// Account menu state.
function updateAccount() {
  const user = currentUser();
  $("account-trigger").setAttribute(
    "aria-label",
    user ? "Abrir menu da conta autenticada" : "Abrir menu de conta",
  );
  $("auth-form").classList.toggle("hidden", Boolean(user));
  $("logout-button").classList.toggle("hidden", !user);
}
function setAuthPopover(open) {
  if (open && !$("cart-overlay").classList.contains("hidden")) {
    setCartOverlay(false, false);
  }
  const popover = $("auth-popover");
  popover.classList.toggle("hidden", !open);
  popover.setAttribute("aria-hidden", String(!open));
  $("account-trigger").setAttribute("aria-expanded", String(open));
  if (open && !currentUser()) {
    window.setTimeout(() => $("email").focus(), 0);
  }
  if (open && currentUser()) {
    window.setTimeout(() => $("logout-button").focus(), 0);
  }
}

// Cart rendering and persistence.
function renderCart() {
  localStorage.setItem("commerce-cart", JSON.stringify([...cart.entries()]));
  const host = $("cart-items");
  host.replaceChildren();
  let total = 0;
  const count = [...cart.values()].reduce((sum, entry) => sum + entry.quantity, 0);
  $("cart-empty").classList.toggle("hidden", count > 0);
  $("cart-count").textContent = count > 99 ? "99+" : String(count);
  $("cart-count").classList.toggle("hidden", count === 0);
  $("cart-trigger").setAttribute(
    "aria-label",
    `Abrir carrinho, ${count} ${count === 1 ? "item" : "itens"}`,
  );
  $("cart-item-count").textContent = `${count} ${count === 1 ? "ITEM" : "ITENS"}`;
  $("cart-list-subtitle").textContent = `${count} ${count === 1 ? "item" : "itens"}`;
  $("cart-summary-count").textContent = String(count);
  for (const [productId, entry] of cart) {
    total += entry.priceCents * entry.quantity;
    const row = document.createElement("div");
    row.className = "cart-item";
    const description = document.createElement("span");
    description.className = "cart-item-name";
    description.textContent = entry.name;
    const quantity = document.createElement("div");
    quantity.className = "cart-quantity-control";
    const decrease = document.createElement("button");
    decrease.type = "button";
    decrease.className = "quantity-button";
    decrease.textContent = "−";
    decrease.setAttribute("aria-label", `Diminuir quantidade de ${entry.name}`);
    decrease.addEventListener("click", () => {
      if (entry.quantity <= 1) {
        cart.delete(productId);
      } else {
        cart.set(productId, { ...entry, quantity: entry.quantity - 1 });
      }
      renderCart();
    });
    const quantityValue = document.createElement("span");
    quantityValue.className = "cart-item-quantity";
    quantityValue.textContent = String(entry.quantity);
    const increase = document.createElement("button");
    increase.type = "button";
    increase.className = "quantity-button";
    increase.textContent = "+";
    increase.setAttribute("aria-label", `Aumentar quantidade de ${entry.name}`);
    increase.addEventListener("click", () => {
      cart.set(productId, { ...entry, quantity: entry.quantity + 1 });
      renderCart();
    });
    quantity.append(decrease, quantityValue, increase);
    const price = document.createElement("strong");
    price.textContent = formatPrice(entry.priceCents * entry.quantity);
    const remove = document.createElement("button");
    remove.textContent = "Remover";
    remove.className = "secondary";
    remove.addEventListener("click", () => {
      cart.delete(productId);
      renderCart();
    });
    const details = document.createElement("div");
    details.className = "cart-item-details";
    details.append(description, quantity);
    row.append(details, price, remove);
    host.append(row);
  }
  $("cart-total").textContent = formatPrice(total);
  $("checkout-button").disabled = count === 0;
}

async function loadProducts() {
  try {
    const result = await fetch(`${config.apiUrl}products`);
    if (!result.ok) throw new Error("Não foi possível carregar os produtos.");
    const { products } = await result.json();
    catalog = products;
    renderProducts();
  } catch (error) {
    $("catalog-message").textContent = error.message;
  }
}

// Product catalog rendering and filtering.
function renderProducts() {
  const host = $("products");
  host.replaceChildren();

  const query = $("product-search").value.trim().toLocaleLowerCase("pt-BR");
  const filtered = catalog.filter((product) => {
    const matchesCategory = activeCategory === "Todos" || product.category === activeCategory;
    const searchableText = `${product.name} ${product.brand} ${product.description} ${product.socket}`;
    const matchesQuery = searchableText.toLocaleLowerCase("pt-BR").includes(query);
    return matchesCategory && matchesQuery;
  });

  $("catalog-message").textContent = filtered.length
    ? `${filtered.length} produtos encontrados · preços ilustrativos`
    : "Nenhum produto encontrado. Confira sua busca ou cadastre o catálogo pelo README.";

  for (const product of filtered) {
    const card = document.createElement("article");
    card.className = "product-card";

    const art = document.createElement("div");
    art.className = "product-art";

    const image = document.createElement("img");
    image.src = product.imageUrl;
    image.alt = `${product.name} — imagem ilustrativa do produto`;
    image.loading = "lazy";
    image.referrerPolicy = "no-referrer";
    image.addEventListener("error", () => image.classList.add("image-unavailable"), { once: true });
    art.append(image);

    const title = document.createElement("h3");
    title.textContent = product.name;

    const meta = document.createElement("div");
    meta.className = "product-meta";

    const category = document.createElement("span");
    category.className = "product-tag";
    category.textContent = product.category;

    const socket = document.createElement("span");
    socket.className = "product-tag";
    socket.textContent = product.socket;
    meta.append(category, socket);

    const description = document.createElement("p");
    description.textContent = product.description || "";

    const bottom = document.createElement("div");
    bottom.className = "product-bottom";

    const price = document.createElement("span");
    price.className = "product-price";
    price.textContent = formatPrice(product.priceCents);

    const add = document.createElement("button");
    add.className = "add-button";
    add.textContent = "Adicionar";
    add.setAttribute("aria-label", `Adicionar ${product.name} ao carrinho`);
    add.addEventListener("click", () => {
      const old = cart.get(product.productId);
      cart.set(product.productId, {
        name: product.name,
        priceCents: product.priceCents,
        quantity: (old?.quantity || 0) + 1,
      });
      renderCart();
    });

    const source = document.createElement("a");
    source.className = "source-link";
    source.href = product.sourceUrl;
    source.target = "_blank";
    source.rel = "noopener noreferrer";
    source.textContent = "Ver detalhes do fabricante ↗";

    bottom.append(price, add);
    card.append(art, meta, title, description, bottom, source);
    host.append(card);
  }

  $("catalog-count").textContent = `${String(catalog.length).padStart(2, "0")} COMPONENTES`;
}

// Cognito sign-up, confirmation, and sign-in.
function signUp() {
  if (!$("auth-form").reportValidity()) return;
  const email = $("email").value.trim().toLowerCase();
  const password = $("password").value;
  pool.signUp(
    email,
    password,
    [new CognitoUserAttribute({ Name: "email", Value: email })],
    null,
    (error) => {
      if (error) {
        return showAuthMessage(error.message || "Não foi possível criar a conta.", "error");
      }
      $("code-field").classList.remove("hidden");
      $("confirm-button").classList.remove("hidden");
      $("login-button").classList.add("hidden");
      $("signup-button").classList.add("hidden");
      showAuthMessage("Enviamos um código de verificação para seu e-mail.", "success");
    },
  );
}

function confirmSignUp() {
  if (!$("verification-code").value.trim())
    return showAuthMessage("Informe o código enviado por e-mail.", "error");
  const user = new CognitoUser({ Username: $("email").value.trim().toLowerCase(), Pool: pool });
  user.confirmRegistration($("verification-code").value.trim(), true, (error) => {
    if (error) {
      return showAuthMessage(error.message || "Código inválido.", "error");
    }
    $("code-field").classList.add("hidden");
    $("confirm-button").classList.add("hidden");
    $("login-button").classList.remove("hidden");
    $("signup-button").classList.remove("hidden");
    showAuthMessage("Conta confirmada. Agora entre para continuar.", "success");
  });
}

function signIn() {
  const email = $("email").value.trim().toLowerCase();
  const user = new CognitoUser({ Username: email, Pool: pool });
  user.authenticateUser(
    new AuthenticationDetails({ Username: email, Password: $("password").value }),
    {
      onSuccess: () => {
        updateAccount();
        setAuthPopover(false);
      },
      onFailure: (error) => showAuthMessage(error.message || "Não foi possível entrar.", "error"),
    },
  );
}

// Order creation and status refresh.
async function checkout() {
  showCheckoutMessage("");
  let auth;
  try {
    auth = await session();
  } catch {
    auth = null;
  }
  if (!auth) {
    setCartOverlay(false, false);
    setAuthPopover(true);
    showAuthMessage("Entre ou crie sua conta antes de finalizar o pedido.", "error");
    return;
  }
  $("checkout-button").disabled = true;
  try {
    const result = await fetch(`${config.apiUrl}orders`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        Authorization: auth.getIdToken().getJwtToken(),
      },
      body: JSON.stringify({
        items: [...cart.entries()].map(([productId, entry]) => ({
          productId,
          quantity: entry.quantity,
        })),
      }),
    });
    const payload = await result.json();
    if (!result.ok) {
      throw new Error(payload.message || "Não foi possível criar o pedido.");
    }
    currentOrderId = payload.orderId;
    localStorage.setItem("commerce-last-order", currentOrderId);
    cart.clear();
    renderCart();
    setCartOverlay(false);
    $("order-panel").classList.remove("hidden");
    await refreshOrder({ poll: true });
    showCheckoutMessage(
      "Pedido criado. O processamento e os e-mails acontecem em segundo plano.",
      "success",
    );
  } catch (error) {
    showCheckoutMessage(error.message, "error");
  } finally {
    $("checkout-button").disabled = cart.size === 0;
  }
}

async function refreshOrder({ poll = false } = {}) {
  const auth = await session();
  if (!auth || !currentOrderId) return null;
  try {
    let order;
    for (let attempt = 0; attempt < (poll ? 9 : 1); attempt += 1) {
      const result = await fetch(`${config.apiUrl}orders/${encodeURIComponent(currentOrderId)}`, {
        headers: { Authorization: auth.getIdToken().getJwtToken() },
      });
      const payload = await result.json();
      if (!result.ok) {
        throw new Error(payload.message || "Falha ao consultar pedido.");
      }
      order = payload.order;
      const labels = { RECEIVED: "Recebido", PROCESSING: "Processando", CONFIRMED: "Confirmado" };
      $("order-status").textContent =
        `Pedido ${order.orderId} — ${labels[order.status] || order.status} — ${formatPrice(order.totalCents)}`;
      if (!poll || order.status === "CONFIRMED" || attempt === 8) break;
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
    if (poll && order.status !== "CONFIRMED") {
      $("order-status").textContent +=
        " — O processamento continua em segundo plano; atualize em instantes.";
    }
    return order.status;
  } catch (error) {
    $("order-status").textContent = error.message;
    return null;
  }
}

// Page event bindings.
$("auth-form").addEventListener("submit", (event) => {
  event.preventDefault();
  signIn();
});
$("signup-button").addEventListener("click", signUp);
$("confirm-button").addEventListener("click", confirmSignUp);
$("account-trigger").addEventListener("click", () => {
  setAuthPopover($("auth-popover").classList.contains("hidden"));
});
$("cart-trigger").addEventListener("click", () => {
  setCartOverlay($("cart-overlay").classList.contains("hidden"));
});
$("close-cart").addEventListener("click", () => setCartOverlay(false));
$("continue-shopping").addEventListener("click", () => {
  setCartOverlay(false);
  $("catalogo").scrollIntoView({ behavior: "smooth", block: "start" });
});
$("cart-overlay").addEventListener("click", (event) => {
  if (event.target === $("cart-overlay")) setCartOverlay(false);
});
$("close-auth").addEventListener("click", () => setAuthPopover(false));
$("logout-button").addEventListener("click", () => {
  currentUser()?.signOut();
  updateAccount();
  setAuthPopover(false);
});
document.addEventListener("click", (event) => {
  const isAuthOpen = !$("auth-popover").classList.contains("hidden");
  const clickedOutsideAccount = !$("account-area").contains(event.target);
  if (isAuthOpen && clickedOutsideAccount) {
    setAuthPopover(false);
  }
});
document.addEventListener("keydown", (event) => {
  if (!$("cart-overlay").classList.contains("hidden")) {
    if (event.key === "Escape") {
      event.preventDefault();
      setCartOverlay(false);
      return;
    }
    if (event.key === "Tab") {
      const focusable = [
        ...$("cart-dialog").querySelectorAll(
          'button:not(:disabled), a[href], input:not(:disabled), [tabindex]:not([tabindex="-1"])',
        ),
      ].filter((element) => element.getClientRects().length > 0);
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    return;
  }
  if (event.key === "Escape" && !$("auth-popover").classList.contains("hidden")) {
    setAuthPopover(false);
    $("account-trigger").focus();
  }
});
$("checkout-button").addEventListener("click", (event) => {
  event.stopPropagation();
  checkout();
});
$("refresh-order").addEventListener("click", refreshOrder);
$("product-search").addEventListener("input", renderProducts);
document.querySelectorAll(".filter-button").forEach((button) => {
  button.addEventListener("click", () => {
    activeCategory = button.dataset.category;
    document.querySelectorAll(".filter-button").forEach((item) => {
      item.classList.toggle("active", item === button);
    });
    renderProducts();
  });
});

document.querySelectorAll("[data-nav-category]").forEach((link) => {
  link.addEventListener("click", () => {
    activeCategory = link.dataset.navCategory;
    document.querySelectorAll(".filter-button").forEach((button) => {
      button.classList.toggle("active", button.dataset.category === activeCategory);
    });
    renderProducts();
  });
});

// Initial page state.
renderCart();
loadProducts();
updateAccount();

if (currentOrderId) {
  $("order-panel").classList.remove("hidden");
  refreshOrder();
}
