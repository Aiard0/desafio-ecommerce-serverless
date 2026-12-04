import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, BatchWriteCommand } from "@aws-sdk/lib-dynamodb";

const tableName = process.argv[2];
if (!tableName) throw new Error("Uso: npm run seed:products -- <nome-da-tabela>");

const products = [
  {
    productId: "amd-ryzen-7-9800x3d",
    name: "AMD Ryzen 7 9800X3D",
    category: "CPU",
    brand: "AMD",
    description: "8 núcleos, 16 threads, boost de até 5,2 GHz e 96 MB de cache L3.",
    priceCents: 489990,
    socket: "AM5",
    imageUrl: "/assets/products/amd-ryzen-7-9800x3d.jpg",
    sourceUrl:
      "https://www.amd.com/en/products/processors/desktops/ryzen/9000-series/amd-ryzen-7-9800X3d.html",
  },
  {
    productId: "amd-ryzen-7-9700x",
    name: "AMD Ryzen 7 9700X",
    category: "CPU",
    brand: "AMD",
    description: "8 núcleos, 16 threads, boost de até 5,5 GHz e TDP de 65 W.",
    priceCents: 279990,
    socket: "AM5",
    imageUrl: "/assets/products/amd-ryzen-7-9700x.jpg",
    sourceUrl:
      "https://www.amd.com/en/products/processors/desktops/ryzen/9000-series/amd-ryzen-7-9700X.html",
  },
  {
    productId: "amd-ryzen-5-9600x",
    name: "AMD Ryzen 5 9600X",
    category: "CPU",
    brand: "AMD",
    description: "6 núcleos, 12 threads, boost de até 5,4 GHz e TDP de 65 W.",
    priceCents: 169990,
    socket: "AM5",
    imageUrl: "/assets/products/amd-ryzen-5-9600x.jpg",
    sourceUrl:
      "https://www.amd.com/en/products/processors/desktops/ryzen/9000-series/amd-ryzen-5-9600x.html",
  },
  {
    productId: "amd-ryzen-9-9950x",
    name: "AMD Ryzen 9 9950X",
    category: "CPU",
    brand: "AMD",
    description: "16 núcleos, 32 threads, boost de até 5,7 GHz e TDP de 170 W.",
    priceCents: 479990,
    socket: "AM5",
    imageUrl: "/assets/products/amd-ryzen-9-9950x.jpg",
    sourceUrl:
      "https://www.amd.com/en/products/processors/desktops/ryzen/9000-series/amd-ryzen-9-9950x.html",
  },
  {
    productId: "intel-core-ultra-7-265k",
    name: "Intel Core Ultra 7 265K",
    category: "CPU",
    brand: "Intel",
    description: "20 núcleos, boost de até 5,5 GHz e soquete LGA1851.",
    priceCents: 299990,
    socket: "LGA1851",
    imageUrl: "/assets/products/intel-core-ultra-7-265k.jpg",
    sourceUrl:
      "https://www.intel.com/content/www/us/en/products/sku/241063/intel-core-ultra-7-processor-265k-30m-cache-up-to-5-50-ghz/specifications.html",
  },
  {
    productId: "asus-tuf-b850-plus-wifi",
    name: "ASUS TUF Gaming B850-Plus WiFi",
    category: "Placa-mãe",
    brand: "ASUS",
    description: "Placa ATX AM5 com DDR5, Wi-Fi 7 e PCIe 5.0.",
    priceCents: 209990,
    socket: "AM5",
    imageUrl: "/assets/products/asus-tuf-gaming-b850-plus-wifi.png",
    sourceUrl:
      "https://www.asus.com/motherboards-components/motherboards/tuf-gaming/tuf-gaming-b850-plus-wifi/",
  },
  {
    productId: "msi-mag-x870-tomahawk",
    name: "MSI MAG X870 Tomahawk WiFi",
    category: "Placa-mãe",
    brand: "MSI",
    description: "Placa ATX AM5 com chipset X870, Wi-Fi 7 e USB4.",
    priceCents: 329990,
    socket: "AM5",
    imageUrl: "/assets/products/msi-mag-x870-tomahawk-wifi.png",
    sourceUrl: "https://www.msi.com/Motherboard/MAG-X870-TOMAHAWK-WIFI",
  },
  {
    productId: "gigabyte-x870-aorus-elite",
    name: "Gigabyte X870 AORUS Elite WiFi7",
    category: "Placa-mãe",
    brand: "Gigabyte",
    description: "Placa ATX AM5 com suporte a Ryzen 7000, 8000 e 9000.",
    priceCents: 279990,
    socket: "AM5",
    imageUrl: "/assets/products/gigabyte-x870-aorus-elite-wifi7.webp",
    sourceUrl: "https://www.gigabyte.com/Motherboard/X870-AORUS-ELITE-WIFI7-rev-12/sp",
  },
  {
    productId: "asus-rog-strix-x870e-e",
    name: "ASUS ROG Strix X870E-E Gaming WiFi",
    category: "Placa-mãe",
    brand: "ASUS ROG",
    description: "Placa premium AM5 com PCIe 5.0, USB4 e Wi-Fi 7.",
    priceCents: 499990,
    socket: "AM5",
    imageUrl: "/assets/products/asus-rog-strix-x870e-e-gaming-wifi.png",
    sourceUrl: "https://rog.asus.com/motherboards/rog-strix/rog-strix-x870e-e-gaming-wifi/",
  },
  {
    productId: "msi-b850-gaming-plus",
    name: "MSI B850 Gaming Plus WiFi",
    category: "Placa-mãe",
    brand: "MSI",
    description: "Placa ATX AM5 com DDR5, Wi-Fi 7 e rede 5G.",
    priceCents: 179990,
    socket: "AM5",
    imageUrl: "/assets/products/msi-b850-gaming-plus-wifi.png",
    sourceUrl: "https://www.msi.com/Motherboard/B850-GAMING-PLUS-WIFI/Overview",
  },
];

async function main() {
  const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  await db.send(
    new BatchWriteCommand({
      RequestItems: {
        [tableName]: products.map((Item) => ({ PutRequest: { Item } })),
      },
    }),
  );
  console.log(`Inseridos ${products.length} produtos em ${tableName}.`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
