const { createServer } = require("node:http");
const { createReadStream, statSync } = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../../frontend");
const port = 4173;
const contentTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
};

const server = createServer((request, response) => {
  const pathname = new URL(request.url, `http://${request.headers.host}`).pathname;

  if (pathname === "/config.js") {
    response.writeHead(200, { "content-type": contentTypes[".js"] });
    response.end(
      `window.STORE_CONFIG = ${JSON.stringify({
        apiUrl: `http://127.0.0.1:${port}/`,
        region: "us-east-1",
        userPoolId: "us-east-1_TestPool",
        userPoolClientId: "test-client",
      })};`,
    );
    return;
  }

  const requestedPath = pathname === "/" ? "/index.html" : pathname;
  const filePath = path.resolve(root, `.${requestedPath}`);
  if (
    !filePath.startsWith(`${root}${path.sep}`) ||
    !statSync(filePath, { throwIfNoEntry: false })?.isFile()
  ) {
    response.writeHead(404);
    response.end("Not found");
    return;
  }

  response.writeHead(200, {
    "content-type": contentTypes[path.extname(filePath)] || "application/octet-stream",
  });
  createReadStream(filePath).pipe(response);
});

server.listen(port, "127.0.0.1");
