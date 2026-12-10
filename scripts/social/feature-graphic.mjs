// Draws the Play Store feature graphic (1024x500) from the current logo and the Play phone screenshots:
//   node scripts/social/feature-graphic.mjs
// Run `node scripts/social/screens.mjs` first so the phones show the current app. Writes android/store/feature-graphic.png.

import { chromium } from "@playwright/test";

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "../..");
const shot = (name) =>
  `data:image/png;base64,${readFileSync(resolve(root, "android/store/screenshots", name)).toString("base64")}`;
// The mark: the same geometry as src/app/icon.svg.
const MARK = `<svg viewBox="0 0 100 100"><path d="M50,5 L89,27.5 V72.5 L50,95 L11,72.5 V27.5 Z" fill="#2563c9" stroke="#2563c9" stroke-width="6" stroke-linejoin="round"/><circle cx="50" cy="50" r="25" fill="none" stroke="#fff" stroke-width="4.5"/><path d="M50,50 L39,42 M50,50 L63,36" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round"/><circle cx="50" cy="50" r="3.4" fill="#fff"/></svg>`;

const html = `<!doctype html><meta charset="utf-8"><style>
  * { box-sizing: border-box; margin: 0; }
  body { width: 1024px; height: 500px; overflow: hidden; position: relative; font-family: -apple-system, "Helvetica Neue", Arial, sans-serif;
    background: radial-gradient(circle at 78% 40%, #dbe7fb 0%, #eef2f7 55%); color: #1c2434; }
  .copy { position: absolute; left: 64px; top: 150px; width: 460px; }
  .brand { display: flex; align-items: center; gap: 22px; }
  .brand svg { width: 72px; height: 72px; }
  .brand span { font-size: 56px; font-weight: 750; letter-spacing: -1.5px; color: #2563c9; }
  h1 { margin-top: 22px; font-size: 32px; font-weight: 700; letter-spacing: -0.5px; }
  p { margin-top: 10px; font-size: 20px; line-height: 1.4; color: #5f6b80; }
  .phone { position: absolute; width: 260px; height: 520px; border-radius: 34px; border: 7px solid #17181c; overflow: hidden; background: #fff;
    box-shadow: 0 18px 40px rgba(60,40,10,.28); }
  .phone img { width: 100%; display: block; }
  .p1 { left: 598px; top: 44px; transform: rotate(5deg); }
  .p2 { left: 786px; top: 92px; transform: rotate(5deg); }
</style>
<div class="copy"><div class="brand">${MARK}<span>UseHourly</span></div>
<h1>Log your day in seconds.</h1><p>Free time tracking, timesheets and invoices for freelancers. Open source, no ads.</p></div>
<div class="phone p1"><img src="${shot("1-month.png")}"></div><div class="phone p2"><img src="${shot("2-invoices.png")}"></div>`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1024, height: 500 }, deviceScaleFactor: 1 });
await page.setContent(html);
await page.screenshot({ path: resolve(root, "android/store/feature-graphic.png") });
await browser.close();
console.log("feature graphic written");
