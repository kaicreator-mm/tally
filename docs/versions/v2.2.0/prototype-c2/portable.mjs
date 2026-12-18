import { build } from "esbuild";
import { readFileSync as read, writeFileSync } from "node:fs";
const out = await build({
  entryPoints: ["src/main.jsx"],
  bundle: true,
  write: false,
  outdir: "out",
  minify: true,
  platform: "browser",
  define: { "process.env.NODE_ENV": '"production"' },
  format: "iife",
  target: "es2020",
});
let css = out.outputFiles.find((f) => f.path.endsWith(".css")).text,
  js = out.outputFiles.find((f) => f.path.endsWith(".js")).text;
const license = ["react", "react-dom", "scheduler", "lucide-react"]
  .map((x) => x + "\n" + read("node_modules/" + x + "/LICENSE", "utf8"))
  .join("\n");
const html =
  read("index.html", "utf8")
    .replace("</head>", () => "<style>" + css + "</style></head>")
    .replace(
      '<script type="module" src="/src/main.jsx"></script>',
      () =>
        "<noscript>请使用启用 JavaScript 的浏览器打开原型。</noscript><script>" +
        js.replaceAll("</script", "<\\/script") +
        "</script>",
    ) +
  "\n<!--\n" +
  license.replaceAll("--", "—") +
  "\n-->\n";
writeFileSync("Tally-v2.2.0-C2-LLM.html", html);
