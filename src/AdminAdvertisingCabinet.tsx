import documentHtml from "./advertising/index.html?raw";
import stylesheet from "./advertising/style.css?raw";
import script from "./advertising/app.js?raw";

const cabinetHtml = documentHtml
  .replace('<link rel="stylesheet" href="style.css">', () => `<style>${stylesheet}</style>`)
  .replace('<script defer src="app.js"></script>', "")
  .replace("</body>", () => `<script>${script.replace(/<\/script/gi, "<\\/script")}</script></body>`);

export default function AdminAdvertisingCabinet() {
  return (
    <iframe
      title="Рекламный кабинет Satori"
      srcDoc={cabinetHtml}
      style={{
        display: "block",
        width: "100%",
        height: "max(420px, calc(100dvh - 160px))",
        border: 0,
        borderRadius: 12,
      }}
    />
  );
}
