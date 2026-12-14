"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const assets = path.join(__dirname, "app/src/main/assets");
let html = fs.readFileSync(path.join(assets, "index.html"), "utf8");
const hashes = [];
const css = "\n" + fs.readFileSync(path.join(assets, "app.css"), "utf8") + "\n";
const digest = text => "'sha256-" + crypto.createHash("sha256").update(text).digest("base64") + "'";
html = html.replace('<link rel="stylesheet" href="app.css">', "<style>" + css + "</style>");
html = html.replace(/<script src="([^"]+)"><\/script>/g, (_, name) => {
  const content = "\n" + fs.readFileSync(path.join(assets, name), "utf8").replace(/<\/script/gi, "<\\/script") + "\n";
  hashes.push(digest(content));
  return "<script>" + content + "</script>";
});
html = html.replace(/<meta http-equiv="Content-Security-Policy"[^>]+>/, '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src ' + hashes.join(" ") + '; style-src ' + digest(css) + '; img-src data:; connect-src \'none\'; font-src \'none\'; form-action \'none\'; base-uri \'none\'">');
const output = path.join(__dirname, "行账-离线交互预览.html");
fs.writeFileSync(output, html, "utf8");
console.log("已生成单文件离线预览：" + output);
