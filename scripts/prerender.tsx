import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { renderToString } from "react-dom/server";
import { StaticRouter } from "react-router";
import App from "../src/app";
import { compiledPublicSettings } from "../src/shared/config/build-settings";
import {
  publicPages,
  ROOM_SHELL_ASSET,
  type PublicPath,
} from "../src/shared/contracts/paths";

const outputDir = resolve(process.argv[2] ?? "dist/client/client");
const indexPath = resolve(outputDir, "index.html");
const template = await readFile(indexPath, "utf8");
const settings = compiledPublicSettings();
if (!settings || !template.includes('<div id="root"></div>'))
  throw new Error("Invalid prerender inputs.");

function html(title: string, body: string, metadata: string): string {
  return template
    .replace(
      "<title>Streamlocal</title>",
      () => `<title>${title}</title>${metadata}`,
    )
    .replace('<div id="root"></div>', () => `<div id="root">${body}</div>`);
}

await Promise.all([
  writeFile(
    resolve(outputDir, `.${ROOM_SHELL_ASSET}.html`),
    html("Room | Streamlocal", "", '<meta name="robots" content="noindex" />'),
  ),
  ...Object.entries(publicPages).map(([path, meta]) => {
    const body = renderToString(
      <StaticRouter location={path as PublicPath}>
        <App settings={settings} />
      </StaticRouter>,
    );
    const filename =
      path === "/" ? indexPath : resolve(outputDir, `.${path}.html`);
    return writeFile(
      filename,
      html(
        meta.title,
        body,
        `<meta name="description" content="${meta.description}" />`,
      ),
    );
  }),
]);
